// Overnight Wave 6 batch 1: structured booking datetime.
// Run: node tests/overnight-wave6-bookings.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  bookingCalendarInput,
  bookingStart,
  buildBookingFromCollected,
  buildBookingIcs,
  formatBookingAppointment,
  googleCalendarUrl,
  parseAppointmentDateTime,
  parseAppointmentStart,
  sortBookings,
  validTimezone,
} from '../src/lib/bookings.ts';

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// Sunday 13 Dec 2026, 10:00 in Karachi (UTC+5).
const NOW = new Date('2026-12-13T05:00:00Z');
const TZ = 'Asia/Karachi';
const parse = (text, opts = {}) => parseAppointmentDateTime(text, { now: NOW, timezone: TZ, ...opts });
const at = (text, opts) => parse(text, opts)?.appointmentAt ?? null;

// ---------- relative dates ----------
await check('relative: today / tomorrow / day after tomorrow / in N days', () => {
  assert.equal(at('today at 4 pm'), '2026-12-13T11:00:00.000Z');
  assert.equal(at('Tomorrow at 4 PM'), '2026-12-14T11:00:00.000Z');
  assert.equal(at('day after tomorrow at 9:30 am'), '2026-12-15T04:30:00.000Z');
  assert.equal(at('in 3 days at noon'), '2026-12-16T07:00:00.000Z');
  assert.equal(at('in 1 day at midnight'), '2026-12-13T19:00:00.000Z');
  assert.equal(parse('tomorrow at 4 pm').timezone, TZ);
});

await check('weekday: nearest such day; next = strictly after today; passed time rolls a week', () => {
  // NOW is Sunday. Friday = 18 Dec.
  assert.equal(at('Friday at 8 pm'), '2026-12-18T15:00:00.000Z');
  assert.equal(at('this Friday 8pm'), '2026-12-18T15:00:00.000Z');
  assert.equal(at('next Friday 8pm'), '2026-12-18T15:00:00.000Z');
  assert.equal(at('Sunday at 4 pm'), '2026-12-13T11:00:00.000Z'); // today, still ahead
  assert.equal(at('Sunday at 9 am'), '2026-12-20T04:00:00.000Z'); // today 9am passed -> next Sunday
  assert.equal(at('next Sunday at 9 am'), '2026-12-20T04:00:00.000Z');
  assert.equal(at('tomorrow, Monday at 4 pm'), '2026-12-14T11:00:00.000Z'); // consistent pair
  assert.equal(at('tomorrow, Friday at 4 pm'), null); // conflicting pair
});

// ---------- explicit dates ----------
await check('explicit month-name dates, with and without year', () => {
  assert.equal(at('20 December 2026 at 4:30 pm'), '2026-12-20T11:30:00.000Z');
  assert.equal(at('December 20, 2026 at 4:30 pm'), '2026-12-20T11:30:00.000Z');
  assert.equal(at('20th Dec 2026, 16:00'), '2026-12-20T11:00:00.000Z');
  assert.equal(at('December 20 at 4 pm'), '2026-12-20T11:00:00.000Z'); // next occurrence
  assert.equal(at('5 January at 4 pm'), '2027-01-05T11:00:00.000Z'); // already passed this year
  assert.equal(at('Friday 18 December 2026 at 8 pm'), '2026-12-18T15:00:00.000Z');
  assert.equal(at('Saturday 18 December 2026 at 8 pm'), null); // weekday disagrees with date
  assert.equal(at('30 February 2027 at 4 pm'), null); // not a real date
  assert.equal(at('29 February at 4 pm'), '2028-02-29T11:00:00.000Z'); // next leap occurrence
});

await check('numeric dates only when the order is certain', () => {
  assert.equal(at('20/12/2026 at 4 pm'), '2026-12-20T11:00:00.000Z'); // day-first, certain
  assert.equal(at('12/20/2026 at 4 pm'), '2026-12-20T11:00:00.000Z'); // month-first, certain
  assert.equal(at('2026/12/20 at 4 pm'), '2026-12-20T11:00:00.000Z');
  assert.equal(at('20-12-2026 at 4 pm'), '2026-12-20T11:00:00.000Z');
  assert.equal(at('04/05/2026 at 4 pm'), null); // ambiguous order — never guessed
  assert.equal(at('20/12/26 at 4 pm'), null); // 2-digit year — never guessed
  assert.equal(at('13/13/2026 at 4 pm'), null);
});

