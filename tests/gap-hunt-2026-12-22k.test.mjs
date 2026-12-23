// Gap-hunt 2026-12-22 batch A: operational tabs (Leads, Bookings/
// Calendar, Notifications, Support, Referrals, Prospects).
// Confirmed by probe before fixing: CSV export with a multiline note
// did not round-trip (phantom skipped row); a phone-only CSV header
// copied the phone into the name; a leading-space formula cell was
// not guarded; date-only stamps displayed an invented local time
// (05:00 in Karachi) and impossible dates rolled into the next month;
// the notifications panel marked seen on open so it always read
// "0 new"; support messages from a removed client were counted in
// notifications but invisible in the inbox; referral commission
// (a PKR field) was labelled in dollars with a raw ISO date; a
// prospect whose demo agent was deleted showed a dead test link with
// no way to recreate; other rows' action buttons looked enabled but
// silently did nothing while one save was in flight; lead search
// missed collected fields and phone-format variants.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { contactsToCsv, parseContactsCsv } from '../src/lib/contactsCsv.ts';
import { computeUsage, formatMinutes } from '../src/lib/usage.ts';
import { buildOutreachDraft } from '../src/lib/outreach.ts';

const dash = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');

test('CSV export round-trips multiline/comma notes and + phones', () => {
  const csv = contactsToCsv([
    { name: 'Ali, Khan', phone: '+92 300 1234567', note: 'line1\nline2, with comma' },
    { name: 'Bilal', phone: '0300-1234567', note: 'said "hi"' },
  ]);
  const { rows, skipped } = parseContactsCsv(csv);
  assert.equal(skipped, 0);
  assert.deepEqual(rows, [
    { name: 'Ali, Khan', phone: '+92 300 1234567', note: 'line1\nline2, with comma' },
    { name: 'Bilal', phone: '0300-1234567', note: 'said "hi"' },
  ]);
});

test('CSV header missing a column does not copy phone into name', () => {
  const { rows, skipped } = parseContactsCsv('phone,note\n03001234567,hi');
  assert.equal(rows.length, 0);
  assert.equal(skipped, 1);
  // Reordered header with note not last: note stays its own cell.
  const reordered = parseContactsCsv('note,name,phone\nbridal,Ayesha,+44 20 7946 0958');
  assert.deepEqual(reordered.rows, [{ name: 'Ayesha', phone: '+44 20 7946 0958', note: 'bridal' }]);
  // Bare row: unquoted commas in the note are kept whole.
  const bare = parseContactsCsv('Bilal,03001234567,wants haircut, Saturday');
  assert.equal(bare.rows[0].note, 'wants haircut, Saturday');
  // A quote mid-name is part of the name, not CSV quoting.
  const quoted = parseContactsCsv('Ali "Al" Khan,03001234567,hi');
  assert.equal(quoted.rows[0].name, 'Ali "Al" Khan');
});

test('CSV formula guard covers leading spaces', () => {
  const csv = contactsToCsv([{ name: ' =2+2', phone: '03001234567', note: '@cmd' }]);
  assert.match(csv, /"' =2\+2"/);
  assert.match(csv, /"'@cmd"/);
});

test('usage never shows negative or NaN minutes/chats', () => {
  const u = computeUsage({
    clients: [{ id: 'c1', businessName: 'A' }],
    calls: [{ clientId: 'c1', durationSec: -50 }],
    agents: [{ clientId: 'c1', callsCount: -2, chatsCount: -3 }],
    leads: [],
  });
  assert.equal(u.totalCallSec, 0);
  assert.equal(u.totalChats, 0);
  assert.equal(formatMinutes(Number.NaN), '0 min');
  assert.equal(formatMinutes(Number.POSITIVE_INFINITY), '0 min');
});

test('outreach price is money-formatted and acronyms survive', () => {
  const d = buildOutreachDraft({ businessName: 'X', industry: 'IT Services', priceUsd: 19.999 });
  assert.match(d.body, /I help IT services answer/);
  assert.match(d.body, /\$20\/month/);
  assert.doesNotMatch(d.body, /19\.999/);
});

test('date-only stamps show no invented time; impossible dates stay raw', () => {
  assert.match(dash, /Date-only stamps carry no time/);
  assert.match(dash, /return valid \? d\.toLocaleDateString\('en-GB'\) : at;/);
  assert.match(dash, /Impossible dates are invalid/);
});

test('notifications panel shows the counts the badge showed', () => {
  assert.match(dash, /setNotifSnapshot\(\{ leads: newLeads, support: newSupport \}\)/);
  assert.match(dash, /notifSnapshot\?\.leads \?\? newLeads/);
  assert.match(dash, /notifSnapshot\?\.support \?\? newSupport/);
});

test('support orphan messages are visible read-only, not denied', () => {
  assert.match(dash, /orphanMsgs/);
  assert.match(dash, /Former client \(removed\)/);
  assert.match(dash, /byClient\.length === 0 && orphanMsgs\.length === 0/);
});

test('referral commission is PKR with a formatted date', () => {
  assert.match(dash, /Commission: \{formatPkr\(r\.commissionPkr\)\} · \{formatAtDisplay\(r\.at\)\}/);
  assert.match(dash, /Total commission recorded: \{formatPkr\(totalCommission\)\}/);
  assert.doesNotMatch(dash, /Commission is \$0 \(USD\)/);
});

test('prospect with deleted demo agent can recreate; no false success', () => {
  assert.match(dash, /Demo agent missing — create it again/);
  assert.match(dash, /onUpdateProspect\(pr\.id, \{ testAgentId: '' \}\)/);
  assert.match(dash, /if \(!prospect\) return Promise\.resolve\(false\);/);
  assert.match(dash, /prospect\.testAgentId && realState\.agents\.some/);
});

test('busy saves disable other rows instead of silent dead clicks', () => {
  assert.match(dash, /disabled=\{!!bookingBusyId\}/);
  assert.match(dash, /disabled=\{!!filingId \|\| !!bookingBusyId\}/);
  assert.match(dash, /disabled=\{!!busyProspectId\}/);
  assert.match(dash, /disabled=\{!!statusBusyId\}/);
  assert.match(dash, /disabled=\{!!replyingId \|\|/);
});

test('lead search covers collected fields and phone formats', () => {
  assert.match(dash, /Object\.values\(l\.collectedData \?\? \{\}\)\.join\(' '\)/);
  // 2026-12-22aa: inline canon replaced by phoneSearchMatches
  // (partial prefixes as typed now match too).
  assert.match(dash, /phoneSearchMatches\(l\.phone, qDigits\)/);
});

test('portal/studio date copies match dashboard date-only honesty', () => {
  for (const f of ['../src/views/ClientPortal.tsx', '../src/components/AgentStudio.tsx']) {
    const src = readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.match(src, /Date-only stamps carry no time/);
    assert.match(src, /return valid \? d\.toLocaleDateString\('en-GB'\) : at;/);
  }
});
