// Gap-hunt wave 2026-12-21 (third run): dashboard tab form drafts.
// Clients / Prospects / Support forms unmount on tab switch and used to
// wipe half-typed input. Run: node tests/gap-hunt-2026-12-21c.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

// Minimal localStorage so the pure draft helpers run in node.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const { tabDraftKey, loadTabDraft, saveTabDraft, clearTabDraft } = await import('../src/lib/drafts.ts');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dash = read('src/views/Dashboard.tsx');
const auth = read('src/lib/auth.ts');

check('tab draft round-trips per scope and per seller', () => {
  saveTabDraft('client-new', 'seller1', { name: 'Bright Salon', city: 'London' }, false);
  assert.deepEqual(loadTabDraft('client-new', 'seller1'), { name: 'Bright Salon', city: 'London' });
  assert.equal(loadTabDraft('client-new', 'seller2'), null);
  assert.equal(loadTabDraft('prospect-new', 'seller1'), null);
  assert.equal(tabDraftKey('client-new', ''), 'awsp_tab_draft_v1:client-new:demo');
});

check('empty form clears the stored draft instead of resurrecting it', () => {
  saveTabDraft('client-new', 'seller1', { name: '' }, true);
  assert.equal(loadTabDraft('client-new', 'seller1'), null);
  saveTabDraft('support-replies', 'seller1', { c1: 'hello' }, false);
  clearTabDraft('support-replies', 'seller1');
  assert.equal(loadTabDraft('support-replies', 'seller1'), null);
});

check('corrupt stored draft reads as null, never throws', () => {
  store.set(tabDraftKey('client-new', 'seller9'), '{not json');
  assert.equal(loadTabDraft('client-new', 'seller9'), null);
});

check('Clients tab restores + autosaves the new-client form', () => {
  assert.match(dash, /readClientDraft\(draftId\)/);
  assert.match(dash, /saveTabDraft\('client-new', draftId,/);
  // Corrupt/foreign type values fall back instead of breaking the select.
  assert.match(dash, /CLIENT_TYPES\.includes\(d\.type as BusinessType\)/);
});

check('editing a client never overwrites the new-client draft', () => {
  // Edit saves to its own 'client-edit' draft scope, never 'client-new'.
  assert.match(dash, /if \(editingId\) \{\s*\n\s*saveTabDraft\('client-edit', draftId,/);
  // Cancel and edit-save bring the half-typed new-client form back.
  assert.equal((dash.match(/restoreClientDraft\(\);/g) || []).length >= 2, true);
});

check('Prospects and Support replies autosave and restore', () => {
  assert.match(dash, /saveTabDraft\('prospect-new', draftId,/);
  assert.match(dash, /INDUSTRIES\.some\(\(i\) => i\.name === savedProspect\?\.industry\)/);
  assert.match(dash, /saveTabDraft\('support-replies', draftId,/);
  assert.match(dash, /loadTabDraft<Record<string, unknown>>\('support-replies', draftId\)/);
});

check('tab drafts are keyed by the signed-in seller, demo otherwise', () => {
  assert.equal((dash.match(/draftId=\{sellerIdForLink \|\| sellerEmail \|\| 'demo'\}/g) || []).length >= 4, true);
});

check('sign-out clears tab drafts with the other seller-scoped keys', () => {
  assert.match(auth, /'awsp_tab_draft_v1', \/\/ clients\/prospects\/support tab form drafts/);
});

check('no payment or key fields are persisted as tab drafts', () => {
  const tabDraftCalls = dash.match(/saveTabDraft\([^)]*\)/g) || [];
  for (const call of tabDraftCalls) {
    assert.doesNotMatch(call, /payBank|payAccount|payJazz|payEasy|ownKey|apiKey/i);
  }
});

console.log(`\n${passed} checks passed`);
