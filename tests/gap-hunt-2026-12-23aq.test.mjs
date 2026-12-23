// Gap-hunt 2026-12-23aq (batch B): bookings / usage / expiry /
// announcements correctness. Every bug below was probe-confirmed
// against the libs before the fix:
// - expiry: an unparseable or impossible-datetime expiry read
//   "Active" for a seller; "2027-02-31T10:00:00Z" rolled to 3 March
//   and ambiguous "05/06/2027" parsed as a real expiry; a non-string
//   expiry threw; "ACTIVE"/" active " subscriptions past period end
//   printed verbatim instead of Expired; a corrupt `now` NaN-compared
//   an expired subscription live and printed "(NaN days left)"; an
//   unknown seller status was labelled Suspended.
// - announcements: an inactive duplicate shadowed the live row with
//   the same id; a blank id/title/body row bannered; a null list and
//   null validate input threw; a corrupt `now` revived an expired
//   announcement and accepted a past expiry; a numeric expiry was
//   trusted as an epoch; a non-string seller key threw.
// - usage: duplicated call/agent/lead rows double-counted minutes,
//   counters and leads; null rows / null arrays threw; a numeric-
//   string duration metered 0 minutes beside a counted call; null
//   and undefined clientIds split into two "Removed client" rows.
// - bookings: blank lead/client/agent ids created an orphan 'booked'
//   row and null name/phone were stored as-is; a corrupt status
//   exported as STATUS:CONFIRMED (and a normal Google event);
//   non-string calendar text threw; start:true exported DTSTART
//   1970 and a numeric appointmentAt an unrecorded epoch; null
//   booking entries crashed grouping/formatting; a corrupt `now`
//   filed every future booking as past.
// Run: node --test tests/gap-hunt-2026-12-23aq.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const B = await import('../src/lib/bookings.ts');
const U = await import('../src/lib/usage.ts');
const E = await import('../src/lib/expiry.ts');
const A = await import('../src/lib/announcements.ts');

const NOW = new Date('2026-12-23T10:00:00Z');
const JUNK_NOW = new Date('junk');

// ---- expiry ----

test('unparseable/impossible expiry never reads Active', () => {
  assert.equal(E.sellerDisplayStatus('active', 'not-a-date', NOW), 'Expiry date invalid');
  assert.equal(E.sellerDisplayStatus('active', '2027-02-31T10:00:00Z', NOW), 'Expiry date invalid');
  assert.equal(E.parseExpiry('2027-02-31T10:00:00Z'), null);
  assert.equal(E.parseExpiry('05/06/2027'), null);
  assert.equal(E.parseExpiry(1893456000000), null);
  assert.equal(E.sellerDisplayStatus('', '2027-06-01', NOW), 'Unknown');
  assert.equal(E.sellerDisplayStatus('pending', '2027-06-01', NOW), 'Unknown');
  assert.equal(E.sellerDisplayStatus('suspended', '2027-06-01', NOW), 'Suspended');
  // Valid values keep passing, incl. Postgres-style offset.
  assert.equal(E.sellerDisplayStatus('active', '2027-06-01', NOW), 'Active');
  assert.equal(E.parseExpiry('2027-06-01 00:00:00+00')?.toISOString(), '2027-06-01T00:00:00.000Z');
  assert.equal(E.parseExpiry('2027-06-01T00:00:00+05:00')?.toISOString(), '2027-05-31T19:00:00.000Z');
  assert.equal(E.expiryLabel('   ', NOW), 'No expiry set');
});

test('stored status case/space cannot keep an expired subscription Active', () => {
  assert.equal(E.subscriptionStatusLabel('ACTIVE', '2020-01-01', NOW), 'Expired');
  assert.equal(E.subscriptionStatusLabel(' active ', '2020-01-01', NOW), 'Expired');
  assert.equal(E.subscriptionStatusLabel('Active', '2027-06-01', NOW), 'Active');
  assert.equal(E.isSubscriptionLive('Active', '2027-06-01', NOW), true);
  assert.equal(E.isSubscriptionLive('ACTIVE', '2020-01-01', NOW), false);
});

test('corrupt now does not revive expiry or print NaN', () => {
  assert.equal(E.expiryStatus('2020-01-01', JUNK_NOW), 'expired');
  assert.equal(E.isSubscriptionLive('active', '2020-01-01', JUNK_NOW), false);
  assert.doesNotMatch(E.expiryLabel('2027-06-01', JUNK_NOW), /NaN/);
  assert.ok(Number.isFinite(E.daysUntilExpiry('2027-06-01', JUNK_NOW)));
});

// ---- announcements ----

const ann = (o = {}) => ({
  id: 'a1', title: 'T', body: 'B', active: true,
  createdAt: '2026-12-23T00:00:00Z', expiresAt: null, createdBy: null, ...o,
});

test('inactive duplicate does not shadow the live announcement', () => {
  assert.equal(A.visibleAnnouncements([ann({ active: false }), ann()], [], NOW).length, 1);
  assert.equal(A.visibleAnnouncements([ann(), ann()], [], NOW).length, 1);
  assert.equal(A.visibleAnnouncements([ann({ id: '', title: null, body: undefined })], [], NOW).length, 0);
  assert.deepEqual(A.visibleAnnouncements(null, [], NOW), []);
  assert.equal(A.visibleAnnouncements([ann()], 'a1', NOW).length, 1);
});

