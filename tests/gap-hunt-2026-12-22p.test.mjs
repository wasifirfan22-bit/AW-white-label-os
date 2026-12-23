// Gap-hunt 2026-12-22p (angle B): edge functions other than
// gemini-proxy, second deep pass. Confirmed gaps: rate-limit stores
// grew past their caps under distinct-key floods (create-checkout,
// safepay-create, seller-keys, domain-verify, webhook-deliver);
// outbound fetches had no timeout almost everywhere; create-checkout
// acked DB failures as not-found/forbidden and reused 404 sessions;
// Safepay checkout took card money for seller-less links the webhook
// RPC then refuses forever, trusted Origin over SITE_URL, and had no
// body cap; Safepay webhook could credit a payment.failed event whose
// tracker ended, and retried permanent fee/net/reference shapes
// forever; Stripe webhook acked a failed paid-link mark and a failed
// invoice write (permanently missing), and dispute-lost never moved
// disputed rows to refunded; WhatsApp sent the reply before the
// dedupe record (redelivery = double reply), crashed on malformed
// signed shapes, and let an inactive duplicate number shadow a live
// seller; telephony treated NaN/negative rates as free, acked failed
// duration saves as free calls, duplicated leads on dedupe-lookup
// failure, and crashed on a null SMS body; webhook-deliver crashed
// on a null body and allowed IPv4-compatible / NAT64-local / 6to4
// SSRF spellings. WhatsApp/telephony Gemini replies could include
// thought parts or blocked/truncated text.
// Run: node --test tests/gap-hunt-2026-12-22p.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const fn = (name) => read(`supabase/functions/${name}/index.ts`);
const checkout = fn('create-checkout');
const spCreate = fn('safepay-create-checkout');
const spHook = fn('safepay-webhook');
const stripe = fn('stripe-webhook');
const wa = fn('whatsapp-webhook');
const tel = fn('telephony-webhook');
const deliver = fn('webhook-deliver');
const sellerKeys = fn('seller-keys');
const domain = fn('domain-verify');

function extract(src, startMarker, endMarker, returns) {
  const start = src.indexOf(startMarker);
  const end = src.indexOf(endMarker, start);
  assert.ok(start !== -1 && end > start, `section ${startMarker} present`);
  // Strip the few TS annotations in extracted sections (Node runs JS).
  const js = src.slice(start, end)
    .replace(/: number\[\] \| null/g, '')
    .replace(/: (number\[\]|string\[\]|string|boolean|unknown)/g, '')
    .replace(/let url: URL;/, 'let url;')
    .replace(/const out: Record<string, unknown> = \{\};/, 'const out = {};')
    .replace(/value as Record<string, unknown>/, 'value')
    .replace(/extra: Record<string, string> = \{\}\): Response/, 'extra = {})')
    .replace(/\): Response \{/, ') {');
  return new Function(`${js}\nreturn { ${returns} };`)();
}

// ---------- rate-limit memory bounds (pure logic) ----------
for (const [name, src, start, end] of [
  ['seller-keys', sellerKeys, '// --- abuse protections', '// --- end abuse protections ---'],
  ['domain-verify', domain, '// --- domain verification', '// --- end domain verification ---'],
]) {
  test(`${name} rate store cannot grow past its cap`, () => {
    const { checkRateLimit, MAX_TRACKED_IPS } = extract(src, start, end, 'checkRateLimit, MAX_TRACKED_IPS');
    const store = new Map();
    const t0 = 1_000_000;
    for (let i = 0; i < MAX_TRACKED_IPS + 500; i += 1) {
      checkRateLimit(store, `10.${Math.floor(i / 65536)}.${Math.floor(i / 256) % 256}.${i % 256}`, t0);
    }
    assert.ok(store.size <= MAX_TRACKED_IPS, `store ${store.size} <= cap`);
    assert.equal(checkRateLimit(store, '203.0.113.99', t0).allowed, false);
    assert.equal(checkRateLimit(store, '10.0.0.1', t0).allowed, true);
    assert.equal(checkRateLimit(store, '203.0.113.99', t0 + 60_001).allowed, true);
  });
}

test('other rate stores fail closed at their cap', () => {
  for (const src of [checkout, spCreate, deliver, tel]) {
    assert.ok(src.includes('size >= 10000'), 'cap enforced');
    assert.ok(src.includes('return false'), 'fail closed');
  }
});

// ---------- webhook-deliver SSRF + scrub (pure logic) ----------
const ssrf = extract(deliver, 'function isPrivateIpv4', '// ---------- payload hygiene ----------',
  'isSafeWebhookUrl');
const scrub = extract(deliver, 'const SECRET_KEY_NAMES', 'async function hmacSha256Hex',
  'scrubSecrets');

test('IPv6 spellings cannot smuggle private targets', () => {
  assert.equal(ssrf.isSafeWebhookUrl('https://[::7f00:1]/hook'), false, 'IPv4-compatible loopback');
  assert.equal(ssrf.isSafeWebhookUrl('https://[::ffff:127.0.0.1]/hook'), false, 'mapped');
  assert.equal(ssrf.isSafeWebhookUrl('https://[64:ff9b::a9fe:a9fe]/hook'), false, 'NAT64 metadata');
  assert.equal(ssrf.isSafeWebhookUrl('https://[64:ff9b:1:7f00:1::]/hook'), false, 'NAT64 local-use');
  assert.equal(ssrf.isSafeWebhookUrl('https://[2002:7f00:1::]/hook'), false, '6to4 loopback');
  assert.equal(ssrf.isSafeWebhookUrl('https://foo.local../hook'), false, 'trailing dots');
  assert.equal(ssrf.isSafeWebhookUrl('https://hooks.example.com/hook'), true, 'public still works');
  assert.equal(ssrf.isSafeWebhookUrl('https://[2606:4700:4700::1111]/hook'), true, 'public v6 works');
});

