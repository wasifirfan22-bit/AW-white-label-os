// Gap-hunt 2026-12-22at: Bot Builder / Bot Setup Business Name + Website
// client patch was fire-and-forget.
// Trace (confirmed in code, no live claim):
// - Dashboard realUpdateClient returns enqueue(...) -> Promise<boolean>;
//   on server error enqueue reloads the workspace from the server (old
//   businessName/website come back), sets the dashboard error banner
//   and resolves false. data.ts updateClient throws on failure (incl.
//   the partial case: name saved, website column missing).
// - AgentStudio declared onUpdateClient as `=> void` and called it
//   un-awaited AFTER clearStudioDraft, then marked the snapshot saved
//   and showed "Studio settings saved" unconditionally. A failed
//   identity patch therefore looked successful, the unsaved indicator
//   cleared, the draft was wiped, and the typed values vanished on
//   reload/remount when the old client row came back.
// Fix: prop type Promise<boolean> | void (demo/local handlers stay
// void and still count as confirmed), applyClientEdits awaits and
// reports false on false/throw, save() only clears draft + snapshot +
// success after the client patch confirms (failure returns false, so
// the Bot Builder modal stays open with the error and typed values),
// publish() awaits too and words partial failure honestly.
// Run: node --test tests/gap-hunt-2026-12-22at.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const studio = read('src/components/AgentStudio.tsx');
const dash = read('src/views/Dashboard.tsx');
const app = read('src/App.tsx');
const demo = read('src/views/DemoDashboard.tsx');

const slice = (src, from, to) => {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `marker not found: ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `end marker not found after ${from}: ${to}`);
  return src.slice(a, b);
};

test('onUpdateClient prop can carry the real-mode confirmation promise', () => {
  assert.match(
    studio,
    /onUpdateClient\?: \(clientId: string, patch: Partial<Omit<Client, 'id' \| 'createdAt' \| 'demo'>>\) => Promise<boolean> \| void;/,
  );
  // Dashboard really does return a boolean promise for this write.
  const realUpdate = slice(dash, 'function realUpdateClient(', 'function realDeleteClient(');
  assert.match(realUpdate, /return enqueue\('Client update', async \(\) => \{ await updateClientRow\(clientId, patch\); \}\);/);
  assert.match(dash, /onUpdateClient: realUpdateClient,/);
  // Demo/local handlers stay void — awaiting undefined must not break them.
  assert.match(app, /function updateClient\(clientId: string[^{]*\{\n\s*setState\(/);
  assert.match(demo, /onUpdateClient=\{\(clientId, patch\) => setState\(/);
});

test('applyClientEdits awaits the patch and only false/throw means failure', () => {
  const fn = slice(studio, 'async function applyClientEdits()', '// Bot Builder identity fields');
  assert.match(fn, /if \(!p\.onUpdateClient \|\| !p\.client\) return true;/);
  assert.match(fn, /if \(Object\.keys\(patch\)\.length === 0\) return true;/);
  assert.match(fn, /const result = await p\.onUpdateClient\(p\.client\.id, patch\);/);
  // void (demo/local) and true both confirm; only explicit false fails.
  assert.match(fn, /return result !== false;/);
  assert.match(fn, /catch \{\n\s*return false;\n\s*\}/);
  // Patch still carries exactly the identity fields, trimmed/compared.
  assert.match(fn, /patch\.businessName = businessName;/);
  assert.match(fn, /patch\.website = normalisedWebsite \|\| undefined;/);
});

test('no fire-and-forget applyClientEdits call remains', () => {
  const calls = studio.match(/applyClientEdits\(\)/g) ?? [];
  const awaited = studio.match(/await applyClientEdits\(\)/g) ?? [];
  // One definition + save() + publish(), every call awaited.
  assert.equal(calls.length, 3);
  assert.equal(awaited.length, 2);
});

test('save() confirms the client patch before draft/snapshot/success', () => {
  const save = slice(studio, 'async function save(): Promise<boolean>', 'async function publish()');
  const order = [
    'const result = await p.onSave(buildAgent());',
    'const clientOk = await applyClientEdits();',
    'if (!clientOk) {',
    'clearStudioDraft(a.id);',
    'setLastSavedSnapshot(currentSnapshot);',
    "'Studio settings saved to your account.'",
  ].map((m) => {
    const i = save.indexOf(m);
    assert.ok(i >= 0, `save() missing: ${m}`);
    return i;
  });
  assert.deepEqual(order, [...order].sort((x, y) => x - y));
  // Failure branch: honest in-place error, typed values kept, false
  // returned BEFORE any draft clear (modal stays open on it).
  const fail = slice(save, 'if (!clientOk) {', 'clearStudioDraft(a.id);');
  assert.match(fail, /Business Name \/ Website change did not confirm/);
  assert.match(fail, /your typed values are kept here/);
  assert.match(fail, /return false;/);
  assert.doesNotMatch(fail, /clearStudioDraft|setLastSavedSnapshot/);
});

test('Bot Builder modal stays open when save() reports the failure', () => {
  assert.match(studio, /const saved = await save\(\);\n\s*if \(saved\) \{ setBotSnapshot\(null\); setBotOpen\(false\); \}/);
});

test('publish() awaits the client patch and words partial failure honestly', () => {
  const pub = slice(studio, 'async function publish()', 'function regenPrompt()');
  const order = [
    "const saved = await p.onSave(buildAgent('active'));",
    'const clientOk = await applyClientEdits();',
    'if (clientOk) {',
    'clearStudioDraft(a.id);',
    "const statusResult = await p.onSetStatus(a.id, 'active');",
  ].map((m) => {
    const i = pub.indexOf(m);
    assert.ok(i >= 0, `publish() missing: ${m}`);
    return i;
  });
  assert.deepEqual(order, [...order].sort((x, y) => x - y));
  assert.match(pub, /Agent published \(Active\), but the Business Name \/ Website change did not confirm/);
  assert.match(pub, /Publishing did not confirm, and the Business Name \/ Website change did not confirm either/);
  // Guard held for the whole flow now that publish awaits more steps.
  assert.match(pub, /\} finally \{\n\s*savingRef\.current = false;\n\s*setSavingStudio\(false\);\n\s*\}/);
});