await check('ISO dates and datetimes, with and without offset', () => {
  assert.equal(at('2026-12-20 at 4 pm'), '2026-12-20T11:00:00.000Z');
  assert.equal(at('2026-12-20 16:00'), '2026-12-20T11:00:00.000Z'); // wall time in agent tz
  assert.equal(at('2026-12-20T16:00:00+05:00'), '2026-12-20T11:00:00.000Z');
  assert.equal(at('2026-12-20T11:00:00Z'), '2026-12-20T11:00:00.000Z');
  assert.equal(at('2026-02-30T16:00:00Z'), null);
});

// ---------- times ----------
await check('times: am/pm, 24-hour, noon/midnight; ambiguous rejected', () => {
  assert.equal(at('tomorrow 4pm'), '2026-12-14T11:00:00.000Z');
  assert.equal(at('tomorrow 4.30 pm'), '2026-12-14T11:30:00.000Z');
  assert.equal(at('tomorrow 12 pm'), '2026-12-14T07:00:00.000Z');
  assert.equal(at('tomorrow 12 am'), '2026-12-13T19:00:00.000Z');
  assert.equal(at('tomorrow 16:00'), '2026-12-14T11:00:00.000Z');
  assert.equal(at('tomorrow 00:30'), '2026-12-13T19:30:00.000Z');
  assert.equal(at('tomorrow 9:30'), null); // am or pm unknowable
  assert.equal(at('tomorrow 12:30'), null);
  assert.equal(at('tomorrow 25:00'), null);
  assert.equal(at('tomorrow between 4 and 5 pm'), null); // a window, not a start
  assert.equal(at('tomorrow 4-5 pm'), null);
  assert.equal(at('tomorrow at 4 pm or 5 pm'), null); // two different times
  assert.equal(at('tomorrow at 4 pm, yes 4 pm'), '2026-12-14T11:00:00.000Z'); // same time repeated
});

await check('no date or no time or vague words: null, never a default', () => {
  for (const vague of [
    'tomorrow', 'tomorrow evening', 'tomorrow morning', '4 pm', 'Friday',
    'next week at 4 pm', 'on the 15th at 4 pm', 'whenever suits',
    '20 December 2026', '', '   ', 'as soon as possible',
  ]) {
    assert.equal(at(vague), null, vague);
  }
  assert.equal(parseAppointmentDateTime(null, { now: NOW, timezone: TZ }), null);
  assert.equal(parseAppointmentDateTime('tomorrow at 4 pm', { now: new Date('junk'), timezone: TZ }), null);
});

// ---------- timezone handling ----------
await check('wall time is read in the agent timezone, relative day too', () => {
  // 05:00Z is 00:00 Sunday in New York but 10:00 Sunday in Karachi;
  // "today 4 pm" must land on each zone's own Sunday afternoon.
  assert.equal(
    parseAppointmentDateTime('today at 4 pm', { now: NOW, timezone: 'America/New_York' }).appointmentAt,
    '2026-12-13T21:00:00.000Z',
  );
  assert.equal(
    parseAppointmentDateTime('today at 4 pm', { now: NOW, timezone: 'Europe/London' }).appointmentAt,
    '2026-12-13T16:00:00.000Z',
  );
  // Invalid timezone falls back (device zone) and says which it used.
  const fallback = parseAppointmentDateTime('tomorrow at 4 pm', { now: NOW, timezone: 'Not/AZone' });
  assert.ok(fallback && validTimezone(fallback.timezone));
  assert.equal(validTimezone('Asia/Karachi'), 'Asia/Karachi');
  assert.equal(validTimezone(''), null);
  assert.equal(validTimezone('Mars/Olympus'), null);
});

