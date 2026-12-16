// Gap-wave security fixes (2026-12-16): delta21 SQL, Edge Functions,
// client Gemini/website-demo/widget guards. Functional checks run the
// real pure helpers; SQL/Deno contracts are pinned by source checks
// (same convention as the other wave tests).
// Run: node tests/gapwave-2026-12-16-security.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
async function checkAsync(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }

// ---- websiteDemo: credentials stripped, private hosts blocked ----
const { normaliseUrl, isBlockedWebsiteHost, readBodyCapped } =
  await import('../src/lib/websiteDemo.ts');

check('websiteDemo strips embedded credentials', () => {
  const url = normaliseUrl('https://user:secret@salon.example.com/book');
  assert.equal(url, 'https://salon.example.com/book');
  assert.ok(!url.includes('secret'));
});

check('websiteDemo blocks localhost/private/intranet hosts', () => {
  for (const raw of [
    'http://localhost:3000', 'https://127.0.0.1/admin', 'https://10.0.0.5',
    'https://192.168.1.1', 'https://172.16.0.9', 'https://[::1]',
    'https://printer.local', 'https://db.internal', 'https://intranet',
    'https://169.254.169.254/latest', 'https://0x7f000001',
  ]) {
    assert.throws(() => normaliseUrl(raw), /private or local/, raw);
  }
  assert.equal(isBlockedWebsiteHost('salon.example.com'), false);
  assert.equal(isBlockedWebsiteHost('8.8.8.8'), false);
  assert.equal(isBlockedWebsiteHost('::ffff:127.0.0.1'), true);
  assert.equal(isBlockedWebsiteHost('::ffff:7f00:1'), true);
});

await checkAsync('websiteDemo body read is capped', async () => {
  const res = new Response('x'.repeat(100000));
  const text = await readBodyCapped(res, 1000);
  assert.equal(text.length, 1000);
});

// ---- gemini client: terminal refusals, lower caps ----
const { isTerminalProxyFailureCode, capProxyPayload } =
  await import('../src/lib/gemini.ts');

check('terminal proxy codes never fall back — no browser key path exists', () => {
  assert.equal(isTerminalProxyFailureCode('seller_expired'), true);
  assert.equal(isTerminalProxyFailureCode('seller_key_failed'), true);
  assert.equal(isTerminalProxyFailureCode('not_a_seller'), true);
  assert.equal(isTerminalProxyFailureCode('provider_error'), false);
  const gemini = read('src/lib/gemini.ts');
  assert.ok(gemini.includes('terminal refusals included'));
  assert.ok(!gemini.includes('VITE_GEMINI'));
  assert.ok(!gemini.includes('generativelanguage.googleapis.com'));
  assert.ok(!gemini.includes('set in\n// AI Studio env vars'));
});

check('proxy payload caps match the lowered server caps', () => {
  const capped = capProxyPayload({
    question: 'q'.repeat(3000),
    knowledge: 'k'.repeat(20000),
    brainPrompt: 'b'.repeat(20000),
    businessName: 'n'.repeat(300),
    model: 'gemini-3.5-flash-lite',
    temperature: 0.3,
    history: Array.from({ length: 10 }, () => ({ role: 'user', text: 't'.repeat(3000) })),
  });
  assert.equal(capped.knowledge.length, 8000);
  assert.equal(capped.brainPrompt.length, 8000);
  assert.equal(capped.history.length, 6);
  assert.equal(capped.history[0].text.length, 1000);
});

// ---- env / gitignore ----
check('no browser Gemini key instructions; .env* gitignored', () => {
  const env = read('.env.example');
  assert.ok(!env.includes('VITE_GEMINI'));
  assert.ok(env.includes('VITE_SUPABASE_ANON_KEY='));
  const gitignore = read('.gitignore');
  assert.ok(gitignore.includes('.env.*'));
  assert.ok(gitignore.includes('!.env.example'));
});

// ---- ChatWidget avatar safe URL ----
check('ChatWidget avatar/icon go through safeWidgetImageUrl', () => {
  const src = read('src/components/ChatWidget.tsx');
  assert.ok(src.includes('export function safeWidgetImageUrl'));
  assert.ok(src.includes('safeWidgetImageUrl(w.avatarUrl)'));
  assert.ok(src.includes('safeWidgetImageUrl(iconUrl)'));
  assert.ok(!src.includes('<img src={w.avatarUrl}'));
  assert.ok(!src.includes('<img src={iconUrl}'));
  assert.ok(src.includes('data:image\\/(png|jpe?g|gif|webp)'));
});

// ---- delta21 SQL ----
const delta = read('supabase/delta21_gapwave.sql');
const schema = read('supabase/schema.sql');

check('delta21 mirrored into schema.sql', () => {
  assert.ok(schema.includes('mirrored from supabase/delta21_gapwave.sql'));
  assert.ok(schema.includes('activate_seller_from_payment_request'));
});

check('delta21 anon caps/status/source + counter ceiling', () => {
  for (const needle of [
    'platform_leads_caps_check', 'leads_caps_check', 'bookings_caps_check',
    'guard_anon_platform_lead', 'guard_anon_lead', 'guard_anon_booking',
    "new.status := 'new'", "new.status := 'booked'",
    'agent_counter_hits', '_agent_counter_hit',
    "'chat_counter', 120", "'public_call', 60", "'public_chat', 120",
  ]) assert.ok(delta.includes(needle), needle);
});

