// Gap-hunt 2026-12-23ak (batch B): bookings / webhooks / outreach /
// usage / announcements / audit correctness. Every bug below was
// probe-confirmed against the libs before the fix:
// - a blank/whitespace or non-string collected appointment created a
//   fake 'booked' row; an ISO datetime silently won over conflicting
//   words around it ("tomorrow 2026-12-28T16:00Z", "... or 5 pm");
//   groupBookings crashed on corrupt null appointment/id; an absurd
//   ICS duration emitted DTEND:NaN... and a year-10000 start a
//   malformed DTSTART; googleCalendarUrl turned a cancelled booking
//   into a normal calendar event.
// - the client webhook scrub was exact-name only, so x-api-key /
//   clientSecret / authToken / secret-bearing note values slipped
//   past it (the Edge Function already strips those); Date became
//   {} and BigInt threw in JSON.stringify; webhookMatchesEvent
//   crashed on null events and substring-matched a string; port 0
//   and Teredo IPv6 URLs saved as endpoints that never deliver;
//   buildWebhookPayload threw on an invalid Date; fireWebhookEvent
//   trusted summary counts over its own per-endpoint rows, claiming
//   "delivered" beside a failed row.
// - outreach sent broken/placeholder landing links verbatim and
//   printed "Plans start from $∞/month" for an overflowing price.
// - usage double-counted a duplicated client id, showed fractional
//   "2.7 calls", and totalled corrupt huge rows to Infinity.
// - announcement expiry accepted impossible datetimes (2026-02-31
//   rolled to 3 March) and ambiguous slash dates; a corrupt expiry
//   bannered forever; duplicates stacked in arrival order; corrupt
//   demo-store rows crashed the seller banner; validate threw on
//   non-string input.
// - audit load returned corrupt non-array/junk rows that crashed
//   append and the log view; re-appending logged an action twice;
//   newAuditEntry threw on an invalid Date and kept a blank actor.
// Run: node --test tests/gap-hunt-2026-12-23ak.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const B = await import('../src/lib/bookings.ts');
const W = await import('../src/lib/webhooks.ts');
const O = await import('../src/lib/outreach.ts');
const U = await import('../src/lib/usage.ts');
const A = await import('../src/lib/announcements.ts');
const AU = await import('../src/lib/audit.ts');

const NOW = new Date('2026-12-23T10:00:00Z'); // Wednesday
const TZ = 'Asia/Karachi';

// ---- bookings ----

test('blank or non-string appointment creates no booking', () => {
  const base = {
    leadId: 'l', clientId: 'c', agentId: 'a', name: 'N', phone: '1',
    source: 'chat_widget', timezone: TZ, now: NOW,
  };
  assert.equal(B.buildBookingFromCollected({ ...base, collected: { appointment: '   ' } }), null);
  assert.equal(B.buildBookingFromCollected({ ...base, collected: { appointment: 42 } }), null);
  assert.equal(B.appointmentFromCollected({ appointment: ' ', reservation: 'tomorrow 4 pm' }),
    'tomorrow 4 pm');
  const ok = B.buildBookingFromCollected({
    ...base, collected: { appointment: 'tomorrow 4 pm', service: 7 },
  });
  assert.equal(ok.status, 'booked');
  assert.equal(ok.service, '');
});

test('ISO datetime must agree with the words around it', () => {
  const parse = (s) => B.parseAppointmentDateTime(s, { now: NOW, timezone: TZ });
  assert.equal(parse('2026-12-25T16:00:00Z')?.appointmentAt, '2026-12-25T16:00:00.000Z');
  assert.equal(parse('tomorrow 2026-12-28T16:00:00Z'), null);
  assert.equal(parse('Monday 2026-12-25T16:00:00Z'), null); // 25 Dec 2026 is a Friday
  assert.equal(parse('2026-12-25T16:00:00Z or 5 pm'), null);
  assert.equal(parse('25 December 2026 2026-12-26T16:00:00Z'), null);
  // Consistent duplicates still read.
  assert.equal(parse('Friday 2026-12-25T16:00:00Z')?.appointmentAt, '2026-12-25T16:00:00.000Z');
  assert.equal(parse('2026-12-25T16:00:00+05:00, 4 pm')?.appointmentAt, '2026-12-25T11:00:00.000Z');
  assert.equal(parse('kal shaam 4 baje 2026-12-24T16:00:00+05:00')?.appointmentAt,
    '2026-12-24T11:00:00.000Z');
});

