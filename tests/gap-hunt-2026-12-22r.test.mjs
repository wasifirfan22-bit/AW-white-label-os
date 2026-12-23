// Gap-hunt 2026-12-22r (angle B): SQL/schema deep audit — delta24/25
// (still awaiting live run) + schema.sql mirror, idempotency, grants.
// Confirmed gaps fixed in SQL only:
//  1. agents.widget_settings is jsonb with NO type check, so a scalar
//     written via the API made get_public_agent's `jsonb - 'extras'`
//     raise "cannot delete from scalar" (array returned a non-object
//     bundle) — the whole public widget/test-link bundle 500s instead
//     of degrading. Now object-guarded in delta24 + delta25 + schema.
//  2. business_name shipped uncapped in the public bundle while
//     offline_message is capped at 500 in the same function; a huge
//     clients.business_name (no length check anywhere) would ride
//     every visitor fetch. Now capped at 200 like a display name.
//  3. Order hazard was undocumented: delta25 supersedes delta24's
//     function, so re-running delta24 after delta25 would silently
//     drop offline_message. Both headers now say so.
// Audit passes locked in below: exact delta->schema mirrors (all
// deltas), monotonic delta order inside schema.sql, security-definer
// search_path pinning, anon grant surface, RLS on every table, no
// system_prompt/extras in the public bundle, client RPC names all
// defined in schema.
// Run: node --test tests/gap-hunt-2026-12-22r.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const schema = read('supabase/schema.sql');
const d24 = read('supabase/delta24_public_business_name.sql');
const d25 = read('supabase/delta25_public_offline_message.sql');
const deltaFiles = readdirSync(new URL('../supabase/', import.meta.url))
  .filter((f) => /^delta.*\.sql$/.test(f))
  .sort();

test('delta24/25 are mirrored verbatim in schema.sql (fresh install = live deltas)', () => {
  assert.ok(schema.includes(d24.trim()), 'delta24 not verbatim in schema.sql');
  assert.ok(schema.includes(d25.trim()), 'delta25 not verbatim in schema.sql');
  // delta25 section comes after delta24, so a fresh install ends on
  // the superset function.
  assert.ok(schema.indexOf(d24.trim()) < schema.indexOf(d25.trim()));
});

test('every delta file is mirrored in schema.sql, in delta order', () => {
  let last = -1;
  for (const f of deltaFiles) {
    const body = read(`supabase/${f}`).trim();
    let idx = schema.indexOf(body);
    if (idx < 0) {
      // delta10: only its header comment differs; every code line must
      // still appear verbatim.
      for (const line of body.split('\n')) {
        if (line.trim() && !line.trim().startsWith('--')) {
          assert.ok(schema.includes(line), `${f} code line missing from schema: ${line}`);
        }
      }
      const firstCode = body.split('\n').find((l) => l.trim() && !l.trim().startsWith('--'));
      idx = schema.indexOf(firstCode);
    }
    assert.ok(idx > last, `${f} out of order inside schema.sql`);
    last = idx;
  }
});

test('get_public_agent object-guards widget_settings before deleting extras', () => {
  for (const [name, sql] of [['delta24', d24], ['delta25', d25]]) {
    assert.match(sql, /when jsonb_typeof\(v_agent\.widget_settings\) = 'object'\s*\n\s*then v_agent\.widget_settings - 'extras'/, name);
    assert.doesNotMatch(sql, /coalesce\(v_agent\.widget_settings, '\{\}'::jsonb\) - 'extras'/, name);
  }
});

test('public bundle caps seller-written display text (business 200, offline 500)', () => {
  assert.match(d24, /'business_name', nullif\(left\(btrim\(coalesce\(v_business_name, ''\)\), 200\), ''\)/);
  assert.match(d25, /'business_name', nullif\(left\(btrim\(coalesce\(v_business_name, ''\)\), 200\), ''\)/);
  assert.match(d25, /left\(btrim\(coalesce\(v_agent\.widget_settings -> 'bot' ->> 'offlineMessage', ''\)\), 500\)/);
});

test('delta24/25 headers document the supersede order hazard', () => {
  assert.match(d24, /never re-run delta24 after delta25/);
  assert.match(d25, /never re-run delta24 after this file/);
});

