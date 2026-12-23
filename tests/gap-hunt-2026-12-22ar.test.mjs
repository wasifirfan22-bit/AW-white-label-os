// Gap-hunt 2026-12-22ar (batch A): seller navigation loss.
// Confirmed gaps fixed:
//  1. Returning from widget demo / test call / portal preview (or a
//     reload) landed at the top of the dashboard list — scroll was
//     never saved or restored (tab/studio already were).
//  2. Widget/call are in-app screens on the dashboard hash, so
//     browser Back left the dashboard entirely; the portal preview's
//     in-app Back pushed a new entry, so browser Back bounced back
//     into the portal.
//  3. Agents/Leads search + filters and an in-progress client edit
//     (fields + which client) were wiped on unmount.
// Run: node --test tests/gap-hunt-2026-12-22ar.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const nav = await import('../src/lib/navState.ts');
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const app = read('src/App.tsx');
const dash = read('src/views/Dashboard.tsx');

// ---- 1. scroll place ----

test('scroll is kept per owner + tab + studio and validated', () => {
  nav.saveDashboardScroll('seller@x.com', 'clients', null, 1450.6);
  assert.equal(nav.loadDashboardScroll('seller@x.com', 'clients', null), 1451);
  assert.equal(nav.loadDashboardScroll('seller@x.com', 'agents', null), 0);
  assert.equal(nav.loadDashboardScroll('other@x.com', 'clients', null), 0);
  nav.saveDashboardScroll('seller@x.com', 'agents', 'agent-1', 800);
  assert.equal(nav.loadDashboardScroll('seller@x.com', 'agents', 'agent-1'), 800);
  assert.equal(nav.loadDashboardScroll('seller@x.com', 'agents', null), 0);
  nav.saveDashboardScroll('seller@x.com', 'clients', null, -5);
  assert.equal(nav.loadDashboardScroll('seller@x.com', 'clients', null), 1451);
  store.set('aw-dashboard-scroll-v1:seller@x.com:leads:-', 'junk');
  assert.equal(nav.loadDashboardScroll('seller@x.com', 'leads', null), 0);
  store.set('aw-dashboard-scroll-v1:seller@x.com:leads:-', '99999999');
  assert.equal(nav.loadDashboardScroll('seller@x.com', 'leads', null), 0);
});

test('dashboard saves scroll continuously and restores once on mount', () => {
  assert.ok(dash.includes("window.addEventListener('scroll', onScroll, { passive: true })"));
  assert.ok(dash.includes('pendingScrollRef.current = y > 40 ? y : -1;'));
  // A clamped position while content loads must not overwrite the place.
  assert.ok(dash.includes('if (pendingScrollRef.current > 40 && window.scrollY < pendingScrollRef.current - 2) return;'));
  // Seller scrolling first, or deliberately switching tab/studio, cancels restore.
  assert.ok(dash.includes("window.addEventListener('wheel', cancelRestore, { passive: true })"));
  assert.ok(dash.includes('function selectTab(t: Tab) {\n    pendingScrollRef.current = -1;'));
  assert.ok(dash.includes("function openStudio(agentId: string, entryTab: StudioTab = 'agent') {\n    pendingScrollRef.current = -1;"));
});

// ---- 2. browser Back / Forward ----

test('overlay history marker round-trips and rejects junk', () => {
  const st = nav.makeOverlayHistoryState('widget', 'client-1', 'agent-1');
  assert.deepEqual(nav.parseOverlayHistoryState(st), { kind: 'widget', clientId: 'client-1', agentId: 'agent-1' });
  const call = nav.makeOverlayHistoryState('call', 'client-1', 'agent-1', '+92 300 1234567');
  assert.equal(nav.parseOverlayHistoryState(call).dialledNumber, '+92 300 1234567');
  assert.equal(nav.parseOverlayHistoryState(null), null);
  assert.equal(nav.parseOverlayHistoryState({}), null);
  assert.equal(nav.parseOverlayHistoryState({ awOverlay: { kind: 'portal', clientId: 'c1' } }), null);
  assert.equal(nav.parseOverlayHistoryState({ awOverlay: { kind: 'widget', clientId: 'a/b' } }), null);
  assert.equal(nav.parseOverlayHistoryState({ awOverlay: { kind: 'widget', clientId: '' } }), null);
  // A bad agent id is dropped, the screen still reopens for the client.
  assert.deepEqual(
    nav.parseOverlayHistoryState({ awOverlay: { kind: 'call', clientId: 'c1', agentId: 'x y' } }),
    { kind: 'call', clientId: 'c1' },
  );
});

test('app pushes a history entry for widget/call and pops on Back', () => {
  assert.ok(app.includes('makeOverlayHistoryState(next.kind, next.clientId, next.agentId, next.dialledNumber)'));
  assert.ok(app.includes("window.addEventListener('popstate', onPop)"));
  assert.ok(app.includes("onOpenWidget={(clientId, agentId) => openOverlay({ kind: 'widget', clientId, agentId })}"));
  assert.ok(app.includes("openOverlay({ kind: 'call', clientId, agentId, dialledNumber })"));
  // In-app Back pops our entry instead of pushing a duplicate dashboard entry.
  assert.ok(app.includes("if ((screen.kind === 'widget' || screen.kind === 'call') && parseOverlayHistoryState(window.history.state)) {"));
  assert.ok(app.includes("if (screen.kind === 'portal' && portalFromDashboardRef.current) {"));
  assert.ok(app.includes('portalFromDashboardRef.current = true;'));
});

// ---- 3. in-tab state ----

test('agents/leads search and filters persist per owner, validated', () => {
  nav.saveDashboardUiState('seller@x.com', { agentsSearch: 'salon', agentsStatus: 'paused' });
  nav.saveDashboardUiState('seller@x.com', { leadsQuery: '0300', leadsStatus: 'booked' });
  const ui = nav.loadDashboardUiState('seller@x.com');
  assert.equal(ui.agentsSearch, 'salon');
  assert.equal(ui.agentsStatus, 'paused');
  assert.equal(ui.leadsQuery, '0300');
  assert.equal(ui.leadsStatus, 'booked');
  assert.equal(nav.loadDashboardUiState('nobody@x.com').agentsSearch, '');
  store.set('aw-dashboard-ui-v1:bad@x.com', JSON.stringify({ agentsType: 'hologram', leadsStatus: 'zzz', agentsSearch: 42 }));
  const bad = nav.loadDashboardUiState('bad@x.com');
  assert.equal(bad.agentsType, 'all');
  assert.equal(bad.leadsStatus, 'all');
  assert.equal(bad.agentsSearch, '');
  assert.ok(dash.includes('const [search, setSearch] = useState(savedUi.agentsSearch);'));
  assert.ok(dash.includes("saveDashboardUiState(p.draftId ?? 'demo', { leadsQuery: query, leadsStatus: statusFilter });"));
  assert.ok(dash.includes("<LeadsTab {...eff} draftId={sellerIdForLink || sellerEmail || 'demo'} />"));
});

test('an in-progress client edit survives leaving and returning', () => {
  assert.ok(dash.includes("readClientDraft(draftId, 'client-edit')"));
  assert.ok(dash.includes("saveTabDraft('client-edit', draftId, { editingId,"));
  assert.ok(dash.includes("clearTabDraft('client-edit', draftId);"));
  // A restored edit for a deleted client is discarded, never saved to a ghost.
  assert.ok(dash.includes("setErr('That client no longer exists, so the edit was discarded.');"));
});
