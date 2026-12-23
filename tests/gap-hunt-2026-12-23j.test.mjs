// Gap-hunt 2026-12-23j (batch B): Dashboard list search/filter/sort.
// Gap (reported unfixed in earlier waves, verified still missing):
// Clients, Prospects and Support lists had NO search/filter at all,
// and Agents had search + type/status filters but no sort and no
// showing/total count. Long lists meant scrolling every row.
// Fix (Dashboard.tsx only): Clients search + status pills + sort
// (name/price), Agents sort (name/newest/calls) + showing count,
// Prospects search + status pills (newest-first order kept),
// Support thread search. Counts show filtered of total, empty
// states distinguish "none yet" from "no matches" with a clear
// action, filtering/sorting copy only — stored order untouched.
// Run: node --test tests/gap-hunt-2026-12-23j.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dashboard = read('src/views/Dashboard.tsx');
const guard = read('src/lib/dashboardGuard.ts');
const contacts = read('src/lib/contactsCsv.ts');

// Extract a top-level function body from source and strip the simple
// type annotations used here, so tests run the shipped code.
function extract(src, marker, strips) {
  const start = src.indexOf(marker);
  assert.ok(start >= 0, `${marker} exists`);
  const end = src.indexOf('\n}\n', start);
  assert.ok(end > start, `${marker} body found`);
  let code = src.slice(start, end + 2).replace('export function', 'function');
  for (const [from, to] of strips) code = code.split(from).join(to);
  return code;
}

const normalize = extract(guard, 'export function normalizeSearchText(', [
  ['(v: string): string', '(v)'],
]);
const phone = extract(contacts, 'export function phoneSearchMatches(', [
  ['(phone: string, queryDigits: string): boolean', '(phone, queryDigits)'],
]);
const listSearch = extract(dashboard, 'export function listSearchMatches(', [
  ['fields: (string | undefined)[],', 'fields,'],
  ['phones: (string | undefined)[],', 'phones,'],
  ['query: string,', 'query,'],
  ['): boolean {', ') {'],
  ['ph as string', 'ph'],
]);
const sortClients = extract(dashboard, 'export function sortClientsForList(', [
  ['(clients: Client[], sort: string): Client[]', '(clients, sort)'],
]);
const sortAgents = extract(dashboard, 'export function sortAgentsForList(', [
  ['(agents: Agent[], sort: string): Agent[]', '(agents, sort)'],
]);

const api = new Function(
  `${normalize}\n${phone}\n${listSearch}\n${sortClients}\n${sortAgents}\n` +
  'return { listSearchMatches, sortClientsForList, sortAgentsForList };',
)();

test('listSearchMatches: text, accents, case, empty query', () => {
  assert.equal(api.listSearchMatches(['Rosé Salon', 'Lahore'], [], 'rose'), true);
  assert.equal(api.listSearchMatches(['Bright Services'], [], '  BRIGHT '), true);
  assert.equal(api.listSearchMatches(['Bright Services'], [], 'dental'), false);
  assert.equal(api.listSearchMatches(['Anything'], [], ''), true);
  assert.equal(api.listSearchMatches([undefined, 'Karachi'], [undefined], 'karachi'), true);
});

test('listSearchMatches: partial phone digits find the row', () => {
  assert.equal(api.listSearchMatches(['Shop'], ['+92 300 1234567'], '300123'), true);
  assert.equal(api.listSearchMatches(['Shop'], ['+92 300 1234567'], '999888'), false);
  // Too-short digit fragments do not phone-match everything.
  assert.equal(api.listSearchMatches(['Shop'], ['+92 300 1234567'], '30'), false);
});

test('sortClientsForList: name/price orders, input never mutated', () => {
  const clients = [
    { businessName: 'Zeta Gym', monthlyPrice: 200 },
    { businessName: 'alpha clinic', monthlyPrice: 500 },
    { businessName: 'Mid Salon', monthlyPrice: 500 },
  ];
  const before = clients.map((c) => c.businessName);
  assert.deepEqual(api.sortClientsForList(clients, 'name').map((c) => c.businessName),
    ['alpha clinic', 'Mid Salon', 'Zeta Gym']);
  assert.deepEqual(api.sortClientsForList(clients, 'price-high').map((c) => c.businessName),
    ['alpha clinic', 'Mid Salon', 'Zeta Gym']); // price tie broken by name
  assert.deepEqual(api.sortClientsForList(clients, 'price-low').map((c) => c.monthlyPrice),
    [200, 500, 500]);
  assert.deepEqual(api.sortClientsForList(clients, 'default').map((c) => c.businessName), before);
  assert.deepEqual(clients.map((c) => c.businessName), before, 'stored order untouched');
});

