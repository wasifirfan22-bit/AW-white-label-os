// Gap-hunt 2026-12-23z (batch A): demo store corrupt-type hardening.
// Confirmed by probe against the bundled store before the fix:
// loadState cast localStorage JSON straight to AppState and filled
// only missing fields, so corrupt types reached the UI unchecked —
// widget avatarUrl 123 / bot leadCapture "false" (truthy), agent
// name as an object, knowledge as a number, dataFields as a string
// (chatbot .filter crash), callsCount "7", status "bogus",
// smsEnabled "false" (truthy), client businessName as an object
// (React render crash) / monthlyPrice "499", collections and chats
// as strings (`.map` crash), settings yearlyFeePkr "abc" /
// usdPkrRate -5 / supportEmail 42, brand name 42 / logoUrl 123.
// Worse, a numeric llmModel threw inside resolveGeminiModel and a
// null agent entry threw in normalizeAgent — the loadState catch
// turned either into a whole-demo seed reset, silently losing
// every saved demo edit.
// Fix: src/lib/demoStoreGuard.ts normalises the stored state field
// by field (reusing normalizeWidgetSettings); valid saved values
// round-trip byte-identical, a corrupt entry is repaired/dropped
// on its own. store.ts loadState/normalizeAgent delegate to it.
// Run: node --test tests/gap-hunt-2026-12-23z.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const guard = await import('../src/lib/demoStoreGuard.ts');
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const store = read('src/lib/store.ts');

const seedSettings = {
  yearlyFeePkr: 69900, foundingFeePkr: null, foundingLabel: 'Founding seller offer',
  phonePriceUsd: 5, domainPriceUsd: 1, usdPkrRate: 280,
  bankName: 'Demo Bank (Demo)', accountTitle: 'AW Tech Solutions (Demo)',
  iban: 'PK00 DEMO (Demo)', jazzcash: '', easypaisa: '', supportEmail: null,
};
const seed = {
  brand: { name: 'AW White Label Hub', accent: '#111111', logoUrl: '' },
  settings: seedSettings,
  sellers: [], platformLeads: [], promoCodes: [], paymentRequests: [],
  clients: [], agents: [], knowledgeSources: [], prospects: [], payments: [],
  paymentLinks: [], bookings: [], phoneSetups: [], webhooks: [], referrals: [],
  chats: {}, calls: [], leads: [], support: [],
};
const validClient = {
  id: 'c1', businessName: 'My Salon', type: 'salon', phone: '0300',
  contactName: 'Owner', contactEmail: 'o@example.com', contactPhone: '0300',
  city: 'Karachi', monthlyPrice: 499, demo: true, createdAt: '2026-12-01',
};
const validAgent = {
  id: 'a1', clientId: 'c1', name: 'My Agent', greeting: 'Hello', knowledge: 'Q: x A: y',
  voice: 'Female — English (demo)', llmKey: '', voiceKey: '', active: true, demo: true,
  industry: 'Salon & Beauty', agentType: 'both', status: 'active',
  voiceGoal: 'Book', chatbotGoal: 'Answer', firstMessage: 'Hello',
  systemPrompt: 'Prompt', personalityDefault: true, timezone: 'Asia/Karachi',
  language: 'English', llmModel: 'gemini-3.5-flash-lite', responsiveness: 50,
  voiceProvider: 'OpenAI', voiceName: 'Alloy',
  dataFields: [
    { key: 'name', label: 'Name', enabled: true },
    { key: 'x', label: 'X', enabled: false, custom: true },
  ],
  widget: {
    size: 'custom', icon: 'upload', avatarUrl: 'https://x.example/a.png',
    shade: '#0e7490', theme: 'Ocean', customColor: '#123456', customWidth: 420,
    iconUrl: 'data:image/png;base64,AAAA', position: 'left',
    bot: { goal: 'Book', offlineMessage: 'Away', leadCapture: false },
  },
  callsCount: 3, chatsCount: 2, createdAt: '2026-12-01',
  botLeadCapture: false, smsEnabled: false,
};
const stateWith = (patch) => ({
  ...structuredClone(seed),
  clients: [structuredClone(validClient)],
  agents: [structuredClone(validAgent)],
  ...patch,
});
const json = (v) => JSON.parse(JSON.stringify(v));

