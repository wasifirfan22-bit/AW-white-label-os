// Gap-hunt 2026-12-22 16:23 PKT batch A: parallel contact import.
// Confirmed by trace before fixing: the import/manual-add busy flag
// was component state + a ref, so leaving the studio mid-import and
// returning mounted a fresh component with busy=false while the first
// import was still saving — a second import (or manual add) could run
// in parallel against a contacts list missing the in-flight rows,
// duplicating contacts. Fix: module-level per-agent in-flight
// registry (survives unmount/agent switch), synchronous claim (same-
// tick double-click cannot slip through), progress text in the
// registry so a returning seller sees the import already in progress.
// Run: node --test tests/gap-hunt-2026-12-22ag.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  contactWriteInFlightKind, contactWriteInFlightText, endContactWrite,
  isContactWriteInFlight, subscribeContactWrites, tryBeginContactWrite,
  updateContactWriteProgress,
} from '../src/lib/agentStudioGuard.ts';

const studio = readFileSync(new URL('../src/components/AgentStudio.tsx', import.meta.url), 'utf8');
const contactsBlock = studio.slice(
  studio.indexOf("{studioTab === 'contacts' && ("),
  studio.indexOf("{studioTab === 'analysis' && ("),
);

test('registry: second claim for same agent refused, other agent allowed', () => {
  assert.equal(tryBeginContactWrite('ag-1', 'import', 'Importing contacts…'), true);
  try {
    // The reported bug: a remounted studio starting a parallel import.
    assert.equal(tryBeginContactWrite('ag-1', 'import', 'again'), false);
    // Manual add during import is the same duplicate-row hazard.
    assert.equal(tryBeginContactWrite('ag-1', 'manual', 'Adding…'), false);
    assert.equal(isContactWriteInFlight('ag-1'), true);
    assert.equal(contactWriteInFlightKind('ag-1'), 'import');
    // Different agent = different target, may proceed.
    assert.equal(tryBeginContactWrite('ag-2', 'import', 'Importing contacts…'), true);
    endContactWrite('ag-2');
    assert.equal(isContactWriteInFlight('ag-2'), false);
    // Refused claims did not overwrite the running write's text.
    assert.equal(contactWriteInFlightText('ag-1'), 'Importing contacts…');
  } finally {
    endContactWrite('ag-1');
  }
  assert.equal(isContactWriteInFlight('ag-1'), false);
  assert.equal(contactWriteInFlightKind('ag-1'), null);
  assert.equal(contactWriteInFlightText('ag-1'), '');
  // After finishing, a fresh import (e.g. re-selecting the same file,
  // which the input allows by clearing its value) can start.
  assert.equal(tryBeginContactWrite('ag-1', 'import', 'Importing contacts…'), true);
  endContactWrite('ag-1');
});

test('registry: progress updates, subscribers notified, stale updates ignored', () => {
  const seen = [];
  const unsubscribe = subscribeContactWrites(() => seen.push(contactWriteInFlightText('ag-3')));
  try {
    updateContactWriteProgress('ag-3', 'nobody running');
    assert.equal(contactWriteInFlightText('ag-3'), '');
    assert.equal(tryBeginContactWrite('ag-3', 'import', 'Importing contacts…'), true);
    updateContactWriteProgress('ag-3', 'Importing contacts… 10 of 50 processed.');
    updateContactWriteProgress('ag-3', 'Importing contacts… 10 of 50 processed.'); // no-op
    endContactWrite('ag-3');
    endContactWrite('ag-3'); // double-end is a no-op, not an error
    assert.deepEqual(seen, [
      'Importing contacts…',
      'Importing contacts… 10 of 50 processed.',
      '',
    ]);
  } finally {
    unsubscribe();
    endContactWrite('ag-3');
  }
  // Empty agent id never claims a slot.
  assert.equal(tryBeginContactWrite('', 'import', 'x'), false);
});

test('studio wiring: busy comes from the registry, not component state', () => {
  assert.ok(!studio.includes('contactBusyRef'), 'component-local busy ref is gone');
  assert.ok(!studio.includes('setContactBusy'), 'component-local busy state is gone');
  assert.match(studio, /useSyncExternalStore\(\s+subscribeContactWrites,\s+\(\) => contactWriteInFlightKind\(a\.id\),\s+\)/);
  assert.match(studio, /useSyncExternalStore\(\s+subscribeContactWrites,\s+\(\) => contactWriteInFlightText\(a\.id\),\s+\)/);
  // Both write paths claim synchronously and release in finally.
  assert.match(contactsBlock, /tryBeginContactWrite\(forAgentId, 'manual', 'Adding contact…'\)/);
  assert.match(contactsBlock, /tryBeginContactWrite\(forAgentId, 'import', 'Importing contacts… already in progress/);
  assert.equal(contactsBlock.match(/endContactWrite\(forAgentId\)/g).length, 2);
  // Refusals are honest and do not persist over the eventual result.
  assert.match(contactsBlock, /A contact import is already in progress for this agent — wait for it to finish, then import again\. This file was not imported\.', forAgentId, false/);
  assert.match(contactsBlock, /wait for it to finish, then add this contact\. Nothing was added yet\.', forAgentId, false/);
});

test('studio wiring: returning mid-import shows in-progress, controls disabled', () => {
  // Progress lives in the registry, so the remounted studio renders it
  // instead of the (non-persisted) progress notice of the old mount.
  assert.match(contactsBlock, /updateContactWriteProgress\(forAgentId, `Importing contacts… \$\{done\} of \$\{total\} processed\./);
  assert.match(contactsBlock, /\{contactWriteKind && contactWriteText \? \(/);
  assert.match(contactsBlock, /role="status">\{contactWriteText\}/);
  // Add / export / file input all disabled while any write runs, with
  // labels that say which write it is.
  assert.match(contactsBlock, /disabled=\{contactBusy\} onClick=\{async \(\) => \{/);
  assert.match(contactsBlock, /disabled=\{contacts\.length === 0 \|\| contactBusy\}/);
  assert.match(contactsBlock, /hidden disabled=\{contactBusy\} onChange=/);
  assert.match(contactsBlock, /contactWriteKind === 'import' \? 'Importing…' : 'Import CSV'/);
  assert.match(contactsBlock, /contactWriteKind === 'import' \? 'Import in progress…' : 'Add contact'/);
  // Same-file re-select still works after a finished import.
  assert.match(contactsBlock, /e\.target\.value = '';/);
  // 15:23 behaviour preserved: bounded saves + persisted per-agent result.
  assert.match(contactsBlock, /saveContactsBounded\(/);
  assert.match(contactsBlock, /showContactMsg\(`Imported \$\{imported\} contact/);
});
