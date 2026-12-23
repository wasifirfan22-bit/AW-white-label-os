// DELTA #14 SQL hardening (2026-12-12): expiry enforcement at the
// database + self-promote column guards. Static checks over the delta,
// its schema.sql mirror, and the app writes that must keep working.
// Run: node tests/hardening-sql.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const delta = read('supabase/delta14_hardening.sql');
const schema = read('supabase/schema.sql');
const data = read('src/lib/data.ts');
const real = read('src/lib/realData.ts');

// ---------- 1) seller_is_live + expiry enforcement ----------
check('seller_is_live = active + not expired, NULL expiry stays live', () => {
  assert.ok(delta.includes('create or replace function public.seller_is_live(p_seller_id uuid)'));
  assert.ok(delta.includes("status = 'active'"));
  assert.ok(delta.includes('(expires_at is null or expires_at > now())'));
  // Boolean only, usable by anon policies without a sellers grant.
  assert.ok(delta.includes('grant execute on function public.seller_is_live(uuid) to anon, authenticated'));
});

check('my_seller_id gates on seller_is_live (all seller RLS follows)', () => {
  const fn = delta.slice(delta.indexOf('create or replace function public.my_seller_id()'));
  assert.ok(fn.slice(0, 400).includes('public.seller_is_live(id)'));
  // Own-row read stays ungated so the expiry screen can render.
  assert.ok(!delta.includes('create policy sellers_self'));
});

check('seller_pause_status redefined on the same helper', () => {
  assert.ok(delta.includes('select not public.seller_is_live(p_seller_id)'));
});

check('public test-link reads require a live seller', () => {
  for (const p of ['agents_public_test', 'knowledge_public_test', 'sources_public_test']) {
    const i = delta.indexOf(`create policy ${p}`);
    assert.ok(i >= 0, p);
    assert.ok(delta.slice(i, i + 400).includes('public.seller_is_live(seller_id)'), p);
  }
});

check('public lead/booking inserts require a live seller', () => {
  for (const p of ['leads_public_insert', 'bookings_public_insert']) {
    const i = delta.indexOf(`create policy ${p}`);
    assert.ok(i >= 0, p);
    assert.ok(delta.slice(i, i + 500).includes('public.seller_is_live(a.seller_id)'), p);
  }
});

check('public RPCs require a live seller (call insert, chat counter, signup)', () => {
  for (const f of ['insert_public_call', 'increment_agent_chats', 'register_client']) {
    const i = delta.indexOf(`create or replace function public.${f}`);
    assert.ok(i >= 0, f);
    assert.ok(delta.slice(i, i + 2500).includes('seller_is_live'), f);
  }
  // register_client keeps DELTA #13 website storage + pending status.
  const reg = delta.slice(delta.indexOf('create or replace function public.register_client'));
  assert.ok(reg.includes('website'));
  assert.ok(reg.includes("'pending'"));
  assert.ok(reg.includes("'This seller is not accepting signups right now.'"));
});

check('client-portal reads pause with the seller, identity read ungated', () => {
  for (const p of [
    'agents_client_read', 'knowledge_client_read', 'sources_client_read',
    'calls_client_read', 'chats_client_read', 'leads_client_read',
    'subs_client_read', 'invoices_client_read', 'usage_client_read',
    'support_client_select', 'support_client_insert', 'payment_links_client_read',
  ]) {
    const i = delta.indexOf(`create policy ${p}`);
    assert.ok(i >= 0, p);
    assert.ok(delta.slice(i, i + 450).includes('public.seller_is_live(seller_id)'), p);
  }
  assert.ok(!delta.includes('create policy clients_self_read'));
});

// ---------- 2) self-promote guards ----------
check('every guard bypasses service role / definer RPCs, then admin', () => {
  const bypass = "if current_user not in ('anon', 'authenticated') then";
  assert.equal(delta.split(bypass).length - 1, 4);
  assert.equal(delta.split('if public.is_platform_admin() then').length - 1, 4);
  // Bypass order matters: anon RPC callers must not evaluate
  // is_platform_admin() (execute revoked from anon).
  for (const g of ['guard_seller_branding_status', 'guard_agent_counters',
                   'guard_referral_promotion', 'guard_subscription_platform']) {
    const body = delta.slice(delta.indexOf(`function public.${g}`));
    assert.ok(body.indexOf(bypass) < body.indexOf('is_platform_admin'), g);
  }
});

check('branding guard: verified/connected coerced, change resets, preserve ok', () => {
  assert.ok(delta.includes('create trigger seller_branding_status_guard'));
  assert.ok(delta.includes("new.domain_status := 'pending'"));
  assert.ok(delta.includes('new.custom_domain is distinct from old.custom_domain'));
  assert.ok(delta.includes('new.whatsapp_number is distinct from old.whatsapp_number'));
  // Upsert conflict path must not un-verify on every saveBranding save.
  assert.ok(delta.includes('exists (select 1 from public.seller_branding where seller_id = new.seller_id)'));
  // Legit app write this must not break: upsert re-sends loaded statuses.
  assert.ok(data.includes("domain_status: brand.customDomain?.trim() ? (brand.domainStatus ?? 'pending') : 'pending'"));
  assert.ok(data.includes("whatsapp_status: brand.whatsappNumber?.trim() ? (brand.whatsappStatus ?? 'pending') : 'not_connected'"));
});

