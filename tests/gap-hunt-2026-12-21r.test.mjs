// Gap-hunt 2026-12-21r — queue items H, I, L.
// H: a paused/draft agent's widget showed "Away" but still chatted,
//    booked and captured leads.
// I: Calendar put past bookings on top and offered Confirm/export on
//    cancelled bookings.
// L: contacts deduped on the exact phone string, so format variants
//    of one number became separate contacts.
// Run: node tests/gap-hunt-2026-12-21r.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chatAcceptsMessages, offlineState } from '../src/lib/chatbot.ts';
import { bookingCalendarInput, groupBookings, sortBookings } from '../src/lib/bookings.ts';
import {
  dedupeContactsByPhone, normalizePhoneKey, phoneAlreadyKnown,
} from '../src/lib/contactsCsv.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// ---------- H: offline widget accepts no visitor messages ----------

check('H: active agent accepts messages; paused/draft do not', () => {
  assert.equal(chatAcceptsMessages({ status: 'active' }), true);
  assert.equal(chatAcceptsMessages({ status: 'paused' }), false);
  assert.equal(chatAcceptsMessages({ status: 'draft' }), false);
  assert.equal(chatAcceptsMessages({ active: true }), true);
  assert.equal(chatAcceptsMessages({ active: false }), false);
  assert.equal(chatAcceptsMessages(null), false);
});

check('H: seller Builder live preview may still test-chat a draft', () => {
  assert.equal(chatAcceptsMessages({ status: 'draft' }, { livePreview: true }), true);
  assert.equal(chatAcceptsMessages({ status: 'paused' }, { livePreview: true }), true);
  // ...but the exemption is preview-only, never a visitor surface.
  assert.equal(chatAcceptsMessages({ status: 'draft' }, { livePreview: false }), false);
  assert.equal(chatAcceptsMessages({ status: 'draft' }, {}), false);
});

check('H: offline state itself is unchanged (Away + honest message)', () => {
  assert.equal(offlineState({ status: 'paused' }).offline, true);
  assert.ok(offlineState({ status: 'paused' }).message.length > 0);
});

check('H: ChatWidget enforces the guard in send, retry and the input', () => {
  const widget = src('src/components/ChatWidget.tsx');
  assert.ok(widget.includes('chatAcceptsMessages(agent, { livePreview })'));
  assert.ok(widget.includes('if (!text || busyRef.current || !acceptsMessages) return;'));
  assert.ok(widget.includes('if (!pendingLead || busyRef.current || !acceptsMessages) return;'));
  assert.ok(widget.includes('disabled={busy || !acceptsMessages}'));
  assert.ok(widget.includes('Away — chat is unavailable right now'));
  assert.ok(widget.includes('{pendingLead && acceptsMessages && !typing && ('));
  // Builder preview agent is still forced active (seller test path).
  assert.ok(src('src/components/AgentStudio.tsx').includes("status: 'active',"));
  // Public embed guard is not weakened.
  assert.ok(src('src/App.tsx').includes("agent.status !== 'active'"));
  // Widget demo copy no longer invites chat/booking while away.
  const demo = src('src/views/WidgetDemo.tsx');
  assert.ok(demo.includes('chat, bookings and lead capture stay off until the agent is set active'));
  assert.ok(demo.includes('Bookings are off while the agent is away'));
});

// ---------- I: calendar order + cancelled actions ----------

const NOW = new Date('2026-12-21T09:00:00Z');
const mk = (patch) => ({
  id: 'bk', clientId: 'c1', agentId: 'a1', name: 'Sara', phone: '03001234567',
  appointment: 'tomorrow at 4 pm', appointmentAt: null, appointmentTimezone: null,
  status: 'booked', source: 'chat_widget', at: '2026-12-20T05:00:00.000Z', demo: false,
  ...patch,
});
const atIso = (id, iso, patch = {}) => mk({ id, appointmentAt: iso, appointmentTimezone: 'Asia/Karachi', ...patch });

check('I: upcoming soonest first, past most-recent first, undated between', () => {
  const rows = [
    atIso('past-old', '2026-12-10T11:00:00.000Z'),
    atIso('up-later', '2026-12-25T11:00:00.000Z'),
    mk({ id: 'undated-new', appointment: 'Friday evening', at: '2026-12-20T06:00:00.000Z' }),
    atIso('past-recent', '2026-12-20T11:00:00.000Z'),
    atIso('up-soon', '2026-12-22T11:00:00.000Z'),
    mk({ id: 'undated-old', appointment: 'tomorrow evening', at: '2026-12-19T06:00:00.000Z' }),
  ];
  const groups = groupBookings(rows, undefined, NOW);
  assert.deepEqual(groups.upcoming.map((b) => b.id), ['up-soon', 'up-later']);
  assert.deepEqual(groups.undated.map((b) => b.id), ['undated-old', 'undated-new']);
  assert.deepEqual(groups.past.map((b) => b.id), ['past-recent', 'past-old']);
  assert.deepEqual(
    sortBookings(rows, undefined, NOW).map((b) => b.id),
    ['up-soon', 'up-later', 'undated-old', 'undated-new', 'past-recent', 'past-old'],
  );
});

