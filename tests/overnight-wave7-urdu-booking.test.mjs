// Overnight Wave 7 batch B: Roman Urdu appointment phrases.
// Run: node tests/overnight-wave7-urdu-booking.test.mjs
import assert from 'node:assert/strict';
import {
  buildBookingFromCollected,
  parseAppointmentDateTime,
  parseAppointmentStart,
} from '../src/lib/bookings.ts';

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }

// Sunday 13 Dec 2026, 10:00 in Karachi (UTC+5).
const NOW = new Date('2026-12-13T05:00:00Z');
const TZ = 'Asia/Karachi';
const parse = (text, opts = {}) => parseAppointmentDateTime(text, { now: NOW, timezone: TZ, ...opts });
const at = (text, opts) => parse(text, opts)?.appointmentAt ?? null;

// ---------- relative days + day-part baje times ----------
await check('aaj/kal/parson with subah/dopahar/shaam/raat baje times', () => {
  assert.equal(at('kal shaam 4 baje'), '2026-12-14T11:00:00.000Z'); // Mon 16:00 PKT
  assert.equal(at('kal subah 10 baje'), '2026-12-14T05:00:00.000Z'); // Mon 10:00
  assert.equal(at('parson dopahar 1 baje'), '2026-12-15T08:00:00.000Z'); // Tue 13:00
  assert.equal(at('aaj raat 9 baje'), '2026-12-13T16:00:00.000Z'); // Sun 21:00
  assert.equal(at('aaj subah 11 baje'), '2026-12-13T06:00:00.000Z'); // today, still ahead
  // Same past rule as English "today": earlier today stays structured.
  assert.equal(at('aaj subah 9 baje'), '2026-12-13T04:00:00.000Z');
  assert.equal(at('Kal Shaam 4 Baje'), '2026-12-14T11:00:00.000Z'); // case-insensitive
  assert.equal(at('kal sham 4 baje'), '2026-12-14T11:00:00.000Z'); // sham spelling
  assert.equal(at('kal shaam ko 4 baje'), '2026-12-14T11:00:00.000Z');
  assert.equal(at('kal shaam ke 4 baje'), '2026-12-14T11:00:00.000Z');
  assert.equal(parse('kal shaam 4 baje').timezone, TZ);
});

await check('day part after the time, minutes, saade/paune', () => {
  assert.equal(at('kal 4:30 baje shaam'), '2026-12-14T11:30:00.000Z'); // 16:30
  assert.equal(at('kal 4.30 baje shaam'), '2026-12-14T11:30:00.000Z');
  assert.equal(at('kal shaam 4:30 baje'), '2026-12-14T11:30:00.000Z');
  assert.equal(at('kal shaam saade 4 baje'), '2026-12-14T11:30:00.000Z'); // saade 4 = 4:30
  assert.equal(at('kal saade 4 baje shaam'), '2026-12-14T11:30:00.000Z');
  assert.equal(at('kal shaam paune 5 baje'), '2026-12-14T11:45:00.000Z'); // paune 5 = 4:45
  assert.equal(at('kal paune 4 baje shaam'), '2026-12-14T10:45:00.000Z'); // 15:45
  assert.equal(at('parson dopahar paune 1 baje'), '2026-12-15T07:45:00.000Z'); // 12:45
  assert.equal(at('kal raat paune 12 baje'), '2026-12-14T18:45:00.000Z'); // 23:45
  assert.equal(at('kal subah paune 12 baje'), '2026-12-14T06:45:00.000Z'); // 11:45
});

await check('day-part hour windows: sane combos only, 12 handled per part', () => {
  assert.equal(at('parson dopahar 12 baje'), '2026-12-15T07:00:00.000Z'); // noon
  assert.equal(at('parson dopahar saade 12 baje'), '2026-12-15T07:30:00.000Z'); // 12:30
  assert.equal(at('kal subah 1 baje'), '2026-12-13T20:00:00.000Z'); // Mon 01:00
  assert.equal(at('kal shaam 3 baje'), '2026-12-14T10:00:00.000Z'); // 15:00, window start
  assert.equal(at('kal raat 7 baje'), '2026-12-14T14:00:00.000Z'); // 19:00, window start
  for (const bad of [
    'kal subah 12 baje', // midnight or noon? rejected
    'kal shaam 12 baje', // ambiguous, rejected
    'kal raat 12 baje', // 00:00 next day, rejected
    'kal raat saade 12 baje', // 00:30 next day, rejected
    'kal raat 1 baje', // which side of midnight? rejected
    'kal raat 6 baje', // not night
    'kal dopahar 6 baje', // past the afternoon window
    'kal dopahar 11 baje', // 23:00 is not dopahar
    'kal shaam 10 baje', // 22:00 is raat, not shaam
    'kal shaam 1 baje', // 13:00 is dopahar, not shaam
    'kal subah paune 1 baje', // 00:45, date-boundary ambiguous
  ]) {
    assert.equal(at(bad), null, bad);
  }
});

