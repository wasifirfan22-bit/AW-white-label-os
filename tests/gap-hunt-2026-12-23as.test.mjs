// Gap-hunt 2026-12-23as (batch B): seller state/data layer. Every bug
// below was probe-confirmed before the fix:
// - navState: padded/blank studio, owner and AI-Home chat ids restored
//   verbatim (never matching a loaded row, seller loses their place; a
//   blank chat id was stored instead of clearing); padded owner keys
//   split one seller's saved place; scroll accepted "0x10"; a blank
//   overlay dialled number survived.
// - dashboardGuard: non-string search/initials/email/phone inputs and
//   a null agent/referral row threw; " PAID " referrals counted 0;
//   Infinity message stamps pinned to the top of support threads; a
//   corrupt clock hid newer notifications forever.
// - demoStoreGuard: duplicate client/agent/lead/call/seller rows
//   inflated every count; blank-id ghost rows were kept; padded ids
//   broke parent joins; whitespace business/agent/language read blank;
//   duplicate/blank data-field keys and padded chat keys survived.
// - data.ts / store.ts / demoDashboard.ts are not node-importable
//   (extensionless imports), so their fixes are pinned by source
//   checks: null/duplicate DB rows, unknown payment-link/subscription
//   status reading active/payable, "false" enabled flags resurrecting,
//   webhook events string crashing .filter, impossible booking
//   datetimes rolling into March, negative platform money, NaN sample
//   dates, same-millisecond uid collisions, mutable sample ledger.
// Run: node --test tests/gap-hunt-2026-12-23as.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const store = {};
globalThis.localStorage = {
  getItem: (k) => store[k] ?? null,
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
};
const nav = await import('../src/lib/navState.ts');
const dg = await import('../src/lib/dashboardGuard.ts');
const dsg = await import('../src/lib/demoStoreGuard.ts');
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// ---- navState ----

test('padded/blank nav ids are trimmed or cleared, never restored verbatim', () => {
  store['aw-dashboard-nav-v1:s1'] = JSON.stringify({ tab: 'agents', studioId: '  agent-1  ' });
  assert.deepEqual(nav.loadDashboardNav('s1'), { tab: 'agents', studioId: 'agent-1' });
  store['aw-dashboard-nav-v1:s1'] = JSON.stringify({ tab: 'agents', studioId: '   ' });
  assert.equal(nav.loadDashboardNav('s1').studioId, null);
  nav.saveDashboardNav('s1', { tab: 'agents', studioId: '   ' });
  assert.equal(JSON.parse(store['aw-dashboard-nav-v1:s1']).studioId, null);
  // Padded owner key reads the same saved place.
  nav.saveDashboardNav('s1', { tab: 'leads', studioId: 'agent-9' });
  assert.deepEqual(nav.loadDashboardNav('  s1  '), { tab: 'leads', studioId: 'agent-9' });

  store['aw-owner-nav-v1'] = JSON.stringify({ tab: 'sellers', selectedSellerId: '  sel-1 ', selectedClientId: ' cli-1 ' });
  assert.deepEqual(nav.loadOwnerNav(), { tab: 'sellers', selectedSellerId: 'sel-1', selectedClientId: 'cli-1' });

  nav.saveAiHomeActiveChat('s1', '   ');
  assert.equal(nav.loadAiHomeActiveChat('s1'), null);
  nav.saveAiHomeActiveChat('s1', ' chat-9 ');
  assert.equal(nav.loadAiHomeActiveChat('s1'), 'chat-9');
});

test('scroll and overlay junk cannot resurrect a wrong place', () => {
  store['aw-dashboard-scroll-v1:s1:agents:-'] = '0x10';
  assert.equal(nav.loadDashboardScroll('s1', 'agents', null), 0);
  store['aw-dashboard-scroll-v1:s1:agents:-'] = '500';
  assert.equal(nav.loadDashboardScroll('s1', 'agents', null), 500);
  assert.equal(
    nav.parseOverlayHistoryState({ awOverlay: { kind: 'call', clientId: 'c1', dialledNumber: '   ' } }).dialledNumber,
    undefined,
  );
  assert.deepEqual(
    nav.makeOverlayHistoryState('call', ' c1 ', ' a1 ', ' 0300 '),
    { awOverlay: { kind: 'call', clientId: 'c1', agentId: 'a1', dialledNumber: '0300' } },
  );
});

