// Gap-hunt 2026-12-22aq: cancelled bookings in the Calendar tab.
// Confirmed gap: groupBookings grouped by date only, so a cancelled
// future booking sat under "Upcoming" (and a cancelled free-text one
// under "No exact date/time — confirm with the customer"), looking
// like an appointment still to honour. Cancelled now gets its own
// section, last, whatever its date; Reopen/WhatsApp actions unchanged.
// Run: node --test tests/gap-hunt-2026-12-22aq.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { groupBookings, sortBookings } from '../src/lib/bookings.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const NOW = new Date('2026-12-22T16:23:00Z');
const mk = (patch) => ({
  id: 'bk', clientId: 'c1', agentId: 'a1', name: 'Sara', phone: '03001234567',
  appointment: 'tomorrow at 4 pm', appointmentAt: null, appointmentTimezone: null,
  status: 'booked', source: 'chat_widget', at: '2026-12-22T05:00:00.000Z', demo: false,
  ...patch,
});
const atIso = (id, iso, patch = {}) => mk({ id, appointmentAt: iso, appointmentTimezone: 'Asia/Karachi', ...patch });

test('cancelled future booking is not Upcoming', () => {
  const rows = [
    atIso('up', '2026-12-25T11:00:00.000Z'),
    atIso('cancelled-future', '2026-12-24T11:00:00.000Z', { status: 'cancelled' }),
  ];
  const g = groupBookings(rows, undefined, NOW);
  assert.deepEqual(g.upcoming.map((b) => b.id), ['up']);
  assert.deepEqual(g.cancelled.map((b) => b.id), ['cancelled-future']);
});

test('cancelled free-text booking does not claim needs-attention space', () => {
  const g = groupBookings([
    mk({ id: 'vague-live', appointment: 'Friday evening' }),
    mk({ id: 'vague-cancelled', appointment: 'Friday evening', status: 'cancelled' }),
  ], undefined, NOW);
  assert.deepEqual(g.undated.map((b) => b.id), ['vague-live']);
  assert.deepEqual(g.cancelled.map((b) => b.id), ['vague-cancelled']);
});

test('cancelled past booking leaves Past; confirmed future stays Upcoming', () => {
  const g = groupBookings([
    atIso('past-live', '2026-12-20T11:00:00.000Z'),
    atIso('past-cancelled', '2026-12-21T11:00:00.000Z', { status: 'cancelled' }),
    atIso('confirmed-future', '2026-12-26T11:00:00.000Z', { status: 'confirmed' }),
  ], undefined, NOW);
  assert.deepEqual(g.past.map((b) => b.id), ['past-live']);
  assert.deepEqual(g.cancelled.map((b) => b.id), ['past-cancelled']);
  assert.deepEqual(g.upcoming.map((b) => b.id), ['confirmed-future']);
});

test('cancelled section is most-recent first (start, else received)', () => {
  const g = groupBookings([
    atIso('c-old', '2026-12-23T11:00:00.000Z', { status: 'cancelled' }),
    mk({ id: 'c-undated', appointment: 'next week', status: 'cancelled', at: '2026-12-22T15:00:00.000Z' }),
    atIso('c-new', '2026-12-28T11:00:00.000Z', { status: 'cancelled' }),
  ], undefined, NOW);
  assert.deepEqual(g.cancelled.map((b) => b.id), ['c-new', 'c-old', 'c-undated']);
});

test('sortBookings puts cancelled last, live order unchanged', () => {
  const rows = [
    atIso('cancelled-soonest', '2026-12-23T11:00:00.000Z', { status: 'cancelled' }),
    atIso('past', '2026-12-20T11:00:00.000Z'),
    mk({ id: 'undated', appointment: 'Friday evening' }),
    atIso('up', '2026-12-25T11:00:00.000Z'),
  ];
  assert.deepEqual(
    sortBookings(rows, undefined, NOW).map((b) => b.id),
    ['up', 'undated', 'past', 'cancelled-soonest'],
  );
});

test('no cancelled bookings: empty group, other groups untouched', () => {
  const g = groupBookings([atIso('up', '2026-12-25T11:00:00.000Z')], undefined, NOW);
  assert.deepEqual(g.cancelled, []);
  assert.deepEqual(g.upcoming.map((b) => b.id), ['up']);
});

test('Calendar tab renders a Cancelled section after Past, actions kept', () => {
  const dash = read('src/views/Dashboard.tsx');
  const cal = dash.slice(dash.indexOf('function CalendarTab'), dash.indexOf('function LeadsTab'));
  assert.ok(cal.includes("['Cancelled', bookingGroups.cancelled]"));
  assert.ok(cal.indexOf("['Past'") < cal.indexOf("['Cancelled'"));
  // Cancelled rows still counted (unfiled-lead dedupe) and still
  // offer Reopen + WhatsApp from the shared row renderer.
  assert.ok(cal.includes('...bookingGroups.cancelled]'));
  assert.ok(cal.includes('>Reopen</button>'));
  assert.ok(cal.includes('Message on WhatsApp'));
});