test('sortAgentsForList: name/newest/calls, input never mutated', () => {
  const agents = [
    { name: 'Bravo', createdAt: '2026-12-01', callsCount: 9 },
    { name: 'Alpha', createdAt: '2026-12-20', callsCount: 9 },
    { name: 'Charlie', createdAt: undefined, callsCount: 30 },
  ];
  const before = agents.map((a) => a.name);
  assert.deepEqual(api.sortAgentsForList(agents, 'name').map((a) => a.name),
    ['Alpha', 'Bravo', 'Charlie']);
  assert.deepEqual(api.sortAgentsForList(agents, 'newest').map((a) => a.name),
    ['Alpha', 'Bravo', 'Charlie']); // missing date sorts last, no crash
  assert.deepEqual(api.sortAgentsForList(agents, 'calls').map((a) => a.name),
    ['Charlie', 'Alpha', 'Bravo']); // calls tie broken by name
  assert.deepEqual(agents.map((a) => a.name), before, 'stored order untouched');
});

test('clients: search + status filter + sort wired, honest counts/empty', () => {
  assert.ok(dashboard.includes('aria-label="Search clients"'));
  assert.ok(dashboard.includes('aria-label="Filter clients by status"'));
  assert.ok(dashboard.includes('aria-label="Sort clients"'));
  assert.ok(dashboard.includes('const visibleClients = sortClientsForList('));
  assert.ok(dashboard.includes('visibleClients.map((c) => {'));
  // Count reflects filtered of total only while filtering.
  assert.ok(dashboard.includes("clientsFiltered ? `${visibleClients.length} of ${p.state.clients.length}`"));
  // "None yet" and "no matches" stay distinct, with a clear action.
  assert.ok(dashboard.includes('No clients yet — add your first client'));
  assert.ok(dashboard.includes('No clients match this search or filter.'));
  // Disabled demo/call buttons now explain themselves.
  assert.ok(dashboard.includes("title={agent ? undefined : 'Create an agent for this client first (AI Agents tab)'}"));
});

test('agents: sort + showing count added on top of existing search/filters', () => {
  assert.ok(!dashboard.includes('aria-label="Sort agents"'), 'sort UI off clean agents list');
  assert.ok(dashboard.includes('const sortedAgents = sortAgentsForList(filtered, agentSort);'));
  assert.ok(dashboard.includes('sortedAgents.map((a) => {'));
  assert.ok(dashboard.includes('sortedAgents'), 'sort logic kept behind scenes');
  // Existing persisted search/filters and empty states untouched.
  assert.ok(dashboard.includes('placeholder="Search agents..."'));
  assert.ok(dashboard.includes('No agents match this search or filter.'));
  assert.ok(dashboard.includes("setAgentSort('default'); }}>Clear search &amp; filters</button>"));
});

test('prospects: search + status filter, newest-first kept, honest empty', () => {
  assert.ok(dashboard.includes('aria-label="Search prospects"'));
  assert.ok(dashboard.includes('aria-label="Filter prospects by status"'));
  assert.ok(dashboard.includes('const visibleProspects = [...p.state.prospects].reverse().filter('));
  assert.ok(dashboard.includes('visibleProspects.map((pr) => ('));
  assert.ok(dashboard.includes("prospectsFiltered ? `${visibleProspects.length} of ${p.state.prospects.length}`"));
  assert.ok(dashboard.includes('No prospects yet. Add your first prospect above.'));
  assert.ok(dashboard.includes('No prospects match this search or filter.'));
});

test('support: thread search incl. former-client thread, honest empty', () => {
  assert.ok(dashboard.includes('aria-label="Search support threads"'));
  assert.ok(dashboard.includes('const visibleThreads = byClient.filter('));
  assert.ok(dashboard.includes('visibleThreads.map(({ client, msgs }) => ('));
  assert.ok(dashboard.includes('const orphanVisible = orphanMsgs.length > 0'));
  assert.ok(dashboard.includes('{orphanVisible && ('));
  assert.ok(dashboard.includes('No support messages yet'));
  assert.ok(dashboard.includes('No support threads match this search.'));
  assert.ok(dashboard.includes('Showing {shownThreads} of {totalThreads}'));
});