check('agents guard: counters 0 on insert, direct update raises, RPCs remain', () => {
  assert.ok(delta.includes('create trigger agents_counter_guard'));
  assert.ok(delta.includes('new.calls_count := 0'));
  assert.ok(delta.includes('new.chats_count := 0'));
  assert.ok(delta.includes('agent counters are updated by the platform, not directly'));
  // Legit writes: create sends counters (coerced), update sends none,
  // counting goes through the SECURITY DEFINER RPCs.
  assert.ok(data.includes('calls_count: agent.callsCount ?? 0'));
  assert.ok(!data.slice(data.indexOf('function agentEditableFields'),
    data.indexOf('export async function listAgents')).includes('calls_count'));
  assert.ok(real.includes("supabase.rpc('increment_agent_calls'"));
  assert.ok(real.includes("supabase.rpc('increment_agent_chats'"));
});

check('referrals guard: insert coerced signed_up/0, update of money fields raises', () => {
  assert.ok(delta.includes('create trigger referrals_promotion_guard'));
  assert.ok(delta.includes("new.status := 'signed_up'"));
  assert.ok(delta.includes('new.commission_pkr := 0'));
  assert.ok(delta.includes('new.referred_seller_id := null'));
  assert.ok(delta.includes('referral status and commission are set by the platform owner'));
  // Legit write: owner verify-payment insert is admin; DELTA #20 sets
  // the referral paid with the owner-rate commission at verify time.
  assert.ok(real.includes("status: 'paid'"));
  assert.ok(real.includes('commission_pkr: commission'));
});

check('subscriptions guard: seller_platform owner-only incl. delete', () => {
  assert.ok(delta.includes('create trigger subscriptions_platform_guard'));
  assert.ok(delta.includes('before insert or update or delete on public.subscriptions'));
  assert.ok(delta.includes("old.kind = 'seller_platform'"));
  assert.ok(delta.includes("new.kind = 'seller_platform'"));
  assert.ok(delta.includes('subscription client does not belong to this seller'));
  // Wave 4: verified payments now write subscription rows (insert only,
  // deduped in realData) — seller_platform via owner verify (admin passes
  // the guard), client_agent via seller verify (own client passes).
  // Updates/deletes from the app remain forbidden.
  assert.ok(!/from\('subscriptions'\)\s*\.(update|upsert|delete)/.test(data + real));
  assert.ok(real.includes("from('subscriptions').insert("));
});

// ---------- 3) idempotency + mirror ----------
check('delta is idempotent-shaped (drop-if-exists before every create)', () => {
  for (const m of delta.matchAll(/create policy (\w+) on public\.(\w+)/g)) {
    assert.ok(delta.includes(`drop policy if exists ${m[1]} on public.${m[2]};`), m[1]);
  }
  for (const m of delta.matchAll(/create trigger (\w+) on public\.(\w+)/g)) {
    assert.ok(delta.includes(`drop trigger if exists ${m[1]} on public.${m[2]};`), m[1]);
  }
  assert.ok(!/\bdelete from\b|\bdrop table\b|\btruncate\b/i.test(delta));
});

check('schema.sql mirrors delta14 verbatim, delta15-22 mirrored, delta25 at the end', () => {
  assert.ok(schema.includes('DELTA #14 (hardening 2026-12-12)'));
  assert.ok(schema.includes(delta.trimEnd()));
  const delta15 = read('supabase/delta15_checkout.sql');
  assert.ok(schema.includes(delta15.trimEnd()));
  const delta16 = read('supabase/delta16_chats.sql');
  assert.ok(schema.includes(delta16.trimEnd()));
  const delta16b = read('supabase/delta16b_cross_tenant.sql');
  assert.ok(schema.includes(delta16b.trimEnd()));
  for (const f of ['supabase/delta17_bookings.sql', 'supabase/delta17b_seller_brand.sql']) {
    assert.ok(schema.includes(read(f).trimEnd()), f);
  }
  const delta17c = read('supabase/delta17c_domain.sql');
  assert.ok(schema.includes(delta17c.trimEnd()));
  const delta18 = read('supabase/delta18_announcements.sql');
  assert.ok(schema.includes(delta18.trimEnd()));
  const delta19 = read('supabase/delta19_phone_billing.sql');
  assert.ok(schema.includes(delta19.trimEnd()));
  const delta20 = read('supabase/delta20_security.sql');
  assert.ok(schema.includes(delta20.trimEnd()));
  const delta21 = read('supabase/delta21_gapwave.sql');
  assert.ok(schema.includes(delta21.trimEnd()));
  const delta22 = read('supabase/delta22_bugs_audit.sql');
  assert.ok(schema.includes(delta22.trimEnd()));
  const delta24 = read('supabase/delta24_public_business_name.sql');
  assert.ok(schema.includes(delta24.trimEnd()));
  const delta25 = read('supabase/delta25_public_offline_message.sql');
  assert.ok(schema.trimEnd().endsWith(delta25.trimEnd())); // delta25 is now last
});

check('no reference name in the delta', () => {
  assert.ok(!/afaq/i.test(delta));
});

console.log(`\n${passed}/${passed} PASS`);
