// Gap-hunt 2026-12-22 14:23 PKT batch B: AgentStudio Conversations /
// Contacts / Analysis deep audit. Confirmed by trace before fixing:
// - Calls loaded newest-first (real) but appended oldest-first (demo /
//   just-finished), contacts kept first-occurrence position: same list,
//   opposite orders; a just-finished call landed at the bottom.
// - Analysis: a.callsCount/a.chatsCount shown as plain Calls/Chats
//   next to a note calling them "real captured numbers", while the
//   Conversations list shows recorded calls / saved messages — counts
//   disagreed with no explanation. Duration: 90s total showed "2 min"
//   (Math.round), NaN/negative durationSec showed "NaNs".
// - Chat timestamps bypassed formatAtDisplay: a date-only stamp got an
//   invented local time (and could roll a day in western timezones).
// - Calls list uncapped (chats capped at 50) and unsearchable;
//   contacts unsearchable; empty states gave no next step.
// - Contacts export: silent (no confirmation), generic contacts.csv
//   for every client, enabled mid-import (pre-import list), object URL
//   revoked synchronously. Import: no file-type/size/row cap — one
//   save fired per row, unbounded; empty file said "Imported 0".
// - Manual phone accepted letters/30 digits (only >=7 digits checked).
// - Junk recordingUrl rendered a broken <audio> player; blank caller/
//   summary/transcript lines rendered as empty rows; multi-line
//   transcript bubbles collapsed (no pre-wrap in studio).
// Run: node --test tests/gap-hunt-2026-12-22ad.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_CONTACT_IMPORT_ROWS, callMatches, contactImportIssue, contactMatches,
  contactPhoneIssue, contactsExportFilename, formatDurationSec,
  playableRecordingUrl, safeCount, safeDurationSec, sortNewestFirst,
} from '../src/lib/agentStudioGuard.ts';

const studio = readFileSync(new URL('../src/components/AgentStudio.tsx', import.meta.url), 'utf8');

test('sortNewestFirst: one order regardless of load/append direction', () => {
  const rows = [
    { id: 'old', at: '2026-12-20T10:00:00Z' },
    { id: 'new', at: '2026-12-22T10:00:00Z' },
    { id: 'mid', at: '2026-12-21' },
    { id: 'bad', at: 'not-a-date' },
    { id: 'none', at: '' },
  ];
  assert.deepEqual(sortNewestFirst(rows).map((r) => r.id), ['new', 'mid', 'old', 'bad', 'none']);
  assert.deepEqual(sortNewestFirst([...rows].reverse()).map((r) => r.id).slice(0, 3), ['new', 'mid', 'old']);
  assert.deepEqual(sortNewestFirst([]), []);
});

test('duration/count guards: exact format, never NaN or rounded-up minutes', () => {
  assert.equal(formatDurationSec(45), '45s');
  assert.equal(formatDurationSec(90), '1m 30s'); // was "2 min"
  assert.equal(formatDurationSec(119), '1m 59s');
  assert.equal(formatDurationSec(3661), '1h 1m 1s');
  assert.equal(formatDurationSec(Number.NaN), '0s');
  assert.equal(formatDurationSec(-30), '0s');
  assert.equal(safeDurationSec('abc'), 0);
  assert.equal(safeCount(-2), 0);
  assert.equal(safeCount(Number.NaN), 0);
  assert.equal(safeCount(7.9), 7);
});

test('search: contacts and calls match name/phone-digits/note/transcript', () => {
  const c = { name: 'Sarah Smith', phone: '+92 300 1234567', note: 'VIP client' };
  assert.ok(contactMatches(c, 'sarah'));
  assert.ok(contactMatches(c, '300123'));
  assert.ok(contactMatches(c, 'vip'));
  assert.ok(!contactMatches(c, 'ahmed'));
  assert.ok(contactMatches(c, ''));
  const call = { caller: '+44 7123 456789', summary: 'Booked a haircut', transcript: [{ text: 'Saturday please' }] };
  assert.ok(callMatches(call, 'haircut'));
  assert.ok(callMatches(call, 'saturday'));
  assert.ok(callMatches(call, '712345'));
  assert.ok(!callMatches(call, 'refund'));
});

