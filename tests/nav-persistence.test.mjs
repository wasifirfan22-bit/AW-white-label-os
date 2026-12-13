// Navigation/draft persistence (Wasif bug 2026-12-13): leaving the
// app and returning restarted at the beginning/demo, losing setup.
// Run: node tests/nav-persistence.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Minimal localStorage shim before importing the libs.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const {
  loadDashboardNav, saveDashboardNav, loadLastRoute, saveLastRoute,
  clearLastRoute, isRestorableRoute, loadAiHomeActiveChat, saveAiHomeActiveChat,
} = await import('../src/lib/navState.ts');
const {
  saveStudioDraft, loadStudioDraft, clearStudioDraft,
  saveGuidedDraft, loadGuidedDraft,
} = await import('../src/lib/drafts.ts');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

check('dashboard tab + studio agent survive reload (roundtrip)', () => {
  saveDashboardNav('seller@x.com', { tab: 'agents', studioId: 'agent-9' });
  assert.deepEqual(loadDashboardNav('seller@x.com'), { tab: 'agents', studioId: 'agent-9' });
  assert.deepEqual(loadDashboardNav('other@x.com'), { tab: 'home', studioId: null });
});

check('garbage nav state falls back home, never crashes', () => {
  store.set('aw-dashboard-nav-v1:demo', '{"tab":"evil","studioId":42}');
  assert.deepEqual(loadDashboardNav('demo'), { tab: 'home', studioId: null });
  store.set('aw-dashboard-nav-v1:demo', 'not json');
  assert.deepEqual(loadDashboardNav('demo'), { tab: 'home', studioId: null });
});

check('last signed-in route restored, public routes never hijack', () => {
  saveLastRoute('#/dashboard');
  assert.equal(loadLastRoute(), '#/dashboard');
  saveLastRoute('#/pricing');
  assert.equal(loadLastRoute(), '#/dashboard', 'public route not stored');
  assert.equal(isRestorableRoute('#/owner'), true);
  assert.equal(isRestorableRoute('#/pay/tok'), false);
  clearLastRoute();
  assert.equal(loadLastRoute(), null);
});

check('AI Home active chat persists and clears', () => {
  saveAiHomeActiveChat('s1', 'chat-3');
  assert.equal(loadAiHomeActiveChat('s1'), 'chat-3');
  saveAiHomeActiveChat('s1', null);
  assert.equal(loadAiHomeActiveChat('s1'), null);
});

check('studio unsaved-edit draft roundtrip + clear on save', () => {
  saveStudioDraft('agent-9', { name: 'Edited', botGoal: 'Book more', studioTab: 'chatbot' });
  assert.deepEqual(loadStudioDraft('agent-9'), { name: 'Edited', botGoal: 'Book more', studioTab: 'chatbot' });
  clearStudioDraft('agent-9');
  assert.equal(loadStudioDraft('agent-9'), null);
});

check('guided builder draft still roundtrips', () => {
  saveGuidedDraft('s1', {
    step: 'business', industry: 'salon', businessName: 'Rose', agentName: '',
    website: '', goal: '', webLines: ['Open 9-9'], webSource: 'website', pasteText: '',
  });
  assert.equal(loadGuidedDraft('s1').businessName, 'Rose');
});

check('wiring: dashboard/studio/app/aihome use persistence', () => {
  assert.match(read('src/views/Dashboard.tsx'), /loadDashboardNav/);
  assert.match(read('src/views/Dashboard.tsx'), /saveDashboardNav/);
  assert.match(read('src/components/AgentStudio.tsx'), /loadStudioDraft\(a\.id\)/);
  assert.match(read('src/components/AgentStudio.tsx'), /saveStudioDraft\(a\.id/);
  assert.match(read('src/components/AgentStudio.tsx'), /clearStudioDraft\(a\.id\)/);
  assert.match(read('src/App.tsx'), /loadLastRoute\(\)/);
  assert.match(read('src/views/AIHome.tsx'), /loadAiHomeActiveChat/);
});

check('external links open in new tab (app stays alive)', () => {
  for (const f of ['src/views/AIHome.tsx', 'src/views/Dashboard.tsx', 'src/views/OwnerDashboard.tsx']) {
    const src = read(f);
    const anchors = src.match(/<a[\s\S]*?>/g) ?? [];
    for (const a of anchors) {
      if (/href=\{`https?:|href="https?:/.test(a)) {
        assert.ok(a.includes('target="_blank"'), `${f}: ${a.slice(0, 90)}`);
      }
    }
  }
});

console.log(`\n${passed} passed`);