test('groupBookings survives corrupt rows; calendar export stays honest', () => {
  const groups = B.groupBookings([
    { id: '1', appointment: null, at: '2026-12-01', status: 'booked' },
    { id: null, appointment: undefined, at: '2026-12-01', status: 'booked' },
  ], undefined, NOW);
  assert.equal(groups.undated.length, 2);

  const ics = B.buildBookingIcs(
    { id: 'x', start: '2026-12-25T16:00:00Z', durationMin: 1e15 }, { now: NOW });
  assert.ok(ics.includes('DTEND:20261225T163000Z'), ics);
  assert.equal(B.buildBookingIcs({ id: 'x', start: new Date(Date.UTC(10000, 0, 1)) }), null);
  assert.equal(B.googleCalendarUrl(
    { id: 'x', start: '2026-12-25T16:00:00Z', status: 'cancelled' }), null);
  assert.ok(B.googleCalendarUrl({ id: 'x', start: '2026-12-25T16:00:00Z' }));
});

// ---- webhooks ----

test('scrub strips secret-key variants and secret values like the server', () => {
  const out = W.scrubWebhookData({
    xApiKey: '1', 'x-api-key': '2', clientSecret: '3', secretKey: '4',
    authToken: '5', sessionToken: '6', accessKey: '7', webhookSecret: '8',
    nested: { refreshToken: '9' },
    note: 'key is sk_live_12345678abcd ok',
    at: new Date('2026-12-23T10:00:00Z'),
    big: 10n,
    keep: 'yes',
  });
  assert.deepEqual(out, {
    nested: {},
    note: 'key is [redacted] ok',
    at: '2026-12-23T10:00:00.000Z',
    big: '10',
    keep: 'yes',
  });
  assert.doesNotThrow(() => JSON.stringify(out));
});

test('webhookMatchesEvent and URL guard reject corrupt/dead endpoints', () => {
  assert.equal(W.webhookMatchesEvent({ active: true, events: null }, 'lead_captured'), false);
  assert.equal(W.webhookMatchesEvent({ active: true, events: 'lead_captured' }, 'lead_captured'), false);
  assert.equal(W.webhookMatchesEvent({ active: true, events: ['lead_captured'] }, 'lead_captured'), true);
  assert.equal(W.isSafeWebhookUrl('https://example.com:0/hook'), false);
  assert.equal(W.isSafeWebhookUrl('https://[2001:0:4136:e378:8000:63bf:3fff:fdd2]/hook'), false);
  assert.equal(W.isSafeWebhookUrl('https://example.com/hook'), true);
  assert.doesNotThrow(() => W.buildWebhookPayload('lead_captured', {}, new Date('junk')));
});

