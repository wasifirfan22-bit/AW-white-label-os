// Gap-hunt 2026-12-22aa (angle A): seller Leads / Prospects /
// Contacts / Calendar-bookings / Conversations / Analysis audit.
// Confirmed gaps fixed:
//  1. Lead phone search: partial prefixes as typed ("0300", "92300",
//     "+92 300") never matched a lead stored as "+92 300…" — the old
//     canonicalisation only stripped the trunk/code on full numbers.
//  2. wa.me links for "+44 07123…" / "+971 050…" kept the trunk 0
//     after the country code (dead link); contact dedupe likewise
//     treated "+44 07123…" and "+44 7123…" as two people, and a
//     trailing "ext 89" made the same contact a duplicate.
//  3. Contacts CSV: a bare file whose first contact is literally
//     named "Name" was read as a header and every row dropped;
//     export had no UTF-8 BOM, so Excel garbled Urdu/accented names.
//  4. Outreach draft printed "Plans start from $0/month" for a
//     sub-cent price.
//  5. Usage totals dropped leads/calls/chats whose client was
//     deleted while the Leads tab still listed them — counts
//     disagreed. They now show as a "Removed client" row.
//  6. Calendar: cancelling a booking hid its WhatsApp button (the
//     moment the customer must be told); lost/closed leads still
//     offered "File as booking", resurrecting dead requests.
//  7. Prospects: convert-to-client only existed after demo creation
//     (which itself creates a client row); list-action feedback
//     rendered in the off-screen form card; an unusable WhatsApp
//     number silently hid its button; a stored email containing
//     ?/&/# could smuggle extra mailto headers into the demo email.
//  8. Leads empty state told sellers with no clients to open a
//     client's widget demo.
// Run: node --test tests/gap-hunt-2026-12-22aa.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  contactsToCsv, normalizePhoneKey, parseContactsCsv, phoneSearchMatches,
} from '../src/lib/contactsCsv.ts';
import { waDigits } from '../src/lib/clientShare.ts';
import { buildOutreachDraft } from '../src/lib/outreach.ts';
import { computeUsage } from '../src/lib/usage.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dash = read('src/views/Dashboard.tsx');

// ---- 1. lead phone search ----

test('partial phone prefixes find the stored lead', () => {
  const stored = '+92 300 1234567';
  for (const q of ['0300', '92300', '300123', '03001234567', '923001234567']) {
    assert.equal(phoneSearchMatches(stored, q), true, q);
  }
  assert.equal(phoneSearchMatches('0300-1234567', '92300'), true);
  assert.equal(phoneSearchMatches('+44 7123 456789', '07123'), true);
  assert.equal(phoneSearchMatches(stored, '0321'), false);
  assert.equal(phoneSearchMatches(stored, '12'), false); // too short
  assert.ok(dash.includes('return phoneSearchMatches(l.phone, qDigits);'));
});

// ---- 2. trunk 0 after country code + extension dedupe ----

test('waDigits drops trunk 0 after known country codes, keeps Italy', () => {
  assert.equal(waDigits('+44 07123 456789'), '447123456789');
  assert.equal(waDigits('+971 050 123 4567'), '971501234567');
  assert.equal(waDigits('+61 0412 345 678'), '61412345678');
  assert.equal(waDigits('+39 06 12345678'), '390612345678'); // Rome keeps 0
  assert.equal(waDigits('+92 0300 1234567'), '923001234567'); // unchanged
});

test('normalizePhoneKey: trunk-0 and extension variants dedupe', () => {
  assert.equal(normalizePhoneKey('+44 07123 456789'), normalizePhoneKey('+44 7123 456789'));
  assert.equal(normalizePhoneKey('+92 300 1234567 ext 89'), normalizePhoneKey('+92 300 1234567'));
  assert.equal(normalizePhoneKey('+1 555 123 4567 x42'), normalizePhoneKey('+1 555 123 4567'));
  assert.notEqual(normalizePhoneKey('+39 06 12345678'), normalizePhoneKey('+39 6 12345678'));
  // Bare local numbers still never guess a country.
  assert.notEqual(normalizePhoneKey('07123 456789'), normalizePhoneKey('+44 7123 456789'));
});

// ---- 3. contacts CSV header + BOM ----