test('recording URL: only playable schemes get a player', () => {
  assert.equal(playableRecordingUrl('https://x.test/a.mp3'), 'https://x.test/a.mp3');
  assert.equal(playableRecordingUrl('blob:https://x.test/1'), 'blob:https://x.test/1');
  assert.equal(playableRecordingUrl('javascript:alert(1)'), '');
  assert.equal(playableRecordingUrl('not a url'), '');
  assert.equal(playableRecordingUrl(null), '');
  assert.equal(playableRecordingUrl(undefined), '');
});

test('contact phone: letters, too short and too long are refused', () => {
  assert.equal(contactPhoneIssue('+92 300 1234567'), null);
  assert.equal(contactPhoneIssue('(555) 000-1234'), null);
  assert.match(contactPhoneIssue('call-me-1234567'), /letters/);
  assert.match(contactPhoneIssue('12345'), /too short/);
  assert.match(contactPhoneIssue('1'.repeat(30)), /too long/);
  assert.ok(contactPhoneIssue(''));
});

test('import guard: type/empty/size caps with a next step', () => {
  assert.equal(contactImportIssue('contacts.csv', 500), null);
  assert.match(contactImportIssue('contacts.txt', 500), /not a \.csv/);
  assert.match(contactImportIssue('contacts.csv', 0), /empty/);
  assert.match(contactImportIssue('contacts.csv', 2 * 1024 * 1024), /over 1MB/);
  assert.equal(MAX_CONTACT_IMPORT_ROWS, 500);
  assert.equal(contactsExportFilename('Noor Food Restaurant!'), 'contacts-noor-food-restaurant.csv');
  assert.equal(contactsExportFilename(''), 'contacts.csv');
});

test('studio wiring: sorted/capped/searchable lists, honest analysis, confirmed export', () => {
  assert.match(studio, /sortNewestFirst\(p\.calls\)/);
  assert.match(studio, /sortNewestFirst\(dedupeContactsByPhone\(p\.leads\)\)/);
  assert.match(studio, /visibleCalls\.slice\(0, 50\)/);
  assert.match(studio, /aria-label="Search conversations"/);
  assert.match(studio, /aria-label="Search contacts"/);
  // Chat timestamps use the same date-only-safe formatter as calls.
  assert.ok(!studio.includes("new Date(m.at).toLocaleString"));
  assert.match(studio, /formatAtDisplay\(m\.at\)/);
  // Analysis labels totals and explains the list difference.
  assert.match(studio, /Calls \(total\)/);
  assert.match(studio, /Chats \(total\)/);
  assert.match(studio, /recorded call/);
  assert.ok(!studio.includes('Math.round(total / 60)'));
  assert.ok(!studio.includes('{c.durationSec}s'));
  // Export confirms, is named per client, blocked mid-import.
  assert.match(studio, /Export CSV \(all \{contacts\.length\}\)/);
  assert.match(studio, /contacts\.length === 0 \|\| contactBusy/);
  assert.match(studio, /Exported all/);
  assert.match(studio, /setTimeout\(\(\) => URL\.revokeObjectURL\(url\), 4000\)/);
  // Import caps + empty-result next step.
  assert.match(studio, /contactImportIssue\(file\.name, file\.size\)/);
  assert.match(studio, /MAX_CONTACT_IMPORT_ROWS/);
  assert.match(studio, /No contacts were imported from/);
  // Empty states tell the seller the next step.
  assert.match(studio, /No conversations yet\./);
  assert.match(studio, /Nothing to analyse yet/);
  // Transcript readability + blank-row guards.
  assert.match(studio, /whiteSpace: 'pre-wrap'/);
  assert.match(studio, /Unknown caller/);
  assert.match(studio, /playableRecordingUrl\(c\.recordingUrl\)/);
});
