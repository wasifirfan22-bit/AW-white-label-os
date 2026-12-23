// Gap-hunt 2026-12-23al (batch A: AI Home intent + guided builder).
// Probe-confirmed before the fix:
// - Build intent was verb-AND-noun anywhere: "don't build an agent",
//   "how much does it cost to build an agent?", "make sure my
//   chatbot answers in Urdu", "my new agent is not answering calls"
//   and "cancel the agent build" all opened a fresh build, while
//   "agent banao" / "ایجنٹ بناؤ" (Roman Urdu / Urdu script) never
//   did. "build a chatbot, not a call agent" detected type 'both'.
// - Read-website in flight + tab/chat switch: GuidedBuilder
//   unmounted, the result landed in a dead component, returning
//   showed idle with no facts. Same for pasted-text building. The
//   300ms draft autosave debounce also lost the last edit on an
//   immediate tab switch (no unmount flush).
// - Identical repeated chat messages collapsed: mergeChatMessages
//   set-deduped on role+timestamp+text, so "yes" twice (or the same
//   greeting in two sessions / legacy no-timestamp rows) became one.
// Run: node --test tests/gap-hunt-2026-12-23al.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const { isBuildIntent, detectAgentType } = await import('../src/lib/aiHomeIntent.ts');
const guidedRead = await import('../src/lib/guidedRead.ts');
const drafts = await import('../src/lib/drafts.ts');
const chatPersist = await import('../src/lib/chatPersist.ts');
const aiHome = readFileSync(new URL('../src/views/AIHome.tsx', import.meta.url), 'utf8');

test('intent: negation cancels the build (EN / Roman Urdu / Urdu script)', () => {
  for (const s of [
    "don't build an agent",
    'do not create a chatbot',
    'never make a bot',
    'cancel the agent build',
    'agent mat banao',
    'chatbot nahi banana',
    'agent nahi chahiye',
    'ایجنٹ مت بناؤ',
    'ایجنٹ نہیں چاہیے',
    "I don't want a new agent",
  ]) assert.equal(isBuildIntent(s), false, s);
});

test('intent: real build requests still build, incl. Roman Urdu / Urdu', () => {
  for (const s of [
    'Build AI Call Agent',
    'build an agent for my salon',
    'create a chatbot',
    'make an agent',
    'set up a call agent',
    'can you build an agent for my salon?',
    'I want a new agent',
    'mujhe new agent chahiye',
    'agent banao',
    'chatbot bana do',
    'mujhe ek agent chahiye',
    'ایجنٹ بناؤ',
    'ایجنٹ چاہیے',
    // Negation about something else / after the verb is not a cancel.
    "build an agent that doesn't miss calls",
    "I don't want to miss calls, build an agent",
    'no, build an agent',
    "don't build a call agent, build a chatbot",
  ]) assert.equal(isBuildIntent(s), true, s);
});

test('intent: questions and edits about an agent do not open a build', () => {
  for (const s of [
    'how much does it cost to build an agent?',
    'how do I build an agent?',
    'what is the price of a chatbot?',
    'agent banane ki price kya hai?',
    'make sure my chatbot answers in Urdu',
    'make the agent speak Urdu',
    'my new agent is not answering calls',
    'build a website for my salon',
    'show me a demo of your chatbot',
    '',
  ]) assert.equal(isBuildIntent(s), false, s);
});

test('detectAgentType: negated type clause does not count', () => {
  assert.equal(detectAgentType('build a chatbot, not a call agent'), 'chat');
  assert.equal(detectAgentType('call agent nahi chahiye, chatbot banao'), 'chat');
  assert.equal(detectAgentType('build a call agent'), 'voice');
  assert.equal(detectAgentType('build both'), 'both');
  assert.equal(detectAgentType('build an agent'), 'both');
  assert.equal(detectAgentType('ایجنٹ بناؤ'), 'both');
});

const meta = {
  kind: 'website', site: 'https://salon.example', businessName: 'Glow Salon',
  industry: 'Salon & Beauty', pasteText: '',
};
function seedDraft(key, patch = {}) {
  drafts.saveGuidedDraft(key, {
    step: 'form', industry: 'Salon & Beauty', businessName: 'Glow Salon',
    agentName: 'Sara', website: 'salon.example', goal: 'Book appointments',
    webLines: [], webSource: 'website', pasteText: '', ...patch,
  });
}

test('guidedRead: settle merges facts into the saved draft, fields preserved', async () => {
  store.clear();
  seedDraft('k1');
  const entry = guidedRead.registerGuidedRead('k1', meta, async () => ({
    ok: true, lines: ['Haircut Rs 800', 'Haircut Rs 800', 'Open 11-9'],
    source: 'website', note: '2 facts', showPaste: false,
  }));
  const outcome = await entry.promise;
  assert.equal(outcome.ok, true);
  const draft = drafts.loadGuidedDraft('k1');
  assert.deepEqual(draft.webLines, ['Haircut Rs 800', 'Open 11-9']);
  assert.equal(draft.agentName, 'Sara', 'other fields preserved');
  assert.equal(draft.goal, 'Book appointments');
});