// ---- valid data is untouched ----

test('valid saved demo state round-trips byte-identical', () => {
  const saved = stateWith({
    brand: { name: 'My Brand', accent: '#3f3f46', logoUrl: 'https://x.example/l.png', currency: 'PKR', payJazzcash: '0300' },
    settings: { ...seedSettings, yearlyFeePkr: 50000, foundingFeePkr: 40000, usdPkrRate: 300 },
    chats: { c1: [{ role: 'user', text: 'hi', at: '2026-12-23 10:00' }] },
    payments: [{ id: 'p1', clientId: 'c1', label: 'Dec', amount: 499, method: 'Bank', status: 'Paid', at: '2026-12-01', demo: true }],
    leads: [{ id: 'l1', clientId: 'c1', name: 'A', phone: '1', note: '', collectedData: { name: 'A' }, at: '2026-12-01', demo: true }],
    calls: [{ id: 'call1', clientId: 'c1', caller: '1', summary: 's', durationSec: 84, at: '2026-12-01', demo: true }],
  });
  const out = guard.normalizeDemoState(structuredClone(saved), seed);
  assert.deepEqual(json(out), saved);
  assert.equal(JSON.stringify(out), JSON.stringify(saved));
});

test('legacy agent missing Phase 1.1 fields still gets them filled', () => {
  const legacy = { id: 'a1', clientId: 'c1', name: 'Old', greeting: 'Hi', knowledge: 'fact', active: false };
  const a = guard.normalizeDemoAgent(legacy, 'My Salon');
  assert.equal(a.status, 'paused');
  assert.equal(a.active, false);
  assert.equal(a.firstMessage, 'Hi');
  assert.ok(a.systemPrompt.includes('My Salon'));
  assert.equal(a.widget.size, 'normal');
  assert.ok(a.dataFields.length > 0);
  assert.equal(a.callsCount, 0);
});

// ---- corrupt agent / client ----

test('corrupt widget in the demo store normalises via the shared guard', () => {
  const a = guard.normalizeDemoAgent(
    { ...validAgent, widget: { avatarUrl: 123, size: 'huge', bot: { leadCapture: 'false', offlineMessage: 42 } } },
    'My Salon',
  );
  assert.equal(a.widget.avatarUrl, '');
  assert.equal(a.widget.size, 'normal');
  assert.equal(a.widget.bot.leadCapture, false);
  assert.equal(a.widget.bot.offlineMessage, undefined);
});

test('corrupt agent fields repair instead of crashing or staying truthy', () => {
  const a = guard.normalizeDemoAgent({
    ...validAgent,
    name: { x: 1 }, knowledge: 42, greeting: null, dataFields: 'abc',
    callsCount: '7', chatsCount: -3, responsiveness: 'high', status: 'bogus',
    active: true, botLeadCapture: 'false', smsEnabled: 'false',
    personalityDefault: 'false', llmModel: 123, agentType: 'bogus',
    voiceProvider: 'bogus', language: 42, timezone: '', llmKey: 'secret',
    transferActions: 'oops', knowledgeItems: [{ question: 1, answer: 'A', channel: 'bogus' }, null],
  }, 'My Salon');
  assert.equal(a.name, 'Assistant');
  assert.equal(a.knowledge, '');
  assert.equal(a.greeting, '');
  assert.ok(Array.isArray(a.dataFields) && a.dataFields.length > 0);
  assert.equal(a.callsCount, 7);
  assert.equal(a.chatsCount, 0);
  assert.equal(a.responsiveness, 50);
  assert.equal(a.status, 'active'); // bogus status falls back to the active flag
  assert.equal(a.botLeadCapture, false);
  assert.equal(a.smsEnabled, false);
  assert.equal(a.personalityDefault, false);
  assert.equal(a.llmModel, 'gemini-3.5-flash-lite'); // numeric model no longer throws
  assert.equal(a.agentType, 'both');
  assert.equal(a.voiceProvider, 'OpenAI');
  assert.equal(a.language, 'English');
  assert.ok(a.timezone.length > 0);
  assert.equal(a.llmKey, ''); // stored key still scrubbed
  assert.equal(a.transferActions, undefined);
  assert.deepEqual(a.knowledgeItems, [{ question: '', answer: 'A', channel: 'both' }]);
});