test('fire result counts come from the per-endpoint rows', async () => {
  const client = (reply) => ({
    auth: { getSession: async () => ({ data: { session: {} } }) },
    functions: { invoke: async () => ({ data: reply, error: null }) },
  });
  const mismatch = await W.fireWebhookEvent('lead_captured', {}, {
    client: client({ attempted: 1, delivered: 1, results: [{ webhook_id: 'w1', delivered: false, status: 500 }] }),
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.reason, 'all_failed');
  assert.equal(mismatch.delivered, 0);

  const rowsOnly = await W.fireWebhookEvent('lead_captured', {}, {
    client: client({ results: [{ webhook_id: 'w1', delivered: true, status: 200 }] }),
  });
  assert.equal(rowsOnly.ok, true);
  assert.equal(rowsOnly.reason, 'delivered');
});

// ---- outreach ----

test('outreach omits broken/placeholder links and overflowing prices', () => {
  for (const landingLink of ['https://exam ple.com/join', '{landing_link}', 'javascript:alert(1)']) {
    const draft = O.buildOutreachDraft({ businessName: 'Glow Salon', landingLink });
    assert.ok(!draft.body.includes(landingLink), landingLink);
    assert.ok(draft.body.includes('Reply to this email'), landingLink);
  }
  const good = O.buildOutreachDraft({
    businessName: 'Glow Salon', landingLink: 'https://example.com/#/join/seller-1',
  });
  assert.ok(good.body.includes('https://example.com/#/join/seller-1'));
  const huge = O.buildOutreachDraft({ businessName: 'Glow Salon', priceUsd: 1e308 });
  assert.ok(!huge.body.includes('∞') && !huge.body.includes('Plans start from'), huge.body);
});

// ---- usage ----

test('usage: duplicate client id, fractional counters, overflow', () => {
  const dup = U.computeUsage({
    clients: [{ id: 'c1', businessName: 'A' }, { id: 'c1', businessName: 'A dup' }],
    calls: [{ clientId: 'c1', durationSec: 61 }],
    agents: [{ clientId: 'c1', callsCount: 2.7, chatsCount: 1.5 }],
    leads: [{ clientId: 'c1' }],
  });
  assert.equal(dup.perClient.length, 1);
  assert.equal(dup.totalCallSec, 61);
  assert.equal(dup.totalCalls, 2);
  assert.equal(dup.totalChats, 1);
  assert.equal(dup.totalLeads, 1);

  const huge = U.computeUsage({
    clients: [{ id: 'c1', businessName: 'A' }],
    calls: [{ clientId: 'c1', durationSec: 1e308 }, { clientId: 'c1', durationSec: 1e308 }],
    agents: [], leads: [],
  });
  assert.ok(Number.isFinite(huge.totalCallSec) && Number.isFinite(huge.totalCallMin));
  assert.ok(!U.formatMinutes(1e308).includes('e+'));
});

// ---- announcements ----

test('announcement expiry: impossible/ambiguous dates reject, corrupt fails closed', () => {
  assert.equal(A.parseAnnouncementExpiry('2026-02-31T10:00:00Z'), undefined);
  assert.equal(A.parseAnnouncementExpiry('05/06/2027'), undefined);
  assert.equal(A.parseAnnouncementExpiry(42), undefined);
  assert.equal(A.parseAnnouncementExpiry('2027-01-01T10:00:00Z'), '2027-01-01T10:00:00.000Z');
  assert.ok(A.parseAnnouncementExpiry('2027-01-01'));

  const mk = (patch) => ({
    id: 'a1', title: 't', body: 'b', active: true,
    createdAt: '2026-12-20T00:00:00Z', expiresAt: null, createdBy: null, ...patch,
  });
  assert.equal(A.announcementState(mk({ expiresAt: 'garbage' }), NOW), 'expired');
  assert.equal(A.announcementState(mk({ active: 'false' }), NOW), 'inactive');
  assert.equal(A.validateAnnouncement({ title: 42, body: 'b' }, NOW).ok, false);

  const visible = A.visibleAnnouncements([
    mk({ id: 'old', createdAt: '2026-12-01T00:00:00Z' }),
    mk({ id: 'new', createdAt: '2026-12-20T00:00:00Z' }),
    mk({ id: 'new', createdAt: '2026-12-20T00:00:00Z' }),
    null,
  ], [], NOW);
  assert.deepEqual(visible.map((a) => a.id), ['new', 'old']);
});

test('corrupt demo announcement store cannot crash the banner', async () => {
  globalThis.localStorage = {
    _m: { aw_demo_announcements_v1: JSON.stringify([null, { id: 'x' }, {
      id: 'ok', title: 'Hi', body: 'Body', active: 'false',
      createdAt: '2026-12-20T00:00:00Z', expiresAt: null, createdBy: null,
    }]) },
    getItem(k) { return this._m[k] ?? null; },
    setItem(k, v) { this._m[k] = v; },
  };
  try {
    const list = A.loadDemoAnnouncements();
    assert.equal(list.length, 1);
    assert.equal(list[0].active, false);
    const active = await A.loadActiveAnnouncements();
    assert.deepEqual(active, { data: [], error: null });
    assert.deepEqual(A.dismissAnnouncement('seller-1', ''), []);
  } finally {
    delete globalThis.localStorage;
  }
});

// ---- audit ----

test('corrupt demo audit store, duplicate append, invalid entry fields', () => {
  globalThis.localStorage = {
    _m: { aw_owner_audit_log: JSON.stringify({ not: 'an array' }) },
    getItem(k) { return this._m[k] ?? null; },
    setItem(k, v) { this._m[k] = v; },
  };
  try {
    assert.deepEqual(AU.loadDemoAudit(), []);
    const entry = AU.newAuditEntry('verify_payment', 'seller', 's1', 'ok', '', new Date('junk'));
    assert.equal(entry.actor, 'Owner');
    assert.ok(!Number.isNaN(Date.parse(entry.at)));
    AU.appendDemoAudit(entry);
    const list = AU.appendDemoAudit(entry); // retry: still one row
    assert.equal(list.filter((e) => e.id === entry.id).length, 1);

    globalThis.localStorage._m.aw_owner_audit_log = JSON.stringify([
      null, 42, { id: 'a1', action: 'verify_payment' }, { id: 'a1', action: 'verify_payment' },
    ]);
    const loaded = AU.loadDemoAudit();
    assert.equal(loaded.length, 1);
    assert.equal(loaded[0].actor, 'Owner');
  } finally {
    delete globalThis.localStorage;
  }
});