test('guidedRead: identical in-flight read is joined, not fetched twice', async () => {
  store.clear();
  seedDraft('k2');
  let runs = 0;
  let release;
  const run = () => { runs += 1; return new Promise((r) => { release = r; }); };
  const a = guidedRead.registerGuidedRead('k2', meta, run);
  const b = guidedRead.registerGuidedRead('k2', meta, run);
  assert.equal(a, b);
  release({ ok: false, lines: [], source: 'website', note: 'no', showPaste: true });
  await a.promise;
  assert.equal(runs, 1);
  // Failed outcome stays registered for the remount pickup.
  assert.equal(guidedRead.getPendingGuidedRead('k2')?.outcome?.ok, false);
  guidedRead.clearPendingGuidedRead('k2');
});

test('guidedRead: invalidated or cleared-draft reads never write facts', async () => {
  store.clear();
  seedDraft('k3');
  let release;
  const entry = guidedRead.registerGuidedRead('k3', meta,
    () => new Promise((r) => { release = r; }));
  guidedRead.clearPendingGuidedRead('k3', entry); // seller changed a field
  release({ ok: true, lines: ['Stale fact'], source: 'website', note: '', showPaste: false });
  await entry.promise;
  assert.deepEqual(drafts.loadGuidedDraft('k3').webLines, []);

  // Draft cleared (agent created) while reading: no resurrection.
  seedDraft('k4');
  const e2 = guidedRead.registerGuidedRead('k4', meta, async () => ({
    ok: true, lines: ['Fact'], source: 'website', note: '', showPaste: false,
  }));
  drafts.clearGuidedDraft('k4');
  await e2.promise;
  assert.equal(drafts.loadGuidedDraft('k4'), null);

  // Business changed in the stored draft: facts for the old one drop.
  seedDraft('k5', { businessName: 'Other Salon' });
  assert.equal(guidedRead.mergeGuidedReadIntoDraft('k5', meta, {
    ok: true, lines: ['Fact'], source: 'website', note: '', showPaste: false,
  }), false);
  assert.deepEqual(drafts.loadGuidedDraft('k5').webLines, []);
});

test('guidedRead: a throwing read settles as an honest failure', async () => {
  store.clear();
  seedDraft('k6');
  const entry = guidedRead.registerGuidedRead('k6', meta, async () => { throw new Error('boom'); });
  const outcome = await entry.promise;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.showPaste, true);
  guidedRead.clearPendingGuidedRead('k6');
});

test('mergeChatMessages: identical repeats survive, reload copies merge', () => {
  const yes = { role: 'user', text: 'yes', at: '' };
  // Two genuine repeats in one transcript stay two.
  assert.equal(chatPersist.mergeChatMessages([], [yes, yes]).length, 2);
  // Same transcript reloaded (live + stored) stays two, not four.
  assert.equal(chatPersist.mergeChatMessages([yes, yes], [yes, yes]).length, 2);
  // A third repeat arriving later is kept.
  assert.equal(chatPersist.mergeChatMessages([yes, yes], [yes, yes, yes]).length, 3);
  // Same greeting in two sessions (chatRowsToRecord) stays two.
  const rec = chatPersist.chatRowsToRecord([
    { client_id: 'c1', created_at: '2026-01-01', messages: [{ role: 'agent', text: 'Welcome!', at: '' }] },
    { client_id: 'c1', created_at: '2026-01-02', messages: [{ role: 'agent', text: 'Welcome!', at: '' }] },
  ]);
  assert.equal(rec.c1.length, 2);
});

test('AIHome wiring: intent helper, pending-read pickup, unmount flush', () => {
  assert.match(aiHome, /from '\.\.\/lib\/aiHomeIntent'/);
  assert.match(aiHome, /isBuildIntent\(text\)/);
  assert.doesNotMatch(aiHome, /function isBuildIntent/);
  assert.match(aiHome, /getPendingGuidedRead\(draftKey\)/);
  assert.match(aiHome, /registerGuidedRead\(draftKey, meta, run\)/);
  // Unmounted apply must not consume the outcome.
  assert.match(aiHome, /if \(!mountedRef\.current\) return;/);
  // Unmount flush guarded by the deliberate-clear flag.
  assert.match(aiHome, /draftClearedRef\.current = true;/);
  assert.match(aiHome, /!draftClearedRef\.current && draftRef\.current\.step !== 'done'/);
});
