// Security wave (DELTA #20 + edge functions), 2026-12-13.
// Run: node tests/security-wave-2026-12-13.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import {
  formatKnowledgeItems,
  knowledgeForChannel,
  parseKnowledgeItems,
} from '../src/lib/knowledge.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const delta = read('supabase/delta20_security.sql');
const schema = read('supabase/schema.sql');
const createCheckout = read('supabase/functions/create-checkout/index.ts');
const stripeWebhook = read('supabase/functions/stripe-webhook/index.ts');
const whatsapp = read('supabase/functions/whatsapp-webhook/index.ts');
const geminiProxy = read('supabase/functions/gemini-proxy/index.ts');
const realData = read('src/lib/realData.ts');

// ---------- knowledge channel helpers ----------
check('knowledge channel tags parse/format/filter', () => {
  const items = parseKnowledgeItems('[voice] Q: Hours? A: 9-5\n[chat] Q: Link? A: example.com\nQ: Price? A: $10\nplain fact');
  assert.equal(items.length, 4);
  assert.equal(items[0].channel, 'voice');
  assert.equal(items[1].channel, 'chat');
  assert.equal(items[2].channel, 'both');
  assert.equal(formatKnowledgeItems(items).split('\n')[0], '[voice] Q: Hours? A: 9-5');
  const voice = knowledgeForChannel('[voice] Q: Hours? A: 9-5\n[chat] Q: Link? A: x\nQ: Price? A: $10', 'voice');
  assert.ok(voice.includes('Hours') && voice.includes('Price') && !voice.includes('Link'));
  assert.ok(!voice.includes('[voice]'));
  const chat = knowledgeForChannel('[voice] Q: Hours? A: 9-5\n[chat] Q: Link? A: x', 'chat');
  assert.ok(chat.includes('Link') && !chat.includes('Hours'));
});

// ---------- create-checkout: server-derived ----------
check('create-checkout non-topup derives amount/metadata from DB row', () => {
  assert.ok(createCheckout.includes("payment_links?token=eq."));
  assert.ok(createCheckout.includes("payment_requests?id=eq."));
  assert.ok(createCheckout.includes("row.status !== wantStatus"));
  assert.ok(createCheckout.includes("Amount does not match the payment record."));
  assert.ok(createCheckout.includes('derived.metadata'));
  assert.ok(!createCheckout.includes('METADATA_KEYS'));
  // caller label/metadata seller_id never echoed
  assert.ok(!createCheckout.includes('body.label'));
});

// ---------- stripe-webhook verification ----------
check('stripe-webhook requires paid + USD + DB amount', () => {
  assert.ok(stripeWebhook.includes("session.payment_status !== 'paid'"));
  assert.ok(stripeWebhook.includes("!== 'usd'"));
  assert.ok(stripeWebhook.includes('ignored_currency_mismatch'));
  assert.ok(stripeWebhook.includes("session.amount_total !== Math.round(Number(row.amount_pkr)) * 100"));
  assert.ok(stripeWebhook.includes('payment link amount mismatch'));
  assert.ok(stripeWebhook.includes('ignored_payment_request_pkr_bank_only'));
});

// ---------- whatsapp fail-closed + routing ----------
check('whatsapp webhook fail-closed without app secret', () => {
  assert.ok(whatsapp.includes("if (!appSecret) return notConfigured('WhatsApp signature verification (WHATSAPP_APP_SECRET)')"));
  assert.ok(!whatsapp.includes('Optional but recommended'));
});
check('whatsapp routing needs connected + live seller', () => {
  assert.ok(whatsapp.includes('whatsapp_status=eq.connected'));
  assert.ok(whatsapp.includes("seller.status !== 'active'"));
  assert.ok(whatsapp.includes('seller.expires_at'));
});

// ---------- gemini seller key + expiry ----------
check('gemini-proxy never silently retries platform key', () => {
  assert.ok(!geminiProxy.includes('retrying with platform key'));
  assert.ok(geminiProxy.includes("code: 'seller_key_failed'"));
  assert.ok(geminiProxy.includes("kind: 'failed'"));
  assert.ok(geminiProxy.includes("code: 'seller_expired'"));
});
check('edge functions enforce seller expiry', () => {
  for (const fn of ['seller-keys', 'domain-verify', 'webhook-deliver', 'telephony-webhook']) {
    const src = read(`supabase/functions/${fn}/index.ts`);
    assert.ok(src.includes('expires_at'), fn);
    assert.ok(src.includes('seller_expired') || src.includes('temporarily unavailable'), fn);
  }
});