check('delta21 receipt path/mime, promo bound + release', () => {
  for (const needle of [
    'allowed_mime_types', "'application/pdf'",
    "name ~ '^receipts/[A-Za-z0-9][A-Za-z0-9._-]{0,179}$'",
    "metadata ->> 'mimetype'",
    'length(btrim(coalesce(p_code',
    'guard_payment_request_promo_release',
    'used_count = greatest(used_count - 1, 0)',
  ]) assert.ok(delta.includes(needle), needle);
});

check('delta21 payment link hiding, evidence 1:1, domain unique', () => {
  for (const needle of [
    'expires_at', 'case when payable then b.pay_account_number end',
    'seller_is_live(l.seller_id)',
    'evidence_invoice_id', 'subscriptions_evidence_invoice_unique',
    'verified paid invoice',
    'seller_branding_custom_domain_unique',
    'guard_seller_domain_normalise',
  ]) assert.ok(delta.includes(needle), needle);
});

check('delta21 RLS live-seller reads + announcements seller/admin', () => {
  assert.ok(delta.includes(
    'using (client_id = public.my_client_id() and public.seller_is_live(seller_id))'));
  assert.ok(delta.includes('announcements_authenticated_read'));
  assert.ok(delta.includes('exists (select 1 from public.sellers s where s.user_id = auth.uid())'));
});

check('delta21 activation RPC is service-role only + idempotent', () => {
  assert.ok(delta.includes('activate_seller_from_payment_request'));
  assert.ok(delta.includes("auth.role(), '') <> 'service_role'"));
  assert.ok(delta.includes("'already_verified'"));
  assert.ok(delta.includes('to service_role'));
  assert.ok(delta.includes('owner_audit_log'));
});

// ---- Edge Functions ----
check('gemini-proxy fail-closed non-seller + lower caps', () => {
  const src = read('supabase/functions/gemini-proxy/index.ts');
  assert.ok(src.includes("code: 'not_a_seller'"));
  assert.ok(src.includes("kind: 'forbidden'"));
  assert.ok(src.includes('const MAX_KNOWLEDGE_CHARS = 8000;'));
  assert.ok(src.includes('const MAX_BRAIN_PROMPT_CHARS = 8000;'));
  assert.ok(src.includes('const MAX_BODY_BYTES = 32 * 1024;'));
  assert.ok(src.includes('not a\n//     distributed/durable limit') || src.includes('distributed/durable'));
});

check('stripe webhook livemode + activation + refund/dispute mark', () => {
  const src = read('supabase/functions/stripe-webhook/index.ts');
  for (const needle of [
    'expectedLivemode', 'livemode_mismatch', 'STRIPE_LIVEMODE',
    'rpc/activate_seller_from_payment_request', 'activation_failed',
    'charge.refunded', 'charge.dispute.created', 'charge.dispute.closed',
    'markRefundOrDispute', 'payment_request_verified_seller_activated',
  ]) assert.ok(src.includes(needle), needle);
});

check('create-checkout idempotency/rate/body cap/seller live', () => {
  const src = read('supabase/functions/create-checkout/index.ts');
  for (const needle of [
    "'Idempotency-Key': idempotencyKey", 'checkRate', 'rate_limited',
    'MAX_BODY_BYTES = 16 * 1024', 'payment_link_expired', 'seller_expired',
    'payment_intent_data[',
  ]) assert.ok(src.includes(needle), needle);
});

check('whatsapp exact match, no guess, channel, phone_number_id', () => {
  const src = read('supabase/functions/whatsapp-webhook/index.ts');
  assert.ok(src.includes('da.length >= 7 && da === db'));
  assert.ok(!src.includes('active.length === 1 ? active[0]'));
  assert.ok(src.includes('channel=in.(chat,both)'));
  assert.ok(src.includes('phoneNumberIdMatches'));
  assert.ok(src.includes('phone_number_id_match'));
});

check('telephony first-minute balance, max turns, seller key', () => {
  const src = read('supabase/functions/telephony-webhook/index.ts');
  for (const needle of [
    'MAX_CALL_TURNS = 20', 'firstMinuteCents', 'balanceCents < firstMinuteCents',
    'resolveSellerGeminiKey', 'channel=in.(voice,both)',
    'callerTurns >= turnCap', 'Math.min(MAX_CALL_TURNS, Math.max(1, affordableMinutes * 4))',
  ]) assert.ok(src.includes(needle), needle);
});

check('webhook-deliver rate/response cap/scrub/filter/test flag', () => {
  const src = read('supabase/functions/webhook-deliver/index.ts');
  for (const needle of [
    'checkSellerRate', 'MAX_RESPONSE_BYTES', 'reader.cancel()',
    'SECRET_KEY_SUBSTRINGS', 'scrubSecretValue', 'events=cs.{${event}}',
    'body.test === true', "'X-AW-Test': 'true'", 'test: isTest',
  ]) assert.ok(src.includes(needle), needle);
});

console.log(`\ngapwave-2026-12-16-security: ${passed} checks passed`);
