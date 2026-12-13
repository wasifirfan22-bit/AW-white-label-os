// Wave 4 cross-tenant SQL guards (delta16b): static checks over the
// delta, the delta15 precedent it extends, and the app insert sites
// whose NULLs must stay legal. SQL is NOT run live by this test.
// Run: node tests/overnight-wave4-xtenant.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const sql = read('supabase/delta16b_cross_tenant.sql');
const delta15 = read('supabase/delta15_checkout.sql');
const schema = read('supabase/schema.sql');
const data = read('src/lib/data.ts');
const real = read('src/lib/realData.ts');
// Executable SQL only (comments may legitimately mention e.g. DELETE).
const code = sql.split('\n').filter((l) => !l.trimStart().startsWith('--')).join('\n');

const TABLES = [
  'calls', 'chats', 'payment_links', 'invoices', 'support_messages',
  'usage_events', 'phone_numbers', 'phone_setup_requests',
  'prospects', 'knowledge_sources', 'agent_knowledge',
];

check('header: run after delta15, parent renumbers/mirrors, schema.sql untouched here', () => {
  assert.ok(sql.includes('Run AFTER delta15'));
  assert.ok(sql.includes('mirror into schema.sql'));
  assert.ok(sql.includes('does not edit schema.sql'));
});

check('delta15 precedent exists and is not redefined by delta16b', () => {
  assert.ok(delta15.includes('create or replace function public.guard_client_ownership()'));
  assert.ok(!code.includes('function public.guard_client_ownership'));
  assert.ok(code.includes('create or replace function public.guard_tenant_consistency()'));
});

check('trigger coverage: every remaining tenant table is in the attach list', () => {
  for (const t of TABLES) assert.ok(code.includes(`'${t}'`), t);
  assert.ok(code.includes('before insert or update'));
  assert.ok(code.includes('for each row execute function public.guard_tenant_consistency()'));
});

check('idempotent: create-or-replace, drop-if-exists, index-if-not-exists, missing-table skip', () => {
  assert.ok(code.includes('drop trigger if exists %I'));
  assert.ok(code.includes('create unique index if not exists promo_codes_upper_code_unique'));
  assert.ok(code.includes("to_regclass('public.' || t) is null"));
  assert.ok(code.includes('raise notice'));
});

check('no destructive statements and no rewrites of existing rows', () => {
  assert.ok(!/\bdelete\s+from\b/i.test(code));
  assert.ok(!/\bupdate\s+public\./i.test(code));
  assert.ok(!/\bdrop\s+table\b/i.test(code));
  assert.ok(!/\btruncate\b/i.test(code));
  assert.ok(!/\balter\s+table\b/i.test(code));
});

check('client guard is null-aware but rejects client-without-matching-seller', () => {
  assert.ok(code.includes('v_client is not null and not exists'));
  assert.ok(code.includes('c.id = v_client and c.seller_id = v_seller'));
});

check('agent guard covers agent_id + prospects.test_agent_id, seller and client match', () => {
  assert.ok(code.includes("nullif(j ->> 'agent_id', '')"));
  assert.ok(code.includes("nullif(j ->> 'test_agent_id', '')"));
  assert.ok(code.includes('a.seller_id = v_seller'));
  assert.ok(code.includes('(v_client is null or a.client_id = v_client)'));
});

check('invoice link_id guard: same seller, same client when both name one', () => {
  assert.ok(code.includes("nullif(j ->> 'link_id', '')"));
  assert.ok(code.includes('l.seller_id = v_seller'));
  assert.ok(code.includes('l.client_id = v_client'));
});

check('no admin/service bypass — delta15 invariant convention, documented', () => {
  assert.ok(!code.includes('current_user'));
  assert.ok(!code.includes('is_platform_admin'));
  assert.ok(sql.includes('platform admin and service role included'));
  assert.ok(sql.includes('fix seller_id/client_id/agent_id together'));
});

check('RPC compatibility documented: insert_public_call, confirm_payment_link, chat RPC', () => {
  for (const rpc of ['insert_public_call', 'confirm_payment_link']) {
    assert.ok(sql.includes(rpc), rpc);
    assert.ok(schema.includes(`function public.${rpc}`), `${rpc} exists in schema`);
  }
  assert.ok(sql.includes('derives seller/client from the agent'));
  assert.ok(sql.includes('defence in depth'));
});

check('skipped tables are listed with reasons', () => {
  for (const t of ['subscriptions', 'webhooks', 'referrals', 'webhook_events', 'clients']) {
    assert.ok(sql.includes(t), t);
  }
  assert.ok(sql.includes('Deliberately skipped, with reason'));
});

check('app NULLs the guard must keep legal are really written that way', () => {
  assert.ok(data.includes('client_id: link.clientId || null')); // payment_links
  assert.ok(data.includes('client_id: record.clientId || null')); // invoices
  assert.ok(data.includes('test_agent_id: prospect.testAgentId || null')); // prospects
  assert.ok(data.includes('client_id: setup.clientId || null')); // phone_setup_requests
  assert.ok(data.includes('agent_id: setup.agentId || null'));
});

check('app consistent writes the guard must pass are really written that way', () => {
  // createCallRow: own seller + the agent's client + agent.
  assert.ok(data.includes('client_id: call.clientId'));
  assert.ok(data.includes('agent_id: agentId'));
  // Client support insert carries the client row's own seller.
  assert.ok(real.includes('seller_id: clientRow.seller_id'));
  assert.ok(real.includes('client_id: clientRow.id'));
  // Phone setup derives client from the selected agent (Dashboard).
  const dash = read('src/views/Dashboard.tsx');
  assert.ok(dash.includes('clientId: selectedAgent.clientId'));
});

check('validate_promo: uniform null, bounded input, exact match, same shape/grants', () => {
  const fn = code.slice(code.indexOf('create or replace function public.validate_promo'));
  assert.ok(fn.includes('returns int'));
  assert.ok(fn.includes('active = true'));
  assert.ok(fn.includes("length(trim(coalesce(p_code, ''))) between 1 and 128"));
  assert.ok(fn.includes('upper(code) = upper(trim(p_code))'));
  assert.ok(!/like|ilike/i.test(fn.split('$$;')[0]));
  assert.ok(code.includes('grant execute on function public.validate_promo(text) to anon, authenticated'));
  // App contract unchanged: number percent or null.
  assert.ok(real.includes("typeof data === 'number' ? data : null"));
});

check('promo honesty: no fake rate limiter, no pg_sleep, no lockout table', () => {
  assert.ok(!code.includes('pg_sleep'));
  assert.ok(!/create table/i.test(code));
  assert.ok(sql.includes('lock out the'));
  assert.ok(sql.includes('Edge Function / gateway'));
  assert.ok(sql.includes('minimum-length rule was also NOT'));
});

check('case-variant promo duplicates forbidden with guarded index', () => {
  assert.ok(code.includes('on public.promo_codes (upper(code))'));
  assert.ok(code.includes('exception when unique_violation'));
});

console.log(`\n${passed} checks passed`);