// ---- dashboardGuard ----

test('corrupt search/contact inputs never throw', () => {
  assert.equal(dg.normalizeSearchText(123), '');
  assert.equal(dg.agentInitials(123), '?');
  assert.equal(dg.strictEmailUsable(123), false);
  assert.equal(dg.contactPhoneValid(923001234567), false);
  assert.equal(dg.agentMatchesSearch(null, 'x', '', 'rose'), false);
  assert.equal(dg.agentMatchesSearch({ name: 'Rose', industry: '', status: '', typeLabel: '' }, '', '', 'rose'), true);
});

test('referral total survives null rows and counts padded PAID', () => {
  assert.equal(dg.referralCommissionTotal(null), 0);
  assert.equal(dg.referralCommissionTotal([null, { status: ' PAID ', commissionPkr: 100 }, { status: 'signed_up', commissionPkr: 50 }]), 100);
});

test('non-finite message stamps sink; corrupt clock hides nothing', () => {
  const sorted = dg.sortByLatestMessage(
    [{ id: 'a' }, { id: 'b' }, { id: 'c' }, { id: 'd' }],
    (t) => ({ a: Infinity, b: 5, c: Infinity, d: 9 }[t.id]),
  ).map((t) => t.id);
  assert.deepEqual(sorted, ['d', 'b', 'a', 'c']);
  assert.deepEqual(dg.sortByLatestMessage(null, (t) => t.at), []);
  assert.equal(dg.isNotificationNewer(100, 50, false, NaN), true);
  assert.equal(dg.isNotificationNewer(100, -Infinity, false, 1000), false);
  assert.equal(dg.isNotificationNewer(100, 50, false, 1000), true);
});

// ---- demoStoreGuard ----

const seed = {
  brand: { name: 'AW', accent: '#111111', logoUrl: '' },
  settings: {
    yearlyFeePkr: 69900, foundingFeePkr: null, foundingLabel: 'F', phonePriceUsd: 5,
    domainPriceUsd: 1, usdPkrRate: 280, bankName: null, accountTitle: null, iban: null,
    jazzcash: null, easypaisa: null, supportEmail: null,
  },
  sellers: [{ id: 's1', name: 'S', email: 's@x.com', status: 'active', clientCountDemo: 1, joinedAt: '2026-01-01', demo: true }],
  clients: [{ id: 'demo-salon', businessName: 'Glow', type: 'salon', phone: '1', city: 'London', monthlyPrice: 499, demo: true, createdAt: '2026-01-01' }],
  agents: [{ id: 'demo-agent-salon', clientId: 'demo-salon', name: 'Glow Assistant', greeting: 'hi', knowledge: '', demo: true }],
  leads: [{ id: 'l1', clientId: 'demo-salon', name: 'A', phone: '1', note: '', at: '2026-01-01', demo: true }],
  calls: [{ id: 'c1', clientId: 'demo-salon', caller: '1', summary: 's', durationSec: 60, at: '2026-01-01', demo: true }],
  platformLeads: [], promoCodes: [], paymentRequests: [], knowledgeSources: [], prospects: [],
  payments: [], paymentLinks: [], bookings: [], phoneSetups: [], webhooks: [], referrals: [],
  chats: {}, support: [],
};
const clone = (v) => JSON.parse(JSON.stringify(v));

test('duplicate and blank-id demo rows cannot inflate counts', () => {
  const dup = clone(seed);
  dup.clients.push(clone(dup.clients[0]));
  dup.agents.push(clone(dup.agents[0]));
  dup.leads.push(clone(dup.leads[0]), { id: '', clientId: 'demo-salon', name: 'Ghost', phone: '1', note: '', at: '2026-01-01' });
  dup.calls.push(clone(dup.calls[0]));
  dup.sellers.push(clone(dup.sellers[0]));
  const norm = dsg.normalizeDemoState(dup, clone(seed));
  assert.deepEqual(
    [norm.clients.length, norm.agents.length, norm.leads.length, norm.calls.length, norm.sellers.length],
    [1, 1, 1, 1, 1],
  );
});