test('bare CSV whose first contact is named "Name" is data, not a header', () => {
  const { rows, skipped } = parseContactsCsv('Name,03001234567,hi\nAli,03211234567,yo');
  assert.equal(skipped, 0);
  assert.deepEqual(rows.map((r) => r.name), ['Name', 'Ali']);
  // Real headers still work, incl. missing-column and extra-column.
  assert.equal(parseContactsCsv('phone,note\n03001234567,hi').skipped, 1);
  const extra = parseContactsCsv('name,phone,note,company\nAyesha,03001234567,bridal,ACME');
  assert.deepEqual(extra.rows, [{ name: 'Ayesha', phone: '03001234567', note: 'bridal' }]);
});

test('CSV export carries a UTF-8 BOM and round-trips through import', () => {
  const csv = contactsToCsv([{ name: 'احمد خان', phone: '03001234567', note: 'شادی' }]);
  assert.ok(csv.startsWith('\uFEFFname,phone,note'));
  const { rows, skipped } = parseContactsCsv(csv);
  assert.equal(skipped, 0);
  assert.deepEqual(rows, [{ name: 'احمد خان', phone: '03001234567', note: 'شادی' }]);
});

// ---- 4. outreach price ----

test('sub-cent outreach price never prints $0/month', () => {
  assert.ok(!buildOutreachDraft({ businessName: 'X', priceUsd: 0.001 }).body.includes('Plans start'));
  assert.ok(buildOutreachDraft({ businessName: 'X', priceUsd: 0.01 }).body.includes('$0.01/month'));
  assert.ok(buildOutreachDraft({ businessName: 'X', priceUsd: 499 }).body.includes('$499/month'));
});

// ---- 5. usage orphan records ----

test('usage totals include records of a deleted client, labelled', () => {
  const u = computeUsage({
    clients: [{ id: 'c1', businessName: 'A' }],
    calls: [{ clientId: 'gone', durationSec: 120 }],
    agents: [{ clientId: 'gone', callsCount: 5, chatsCount: 3 }],
    leads: [{ clientId: 'c1' }, { clientId: 'gone' }],
  });
  assert.equal(u.totalLeads, 2); // matches the Leads tab count
  assert.equal(u.totalCalls, 5);
  assert.equal(u.totalChats, 3);
  assert.equal(u.totalCallSec, 120);
  const orphan = u.perClient.find((c) => c.clientId === 'gone');
  assert.equal(orphan.businessName, 'Removed client');
  // Totals still equal the sum of the rows shown.
  assert.equal(u.totalLeads, u.perClient.reduce((n, c) => n + c.leads, 0));
  assert.equal(u.totalCallMin, u.perClient.reduce((n, c) => n + c.callMin, 0));
});

// ---- 6. calendar cancelled WhatsApp + dead unfiled requests ----

test('cancelled booking keeps WhatsApp; lost/closed requests not fileable', () => {
  const cal = dash.slice(dash.indexOf('function CalendarTab'), dash.indexOf('function LeadsTab'));
  const cancelledBranch = cal.slice(cal.indexOf("b.status === 'cancelled'"), cal.indexOf("b.status !== 'confirmed'"));
  assert.ok(cancelledBranch.includes('Message on WhatsApp'));
  assert.ok(cal.includes("if (l.status === 'lost' || l.status === 'closed') return false;"));
});

// ---- 7. prospects convert / feedback / WhatsApp hint / mailto ----

test('prospect convert exists without a demo; list feedback in list card', () => {
  const tab = dash.slice(dash.indexOf('function ProspectsTab'), dash.indexOf('function LandingTab'));
  assert.ok(tab.includes('async function convertProspect(pr: Prospect)'));
  // Both branches (no demo yet / demo ready) offer convert.
  assert.equal(tab.split('onClick={() => void convertProspect(pr)}').length - 1, 2);
  assert.ok(tab.includes('{listMsg && <p className="ok feedback-banner" role="status">{listMsg}</p>}'));
  assert.ok(tab.includes('WhatsApp number needs the country code'));
  assert.ok(tab.includes('!/[?&=#]/.test(pr.email)'));
});

// ---- 8. leads empty state ----

test('leads empty state gives the real next step', () => {
  assert.ok(dash.includes('Add a client and create their agent first'));
  assert.ok(dash.includes('Clear the search or pick "All statuses".'));
});
