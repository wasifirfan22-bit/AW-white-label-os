// Gap-hunt 2026-12-22g (data persistence round-trip: data.ts /
// realData.ts / types.ts / store.ts): a Safepay invoice reloaded as
// method 'Other' (written 'safepay', never mapped back); clearing an
// agent's first message resurrected the old greeting on reload;
// createLeadRow dropped a non-default lead status; updateAgent never
// persisted a client move; the portal/public mappers (mapClientRow /
// mapLeadRow / mapAgentRow / parseDataFields in realData.ts) dropped
// reviewUrl, client status and lead status that the seller path
// reads, turned null collected values into the text "null", derived
// agent active from the legacy flag instead of status, and treated a
// data field with no enabled flag as disabled (dashboard: enabled);
// loadSellersWithCounts hid a failed clients read as 0 clients for
// every seller; demo loadState forced brand accent '#111111',
// resetting the seller's saved mono shade on every reload.
// Run: node tests/gap-hunt-2026-12-22g.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const data = read('../src/lib/data.ts');
const real = read('../src/lib/realData.ts');
const store = read('../src/lib/store.ts');
const types = read('../src/lib/types.ts');

check('invoice method round-trips safepay, provider restored', () => {
  assert.ok(data.includes("if (m === 'Safepay') return 'safepay';"));
  assert.ok(data.includes("if (m === 'safepay') return 'Safepay';"));
  assert.ok(data.includes("provider: rowEnum(r.method) === 'safepay' ? 'safepay' : null,"));
});

check('cleared first message stays cleared (no greeting resurrection)', () => {
  assert.ok(data.includes('const firstMessage = a.firstMessage ?? a.greeting;'));
  assert.ok(data.includes('greeting: firstMessage,'));
  assert.ok(data.includes('first_message: firstMessage,'));
  assert.ok(!data.includes('greeting: a.firstMessage || a.greeting,'));
});

check('createLeadRow persists non-default status, honest pre-delta20 error', () => {
  assert.ok(data.includes("const status = lead.status && lead.status !== 'new' ? lead.status : null;"));
  assert.ok(data.includes('insert(status ? { ...base, status } : base)'));
  assert.ok(data.includes('The lead was saved, but its status was not'));
});

check('updateAgent persists a client move (uuid-guarded)', () => {
  assert.ok(data.includes('if (isUuid(agent.clientId)) fields.client_id = agent.clientId;'));
});

check('createCallRow keeps a uuid call id across reload', () => {
  assert.ok(data.includes('...(isUuid(call.id) ? { id: call.id } : {}),'));
});

check('booking service null loads as empty string, not null', () => {
  assert.ok(data.includes("service: rowText(row.service),"));
});

check('realData data fields: missing enabled flag means enabled, like data.ts', () => {
  assert.ok(real.includes('enabled: f.enabled !== false'));
  assert.ok(!real.includes('enabled: f.enabled === true'));
  assert.ok(data.includes('enabled: rowBool(o.enabled, true)'));
});

check('mapAgentRow derives active from status and defaults like agentFromRow', () => {
  assert.ok(real.includes("active: row.status === 'active',"));
  // the one remaining 'active: row.active,' is mapPromoRow, where the
  // promo's own active flag is the source of truth
  assert.equal(real.split('active: row.active,').length - 1, 1);
  assert.ok(real.includes("industry: row.industry || 'Other',"));
  assert.ok(real.includes('timezone: row.timezone || defaultTimezone(),'));
  assert.ok(real.includes("language: row.language || 'English',"));
  assert.ok(real.includes("voiceName: row.voice_name || 'Alloy',"));
  assert.ok(real.includes('callsCount: row.calls_count ?? 0,'));
  assert.ok(real.includes('chatsCount: row.chats_count ?? 0,'));
});

check('mapClientRow keeps reviewUrl + client status like clientFromRow', () => {
  assert.ok(real.includes('review_url?: string | null'));
  assert.ok(real.includes("['pending', 'active', 'suspended'].includes(row.status ?? '')"));
  assert.ok(real.includes("city: row.city || '—',"));
  assert.ok(real.includes('monthlyPrice: row.monthly_price_pkr ?? 0,'));
});

check('mapLeadRow keeps lead status, null collected values stay empty', () => {
  assert.ok(real.includes("['new', 'contacted', 'booked', 'closed', 'lost'].includes(leadStatus ?? '')"));
  assert.ok(real.includes("collected[k] = v === null || v === undefined ? '' : String(v);"));
  assert.ok(!real.includes('collected[k] = String(v);'));
});

check('loadSellersWithCounts surfaces a failed clients read', () => {
  assert.ok(real.includes('if (clientsError) return { sellers: [], error: clientsError.message };'));
});

check('demo loadState preserves the saved mono accent shade', () => {
  // 2026-12-23z: the check moved into demoStoreGuard.normalizeDemoBrand
  // (store loadState delegates the whole stored state to it).
  const guard = read('../src/lib/demoStoreGuard.ts');
  assert.ok(guard.includes("const MONO_ACCENTS = ['#111111', '#3f3f46', '#6b7280'];"));
  assert.ok(guard.includes('MONO_ACCENTS.includes(text(raw.accent))'));
  assert.ok(!store.includes("...(parsed.brand ?? {}), accent: '#111111'"));
});

check('types comments match where website/review/bot fields persist', () => {
  assert.ok(types.includes('clients.website, DELTA #13'));
  assert.ok(types.includes('clients.review_url, DELTA #6'));
  assert.ok(types.includes('widget_settings jsonb under `bot`'));
  assert.ok(!types.includes('they live in memory for the session'));
});

console.log(`\n${passed} checks passed`);
