// Gap-hunt 2026-12-23n (batch B): list search/filter/sort persistence.
// Gap (reported unfixed by wave 04:23, trace-confirmed): Clients
// search/status/sort, Agents sort, Prospects search/status and
// Support search were plain useState('')/'all'/'default' in tab
// components that unmount on tab switch ({tab === 'clients' &&
// <ClientsTab .../>} etc.), so tab switch, reload and
// navigation-return all reset them. Agents/Leads search+filters
// already persisted via navState UI state and are untouched.
// Fix: the missing pieces persist per seller in drafts.ts list-ui
// state under the awsp_tab_draft_v1 prefix (already covered by the
// sign-out clearing list in auth.ts, since search terms can hold
// client names/phones), demo in its separate 'demo' scope, restored
// values validated against the filter/sort enums, all-default state
// clears the stored entry (Clear buttons included).
// Run: node --test tests/gap-hunt-2026-12-23n.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const drafts = await import('../src/lib/drafts.ts');

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dashboard = read('src/views/Dashboard.tsx');
const auth = read('src/lib/auth.ts');

// ---- helpers: round-trip, scoping, clearing ----

test('list UI state round-trips for the same seller, patch-merged per list', () => {
  drafts.saveListUiState('seller-a', { clientsSearch: 'Rose 0300', clientsStatus: 'suspended', clientsSort: 'price-high' });
  drafts.saveListUiState('seller-a', { agentsSort: 'calls' });
  drafts.saveListUiState('seller-a', { prospectsSearch: 'gym', prospectsStatus: 'Demo Sent' });
  drafts.saveListUiState('seller-a', { supportSearch: 'refund' });
  assert.deepEqual(drafts.loadListUiState('seller-a'), {
    clientsSearch: 'Rose 0300', clientsStatus: 'suspended', clientsSort: 'price-high',
    agentsSort: 'calls',
    prospectsSearch: 'gym', prospectsStatus: 'Demo Sent',
    supportSearch: 'refund',
  });
});

test('another seller (and demo scope) never restores the first seller terms', () => {
  assert.deepEqual(drafts.loadListUiState('seller-b'), drafts.LIST_UI_DEFAULTS);
  assert.deepEqual(drafts.loadListUiState('demo'), drafts.LIST_UI_DEFAULTS);
  drafts.saveListUiState('demo', { clientsSearch: 'sample salon' });
  assert.equal(drafts.loadListUiState('seller-a').clientsSearch, 'Rose 0300');
  assert.equal(drafts.loadListUiState('seller-b').clientsSearch, '');
  drafts.clearListUiState('demo');
});

test('stored key uses the tab-draft prefix sign-out clearing already covers', () => {
  const keys = [...store.keys()].filter((k) => k.includes('list-ui'));
  assert.ok(keys.length > 0);
  for (const k of keys) assert.ok(k.startsWith('awsp_tab_draft_v1:'), k);
  // Search terms can contain client names/phones: auth.ts clearing is
  // an explicit prefix list and must keep covering this prefix, or
  // terms would survive into the next account on a shared browser.
  assert.ok(auth.includes("'awsp_tab_draft_v1'"));
});

test('clearing one list keeps the others; all-default removes the entry', () => {
  // Clients Clear button path: search/status/sort back to defaults.
  drafts.saveListUiState('seller-a', { clientsSearch: '', clientsStatus: 'all', clientsSort: 'default' });
  const after = drafts.loadListUiState('seller-a');
  assert.equal(after.clientsSearch, '');
  assert.equal(after.agentsSort, 'calls', 'other lists untouched');
  assert.equal(after.supportSearch, 'refund');
  // Everything back to default: no pristine entry left to resurrect.
  drafts.saveListUiState('seller-a', { agentsSort: 'default' });
  drafts.saveListUiState('seller-a', { prospectsSearch: '', prospectsStatus: 'all' });
  drafts.saveListUiState('seller-a', { supportSearch: '' });
  assert.deepEqual(drafts.loadListUiState('seller-a'), drafts.LIST_UI_DEFAULTS);
  assert.ok(![...store.keys()].some((k) => k.endsWith(':seller-a')), 'entry removed');
});

test('pristine save on a fresh seller writes nothing', () => {
  drafts.saveListUiState('seller-fresh', { clientsSearch: '', clientsStatus: 'all', clientsSort: 'default' });
  assert.ok(![...store.keys()].some((k) => k.endsWith(':seller-fresh')));
});