test('padded demo ids join their parent; whitespace labels fall back', () => {
  const ws = clone(seed);
  ws.clients[0].id = '  demo-salon  ';
  ws.clients[0].businessName = '   ';
  ws.clients[0].contactEmail = '  ';
  ws.agents[0].id = ' demo-agent-salon ';
  ws.agents[0].clientId = ' demo-salon ';
  ws.agents[0].name = '  ';
  ws.agents[0].language = '  ';
  ws.agents[0].industry = '  ';
  const norm = dsg.normalizeDemoState(ws, clone(seed));
  assert.equal(norm.clients[0].id, 'demo-salon');
  assert.equal(norm.clients[0].businessName, 'Business');
  assert.equal(norm.clients[0].contactEmail, undefined);
  assert.equal(norm.agents[0].id, 'demo-agent-salon');
  assert.equal(norm.agents[0].clientId, 'demo-salon');
  assert.equal(norm.agents[0].name, 'Assistant');
  assert.equal(norm.agents[0].language, 'English');
  assert.equal(norm.agents[0].industry, 'Other');
});

test('data fields and chat keys are deduped/trimmed', () => {
  assert.deepEqual(
    dsg.normalizeDemoDataFields([
      { key: 'name', label: 'Name', enabled: true },
      { key: 'name', label: 'Name2', enabled: false },
      { key: ' ', label: ' ', enabled: true },
    ]).map((f) => f.key),
    ['name'],
  );
  const withChats = clone(seed);
  withChats.chats = {
    ' demo-salon ': [{ role: 'user', text: 'hi', at: '' }],
    '': [{ role: 'user', text: 'ghost', at: '' }],
  };
  assert.deepEqual(Object.keys(dsg.normalizeDemoState(withChats, clone(seed)).chats), ['demo-salon']);
});

// ---- data.ts / store.ts / demoDashboard.ts (source-pinned) ----

test('data.ts: null/duplicate DB rows and corrupt statuses are guarded', () => {
  const src = read('src/lib/data.ts');
  assert.match(src, /function rowList</);
  assert.doesNotMatch(src, /\(data as \w+Row\[\]\)\.map/);
  // Unknown payment-link / subscription status never reads active.
  assert.match(src, /\? rowEnum\(r\.status\) : 'cancelled'\) as PaymentLink\['status'\]/);
  assert.match(src, /\? rowEnum\(r\.status\) : 'cancelled'\) as SubscriptionRecord\['status'\]/);
  assert.match(src, /\? rowEnum\(r\.status\) : 'pending'\) as Client\['status'\]/);
  // "false" enabled flags stay disabled in real mode too.
  assert.match(src, /enabled: rowBool\(o\.enabled, true\)/);
  assert.match(src, /enabled: rowBool\(r\.enabled, true\)/);
  // Webhook events string cannot crash the load; active "false" is off.
  assert.match(src, /Array\.isArray\(r\.events\) \? r\.events : \[\]/);
  assert.match(src, /active: rowBool\(r\.active, true\)/);
  // Impossible booking datetime is rejected, not rolled into March.
  assert.match(src, /const impossible = isoParts !== null/);
  // Negative platform money never reaches checkout maths.
  assert.match(src, /yearlyFeePkr: rowMoney\(r\.yearly_fee_pkr, 69900\)/);
  assert.match(src, /usdPkrRate: rowMoney\(r\.usd_pkr_rate, Number\.NaN\) \|\| null/);
  // Invalid paidAt no longer throws before the write.
  assert.match(src, /!Number\.isNaN\(Date\.parse\(link\.paidAt\)\)/);
});

test('store.ts / demoDashboard.ts: sample dates, uid, frozen ledger', () => {
  const storeSrc = read('src/lib/store.ts');
  assert.match(storeSrc, /Number\.isFinite\(daysAgo\) \? Math\.trunc\(daysAgo\) : 0/);
  assert.match(storeSrc, /uidCounter = \(uidCounter \+ 1\) % 46656/);
  const demoSrc = read('src/lib/demoDashboard.ts');
  assert.match(demoSrc, /DEMO_WALLET_LEDGER = Object\.freeze\(\[/);
  assert.match(demoSrc, /\.map\(\(row\) => Object\.freeze\(row\)\)/);
});
