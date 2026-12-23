// Gap-hunt 2026-12-24bc (Batch B, Supabase Edge Functions parity /
// robustness audit). Probe/trace-confirmed before the fix:
// - gemini-proxy price guard had no rupee-sign (₹/₨) token (client
//   brain.ts gained it 2026-12-23ar): "Haircut is ₹999" invented a
//   price straight past the server guard; leadCapture saved as
//   "false"/0 stayed ON on the bound widget; booking field labels
//   were uncapped in the bound prompt.
// - webhook-deliver server scrub lagged the client scrub
//   (2026-12-23at): otp/sessionId/auth/cvv keys and sk-/ghp_/URL
//   api_key values left in the payload.
// - domain-verify server normalize accepted example.local /
//   example.c0m (client rejects reserved/non-letter TLDs) and a
//   DoH reply with no numeric Status read as not_found, never
//   trying the fallback resolver.
// - create-checkout: a payment link with NO seller_id skipped the
//   live-seller gate entirely (safepay-create-checkout fails
//   closed); the seller lookup fetch had no timeout.
// - seller-keys: expired/suspended sellers could not even delete
//   their own saved key (active+expiry gate ran before delete).
// - telephony/whatsapp askGemini sent stored history raw: it starts
//   with the agent greeting (model-first contents) / consecutive
//   same-role turns, which Gemini rejects — every answer fell back.
//   Knowledge rows were uncapped before the total slice; telephony
//   charged phone.seller_id but resolved the key from
//   agent.seller_id with no match check.
// - whatsapp: non-string profile name / stored chat text crashed
//   .trim (500, Meta retries); dedupe lookup used the full message
//   id while the stored id is sliced to 200; entries/changes had
//   no total message bound.
// - stripe-webhook: non-string metadata values / currency crashed
//   .trim/.toLowerCase (500 on a corrupt-shaped signed payload).
// Run: node --test tests/gap-hunt-2026-12-24bc.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const slice = (src, start, end) => src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));
const stripTypes = (s) => s
  .replace(/ as Record<[^>]+>/g, '')
  .replace(/: Record<[^>]+>/g, '')
  .replace(/: Array<\{[^}]+\}>/g, '')
  .replace(/: (string|boolean|unknown|number)/g, '');

test('gemini-proxy price tokens cover rupee signs like the client brain', () => {
  const gp = read('supabase/functions/gemini-proxy/index.ts');
  const line = gp.split('\n').find((l) => l.startsWith('const PRICE_TOKEN_RE'));
  const re = eval(line.replace('const PRICE_TOKEN_RE = ', '').replace(/;$/, ''));
  assert.equal([...'Haircut is ₹999'.matchAll(re)].length, 1);
  assert.equal([...'Haircut is ₨999'.matchAll(re)].length, 1);
  assert.equal([...'Haircut is Rs 800'.matchAll(re)].length, 1);
  // Range + spelled + facts-grouping mirrors carry the signs too.
  assert.ok((gp.match(/₹₨/g) || []).length >= 5);
  assert.ok(gp.includes("['false', '0'].includes(leadCaptureRaw.trim().toLowerCase())"));
  assert.ok(gp.includes(".slice(0, 80)).filter(Boolean).slice(0, 20)"));
});

test('webhook-deliver scrub matches the client secret scrub', () => {
  const wd = read('supabase/functions/webhook-deliver/index.ts');
  const src = stripTypes(
    slice(wd, 'const SECRET_KEY_NAMES', 'function json(')
    + slice(wd, 'function scrubSecrets', 'async function hmacSha256Hex'),
  );
  const { scrubSecrets } = new Function(`${src}; return { scrubSecrets };`)();
  const out = scrubSecrets({
    otp: '123456', sessionId: 'abc', auth: 'x', cvv: '123', pin: '9',
    author: 'kept', note: 'key sk-abcdefghijklmnopqrstuvwx end',
    url: 'https://x.test/hook?api_key=supersecretvalue&ok=1',
    nested: { accessKey: 'nope', keep: 'yes' },
  });
  assert.deepEqual(Object.keys(out).sort(), ['author', 'nested', 'note', 'url']);
  assert.equal(out.author, 'kept');
  assert.ok(!out.note.includes('sk-abcdefghijklmnopqrstuvwx'));
  assert.ok(out.url.includes('api_key=[redacted]'));
  assert.deepEqual(out.nested, { keep: 'yes' });
});

