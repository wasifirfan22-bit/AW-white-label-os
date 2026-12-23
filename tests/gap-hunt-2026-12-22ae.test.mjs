// Gap-hunt 2026-12-22 15:23 PKT batch A: AgentStudio feedback/import.
// Confirmed by trace before fixing:
// - Every Contacts message (manual add, export, import) went only to
//   the studio topbar msg, offscreen once the seller scrolled to the
//   Contacts form — validation errors looked like "button did nothing".
// - Import fired Promise.all over up to 500 rows (unbounded parallel
//   saves); one rejected save rejected the whole import and was
//   reported as "file could not be read, no contacts imported" even
//   when most rows had already saved. The result was also set on the
//   (possibly unmounted / other-agent) screen and lost on leaving.
// - Manual add: a rejected onAddContact was an unhandled rejection
//   with no feedback at all.
// Run: node --test tests/gap-hunt-2026-12-22ae.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  CONTACT_NOTICE_TTL_MS, contactNoticeStorageKey, parseContactNotice,
  saveContactsBounded, serializeContactNotice,
} from '../src/lib/agentStudioGuard.ts';

const studio = readFileSync(new URL('../src/components/AgentStudio.tsx', import.meta.url), 'utf8');
const contactsBlock = studio.slice(
  studio.indexOf("{studioTab === 'contacts' && ("),
  studio.indexOf("{studioTab === 'analysis' && ("),
);

test('saveContactsBounded: concurrency is bounded, every row attempted', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const seen = [];
  const rows = Array.from({ length: 20 }, (_, i) => i);
  const { imported, failed } = await saveContactsBounded(rows, async (r) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    await new Promise((res) => setTimeout(res, 2));
    inFlight -= 1;
    seen.push(r);
    return true;
  }, 3);
  assert.equal(imported, 20);
  assert.equal(failed, 0);
  assert.equal(seen.length, 20);
  assert.ok(maxInFlight <= 3, `max in flight ${maxInFlight}`);
  assert.ok(maxInFlight > 1, 'still parallel, not fully serial');
});

test('saveContactsBounded: false and thrown rows count failed, rest continue', async () => {
  const progress = [];
  const { imported, failed } = await saveContactsBounded(
    ['ok', 'false', 'throw', 'ok2'],
    async (r) => {
      if (r === 'false') return false;
      if (r === 'throw') throw new Error('save rejected');
      return true;
    },
    2,
    (done, total) => progress.push([done, total]),
  );
  assert.equal(imported, 2);
  assert.equal(failed, 2);
  assert.deepEqual(progress.at(-1), [4, 4]);
  assert.deepEqual(await saveContactsBounded([], async () => true), { imported: 0, failed: 0 });
});

test('contact notice: per-agent key, round-trip, expiry and corruption', () => {
  assert.notEqual(contactNoticeStorageKey('agent-1'), contactNoticeStorageKey('agent-2'));
  const now = 1_700_000_000_000;
  const raw = serializeContactNotice('Imported 5 contacts.', now);
  assert.equal(parseContactNotice(raw, now + 1000), 'Imported 5 contacts.');
  assert.equal(parseContactNotice(raw, now + CONTACT_NOTICE_TTL_MS + 1), '');
  assert.equal(parseContactNotice(raw, now - 1000), ''); // future stamp: not trusted
  assert.equal(parseContactNotice('not json', now), '');
  assert.equal(parseContactNotice(null, now), '');
  assert.equal(parseContactNotice('{"text":5,"at":1}', now), '');
});

test('studio wiring: contacts feedback is section-local, other tabs keep topbar msg', () => {
  // No contacts action reports only to the topbar any more.
  assert.ok(!contactsBlock.includes('setMsg('), 'contacts block must not use topbar setMsg');
  assert.match(contactsBlock, /showContactMsg\('Contact added\.', forAgentId\)/);
  assert.match(contactsBlock, /showContactMsg\(`Imported \$\{imported\} contact/);
  assert.match(contactsBlock, /showContactMsg\(`Exported all/);
  // The notice renders inside the contacts card, next to the actions,
  // and only for the agent it belongs to.
  assert.match(contactsBlock, /contactNotice\.agentId === a\.id && contactNotice\.text/);
  assert.match(contactsBlock, /role="status">\{contactNotice\.text\}/);
  // Topbar msg still exists for the other tabs.
  assert.match(studio, /\{msg && <p className="ok" role="status">\{msg\}<\/p>\}/);
});

test('studio wiring: import is bounded, result persisted per agent, no lost result', () => {
  assert.ok(!studio.includes('Promise.all(fresh.map'), 'unbounded parallel import is gone');
  assert.match(studio, /saveContactsBounded\(/);
  assert.match(studio, /Importing contacts… \$\{done\} of \$\{total\} processed\./);
  // Result persisted keyed to the agent it was started for, and state
  // only set while mounted on that same agent.
  assert.match(studio, /sessionStorage\.setItem\(contactNoticeStorageKey\(agentId\), serializeContactNotice\(text, Date\.now\(\)\)\)/);
  assert.match(studio, /mountedRef\.current && agentIdRef\.current === agentId/);
  assert.match(studio, /parseContactNotice\(window\.sessionStorage\.getItem\(contactNoticeStorageKey\(agentId\)\)/);
  // Manual add rejection is caught and reported locally.
  assert.match(contactsBlock, /\} catch \{\n\s+\/\/ A rejected save used to fail silently/);
});
