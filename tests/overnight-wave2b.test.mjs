// Overnight wave-2b fixes (2026-12-12): real-mode chats counter,
// agent extras persistence, client website column.
// Run: node tests/overnight-wave2b.test.mjs
//
// Source checks over the wave-2b owned files only:
//   src/App.tsx, src/lib/data.ts, src/lib/realData.ts,
//   supabase/delta13_overnight.sql
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const app = read('src/App.tsx');
const data = read('src/lib/data.ts');
const real = read('src/lib/realData.ts');
const delta = read('supabase/delta13_overnight.sql');
const owned = { 'src/App.tsx': app, 'src/lib/data.ts': data, 'src/lib/realData.ts': real, 'supabase/delta13_overnight.sql': delta };

const EXTRAS_FIELDS = ['website', 'transferPhone', 'smsActions', 'smsEnabled', 'transferActions', 'integrationRequest'];

// ---------- 1) delta13: chats RPC ----------
check('delta13 header: SQL editor, idempotent, safe re-run', () => {
  assert.match(delta, /SQL Editor/);
  assert.match(delta, /IDEMPOTENT: safe to re-run/);
});

check('delta13 defines increment_agent_chats as security definer, active agents only', () => {
  assert.match(delta, /create or replace function public\.increment_agent_chats\(p_agent_id uuid\)/);
  assert.match(delta, /security definer set search_path = public/);
  assert.match(delta, /set chats_count = chats_count \+ 1/);
  assert.match(delta, /where id = p_agent_id\s+and status = 'active'/);
  assert.match(delta, /returning chats_count into v_count/);
});

check('delta13 chats RPC grants: revoke public, grant anon + authenticated', () => {
  assert.match(delta, /revoke execute on function public\.increment_agent_chats\(uuid\) from public;/);
  assert.match(delta, /grant execute on function public\.increment_agent_chats\(uuid\) to anon, authenticated;/);
});

check('delta13 adds clients.website idempotently and register_client stores it', () => {
  assert.match(delta, /alter table public\.clients add column if not exists website text;/);
  assert.match(delta, /create or replace function public\.register_client\(/);
  // website is in the insert column list and fed from p_website
  assert.match(delta, /contact_phone,\s+website\s+\) values/);
  assert.match(delta, /nullif\(btrim\(coalesce\(p_website, ''\)\), ''\)/);
  // signup still lands pending — storing the website must not approve anyone
  assert.match(delta, /'pending',/);
});

// ---------- 2) agent extras persistence ----------
function extrasWriteKeys(src) {
  const m = src.match(/extras: \{([^}]*)\}/);
  assert.ok(m, 'extras write block found');
  return [...m[1].matchAll(/(\w+): a\.\w+/g)].map((x) => x[1]).sort();
}
function extrasReadKeys(src) {
  const fn = src.match(/function parseAgentExtras[\s\S]*?\n\}/);
  assert.ok(fn, 'parseAgentExtras found');
  const ret = fn[0].match(/return \{\n([\s\S]*?)\n  \};/);
  assert.ok(ret, 'parseAgentExtras return found');
  return [...ret[1].matchAll(/(\w+):/g)].map((x) => x[1]).sort();
}

check('data.ts agentEditableFields writes all extras fields under widget_settings.extras', () => {
  assert.deepEqual(extrasWriteKeys(data), [...EXTRAS_FIELDS].sort());
  // written after the a.widget spread and alongside bot, so widget/bot
  // keys are not clobbered and stale extras cannot win
  const block = data.match(/widget_settings: \{([\s\S]*?)\n    \},/);
  assert.ok(block, 'widget_settings block found');
  assert.ok(block[1].indexOf('...a.widget') < block[1].indexOf('bot: {'));
  assert.ok(block[1].indexOf('bot: {') < block[1].indexOf('extras: {'));
});

check('extras round-trip: write keys == read keys in BOTH mappers', () => {
  const write = extrasWriteKeys(data);
  assert.deepEqual(extrasReadKeys(data), write, 'data.ts parseAgentExtras');
  assert.deepEqual(extrasReadKeys(real), write, 'realData.ts parseAgentExtras');
});