test('corrupt now / input / expiry fail closed, never throw', () => {
  assert.equal(A.announcementState(ann({ expiresAt: '2020-01-01T00:00:00Z' }), JUNK_NOW), 'expired');
  assert.equal(A.announcementState(ann({ expiresAt: 1893456000000 }), NOW), 'expired');
  assert.equal(A.validateAnnouncement(null, NOW).ok, false);
  assert.equal(A.validateAnnouncement(
    { title: 't', body: 'b', expiresAt: '2020-01-01' }, JUNK_NOW).ok, false);
  assert.deepEqual(A.loadDismissedAnnouncements(42), []);
  assert.equal(A.validateAnnouncement(
    { title: 't', body: 'b', expiresAt: '2027-01-01' }, NOW).ok, true);
});

// ---- usage ----

const state = (o = {}) => ({ clients: [], calls: [], agents: [], leads: [], ...o });

test('duplicated rows count once; corrupt rows never throw', () => {
  const u = U.computeUsage(state({
    clients: [{ id: 'c1', businessName: 'X' }],
    calls: [
      { id: 'k1', clientId: 'c1', durationSec: 120 },
      { id: 'k1', clientId: 'c1', durationSec: 120 },
      null,
    ],
    agents: [
      { id: 'g1', clientId: 'c1', callsCount: 5, chatsCount: 3 },
      { id: 'g1', clientId: 'c1', callsCount: 5, chatsCount: 3 },
      null,
    ],
    leads: [{ id: 'l1', clientId: 'c1' }, { id: 'l1', clientId: 'c1' }, null],
  }));
  assert.equal(u.totalCallSec, 120);
  assert.equal(u.totalCalls, 5);
  assert.equal(u.totalChats, 3);
  assert.equal(u.totalLeads, 1);
  assert.deepEqual(
    U.computeUsage({ clients: null, calls: null, agents: null, leads: null }).perClient, []);
});

test('numeric-string metering counts; missing client ids share one bucket', () => {
  const u = U.computeUsage(state({
    clients: [{ id: 'c1', businessName: 'X' }],
    calls: [{ id: 'k', clientId: 'c1', durationSec: '120' }],
    leads: [{ id: 'l', clientId: null }, { id: 'l2', clientId: undefined }],
  }));
  assert.equal(u.totalCallMin, 2);
  assert.equal(U.formatMinutes('3600'), '1 h');
  const orphans = u.perClient.filter((c) => c.businessName === 'Removed client');
  assert.equal(orphans.length, 1);
  assert.equal(orphans[0].leads, 2);
});

// ---- bookings ----

const base = {
  leadId: 'l', clientId: 'c', agentId: 'a', name: 'N', phone: '1',
  source: 'chat_widget', timezone: 'Asia/Karachi', now: NOW,
};

test('blank ids / unknown source create no orphan booking', () => {
  const collected = { appointment: 'tomorrow 4 pm' };
  assert.equal(B.buildBookingFromCollected({ ...base, leadId: '', collected }), null);
  assert.equal(B.buildBookingFromCollected({ ...base, clientId: ' ', collected }), null);
  assert.equal(B.buildBookingFromCollected({ ...base, agentId: ' ', collected }), null);
  assert.equal(B.buildBookingFromCollected({ ...base, source: 'sms', collected }), null);
  const ok = B.buildBookingFromCollected({ ...base, name: null, phone: undefined, collected });
  assert.equal(ok.status, 'booked');
  assert.equal(ok.name, '');
  assert.equal(ok.phone, '');
});

test('corrupt status/text/start never claim a confirmed calendar event', () => {
  const ics = B.buildBookingIcs({ id: 'x', start: '2026-12-24T10:00:00Z', status: 'pending' });
  assert.doesNotMatch(ics, /STATUS:/);
  assert.match(
    B.buildBookingIcs({ id: 'x', start: '2026-12-24T10:00:00Z', status: 'confirmed' }),
    /STATUS:CONFIRMED/);
  assert.equal(B.googleCalendarUrl(
    { id: 'x', start: '2026-12-24T10:00:00Z', status: 'pending' }), null);
  assert.ok(B.googleCalendarUrl({ id: 'x', start: '2026-12-24T10:00:00Z', status: 'booked' }));
  assert.ok(B.buildBookingIcs(
    { id: 'x', start: '2026-12-24T10:00:00Z', title: 42, name: null, location: 7 }));
  assert.equal(B.buildBookingIcs({ id: 'x', start: true }), null);
  assert.equal(B.buildBookingIcs({ id: 'x', start: 1893456000000 }), null);
  assert.equal(B.bookingStart(
    { appointment: 'tomorrow 4 pm', appointmentAt: 1893456000000 }), null);
});

test('corrupt booking rows and corrupt now never crash or misfile', () => {
  assert.deepEqual(B.groupBookings([null], undefined, NOW),
    { upcoming: [], undated: [], past: [], cancelled: [] });
  assert.equal(B.formatBookingAppointment(null), null);
  assert.equal(B.bookingCalendarInput(null), null);
  const future = {
    id: '1', appointment: 'x', appointmentAt: '2999-01-01T00:00:00Z',
    status: 'booked', at: '2026-01-01',
  };
  assert.equal(B.groupBookings([future], undefined, JUNK_NOW).upcoming.length, 1);
});
