// Gap-hunt 2026-12-22f (server edge functions other than
// gemini-proxy): WhatsApp ignored the seller's own Gemini key and
// forced English replies; telephony replies did not mirror the
// caller's language, SMS claimed a wallet refund it never checked,
// and a failed call charge was acked (free call, no retry); Stripe
// webhook acked DB read failures as not-found (paid top-up/link
// lost, no retry), left credited top-ups 'pending', and acked
// failed refund side effects; create-checkout reused completed /
// wrong-amount sessions; Safepay checkout had no live-seller gate,
// silently fell back to sandbox on a typo'd environment, trusted
// the Origin header as the post-payment redirect, and minted
// trackers without a rate limit; Safepay webhook acked DB failures
// as link-not-found and retried non-UUID order ids forever;
// webhook-deliver had no body cap and unbounded scrub recursion.
// Run: node tests/gap-hunt-2026-12-22f.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const wa = read('../supabase/functions/whatsapp-webhook/index.ts');
const tel = read('../supabase/functions/telephony-webhook/index.ts');
const stripe = read('../supabase/functions/stripe-webhook/index.ts');
const checkout = read('../supabase/functions/create-checkout/index.ts');
const spCreate = read('../supabase/functions/safepay-create-checkout/index.ts');
const spHook = read('../supabase/functions/safepay-webhook/index.ts');
const deliver = read('../supabase/functions/webhook-deliver/index.ts');

check('whatsapp honours the seller key, never silently platform', () => {
  assert.ok(wa.includes('resolveSellerGeminiKey(db, sellerId)'));
  assert.ok(wa.includes("sellerKey.kind === 'failed'"));
  assert.ok(wa.includes('branding.seller_id,'));
});

check('whatsapp + telephony mirror customer language, no forced English', () => {
  assert.ok(!wa.includes('professional English'));
  assert.ok(wa.includes('Roman Urdu stays Roman Urdu'));
  assert.ok(tel.includes('same language the caller used'));
  // price grounding stays on both reply paths
  assert.ok(wa.includes('Never invent prices'));
  assert.ok(tel.includes('Never invent prices'));
});

check('whatsapp dedupe failure retries, recorded count is honest', () => {
  assert.ok(wa.includes('dedupe lookup failed'));
  assert.ok(wa.includes('if (eventWrite.ok) recorded++;'));
  assert.ok(!wa.includes('        recorded++;'));
});

check('telephony SMS refund claim matches the refund result', () => {
  assert.ok(tel.includes('const refunded = await refundDebit();'));
  assert.ok(tel.includes('refund could not be completed'));
});

check('telephony failed call charge is retried, not acked free', () => {
  assert.ok(tel.includes("code: 'billing_failed' }, 503"));
});

check('stripe DB failures retry instead of acking not-found', () => {
  assert.ok(stripe.includes("handled = 'topup_lookup_failed'"));
  assert.ok(stripe.includes("handled = 'payment_link_lookup_failed'"));
  assert.ok(stripe.includes("handled = markRes.ok ? 'wallet_topup_credited' : 'topup_mark_failed'"));
  assert.ok(stripe.includes("if (handled.endsWith('_failed'))"));
});

check('stripe refund side-effect failure retries and re-runs', () => {
  assert.ok(stripe.includes("'db_error'"));
  assert.ok(stripe.includes('_side_effect_failed'));
  assert.ok(stripe.includes('status=eq.${to}'));
  assert.ok(stripe.includes("code === 'PGRST204'"));
});

check('create-checkout reuses only open, unpaid, exact-amount sessions', () => {
  assert.ok(checkout.includes("live.status !== 'open'"));
  assert.ok(checkout.includes('live.amount_total !== amountCents'));
  assert.ok(checkout.includes('-after-${staleSessionId}'));
  assert.ok(checkout.includes('`aw-checkout-${targetId}-${amountCents}`'));
});

check('safepay checkout: live seller, honest env/intent, safe origin, rate limit', () => {
  assert.ok(spCreate.includes('sellerLive'));
  assert.ok(spCreate.includes("['CYBERSOURCE', 'MPGS'].includes(intent)"));
  assert.ok(spCreate.includes("['sandbox', 'production'].includes(environmentRaw)"));
  assert.ok(spCreate.includes('parsed.origin'));
  assert.ok(spCreate.includes('checkRate(`link:${link.id}`, 5)'));
  assert.ok(spCreate.includes("code: 'db_error' }, 502"));
});

check('safepay webhook: DB failure retries, non-UUID acked once', () => {
  assert.ok(spHook.includes('ignored_invalid_link_id'));
  const dbFail = spHook.indexOf('DB read failure is not');
  const notFound = spHook.indexOf('ignored_link_not_found');
  assert.ok(dbFail > -1 && notFound > dbFail);
});

check('webhook-deliver body cap + scrub depth cap', () => {
  assert.ok(deliver.includes('64 * 1024'));
  assert.ok(deliver.includes('depth > 20'));
});

console.log(`\n${passed} checks passed`);