check('both agent mappers surface extras on the Agent', () => {
  for (const [name, src] of [['data.ts agentFromRow', data], ['realData.ts mapAgentRow', real]]) {
    assert.match(src, /const extras = parseAgentExtras\(/, name);
    for (const f of EXTRAS_FIELDS) {
      assert.match(src, new RegExp(`${f}: extras\\.${f},`), `${name} maps ${f}`);
    }
  }
});

check('parseAgentExtras validates smsActions shape (id/name/message strings)', () => {
  for (const src of [data, real]) {
    assert.match(src, /typeof a\.id === 'string' && typeof a\.name === 'string' && typeof a\.message === 'string'/);
  }
});

check('no seller key material rides along in extras', () => {
  const block = data.match(/extras: \{([^}]*)\}/)[1];
  assert.doesNotMatch(block, /llmKey|voiceKey|apiKey|key/i);
});

// ---------- 3) client website wiring ----------
check('data.ts client mapper reads website; updateClient writes it with missing-column fallback', () => {
  assert.match(data, /website: r\.website \|\| undefined,/);
  assert.match(data, /if \(patch\.website !== undefined\) row\.website = patch\.website\.trim\(\) \|\| null;/);
  assert.match(data, /isMissingColumnError\(error, \['website'\]\)/);
  // fallback must be honest: it throws rather than claiming the save
  assert.match(data, /the website was not: the database update for client websites \(DELTA #13\) has not been run yet/);
});

check('data.ts createClient includes website with missing-column retry', () => {
  assert.match(data, /const payload: Record<string, unknown> = website \? \{ \.\.\.base, website \} : base;/);
  assert.match(data, /isMissingColumnError\(first\.error, \['website'\]\)/);
});

check('realData.ts client mapper reads website tolerantly (pre-delta13 rows)', () => {
  assert.match(real, /website: \(row as ClientRow & \{ website\?: string \| null \}\)\.website \|\| undefined,/);
});

// ---------- 4) chats increment frontend ----------
check('realData.ts incrementAgentChats calls the RPC and never throws', () => {
  assert.match(real, /export async function incrementAgentChats\(/);
  assert.match(real, /supabase\.rpc\('increment_agent_chats', \{\s+p_agent_id: agentId,\s+\}\)/);
  const fn = real.match(/export async function incrementAgentChats[\s\S]*?\n\}/)[0];
  assert.match(fn, /try \{/);
  assert.match(fn, /catch \(e\) \{/);
  assert.doesNotMatch(fn, /throw/);
});

check('App.tsx counts once per session on first visitor message (embed + widget demo)', () => {
  // import + one call in EmbedPage + one call in setChats
  const calls = [...app.matchAll(/incrementAgentChats\(/g)].length;
  assert.ok(calls >= 2, `incrementAgentChats called from both paths (found ${calls})`);
  assert.match(app, /countedChatAgentRef\.current === bundle\.agent\.id/);
  assert.match(app, /countedChatAgentsRef\.current\.has\(agent\.id\)/);
  assert.match(app, /prevUser === 0 && nextUser > 0/);
  assert.match(app, /msgs\.some\(\(m\) => m\.role === 'user'\)/);
  // best-effort: failures are logged, chat is never blocked on the RPC
  assert.match(app, /Chat count update failed:/);
  assert.doesNotMatch(app, /await incrementAgentChats/);
});

// ---------- 5) house rules on owned files ----------
check('no founder/reference name in owned files', () => {
  for (const [path, src] of Object.entries(owned)) {
    assert.doesNotMatch(src, /afaq/i, path);
  }
});

check('no Rs 249 / invented rupee amounts in owned files (PKR seller fee + Safepay allowed)', () => {
  for (const [path, src] of Object.entries(owned)) {
    assert.doesNotMatch(src, /₨/, path);
    assert.doesNotMatch(src, /\bRs\.?\s?249\b/, path);
    // legacy DB column/identifier names (monthly_price_pkr, amountPkr)
    // are schema names, not displayed currency — but no new "PKR <amount>"
    // or "PKR" display string may appear
    assert.doesNotMatch(src, /PKR\s?249\b/, path);
  }
});

console.log(`\n${passed} checks passed`);