check('I: appointment exactly at now is upcoming, not past', () => {
  const groups = groupBookings([atIso('now', NOW.toISOString())], undefined, NOW);
  assert.deepEqual(groups.upcoming.map((b) => b.id), ['now']);
  assert.equal(groups.past.length, 0);
});

check('I: free-text booking stays undated and unexportable (no guessed time)', () => {
  const vague = mk({ id: 'vague', appointment: 'tomorrow evening' });
  const groups = groupBookings([vague], undefined, NOW);
  assert.deepEqual(groups.undated.map((b) => b.id), ['vague']);
  assert.equal(bookingCalendarInput(vague, 'Glow Salon'), null);
});

check('I: Calendar tab renders labelled sections; cancelled = label + reopen/WhatsApp', () => {
  const dash = src('src/views/Dashboard.tsx');
  assert.ok(dash.includes('groupBookings('));
  assert.ok(dash.includes("['Upcoming', bookingGroups.upcoming]"));
  assert.ok(dash.includes("['No exact date/time', bookingGroups.undated]"));
  assert.ok(dash.includes("['Past', bookingGroups.past]"));
  // Cancelled branch (2026-12-22aa): status tag + Reopen + WhatsApp
  // (customer must be told); Confirm/.ics stay in the else branch.
  const cal = dash.slice(dash.indexOf('function CalendarTab'), dash.indexOf('function LeadsTab'));
  const cancelledAt = cal.indexOf("b.status === 'cancelled' ? (");
  const confirmAt = cal.indexOf('>Confirm</button>');
  const icsAt = cal.indexOf('Add to calendar (.ics)');
  const waAt = cal.indexOf('Message on WhatsApp');
  const waActiveAt = cal.lastIndexOf('Message on WhatsApp');
  assert.ok(cancelledAt > -1 && cancelledAt < waAt && waAt < confirmAt && confirmAt < icsAt && icsAt < waActiveAt);
  assert.ok(cal.includes('<span className="tag">Cancelled</span>'));
});

// ---------- L: phone-format-insensitive contact dedupe ----------

check('L: PK format variants are one number', () => {
  const variants = [
    '+92 300 1234567', '0300-1234567', '92-300-1234567', '+923001234567',
    '0300 123 4567', '(0300) 1234567', '0092 300 1234567', '+92 0300 1234567',
    '92 300 1234567',
  ];
  const keys = new Set(variants.map(normalizePhoneKey));
  assert.equal(keys.size, 1, [...keys].join(' | '));
});

check('L: international formatting variants are one number', () => {
  assert.equal(normalizePhoneKey('+44 20 7946 0958'), normalizePhoneKey('0044 20 7946 0958'));
  assert.equal(normalizePhoneKey('+44 20 7946 0958'), normalizePhoneKey('44 20 7946 0958'));
  assert.equal(normalizePhoneKey('+1 (555) 123-4567'), normalizePhoneKey('1-555-123-4567'));
});

check('L: different numbers and other-country nationals never merge', () => {
  assert.notEqual(normalizePhoneKey('0300-1234567'), normalizePhoneKey('0300-1234568'));
  assert.notEqual(normalizePhoneKey('+92 300 1234567'), normalizePhoneKey('+92 321 1234567'));
  // UK national form is not guessed into +44 — stays its own key.
  assert.notEqual(normalizePhoneKey('020 7946 0958'), normalizePhoneKey('+44 20 7946 0958'));
  // A bare national number is not merged into a country-code form.
  assert.notEqual(normalizePhoneKey('5551234567'), normalizePhoneKey('+1 555 123 4567'));
  // Junk/short values only dedupe on exact repeat.
  assert.equal(normalizePhoneKey('123'), normalizePhoneKey(' 123 '));
  assert.notEqual(normalizePhoneKey('123'), normalizePhoneKey('124'));
});

check('L: dedupe keeps latest row per number, first position', () => {
  const rows = [
    { id: '1', name: 'Old Sara', phone: '0300-1234567' },
    { id: '2', name: 'Bilal', phone: '+44 20 7946 0958' },
    { id: '3', name: 'Sara', phone: '+92 300 1234567' },
  ];
  const out = dedupeContactsByPhone(rows);
  assert.deepEqual(out.map((r) => r.id), ['3', '2']);
  assert.equal(rows.length, 3); // input untouched — no data merged/deleted
});

check('L: phoneAlreadyKnown is format-insensitive', () => {
  const known = ['0300-1234567', '+44 20 7946 0958'];
  assert.equal(phoneAlreadyKnown('+92 300 1234567', known), true);
  assert.equal(phoneAlreadyKnown('0044 20 7946 0958', known), true);
  assert.equal(phoneAlreadyKnown('0321-9999999', known), false);
});

check('L: manual add, CSV import and display all use the dedupe', () => {
  const studio = src('src/components/AgentStudio.tsx');
  assert.ok(studio.includes('const contacts = sortNewestFirst(dedupeContactsByPhone(p.leads));'));
  assert.ok(studio.includes('phoneAlreadyKnown(contactPhone, contacts.map((c) => c.phone))'));
  assert.ok(studio.includes('That phone number is already in contacts'));
  assert.ok(studio.includes('phoneAlreadyKnown(r.phone, known)'));
  assert.ok(studio.includes('duplicate${duplicates === 1'));
});

console.log(`\n${passed} checks passed`);
