// Gap-hunt 2026-12-23h (batch B): Edit Agent entry-tab distinction.
// Gap: the studio sub-tab persists per agent (draft tab + 'studio-tab'
// tab-draft), and Dashboard's openStudio carried no entry intent, so
// Agents list "Edit Agent" reopened wherever the seller last was
// (e.g. Chatbot Builder / Connect) instead of the Agent tab.
// Fix: Dashboard passes an explicit entryTab ('agent' from Edit
// Agent and from just-created agents); reload / nav-return carry no
// entry intent and keep restoring the persisted sub-tab. Entry
// intent beats the draft tab (the draft autosaves on mount even
// with no edits, so draft-first would nullify the fix); draft field
// values still restore untouched.
// Run: node --test tests/gap-hunt-2026-12-23h.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dashboard = read('src/views/Dashboard.tsx');
const studio = read('src/components/AgentStudio.tsx');

// Pull the real resolver out of AgentStudio.tsx and run it, so the
// precedence below is the shipped code, not a copy of it.
function loadResolver() {
  const start = studio.indexOf('export function resolveInitialStudioTab(');
  assert.ok(start >= 0, 'resolveInitialStudioTab exists');
  const end = studio.indexOf('\n}\n', start);
  assert.ok(end > start, 'resolver body found');
  const src = studio.slice(start, end + 2)
    .replace('export function', 'function')
    .replace('entryTab: StudioTab | null | undefined,', 'entryTab,')
    .replace('draftTab: unknown,', 'draftTab,')
    .replace('persistedTab: unknown,', 'persistedTab,')
    .replace('): StudioTab {', ') {')
    .replace('const valid = (t: unknown): t is StudioTab =>', 'const valid = (t) =>');
  const tabs = [...studio.matchAll(/\{ tab: '([a-z]+)', label:/g)].map((m) => ({ tab: m[1] }));
  assert.ok(tabs.length >= 10, 'studio tabs parsed');
  return new Function('STUDIO_TABS', `${src}\nreturn resolveInitialStudioTab;`)(tabs);
}
const resolve = loadResolver();

test('resolver: explicit entry intent wins over draft and persisted tab', () => {
  // Edit Agent after last leaving the studio on Chatbot/Connect.
  assert.equal(resolve('agent', 'chatbot', 'chatbot'), 'agent');
  assert.equal(resolve('agent', 'connect', 'connect'), 'agent');
  // A chatbot-specific entry would land on Chatbot Builder.
  assert.equal(resolve('chatbot', 'agent', 'agent'), 'chatbot');
  assert.equal(resolve('agent', undefined, undefined), 'agent');
});

test('resolver: no entry intent (reload / nav-return) restores as before', () => {
  assert.equal(resolve(null, 'chatbot', 'connect'), 'chatbot'); // draft tab first
  assert.equal(resolve(undefined, undefined, 'connect'), 'connect'); // then persisted
  assert.equal(resolve(null, undefined, undefined), 'agent');
  // Legacy/corrupt values never open a non-existent tab.
  assert.equal(resolve(null, 'bogus', 'connect'), 'agent');
  assert.equal(resolve(null, undefined, 'bogus'), 'agent');
  assert.equal(resolve('bogus', 'chatbot', 'connect'), 'chatbot');
});

test('dashboard: Edit Agent passes explicit agent entry intent', () => {
  assert.ok(dashboard.includes("onClick={() => p.onOpenStudio(a.id, 'agent')}>Edit Agent</button>"));
  assert.ok(dashboard.includes('onOpenStudio: (agentId: string, entryTab?: StudioTab) => void'));
  // Just-created agents (guided/form onCreated -> openStudio) also
  // land on the Agent tab by default.
  assert.ok(dashboard.includes("function openStudio(agentId: string, entryTab: StudioTab = 'agent')"));
  assert.ok(dashboard.includes('setStudioEntryTab(entryTab);'));
  assert.ok(dashboard.includes('entryTab={studioEntryTab}'));
});

test('dashboard: entry intent is session-only and consumed after mount', () => {
  // Starts null (reload/nav restore has no intent) and is never
  // written into the persisted nav state.
  assert.ok(dashboard.includes('useState<StudioTab | null>(null)'));
  assert.ok(!/saveDashboardNav\([^)]*studioEntryTab/.test(dashboard));
  // Consumed once the studio mounted with it, so a same-session
  // remount (workspace reload) restores instead of re-applying.
  assert.ok(dashboard.includes('if (studioEntryTab && studioAgentId) setStudioEntryTab(null);'));
  // Back and nav-tab switches clear any stale intent.
  assert.ok(dashboard.includes('onBack={() => { setStudioId(null); setStudioEntryTab(null); }}'));
  assert.ok((dashboard.match(/setStudioEntryTab\(null\)/g) ?? []).length >= 3);
  // Studio remounts per agent so the entry initializer always runs.
  assert.ok(dashboard.includes('key={studioAgent.id}'));
});

test('studio: initializer uses resolver; entry tab also persisted on mount', () => {
  assert.ok(studio.includes('entryTab?: StudioTab | null;'));
  assert.ok(studio.includes('resolveInitialStudioTab(\n    p.entryTab,'));
  assert.ok(studio.includes("loadTabDraft<{ studioTab?: string }>('studio-tab', a.id)?.studioTab"));
  // Reload immediately after opening restores the tab on screen.
  assert.ok(studio.includes("saveTabDraft('studio-tab', a.id, { studioTab: p.entryTab }, false);"));
  // Manual tab switches still persist exactly as before.
  assert.ok(studio.includes("saveTabDraft('studio-tab', a.id, { studioTab: tab }, false);"));
  // Draft field restore is untouched by the entry-tab change.
  assert.ok(studio.includes('const [savedDraft] = useState<Record<string, unknown> | null>(() => loadStudioDraft(a.id));'));
});