test('dataFields: "false" disables, junk entries drop, empty resets to defaults', () => {
  const fields = guard.normalizeDemoDataFields([
    { key: 'name', label: 'Name', enabled: 'false' },
    { key: 1, label: 'Bad', enabled: true },
    null,
    { key: 'phone', label: 'Phone' },
  ]);
  assert.deepEqual(fields, [
    { key: 'name', label: 'Name', enabled: false },
    { key: 'phone', label: 'Phone', enabled: true },
  ]);
  assert.ok(guard.normalizeDemoDataFields('abc').length > 0);
  assert.ok(guard.normalizeDemoDataFields([]).length > 0);
});

test('corrupt client fields repair; id-less entries drop alone', () => {
  const c = guard.normalizeDemoClient({
    ...validClient, businessName: { x: 1 }, monthlyPrice: '499',
    type: 'bogus', status: 'bogus', demo: 'false', contactEmail: 42,
  });
  assert.equal(c.businessName, 'Business');
  assert.equal(c.monthlyPrice, 499);
  assert.equal(c.type, 'other');
  assert.equal(c.status, undefined);
  assert.equal(c.demo, false);
  assert.equal(c.contactEmail, undefined);
  assert.equal(guard.normalizeDemoClient(null), null);
  assert.equal(guard.normalizeDemoClient({ businessName: 'No id' }), null);
  assert.equal(guard.normalizeDemoAgent(null, 'B'), null);
  assert.equal(guard.normalizeDemoAgent({ id: 'a1' }, 'B'), null);
});

// ---- corrupt state shape ----

test('one corrupt entry no longer resets the whole demo', () => {
  const out = guard.normalizeDemoState(stateWith({
    agents: [null, structuredClone(validAgent), { id: 42 }],
    clients: [null, structuredClone(validClient)],
  }), seed);
  assert.equal(out.clients.length, 1);
  assert.equal(out.clients[0].businessName, 'My Salon');
  assert.equal(out.agents.length, 1);
  assert.equal(out.agents[0].name, 'My Agent');
});

test('corrupt collections/chats fall back instead of reaching the UI', () => {
  const out = guard.normalizeDemoState(stateWith({
    payments: 'oops', leads: { a: 1 }, chats: 'oops', bookings: 42,
    phoneSetups: 'oops', webhooks: [null, { id: 'w1', url: 'https://x.example', events: ['lead_captured', 'bogus'], active: 'false', demo: true, createdAt: '' }],
    calls: [{ id: 'call1', clientId: 'c1', caller: '1', summary: 's', durationSec: '84', at: '', demo: true, transcript: [{ who: 'bogus', text: 'hi' }, { who: 'user', text: 42 }] }],
    chatsByAgent: { a1: 'oops', a2: [{ role: 'bogus', text: 'hi', at: 42 }, { role: 'user', text: 42 }] },
  }), seed);
  assert.deepEqual(out.payments, seed.payments);
  assert.deepEqual(out.leads, seed.leads);
  assert.deepEqual(out.chats, {});
  assert.deepEqual(out.bookings, []);
  assert.deepEqual(out.phoneSetups, []);
  assert.deepEqual(out.webhooks[0].events, ['lead_captured']);
  assert.equal(out.webhooks[0].active, false);
  assert.equal(out.calls[0].durationSec, 84);
  assert.deepEqual(out.calls[0].transcript, [{ who: 'agent', text: 'hi' }]);
  assert.deepEqual(json(out.chatsByAgent), { a2: [{ role: 'agent', text: 'hi', at: '' }] });
});

