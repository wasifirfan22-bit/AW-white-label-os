// Overnight Wave 5 batch C: domain DNS check + booking calendar export.
// Run: node tests/overnight-wave5-domain-cal.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  checkDomainTxt,
  domainCheckLabel,
  domainDnsInstructions,
  expectedTxtValue,
  normalizeDomain,
  parseTxtAnswers,
  txtValuesMatch,
  verificationHost,
} from '../src/lib/domainVerify.ts';
import {
  bookingCalendarInput,
  buildBookingIcs,
  escapeIcsText,
  googleCalendarUrl,
  parseAppointmentStart,
} from '../src/lib/bookings.ts';

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// ---------- domain normalisation ----------
await check('normalize strips scheme/path/www/trailing dot, lowercases', () => {
  assert.deepEqual(normalizeDomain('https://www.Example.com/pricing?x=1'), { ok: true, domain: 'example.com' });
  assert.deepEqual(normalizeDomain('  EXAMPLE.co.uk. '), { ok: true, domain: 'example.co.uk' });
  assert.deepEqual(normalizeDomain('portal.example.com'), { ok: true, domain: 'portal.example.com' });
  assert.deepEqual(normalizeDomain('xn--mnchen-3ya.de'), { ok: true, domain: 'xn--mnchen-3ya.de' });
});

await check('normalize rejects IPs, localhost, spaces, junk', () => {
  for (const bad of [
    '192.168.1.1', '[::1]', 'localhost', 'app.localhost', 'my domain.com',
    'example', 'example.c', 'example.123', '-example.com', 'example-.com',
    'exa_mple.com', 'example.com:8080', 'user@example.com', '', '   ',
    'münchen.de', `${'a'.repeat(64)}.com`, 'example..com',
  ]) {
    assert.equal(normalizeDomain(bad).ok, false, bad);
  }
});

// ---------- expected value / instructions ----------
await check('expected TXT value carries the passed sellerId, never hardcoded', () => {
  assert.equal(expectedTxtValue('seller-123'), 'aw-verify=seller-123');
  assert.equal(expectedTxtValue('  seller-123 '), 'aw-verify=seller-123');
  assert.equal(expectedTxtValue(''), '');
  assert.equal(verificationHost('www.example.com'), '_aw-verify.example.com');
  assert.equal(verificationHost('not a domain'), null);
});

await check('instructions give exact _aw-verify TXT record, honest pending copy', () => {
  const ins = domainDnsInstructions('https://www.example.com/', 'seller-123');
  assert.equal(ins.host, '_aw-verify.example.com');
  assert.equal(ins.hostField, '_aw-verify');
  assert.equal(ins.type, 'TXT');
  assert.equal(ins.value, 'aw-verify=seller-123');
  assert.ok(ins.steps.join(' ').includes('stays Pending'));
  assert.equal(domainDnsInstructions('bad domain', 'seller-123'), null);
  assert.equal(domainDnsInstructions('example.com', ''), null);
});

// ---------- TXT parsing ----------
await check('parseTxtAnswers handles quoted, chunked, escaped, unquoted; TXT only', () => {
  const json = {
    Status: 0,
    Answer: [
      { name: '_aw-verify.example.com.', type: 16, TTL: 300, data: '"aw-verify=seller-123"' },
      { name: '_aw-verify.example.com.', type: 16, TTL: 300, data: '"aw-verify=sel" "ler-123"' },
      { name: '_aw-verify.example.com.', type: 16, TTL: 300, data: '"a\\"b\\\\c"' },
      { name: '_aw-verify.example.com.', type: 16, TTL: 300, data: 'plain-value' },
      { name: '_aw-verify.example.com.', type: 5, TTL: 300, data: 'other.example.com.' },
    ],
  };
  assert.deepEqual(parseTxtAnswers(json), [
    'aw-verify=seller-123', 'aw-verify=seller-123', 'a"b\\c', 'plain-value',
  ]);
  assert.deepEqual(parseTxtAnswers(null), []);
  assert.deepEqual(parseTxtAnswers({}), []);
  assert.deepEqual(parseTxtAnswers({ Answer: 'nope' }), []);
  assert.equal(txtValuesMatch([' aw-verify=seller-123 '], 'aw-verify=seller-123'), true);
  assert.equal(txtValuesMatch(['aw-verify=SELLER-123'], 'aw-verify=seller-123'), false);
  assert.equal(txtValuesMatch(['aw-verify=seller-123'], ''), false);
});