// ---------- Roman Urdu weekdays ----------
await check('urdu weekdays: nearest occurrence, today rolls a week once passed', () => {
  // NOW is Sunday 13 Dec 10:00 PKT.
  assert.equal(at('peer shaam 4 baje'), '2026-12-14T11:00:00.000Z'); // Mon 14
  assert.equal(at('mangal shaam 4 baje'), '2026-12-15T11:00:00.000Z'); // Tue 15
  assert.equal(at('budh shaam 4 baje'), '2026-12-16T11:00:00.000Z'); // Wed 16
  assert.equal(at('jumerat shaam 4 baje'), '2026-12-17T11:00:00.000Z'); // Thu 17
  assert.equal(at('jumma shaam 4 baje'), '2026-12-18T11:00:00.000Z'); // Fri 18
  assert.equal(at('hafta shaam 4 baje'), '2026-12-19T11:00:00.000Z'); // Sat 19
  assert.equal(at('itwaar shaam 4 baje'), '2026-12-13T11:00:00.000Z'); // today, ahead
  assert.equal(at('itwar shaam 4 baje'), '2026-12-13T11:00:00.000Z'); // itwar spelling
  assert.equal(at('itwaar subah 9 baje'), '2026-12-20T04:00:00.000Z'); // passed -> next Sun
  assert.equal(at('peer ko shaam 4 baje'), '2026-12-14T11:00:00.000Z');
});

await check('peer/hafta count only with a baje time; week senses never parse', () => {
  assert.equal(at('peer 4 pm'), null); // English "peer", no Urdu time
  assert.equal(at('hafta 4 pm'), null); // hafta = week here, not Saturday
  assert.equal(at('agle hafta shaam 4 baje'), null); // next week, no exact day
  assert.equal(at('ek hafta baad shaam 4 baje'), null); // in a week, not Saturday
  assert.equal(at('is hafta shaam 4 baje'), null); // this week, no exact day
  assert.equal(at('agle peer shaam 4 baje'), null); // next-vs-coming ambiguous
  // English "peer" must not disturb an otherwise valid English phrase.
  assert.equal(at('peer review Friday 4 pm'), '2026-12-18T11:00:00.000Z');
});

// ---------- rejections: ambiguous stays free-text ----------
await check('ambiguous urdu phrases reject, never guessed', () => {
  for (const vague of [
    'kal 4 baje', // no day part: am or pm?
    'kal 4:30 baje',
    'kal saade 4 baje', // fraction still needs a day part
    'kal shaam', // day part, no time
    'shaam 4 baje', // time, no date
    '4 baje', // neither
    'kal shaam 4 se 5 baje', // range
    'kal shaam 4-5 baje', // range
    'kal shaam 4 ya 5 baje', // choice
    'kal shaam 4 baje ya raat 9 baje', // two different times
    'kal shaam 4 baje, raat 9 baje bhi', // two different times
    'kal kisi waqt',
    'baad mein',
    'kal shaam 13 baje', // baje hour must be 1-12
    'kal shaam 0 baje',
    'kal shaam 4:75 baje', // minute out of range
    'kal shaam saade 4:30 baje', // fraction plus explicit minutes
    'kal subah 4 baje shaam', // conflicting day parts
    'kal shaam 4 pm', // day part left unaccounted beside English time
    'pichle kal shaam 4 baje', // explicit past: kal = yesterday here
    'guzre parson shaam 4 baje',
  ]) {
    assert.equal(at(vague), null, vague);
  }
});

await check('word boundaries: kal/aaj inside other words never trigger', () => {
  assert.equal(at('kalam shaam 4 baje'), null); // no date word, just a noun
  assert.equal(at('Khalid shaam 4 baje'), null); // a name, no date
  assert.equal(at('kalash subah 10 baje'), null);
  assert.equal(at('aajkal shaam 4 baje'), null); // "these days", not aaj+kal
});