test('delta24/25 stay narrow: no system_prompt, keys or payment fields; live checks intact', () => {
  for (const sql of [d24, d25]) {
    assert.doesNotMatch(sql, /system_prompt|has_llm_key|has_voice_key|pay_jazzcash|pay_easypaisa|bank_iban/);
    assert.match(sql, /security definer set search_path = public/);
    assert.match(sql, /revoke execute on function public\.get_public_agent\(uuid\) from public;/);
    assert.match(sql, /grant execute on function public\.get_public_agent\(uuid\) to anon, authenticated;/);
    assert.match(sql, /public\.seller_is_live\(v_agent\.seller_id\)/);
    // Idempotent shape only: create or replace + grants, no DDL that
    // would fail a re-run.
    assert.doesNotMatch(sql, /create table|create policy|add column|add constraint|create trigger/i);
  }
  // delta25 paused path: offline text only for a live seller, and the
  // suspended/expired path returns no seller-written text at all.
  assert.match(d25, /if not public\.seller_is_live\(v_agent\.seller_id\) then\s*\n\s*return jsonb_build_object\('paused', true, 'seller_id', v_agent\.seller_id\);/);
});

test('every security-definer function in schema pins search_path', () => {
  const headers = [...schema.matchAll(/create or replace function public\.(\w+)\([\s\S]*?(?=\bas \$)/g)];
  assert.ok(headers.length >= 50, `expected many functions, saw ${headers.length}`);
  for (const m of headers) {
    if (/security definer/i.test(m[0])) {
      assert.match(m[0], /set search_path = public/i, `${m[1]} security definer without pinned search_path`);
    }
  }
});

test('every table in schema has RLS enabled', () => {
  const tables = [...schema.matchAll(/create table if not exists public\.(\w+)/g)].map((m) => m[1]);
  const rls = new Set([...schema.matchAll(/alter table public\.(\w+) enable row level security/g)].map((m) => m[1]));
  assert.ok(tables.length >= 40);
  for (const t of new Set(tables)) assert.ok(rls.has(t), `table ${t} without RLS`);
});

test('anon table grants are revoked back for agent/knowledge/settings enumeration', () => {
  // delta20 closed anon enumeration; schema final state must keep the
  // revokes AFTER the early grants.
  for (const t of ['agents', 'agent_knowledge', 'knowledge_sources', 'platform_settings']) {
    const grant = schema.lastIndexOf(`grant select on public.${t} to anon;`);
    const revoke = schema.lastIndexOf(`revoke select on public.${t} from anon;`);
    assert.ok(revoke > grant, `${t}: anon select not revoked in final schema state`);
  }
});

test('idempotency patterns hold across all delta files', () => {
  for (const f of deltaFiles) {
    const sql = read(`supabase/${f}`);
    assert.doesNotMatch(sql, /^create table (?!if not exists)/m, f);
    assert.doesNotMatch(sql, /^create (unique )?index (?!if not exists)/m, f);
    assert.doesNotMatch(sql, /^create function/m, f);
    for (const m of sql.matchAll(/^create policy\s+"?([\w ]+?)"?\s+on/gim)) {
      const name = m[1].trim().toLowerCase();
      const before = sql.slice(0, m.index).toLowerCase();
      assert.ok(
        before.includes(`drop policy if exists "${name}"`) || before.includes(`drop policy if exists ${name}`),
        `${f}: create policy ${name} without preceding drop if exists`,
      );
    }
    for (const m of sql.matchAll(/create trigger\s+(\w+)\s+(?:before|after|instead)/gi)) {
      const before = sql.slice(0, m.index).toLowerCase();
      assert.ok(before.includes(`drop trigger if exists ${m[1].toLowerCase()}`), `${f}: trigger ${m[1]} without drop if exists`);
    }
  }
});

test('every RPC the client/edge code calls is defined in schema.sql', () => {
  const defined = new Set([...schema.matchAll(/create or replace function public\.(\w+)/g)].map((m) => m[1]));
  const srcFiles = [];
  const walk = (rel) => {
    for (const e of readdirSync(new URL(`../${rel}`, import.meta.url), { withFileTypes: true })) {
      if (e.isDirectory()) walk(`${rel}/${e.name}`);
      else if (/\.(ts|tsx)$/.test(e.name)) srcFiles.push(`${rel}/${e.name}`);
    }
  };
  walk('src');
  walk('supabase/functions');
  const called = new Set();
  for (const f of srcFiles) {
    const src = read(f);
    for (const m of src.matchAll(/rpc\(['"](\w+)['"]/g)) called.add(m[1]);
    for (const m of src.matchAll(/\/rpc\/(\w+)/g)) called.add(m[1]);
  }
  assert.ok(called.size >= 20, `expected RPC calls, saw ${called.size}`);
  for (const name of called) assert.ok(defined.has(name), `RPC ${name} called but not defined in schema.sql`);
  // The two fields delta24/25 add are exactly what the client reads.
  const realData = read('src/lib/realData.ts');
  assert.match(realData, /bundle\.business_name/);
  assert.match(realData, /bundle\.offline_message/);
});