test('domain-verify rejects reserved/junk TLDs and status-less DoH replies', () => {
  const dv = read('supabase/functions/domain-verify/index.ts');
  const src = slice(dv, 'function normalizeDomainValue', '// Durable minimum interval');
  const { normalizeDomainValue, classifyDohAnswer } = new Function(
    `${src}; return { normalizeDomainValue, classifyDohAnswer };`,
  )();
  assert.equal(normalizeDomainValue('example.local').ok, false);
  assert.equal(normalizeDomainValue('example.c0m').ok, false);
  assert.equal(normalizeDomainValue('example.internal').ok, false);
  assert.equal(normalizeDomainValue('salon.example.com').ok, true);
  assert.equal(normalizeDomainValue('example.xn--p1ai').ok, true);
  assert.equal(classifyDohAnswer({}, 'aw-verify=x').state, 'error');
  assert.equal(classifyDohAnswer({ Status: '0', Answer: [] }, 'aw-verify=x').state, 'error');
  assert.equal(classifyDohAnswer({ Status: 0, Answer: [] }, 'aw-verify=x').state, 'not_found');
  assert.equal(classifyDohAnswer({ Status: 3 }, 'aw-verify=x').state, 'not_found');
});

test('create-checkout fails closed on a seller-less link, seller fetch time-boxed', () => {
  const cc = read('supabase/functions/create-checkout/index.ts');
  assert.ok(cc.includes('if (!row.seller_id) {'));
  assert.ok(!cc.includes('if (row.seller_id) {'));
  const sellerFetch = slice(cc, 'const sellerRes2', 'const sellerRows2');
  assert.ok(sellerFetch.includes('AbortSignal.timeout(8000)'));
});

test('seller-keys: status/delete survive expiry, set stays live-only', () => {
  const sk = read('supabase/functions/seller-keys/index.ts');
  assert.ok(!sk.includes('status=eq.active&limit=1'));
  assert.ok(sk.includes("action === 'set' && seller.status !== 'active'"));
  assert.ok(sk.includes("action === 'set' && seller.expires_at"));
  // Delete branch still needs no encryption key.
  assert.ok(sk.indexOf("action === 'delete'") < sk.indexOf("action === 'set'") || sk.includes('Deleting needs no encryption key'));
});

for (const fn of ['telephony-webhook', 'whatsapp-webhook']) {
  test(`${fn} sanitizes stored history before Gemini`, () => {
    const src = read(`supabase/functions/${fn}/index.ts`);
    const helper = stripTypes(slice(src, 'function sanitizeHistoryTurns', '\n}\n') + '\n}');
    const { sanitizeHistoryTurns } = new Function(`${helper}; return { sanitizeHistoryTurns };`)();
    // Greeting-first stored transcript (telephony) / agent-first window.
    assert.deepEqual(
      sanitizeHistoryTurns([
        { role: 'agent', text: 'Hello, how can I help?' },
        { role: 'caller', text: 'Price?' },
        { role: 'caller', text: 'Haircut price?' },
        { role: 'agent', text: 'Rs 800' },
      ]),
      [{ role: 'user', text: 'Price?\nHaircut price?' }],
    );
    assert.deepEqual(sanitizeHistoryTurns([]), []);
    assert.ok(src.includes('sanitizeHistoryTurns(history.slice(-6))'));
    // Knowledge rows capped per row before the total slice.
    assert.ok(src.includes('row.answer.slice(0, 4000)'));
    assert.ok(src.includes('row.content.trim().slice(0, 20000)'));
  });
}

test('telephony refuses an agent that belongs to another seller', () => {
  const tel = read('supabase/functions/telephony-webhook/index.ts');
  assert.ok(tel.includes('agent.seller_id !== phone.seller_id'));
});

test('whatsapp corrupt shapes cannot crash; dedupe + total bound consistent', () => {
  const wa = read('supabase/functions/whatsapp-webhook/index.ts');
  assert.ok(wa.includes("typeof rawContactName === 'string'"));
  assert.ok(wa.includes("typeof m?.text === 'string'"));
  assert.ok(wa.includes('encodeURIComponent(message.id.slice(0, 200))'));
  assert.ok(wa.includes('processedMessages >= 50'));
  assert.ok(wa.includes("typeof agent.system_prompt === 'string'"));
});

test('stripe-webhook metadata reads are type-safe', () => {
  const sw = read('supabase/functions/stripe-webhook/index.ts');
  const helper = stripTypes(slice(sw, 'function metaStr', '\n}\n') + '\n}');
  const { metaStr } = new Function(`${helper}; return { metaStr };`)();
  assert.equal(metaStr({ payment_link_token: 123 }, 'payment_link_token'), '');
  assert.equal(metaStr({ payment_link_token: ' tok ' }, 'payment_link_token'), 'tok');
  assert.equal(metaStr({}, 'payment_link_id'), '');
  assert.ok(!sw.includes("(metadata.payment_link_token ?? '').trim()"));
  assert.ok(sw.includes("typeof session.currency === 'string'"));
});