test('corrupt/stale values fall back to defaults, valid neighbours kept', () => {
  store.set('awsp_tab_draft_v1:list-ui:seller-c', JSON.stringify({
    clientsSearch: 42, clientsStatus: 'archived', clientsSort: 'random',
    agentsSort: 'newest', prospectsSearch: 'ok', prospectsStatus: 'Pending',
    supportSearch: null, bankAccount: 'PK00SECRET',
  }));
  assert.deepEqual(drafts.loadListUiState('seller-c'), {
    clientsSearch: '', clientsStatus: 'all', clientsSort: 'default',
    agentsSort: 'newest', prospectsSearch: 'ok', prospectsStatus: 'all',
    supportSearch: '',
  });
  store.set('awsp_tab_draft_v1:list-ui:seller-d', 'not json{');
  assert.deepEqual(drafts.loadListUiState('seller-d'), drafts.LIST_UI_DEFAULTS);
});

test('picker is an allow-list and caps search length', () => {
  const picked = drafts.pickListUiState({
    clientsSearch: 'x'.repeat(500), apiKey: 'sk-x', clientsStatus: 'active',
  });
  assert.equal(picked.clientsSearch.length, 200);
  assert.equal(picked.clientsStatus, 'active');
  assert.ok(!('apiKey' in picked));
  assert.deepEqual(drafts.pickListUiState(null), drafts.LIST_UI_DEFAULTS);
});

// ---- Dashboard wiring ----

test('clients/prospects/support/agents-sort restore + save per seller', () => {
  assert.ok(dashboard.includes('const [savedListUi] = useState(() => loadListUiState(draftId));'));
  assert.ok(dashboard.includes('useState(savedListUi.clientsSearch)'));
  assert.ok(dashboard.includes('useState(savedListUi.clientsStatus)'));
  assert.ok(dashboard.includes('useState(savedListUi.clientsSort)'));
  assert.ok(dashboard.includes('saveListUiState(draftId, { clientsSearch: clientSearch, clientsStatus: clientStatus, clientsSort: clientSort });'));
  assert.ok(dashboard.includes('useState(savedListUi.prospectsSearch)'));
  assert.ok(dashboard.includes('useState<\'all\' | ProspectStatus>(savedListUi.prospectsStatus)'));
  assert.ok(dashboard.includes('saveListUiState(draftId, { prospectsSearch: prospectSearch, prospectsStatus: prospectStatus });'));
  assert.ok(dashboard.includes('useState(() => loadListUiState(draftId).supportSearch)'));
  assert.ok(dashboard.includes('saveListUiState(draftId, { supportSearch });'));
  assert.ok(dashboard.includes("useState(() => loadListUiState(p.draftId ?? 'demo').agentsSort)"));
  assert.ok(dashboard.includes("saveListUiState(p.draftId ?? 'demo', { agentsSort: agentSort });"));
  // No session-only declarations left for these lists.
  assert.ok(!dashboard.includes("const [clientSearch, setClientSearch] = useState('');"));
  assert.ok(!dashboard.includes("const [prospectSearch, setProspectSearch] = useState('');"));
  assert.ok(!dashboard.includes("const [supportSearch, setSupportSearch] = useState('');"));
  assert.ok(!dashboard.includes("const [agentSort, setAgentSort] = useState('default');"));
});

test('clear buttons reset every persisted field of their list', () => {
  assert.ok(dashboard.includes("setClientSearch(''); setClientStatus('all'); setClientSort('default');"));
  assert.ok(dashboard.includes("setSearch(''); setTypeFilter('all'); setStatusFilter('all'); setAgentSort('default');"));
  assert.ok(dashboard.includes("setProspectSearch(''); setProspectStatus('all');"));
  assert.ok(dashboard.includes("onClick={() => setSupportSearch('')}>Clear search</button>"));
});

test('existing agents/leads navState persistence untouched', () => {
  assert.ok(dashboard.includes('saveDashboardUiState(p.draftId ?? \'demo\', { agentsSearch: search, agentsType: typeFilter, agentsStatus: statusFilter });'));
  assert.ok(dashboard.includes('saveDashboardUiState(p.draftId ?? \'demo\', { leadsQuery: query, leadsStatus: statusFilter });'));
});

test('sign-out clearing covers agents/leads ui + scroll state too', () => {
  assert.ok(auth.includes("'aw-dashboard-ui-v1'"));
  assert.ok(auth.includes("'aw-dashboard-scroll-v1'"));
});
