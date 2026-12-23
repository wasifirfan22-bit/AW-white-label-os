// Gap-hunt wave 2026-12-21 (eighth run): every AI Home build chat shared
// ONE seller-keyed guided draft — opening an older build showed another
// build's half-filled form, and "+ New Chat" deleted the in-progress
// build. Drafts are now per build chat (Agents tab has its own scope),
// the legacy shared draft is claimed once, and New Chat deletes nothing.
// Run: node tests/gap-hunt-2026-12-21g.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const {
  saveGuidedDraft, loadGuidedDraft, guidedChatDraftId,
  guidedDashboardDraftId, loadGuidedDraftWithLegacy,
} = await import('../src/lib/drafts.ts');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const draft = (businessName) => ({
  step: 'form', industry: 'salon', businessName, agentName: 'Ava',
  website: '', goal: 'Book', webLines: [], webSource: 'website', pasteText: '',
});

check('each build chat gets its own draft scope', () => {
  assert.notEqual(guidedChatDraftId('s1', 'chat-a'), guidedChatDraftId('s1', 'chat-b'));
  assert.notEqual(guidedChatDraftId('s1', 'chat-a'), guidedChatDraftId('s2', 'chat-a'));
  assert.notEqual(guidedDashboardDraftId('s1'), guidedChatDraftId('s1', 'chat-a'));
});

check('two builds no longer overwrite each other', () => {
  saveGuidedDraft(guidedChatDraftId('s1', 'chat-a'), draft('Rose Salon'));
  saveGuidedDraft(guidedChatDraftId('s1', 'chat-b'), draft('City Clinic'));
  assert.equal(loadGuidedDraft(guidedChatDraftId('s1', 'chat-a')).businessName, 'Rose Salon');
  assert.equal(loadGuidedDraft(guidedChatDraftId('s1', 'chat-b')).businessName, 'City Clinic');
});

check('legacy shared draft is claimed once, never duplicated', () => {
  saveGuidedDraft('s9', draft('Legacy Bakery'));
  const claimed = loadGuidedDraftWithLegacy(guidedChatDraftId('s9', 'chat-a'), 's9');
  assert.equal(claimed.businessName, 'Legacy Bakery');
  assert.equal(loadGuidedDraft('s9'), null, 'legacy key cleared after claim');
  assert.equal(loadGuidedDraftWithLegacy(guidedChatDraftId('s9', 'chat-b'), 's9'), null,
    'second build does not resurrect the same draft');
  assert.equal(loadGuidedDraft(guidedChatDraftId('s9', 'chat-a')).businessName, 'Legacy Bakery');
});

check('a scope with its own draft never touches the legacy one', () => {
  saveGuidedDraft('s7', draft('Legacy Gym'));
  saveGuidedDraft(guidedDashboardDraftId('s7'), draft('Dashboard Cafe'));
  const got = loadGuidedDraftWithLegacy(guidedDashboardDraftId('s7'), 's7');
  assert.equal(got.businessName, 'Dashboard Cafe');
  assert.equal(loadGuidedDraft('s7').businessName, 'Legacy Gym', 'legacy left for its own surface');
});

check('AI Home wires per-chat drafts; a new build cannot claim the legacy draft', () => {
  const ai = read('src/views/AIHome.tsx');
  assert.ok(ai.includes('draftId={guidedChatDraftId(p.sellerId ?? \'demo\', active.id)}'));
  assert.ok(ai.includes('legacyDraftId={legacyClaimFor === active.id ? (p.sellerId ?? \'demo\') : undefined}'));
  const startBuild = ai.slice(ai.indexOf('function startBuild'), ai.indexOf('function startFinder'));
  assert.ok(startBuild.includes('setLegacyClaimFor(null)'), 'fresh build opens blank');
  const openChat = ai.slice(ai.indexOf('function openChat'), ai.indexOf('function toggleMic'));
  assert.ok(openChat.includes('setLegacyClaimFor(c.id)'), 'reopened build may claim its legacy draft');
});

check('New Chat no longer deletes an in-progress build', () => {
  const ai = read('src/views/AIHome.tsx');
  const newChat = ai.slice(ai.indexOf('function newChat'), ai.indexOf('function openChat'));
  assert.ok(!newChat.includes('clearGuidedDraft'), 'draft survives New Chat');
  assert.ok(!newChat.includes('saveGuidedAgentType'), 'agent type survives New Chat');
});

check('returning to a build chat restores its type and prompt bubble', () => {
  const ai = read('src/views/AIHome.tsx');
  assert.ok(ai.includes('initialAgentType={active.agentType ?? initialType}'));
  assert.ok(ai.includes('{seedPrompt || active.prompt}'), 'prompt bubble survives reload');
});

check('Agents-tab builder has its own scope and sign-out clears agent-type keys', () => {
  const dash = read('src/views/Dashboard.tsx');
  assert.ok(dash.includes('draftId={guidedDashboardDraftId(p.draftId ?? \'demo\')} legacyDraftId={p.draftId ?? \'demo\'}'));
  assert.ok(read('src/lib/auth.ts').includes("'aw-guided-agent-type:'"));
});

console.log(`\n${passed} checks passed`);