// ---------- checkDomainTxt (mock fetch) ----------
const mockFetch = (body, { ok = true, status = 200 } = {}) => async (url) => {
  mockFetch.lastUrl = url;
  return { ok, status, json: async () => body };
};

await check('checkDomainTxt found: queries _aw-verify host via DoH, honest detail', async () => {
  const fetchFn = mockFetch({
    Status: 0,
    Answer: [{ name: '_aw-verify.example.com.', type: 16, data: '"aw-verify=seller-123"' }],
  });
  const r = await checkDomainTxt('www.example.com', 'seller-123', { fetchFn });
  assert.equal(r.state, 'found');
  assert.equal(r.domain, 'example.com');
  assert.equal(r.host, '_aw-verify.example.com');
  assert.ok(mockFetch.lastUrl.includes('name=_aw-verify.example.com'));
  assert.ok(mockFetch.lastUrl.includes('type=TXT'));
  assert.match(r.detail, /pending platform activation/);
  assert.match(r.detail, /not live yet/);
  assert.equal(domainCheckLabel(r), 'DNS record found — pending platform activation');
});

await check('checkDomainTxt not_found: NXDOMAIN, empty answer, wrong value', async () => {
  const nx = await checkDomainTxt('example.com', 'seller-123', { fetchFn: mockFetch({ Status: 3 }) });
  assert.equal(nx.state, 'not_found');
  const empty = await checkDomainTxt('example.com', 'seller-123', { fetchFn: mockFetch({ Status: 0 }) });
  assert.equal(empty.state, 'not_found');
  const wrong = await checkDomainTxt('example.com', 'seller-123', {
    fetchFn: mockFetch({ Status: 0, Answer: [{ type: 16, data: '"aw-verify=someone-else"' }] }),
  });
  assert.equal(wrong.state, 'not_found');
  assert.deepEqual(wrong.foundValues, ['aw-verify=someone-else']);
});

await check('checkDomainTxt error: network throw, HTTP fail, resolver error, bad input', async () => {
  const boom = async () => { throw new Error('offline'); };
  assert.equal((await checkDomainTxt('example.com', 'seller-123', { fetchFn: boom })).state, 'error');
  const http = await checkDomainTxt('example.com', 'seller-123', { fetchFn: mockFetch({}, { ok: false, status: 503 }) });
  assert.equal(http.state, 'error');
  const servfail = await checkDomainTxt('example.com', 'seller-123', { fetchFn: mockFetch({ Status: 2 }) });
  assert.equal(servfail.state, 'error');
  // Invalid input / missing sellerId never reach the network, never 'found'.
  let called = false;
  const spy = async () => { called = true; throw new Error('should not run'); };
  assert.equal((await checkDomainTxt('not a domain', 'seller-123', { fetchFn: spy })).state, 'error');
  assert.equal((await checkDomainTxt('example.com', '', { fetchFn: spy })).state, 'error');
  assert.equal(called, false);
  assert.match(domainCheckLabel(null), /Pending/);
});

// ---------- ICS export ----------
const NOW = new Date('2026-12-12T10:00:00Z');
const baseBooking = {
  id: 'bk-1', name: 'Ali Raza', phone: '+92 300 0000000',
  service: 'Haircut', businessName: 'Glow Salon',
  start: '2026-12-13T16:00:00Z',
};

await check('ics: structure, UTC times, stable UID, default 30-min end', () => {
  const ics = buildBookingIcs(baseBooking, { now: NOW });
  assert.ok(ics.startsWith('BEGIN:VCALENDAR\r\n'));
  assert.ok(ics.endsWith('END:VCALENDAR\r\n'));
  assert.ok(ics.includes('UID:aw-booking-bk-1@awtech.solutions'));
  assert.ok(ics.includes('DTSTAMP:20261212T100000Z'));
  assert.ok(ics.includes('DTSTART:20261213T160000Z'));
  assert.ok(ics.includes('DTEND:20261213T163000Z')); // +30 min default
  assert.ok(ics.includes('SUMMARY:Haircut — Ali Raza'));
  assert.ok(ics.includes('STATUS:CONFIRMED'));
  // Same booking -> same UID (re-import updates, not duplicates).
  assert.ok(buildBookingIcs(baseBooking, { now: NOW }).includes('UID:aw-booking-bk-1@'));
});

