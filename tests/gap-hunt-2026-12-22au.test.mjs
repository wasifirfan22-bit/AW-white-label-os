// Gap-hunt 2026-12-22au (batch B): Leads + Prospects tabs fresh audit.
// Confirmed gaps (probe/trace, local only, no live claim):
// 1. updateProspect/updateLeadStatus never checked matched rows: a
//    no-row Supabase update (deleted row / RLS) returns no error, so
//    the UI claimed "status saved" for a write that never landed.
//    The missing-column retry also silently dropped a whatsapp/city-
//    only patch and claimed success.
// 2. Prospect Convert/Create/status guarded only by React state: a
//    fast double-click ran the handler twice before disabled
//    rendered, creating duplicate clients/agents from stale state.
// 3. Prospect list was oldest-first: a just-added prospect landed at
//    the bottom, off-screen on mobile (Leads is newest-first).
// 4. A local-format non-PK WhatsApp number (UK 07123…) passed the
//    length check, saved, then could never become a wa.me link —
//    and prospects cannot be edited afterwards.
// 5. Convert-after-demo said only "already a client": the demo flow
//    created that client at price 0 and the price step was skipped.
//    Demo-created copy also promised email/WhatsApp even when the
//    prospect had no usable channel.
// 6. Leads CSV export omitted collectedData (appointment/service/
//    order) — the main reason to export — and gave no feedback;
//    lead status success was silent (msg rendered error-only);
//    blank collected values rendered empty "key:" tags; a lead with
//    an unusable WhatsApp number silently had no button or reason.
// Run: node --test tests/gap-hunt-2026-12-22au.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { waDigits } from '../src/lib/clientShare.ts';
import { contactsToCsv, parseContactsCsv } from '../src/lib/contactsCsv.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dash = read('src/views/Dashboard.tsx');
const data = read('src/lib/data.ts');
const prospects = dash.slice(dash.indexOf('function ProspectsTab'), dash.indexOf('function LandingTab'));
const leads = dash.slice(dash.indexOf('function LeadsTab'), dash.indexOf('const PAY_METHODS'));

test('prospect/lead updates treat zero matched rows as failure', () => {
  assert.ok(data.includes("sb.from('prospects').update(row).eq('id', prospectId).select('id')"), 'prospect update selects id');
  assert.ok(data.includes("sb.from('prospects').update(rest).eq('id', prospectId).select('id')"), 'prospect retry selects id');
  assert.ok(data.includes("sb.from('leads').update({ status }).eq('id', leadId).select('id')"), 'lead update selects id');
  assert.ok((data.match(/could not be found on the server/g) ?? []).length >= 2, 'both zero-row paths throw (more since 2026-12-23t data.ts sweep)');
  assert.ok(!data.includes('error = null;'), 'missing-column-only patch no longer claims success');
  assert.ok(data.includes('needs a database update first — it was not saved'), 'honest missing-column failure');
});

test('prospect actions have a synchronous double-click latch', () => {
  assert.ok(prospects.includes('const busyProspectRef = useRef(false);'), 'ref latch exists');
  // Convert, status change and create-demo all claim + release it.
  assert.equal((prospects.match(/busyProspectRef\.current = true/g) ?? []).length, 3, 'all three actions claim latch');
  assert.equal((prospects.match(/busyProspectRef\.current = false/g) ?? []).length, 3, 'all three actions release latch');
  assert.ok(!prospects.includes('if (busyProspectId) return'), 'no state-only guard left');
});

test('prospect list is newest-first and dead WhatsApp numbers are refused at add', () => {
  assert.ok(prospects.includes('const visibleProspects = [...p.state.prospects].reverse().filter('), 'newest prospect on top');
  // The number shape the old length check accepted but wa.me cannot use:
  assert.equal(waDigits('07123 456789'), '', 'UK local format has no wa.me form');
  assert.equal(waDigits('+44 7123 456789'), '447123456789', 'country-code form works');
  assert.equal(waDigits('0300 1234567'), '923001234567', 'PK local mobile still works');
  assert.ok(prospects.includes('waDigits(whatsapp).length < 7'), 'add form checks wa.me usability');
  assert.ok(prospects.includes('needs its country code'), 'refusal explains the fix');
});

test('convert-after-demo and demo-created copy point at the real next step', () => {
  assert.ok(prospects.includes('Check their monthly price in Clients.'), 'already-client branch mentions price');
  assert.ok(prospects.includes('no usable WhatsApp number on this prospect'), 'email-only demo copy');
  assert.ok(prospects.includes('no usable email or WhatsApp number'), 'no-channel demo copy');
  assert.ok(!prospects.includes('Send the test link by email or WhatsApp.`);'), 'no unconditional channel promise');
});

test('leads CSV carries collected details and export/status give honest feedback', () => {
  assert.ok(leads.includes('Object.entries(l.collectedData ?? {})'), 'export reads collected data');
  assert.ok(leads.includes('Leads CSV downloaded'), 'export feedback shown');
  assert.ok(leads.includes('current search/filter'), 'export scope is explicit');
  // The note shape the export now builds survives a CSV round-trip:
  const csv = contactsToCsv([{ name: 'Ali', phone: '+92 300 1234567', note: 'Clinic · new · appointment: Sunday 4 PM · service: Checkup' }]);
  const back = parseContactsCsv(csv);
  assert.equal(back.rows[0].note, 'Clinic · new · appointment: Sunday 4 PM · service: Checkup');
  assert.ok(leads.includes('saved as "'), 'lead status success is confirmed');
  assert.ok(leads.includes("msgOk ? 'ok feedback-banner' : 'err'"), 'success is not error-styled');
});

test('lead rows explain a missing WhatsApp button and hide blank tags', () => {
  assert.ok(leads.includes('No WhatsApp link — this number needs its full country code'), 'missing-button reason shown');
  assert.equal(waDigits('07123 456789').length < 7, true, 'such a lead previously got no button, silently');
  assert.ok(leads.includes('.filter(([, v]) => v.trim())'), 'blank collected tags filtered');
});