// ---------- delta20 SQL ----------
check('delta20 register_client JWT email match, anon revoked', () => {
  assert.ok(delta.includes("auth.jwt() ->> 'email'"));
  assert.ok(delta.includes('The contact email must match the email you signed in with.'));
  assert.ok(delta.includes('from public, anon;\ngrant execute on function public.register_client'));
});
check('delta20 claim single-row + unique partial indexes', () => {
  assert.ok(delta.includes('sellers_claimable_email_unique'));
  assert.ok(delta.includes('clients_claimable_email_unique'));
  assert.ok((delta.match(/order by created_at asc limit 1/g) || []).length >= 4);
});
check('delta20 get_public_agent narrow, anon table reads dropped', () => {
  assert.ok(delta.includes('create or replace function public.get_public_agent'));
  assert.ok(delta.includes("- 'extras'"));
  const fnBody = delta.slice(delta.indexOf('get_public_agent'), delta.indexOf('drop policy if exists agents_public_test'));
  assert.ok(!fnBody.includes("'system_prompt', v_agent"), 'system_prompt value never returned');
  assert.ok(delta.includes('drop policy if exists agents_public_test'));
  assert.ok(delta.includes('revoke select on public.agents from anon'));
  assert.ok(delta.includes('revoke select on public.agent_knowledge from anon'));
  assert.ok(delta.includes('revoke select on public.knowledge_sources from anon'));
});
check('delta20 platform_settings narrow RPCs, anon table read dropped', () => {
  assert.ok(delta.includes('get_public_platform_settings'));
  assert.ok(delta.includes('get_checkout_payment_details'));
  const pub = delta.slice(delta.indexOf('get_public_platform_settings'), delta.indexOf('get_checkout_payment_details'));
  assert.ok(!pub.includes('iban'), 'public settings carry no bank details');
  assert.ok(delta.includes('revoke select on public.platform_settings from anon'));
  assert.ok(delta.includes('settings_admin_read'));
});
check('delta20 money-table guards present', () => {
  for (const t of [
    'invoices_money_guard', 'usage_events_write_guard', 'phone_numbers_money_guard',
    'payment_links_money_guard', 'subscriptions_money_guard', 'clients_identity_guard',
    'agents_key_flags_guard',
  ]) assert.ok(delta.includes(t), t);
  assert.ok(delta.includes('a client subscription needs a paid monthly payment link as evidence'));
  assert.ok(delta.includes('seller_secrets s'));
});
check('delta20 promo expiry/max-use + 100% no receipt + fee default', () => {
  assert.ok(delta.includes('expires_at is null or expires_at > now()'));
  assert.ok(delta.includes('used_count = used_count + 1'));
  assert.ok(delta.includes('max_uses is null or used_count < max_uses'));
  assert.ok(delta.includes('new.amount_pkr > 0'));
  assert.ok(read('supabase/delta23_pkr_safepay_wallet.sql').includes('alter column yearly_fee_pkr set default 69900'));
  assert.ok(schema.includes('yearly_fee_pkr int not null default 69900'));
});
check('delta20 mirrored into schema.sql', () => {
  assert.ok(schema.includes('mirrored from supabase/delta20_security.sql'));
  assert.ok(schema.includes('get_public_agent'));
  assert.ok(schema.includes('invoices_money_guard'));
});

// ---------- client loaders ----------
check('client loaders use narrow RPCs with pre-delta fallback', () => {
  assert.ok(realData.includes("rpc('get_public_agent'"));
  assert.ok(realData.includes("rpc('get_public_platform_settings')"));
  assert.ok(realData.includes("rpc('get_checkout_payment_details')"));
  assert.ok(realData.includes('loadOwnerPlatformSettings'));
  assert.ok(realData.includes('A seller with ${cleanEmail} already exists'));
  assert.ok(realData.includes('no settings row was updated'));
});
check('stale dist bundles removed + gitignored', () => {
  assert.ok(!existsSync(new URL('../dist-real', import.meta.url)));
  assert.ok(read('.gitignore').includes('dist-real/'));
});

console.log(`\n${passed} checks passed`);