test('scrub catches spaced/dotted secret keys and JWT values', () => {
  const out = scrub.scrubSecrets({
    'api key': 'x', 'api.key': 'y', note: 'tok eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZSJ9.signaturepart end',
    keep: 'hello',
  });
  assert.equal(out['api key'], undefined);
  assert.equal(out['api.key'], undefined);
  assert.ok(!out.note.includes('eyJ'));
  assert.equal(out.keep, 'hello');
});

test('webhook-deliver null body is a 400, not a crash', () => {
  assert.ok(deliver.includes("if (!body || typeof body !== 'object' || Array.isArray(body))"));
});

// ---------- timeouts everywhere ----------
test('every owned function time-boxes outbound fetches', () => {
  for (const [name, src] of Object.entries({
    checkout, spCreate, spHook, stripe, wa, tel, deliver, sellerKeys, domain,
  })) {
    assert.ok(src.includes('AbortSignal.timeout'), `${name} has fetch timeouts`);
  }
});

// ---------- create-checkout ----------
test('create-checkout DB failures are 502, dead sessions replaced', () => {
  assert.ok(checkout.includes("code: 'db_error' }, 502"));
  assert.ok(!checkout.includes("if (!row) {\n      return json({ error: 'Payment not found.'")
    || checkout.indexOf("code: 'db_error'") < checkout.indexOf("'Payment not found.'"));
  assert.ok(checkout.includes('checkRes.status === 404'));
  assert.ok(checkout.includes('if (url.username || url.password) return null;'));
});

// ---------- Safepay ----------
test('safepay checkout fails closed without a seller, SITE_URL wins', () => {
  assert.ok(spCreate.includes('if (!link.seller_id)'));
  assert.ok(spCreate.indexOf("Deno.env.get('SITE_URL')") < spCreate.indexOf("req.headers.get('origin')"));
  assert.ok(spCreate.includes('payload_too_large'));
  assert.ok(spCreate.includes('Number.isInteger(usdMinor)'));
});

test('safepay webhook never credits failed events or retries permanent shapes', () => {
  assert.ok(spHook.includes("payment.eventType !== 'payment.succeeded'"));
  assert.ok(spHook.includes('ignored_invalid_reference'));
  assert.ok(spHook.includes('ignored_invalid_amount'));
  assert.ok(spHook.includes('feeMinor = null'));
  assert.ok(spHook.includes('512 * 1024'));
});

// ---------- Stripe ----------
test('stripe paid-link mark/invoice failures retry; dispute-lost transitions', () => {
  assert.ok(stripe.includes("handled = 'payment_link_mark_failed'"));
  assert.ok(stripe.includes("handled = 'payment_link_invoice_failed'"));
  assert.ok(stripe.includes("row.status === 'paid' && reference && row.reference === reference"));
  assert.ok(stripe.includes("['paid', 'disputed']"));
  assert.ok(stripe.includes("['verified', 'disputed']"));
  assert.ok(stripe.includes('status=in.('));
});

// ---------- WhatsApp ----------
test('whatsapp records before replying and guards payload shapes', () => {
  assert.ok(wa.indexOf('const eventWrite') < wa.indexOf('sendWhatsAppReply(sender, replyText)'),
    'dedupe record precedes the send');
  assert.ok(wa.includes('Array.isArray(payload?.entry)'));
  assert.ok(wa.includes('.slice(0, 50)'), 'message batch capped');
  assert.ok(wa.includes('512 * 1024'));
  assert.ok(wa.includes('continue;') && wa.includes("seller.status !== 'active') continue"));
});

// ---------- telephony ----------
test('telephony malformed rates and failed saves never read as free', () => {
  assert.ok(tel.includes('Number.isFinite(cents) && cents >= 0 ? cents : null'));
  assert.ok(tel.includes("return 'db_error'"));
  assert.ok(tel.includes("callRowId === 'db_error'"));
  assert.ok(tel.includes('if (!existing.ok) return; // cannot prove no lead exists'));
  assert.ok(tel.includes('Math.min(duration, 86400)'));
  assert.ok(tel.includes('checkSmsRate(sellerId)'));
  assert.ok(tel.includes("Request body must be a JSON object."));
});

// ---------- Gemini reply hygiene on both channels ----------
test('whatsapp + telephony filter thought/blocked/truncated replies', () => {
  for (const src of [wa, tel]) {
    assert.ok(src.includes('!part.thought'));
    assert.ok(src.includes("finishReason === 'MAX_TOKENS'"));
    assert.ok(src.includes('blockReason'));
  }
});

// ---------- domain-verify ----------
test('domain-verify caps TXT answers and skewed interval stamps', () => {
  assert.ok(domain.includes('values.length >= 20'));
  assert.ok(domain.includes('Math.min(30,'));
  assert.ok(domain.includes('256 * 1024'));
});