test('corrupt money/status in collections cannot read as paid/connected', () => {
  const out = guard.normalizeDemoState(stateWith({
    payments: [{ id: 'p1', clientId: 'c1', label: 'x', amount: '499', method: 'bogus', status: 'bogus', at: '', demo: true }],
    paymentLinks: [{ id: 'pl1', token: 't', sellerId: '', clientId: 'c1', label: 'x', amountPkr: 'x', method: 'Bank', status: 'bogus', createdAt: '', demo: true }],
    phoneSetups: [{ id: 'ph1', agentId: 'a1', kind: 'bogus', country: 'PK', status: 'bogus', createdAt: '', demo: true }],
    promoCodes: [{ id: 'pr1', code: 'X', percentOff: '150', active: 'false', createdAt: '', demo: true }],
    leads: [{ id: 'l1', clientId: 'c1', name: 42, phone: '1', note: '', collectedData: 'oops', at: '', demo: true }],
  }), seed);
  assert.equal(out.payments[0].amount, 499);
  assert.equal(out.payments[0].method, 'Other');
  assert.equal(out.payments[0].status, 'Pending');
  assert.equal(out.paymentLinks[0].amountPkr, 0);
  assert.equal(out.paymentLinks[0].status, 'cancelled');
  assert.equal(out.phoneSetups[0].status, 'setup_pending');
  assert.equal(out.promoCodes[0].percentOff, 100);
  assert.equal(out.promoCodes[0].active, false);
  assert.equal(out.leads[0].name, '');
  assert.equal(out.leads[0].collectedData, undefined);
});

test('corrupt brand/settings repair; saved mono accent preserved', () => {
  const out = guard.normalizeDemoState(stateWith({
    brand: { name: 42, logoUrl: 123, accent: '#3f3f46' },
    settings: { yearlyFeePkr: 'abc', usdPkrRate: -5, supportEmail: 42, foundingFeePkr: 'x', phonePriceUsd: '7' },
  }), seed);
  assert.equal(out.brand.name, seed.brand.name);
  assert.equal(out.brand.logoUrl, '');
  assert.equal(out.brand.accent, '#3f3f46');
  assert.equal(out.settings.yearlyFeePkr, seedSettings.yearlyFeePkr);
  assert.equal(out.settings.usdPkrRate, null); // honestly unset, not -5
  assert.equal(out.settings.supportEmail, null);
  assert.equal(out.settings.foundingFeePkr, null);
  assert.equal(out.settings.phonePriceUsd, 7);
  const badAccent = guard.normalizeDemoBrand({ accent: 'red' }, seed.brand);
  assert.equal(badAccent.accent, '#111111');
});

test('not a demo state at all still falls back to the seed (null)', () => {
  assert.equal(guard.normalizeDemoState(null, seed), null);
  assert.equal(guard.normalizeDemoState('oops', seed), null);
  assert.equal(guard.normalizeDemoState({ clients: 'oops', agents: [] }, seed), null);
  assert.equal(guard.normalizeDemoState({ clients: [] }, seed), null);
  // A seller who deleted every client/agent keeps the empty lists.
  const empty = guard.normalizeDemoState({ clients: [], agents: [] }, seed);
  assert.deepEqual(empty.clients, []);
  assert.deepEqual(empty.agents, []);
});

// ---- wiring ----

test('store loadState/normalizeAgent delegate to the guard', () => {
  assert.ok(store.includes("import { normalizeDemoAgent, normalizeDemoState } from './demoStoreGuard';"));
  assert.ok(store.includes('return normalizeDemoState(parsed, buildSeed()) ?? buildSeed();'));
  assert.ok(store.includes('return normalizeDemoAgent(a, businessName) ?? a;'));
  // The old unchecked widget spread is gone.
  assert.ok(!store.includes('...(a.widget ?? {})'));
});