await check('ics: explicit end / durationMin respected, bad end falls back', () => {
  assert.ok(buildBookingIcs({ ...baseBooking, end: '2026-12-13T17:15:00Z' }).includes('DTEND:20261213T171500Z'));
  assert.ok(buildBookingIcs({ ...baseBooking, durationMin: 45 }).includes('DTEND:20261213T164500Z'));
  // End before start / invalid end -> default duration, not a broken event.
  assert.ok(buildBookingIcs({ ...baseBooking, end: '2026-12-13T15:00:00Z' }).includes('DTEND:20261213T163000Z'));
  assert.ok(buildBookingIcs({ ...baseBooking, end: 'junk' }).includes('DTEND:20261213T163000Z'));
});

await check('ics: escaping, folding, cancelled status, invalid -> null', () => {
  assert.equal(escapeIcsText('a,b;c\\d\ne'), 'a\\,b\\;c\\\\d\\ne');
  const ics = buildBookingIcs({
    ...baseBooking,
    title: `Cut, colour; deluxe ${'x'.repeat(120)}`,
    description: 'Line one\nLine two, with comma',
    status: 'cancelled',
  }, { now: NOW });
  assert.ok(ics.includes('Cut\\, colour\\; deluxe'));
  assert.ok(ics.includes('DESCRIPTION:Line one\\nLine two\\, with comma'));
  assert.ok(ics.includes('STATUS:CANCELLED'));
  for (const line of ics.split('\r\n')) {
    assert.ok(new TextEncoder().encode(line).length <= 75, line);
  }
  assert.equal(buildBookingIcs({ ...baseBooking, start: 'Tomorrow at 4 PM' }), null);
  assert.equal(buildBookingIcs({ ...baseBooking, id: '' }), null);
});

// ---------- Google Calendar link ----------
await check('googleCalendarUrl: template link, encoded, same null contract', () => {
  const url = googleCalendarUrl({ ...baseBooking, service: 'Cut & Colour' });
  assert.ok(url.startsWith('https://calendar.google.com/calendar/render?'));
  const params = new URL(url).searchParams;
  assert.equal(params.get('action'), 'TEMPLATE');
  assert.equal(params.get('text'), 'Cut & Colour — Ali Raza');
  assert.equal(params.get('dates'), '20261213T160000Z/20261213T163000Z');
  assert.match(params.get('details'), /Glow Salon/);
  assert.equal(googleCalendarUrl({ ...baseBooking, start: 'whenever' }), null);
  assert.equal(googleCalendarUrl({ ...baseBooking, id: ' ' }), null);
});

// ---------- appointment parsing glue ----------
await check('parseAppointmentStart only accepts explicit-year dates, never guesses', () => {
  assert.equal(parseAppointmentStart('Tomorrow at 4 PM'), null);
  assert.equal(parseAppointmentStart('Friday 4pm'), null);
  assert.equal(parseAppointmentStart(''), null);
  const parsed = parseAppointmentStart('2026-12-13T16:00:00Z');
  assert.equal(parsed.toISOString(), '2026-12-13T16:00:00.000Z');
  const input = bookingCalendarInput(
    { id: 'bk-9', name: 'Sara', phone: '0300', service: 'Facial', appointment: '2026-12-13T16:00:00Z', status: 'booked' },
    'Glow Salon',
  );
  assert.equal(input.businessName, 'Glow Salon');
  assert.ok(buildBookingIcs(input, { now: NOW }).includes('UID:aw-booking-bk-9@'));
  assert.equal(bookingCalendarInput(
    { id: 'bk-9', name: 'Sara', phone: '0300', appointment: 'Tomorrow at 4 PM', status: 'booked' },
  ), null);
});

// ---------- honesty / source guards ----------
await check('owned files: no founder name, no fake live/verified/sync claims', () => {
  const founder = new RegExp('af' + 'aq', 'i');
  for (const path of ['src/lib/domainVerify.ts', 'src/lib/bookings.ts']) {
    assert.ok(!founder.test(read(path)), path);
  }
  const dv = read('src/lib/domainVerify.ts');
  assert.ok(dv.includes('pending platform activation'));
  const dvClaims = dv.replace(/not live yet/g, '').replace(/claims the domain is live/g, '');
  assert.ok(!/domain is (now )?live/i.test(dvClaims));
  const bk = read('src/lib/bookings.ts');
  assert.ok(bk.includes('NOT live calendar sync'));
});

console.log(`\n${passed} tests passed`);