await check('DST gap and fold wall times reject instead of guessing', () => {
  // 8 Mar 2026 02:30 does not exist in New York; 1 Nov 2026 01:30 happens twice.
  assert.equal(at('8 March 2026 at 2:30 am', { timezone: 'America/New_York' }), null);
  assert.equal(at('1 November 2026 at 1:30 am', { timezone: 'America/New_York' }), null);
  assert.equal(
    at('8 March 2026 at 4:30 am', { timezone: 'America/New_York' }),
    '2026-03-08T08:30:00.000Z',
  );
});

// ---------- buildBookingFromCollected ----------
await check('buildBookingFromCollected captures structured + keeps free text', () => {
  const booking = buildBookingFromCollected({
    leadId: 'lead-1', clientId: 'c1', agentId: 'a1', name: 'Sara', phone: '0300',
    collected: { service: 'Facial', appointment: 'tomorrow at 4 pm' },
    source: 'chat_widget', timezone: TZ, now: NOW,
  });
  assert.equal(booking.appointment, 'tomorrow at 4 pm');
  assert.equal(booking.appointmentAt, '2026-12-14T11:00:00.000Z');
  assert.equal(booking.appointmentTimezone, TZ);

  const vague = buildBookingFromCollected({
    leadId: 'lead-2', clientId: 'c1', agentId: 'a1', name: 'Sara', phone: '0300',
    collected: { appointment: 'tomorrow evening' },
    source: 'test_call', timezone: TZ, now: NOW,
  });
  assert.equal(vague.appointmentAt, null); // tried, ambiguous — marked, not undefined
  assert.equal(vague.appointmentTimezone, null);

  assert.equal(buildBookingFromCollected({
    leadId: 'l', clientId: 'c1', agentId: 'a1', name: 'S', phone: '0',
    collected: { name: 'S' }, source: 'chat_widget', timezone: TZ, now: NOW,
  }), null); // no appointment given — no fake booking
});

// ---------- display / sort / export ----------
const mkBooking = (patch) => ({
  id: 'bk', clientId: 'c1', name: 'Sara', phone: '0300', service: 'Facial',
  appointment: 'tomorrow at 4 pm', appointmentAt: null, appointmentTimezone: null,
  status: 'booked', source: 'chat_widget', at: '2026-12-13T05:00:00.000Z', demo: false,
  ...patch,
});

await check('formatBookingAppointment shows visitor wall time + timezone; legacy honest', () => {
  const structured = mkBooking({
    appointmentAt: '2026-12-14T11:00:00.000Z', appointmentTimezone: TZ,
  });
  assert.equal(formatBookingAppointment(structured), 'Mon, 14 Dec 2026, 4:00 pm (Asia/Karachi)');
  // Legacy free-text-only row: no exact label, caller shows the words.
  assert.equal(formatBookingAppointment(mkBooking({})), null);
  // Legacy explicit-year row can still be labelled/exported in agent tz.
  const legacy = mkBooking({ appointment: '20 December 2026 at 4 pm' });
  assert.equal(formatBookingAppointment(legacy, TZ), 'Sun, 20 Dec 2026, 4:00 pm (Asia/Karachi)');
  assert.equal(bookingStart(legacy, TZ).toISOString(), '2026-12-20T11:00:00.000Z');
  assert.equal(bookingStart(mkBooking({})), null);
});

await check('sortBookings: soonest real appointment first, free-text last by received', () => {
  const later = mkBooking({ id: 'later', appointmentAt: '2026-12-20T11:00:00.000Z', appointmentTimezone: TZ });
  const sooner = mkBooking({ id: 'sooner', appointmentAt: '2026-12-14T11:00:00.000Z', appointmentTimezone: TZ });
  const vagueOld = mkBooking({ id: 'vague-old', appointment: 'Friday evening', at: '2026-12-10T05:00:00.000Z' });
  const vagueNew = mkBooking({ id: 'vague-new', appointment: 'tomorrow evening', at: '2026-12-12T05:00:00.000Z' });
  const sorted = sortBookings([later, vagueNew, sooner, vagueOld], undefined, NOW);
  assert.deepEqual(sorted.map((b) => b.id), ['sooner', 'later', 'vague-old', 'vague-new']);
});