// ---------- mixed English / Urdu ----------
await check('mixed phrases: consistent duplicates accept, conflicts reject', () => {
  assert.equal(at('tomorrow kal shaam 4 baje'), '2026-12-14T11:00:00.000Z'); // same day twice
  assert.equal(at('kal shaam 4 baje, tomorrow 4 pm'), '2026-12-14T11:00:00.000Z'); // same time
  assert.equal(at('tomorrow shaam 4 baje'), '2026-12-14T11:00:00.000Z'); // English date, Urdu time
  assert.equal(at('kal 4 pm'), '2026-12-14T11:00:00.000Z'); // Urdu date, English time
  assert.equal(at('kal peer shaam 4 baje'), '2026-12-14T11:00:00.000Z'); // tomorrow is Monday
  assert.equal(at('jumma 18 December 2026 shaam 4 baje'), '2026-12-18T11:00:00.000Z');
  assert.equal(at('20 December 2026 shaam 4 baje'), '2026-12-20T11:00:00.000Z');
  assert.equal(at('2026-12-20 shaam 4 baje'), '2026-12-20T11:00:00.000Z');
  assert.equal(at('aaj tomorrow shaam 4 baje'), null); // conflicting dates
  assert.equal(at('kal shaam 4 baje, tomorrow 5 pm'), null); // conflicting times
  assert.equal(at('kal jumma shaam 4 baje'), null); // tomorrow is not Friday
  assert.equal(at('peer 18 December 2026 shaam 4 baje'), null); // 18 Dec is Friday
});

// ---------- timezone / DST still respected ----------
await check('urdu wall time read in agent timezone; DST gap/fold reject', () => {
  // NOW is 00:00 Sunday in New York; kal = Monday there too.
  assert.equal(
    at('kal shaam 4 baje', { timezone: 'America/New_York' }),
    '2026-12-14T21:00:00.000Z', // Mon 16:00 EST
  );
  assert.equal(
    at('kal shaam 4 baje', { timezone: 'Europe/London' }),
    '2026-12-14T16:00:00.000Z', // Mon 16:00 GMT
  );
  // 8 Mar 2026 02:30 does not exist in New York; 1 Nov 2026 01:30 happens twice.
  assert.equal(at('8 March 2026 subah 2:30 baje', { timezone: 'America/New_York' }), null);
  assert.equal(at('1 November 2026 subah 1:30 baje', { timezone: 'America/New_York' }), null);
  assert.equal(
    at('8 March 2026 subah 4:30 baje', { timezone: 'America/New_York' }),
    '2026-03-08T08:30:00.000Z',
  );
});

// ---------- capture + legacy ----------
await check('buildBookingFromCollected captures urdu structured + keeps free text', () => {
  const booking = buildBookingFromCollected({
    leadId: 'lead-1', clientId: 'c1', agentId: 'a1', name: 'Sara', phone: '0300',
    collected: { service: 'Facial', appointment: 'kal shaam 4 baje' },
    source: 'chat_widget', timezone: TZ, now: NOW,
  });
  assert.equal(booking.appointment, 'kal shaam 4 baje');
  assert.equal(booking.appointmentAt, '2026-12-14T11:00:00.000Z');
  assert.equal(booking.appointmentTimezone, TZ);

  const vague = buildBookingFromCollected({
    leadId: 'lead-2', clientId: 'c1', agentId: 'a1', name: 'Sara', phone: '0300',
    collected: { appointment: 'kal 4 baje' },
    source: 'test_call', timezone: TZ, now: NOW,
  });
  assert.equal(vague.appointmentAt, null); // ambiguous — free-text only
  assert.equal(vague.appointmentTimezone, null);
});

await check('legacy rows: relative urdu never re-read, explicit year still works', () => {
  assert.equal(parseAppointmentStart('kal shaam 4 baje', { timezone: TZ }), null);
  assert.equal(parseAppointmentStart('jumma shaam 4 baje', { timezone: TZ }), null);
  assert.equal(
    parseAppointmentStart('jumma 18 December 2026 shaam 4 baje', { timezone: TZ }).toISOString(),
    '2026-12-18T11:00:00.000Z',
  );
});

// ---------- English regression spot-checks ----------
await check('english behaviour unchanged (spot-checks; full suite is wave6)', () => {
  assert.equal(at('tomorrow at 4 pm'), '2026-12-14T11:00:00.000Z');
  assert.equal(at('Friday at 8 pm'), '2026-12-18T15:00:00.000Z');
  assert.equal(at('Sunday at 9 am'), '2026-12-20T04:00:00.000Z'); // passed -> next Sunday
  assert.equal(at('tomorrow 9:30'), null);
  assert.equal(at('tomorrow between 4 and 5 pm'), null);
  assert.equal(at('next week at 4 pm'), null);
  assert.equal(at('20 December 2026 at 4:30 pm'), '2026-12-20T11:30:00.000Z');
  assert.equal(at('tomorrow evening'), null);
});

console.log(`\n${passed} tests passed`);