await check('calendar export uses structured instant; legacy relative stays unexportable', () => {
  const structured = mkBooking({
    id: 'bk-7', appointmentAt: '2026-12-14T11:00:00.000Z', appointmentTimezone: TZ,
  });
  const input = bookingCalendarInput(structured, 'Glow Salon');
  assert.ok(buildBookingIcs(input, { now: NOW }).includes('DTSTART:20261214T110000Z'));
  assert.ok(googleCalendarUrl(input).includes('20261214T110000Z'));
  // A relative legacy row must never be re-read against today.
  assert.equal(bookingCalendarInput(mkBooking({ id: 'bk-8' }), 'Glow Salon'), null);
  assert.equal(parseAppointmentStart('Tomorrow at 4 PM', { timezone: TZ }), null);
  assert.equal(
    parseAppointmentStart('20 December 2026 at 4 pm', { timezone: TZ }).toISOString(),
    '2026-12-20T11:00:00.000Z',
  );
  assert.equal(parseAppointmentStart('20 December 2026', { timezone: TZ }), null); // no time, no midnight guess
});

// ---------- SQL + wiring guards ----------
await check('delta17: idempotent columns, pair/range checks, index, no backfill', () => {
  const sql = read('supabase/delta17_bookings.sql');
  assert.ok(sql.includes('Run AFTER delta16b'));
  assert.ok(sql.includes('add column if not exists appointment_at timestamptz'));
  assert.ok(sql.includes('add column if not exists appointment_timezone text'));
  assert.ok(sql.includes('bookings_appointment_pair_check'));
  assert.ok(sql.includes('bookings_seller_appointment_at_idx'));
  assert.ok(/NOT backfilled/.test(sql));
  assert.ok(!/update\s+public\.bookings/i.test(sql));
  assert.ok(!/delete\s+from/i.test(sql));
});

await check('wiring: every creation path parses in agent timezone and persists', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('timezone: bundle.agent.timezone')); // embed widget
  assert.ok(app.includes('timezone: agent?.timezone')); // chat + test call
  assert.ok(app.includes('appointmentAt: booking.appointmentAt'));
  const testLink = read('src/views/TestLinkPage.tsx');
  assert.ok(testLink.includes('parseAppointmentDateTime(appointment'));
  assert.ok(testLink.includes('timezone: bundle.agent.timezone'));
  const dash = read('src/views/Dashboard.tsx');
  assert.ok(dash.includes('groupBookings('));
  assert.ok(dash.includes('formatBookingAppointment(b, agent?.timezone)'));
  assert.ok(dash.includes('bookingCalendarInput(b, client?.businessName, agent?.timezone)'));
  assert.ok(dash.includes('No exact date/time captured'));
  const data = read('src/lib/data.ts');
  assert.ok(data.includes('appointment_at: booking.appointmentAt'));
  assert.ok(data.includes('appointmentAt,')); // loaded back in bookingFromRow
  const real = read('src/lib/realData.ts');
  assert.ok(real.includes('appointment_at: args.appointmentAt'));
  // Pre-delta17 databases: booking still saves free-text-only.
  assert.ok(data.includes('run delta17_bookings.sql'));
  assert.ok(real.includes('run delta17_bookings.sql'));
  const brain = read('src/lib/brain.ts');
  assert.ok(brain.includes('exact day and clock time'));
});

await check('owned files: no founder name, no fake sync claims', () => {
  const founder = new RegExp('af' + 'aq', 'i');
  for (const path of [
    'src/lib/bookings.ts', 'supabase/delta17_bookings.sql',
    'tests/overnight-wave6-bookings.test.mjs',
  ]) {
    assert.ok(!founder.test(read(path)), path);
  }
  assert.ok(read('src/lib/bookings.ts').includes('NOT live calendar sync'));
});

console.log(`\n${passed} tests passed`);
