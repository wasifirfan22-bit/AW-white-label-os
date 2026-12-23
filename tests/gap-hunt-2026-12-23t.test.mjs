// Gap-hunt 2026-12-23t (Batch B): data.ts + App.tsx false-success.
// Same class as 23q (realData) / Dashboard Leads-Prospects waves: a
// Supabase update/delete/upsert matching 0 rows resolves with NO
// PostgREST error, so data.ts functions that only checked `error`
// reported success for writes that never landed (deleted row in
// another tab / RLS-hidden). Dashboard's enqueue() already reloads
// + shows the error when these throw, so the fix is the row check
// in data.ts. App.tsx: optimistic test-call rows whose saves failed
// console-only, an embed booking silently dropped, and an
// optimistic booking not rolled back on the missing-seller path.
// Run: node tests/gap-hunt-2026-12-23t.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const data = read('src/lib/data.ts');
const app = read('src/App.tsx');
const dash = read('src/views/Dashboard.tsx');

function fnSlice(src, name, nextName) {
  const start = src.indexOf(`export async function ${name}(`);
  assert.ok(start >= 0, `${name} not found`);
  const end = nextName ? src.indexOf(`export async function ${nextName}(`, start) : src.length;
  assert.ok(end > start, `${name} slice empty`);
  return src.slice(start, end);
}

// Global invariant: every update/delete/upsert in data.ts carries a
// .select( row check shortly after (saveBranding's object literal is
// the longest gap, ~16 lines).
check('every update/delete/upsert in data.ts is followed by .select(', () => {
  const lines = data.split('\n');
  let writes = 0;
  lines.forEach((line, i) => {
    if (/\.(update|delete|upsert)\(/.test(line)) {
      writes += 1;
      const window = lines.slice(i, i + 20).join('\n');
      assert.ok(window.includes('.select('), `line ${i + 1}: ${line.trim()} has no row check`);
    }
  });
  assert.ok(writes >= 20, `expected >=20 writes, saw ${writes}`);
});

check('client price/edit/delete zero-row throws instead of claiming saved', () => {
  const price = fnSlice(data, 'updateClientPrice', 'updateClient');
  assert.ok(price.includes(".select('id')") && price.includes('the price was not saved'));
  const edit = fnSlice(data, 'updateClient', 'deleteAgent');
  assert.ok(edit.includes('the changes were not saved'));
  // Both the main update and the pre-DELTA13 website retry row-check.
  assert.equal((edit.match(/\.select\('id'\)/g) ?? []).length, 2);
  const del = fnSlice(data, 'deleteClient', 'registerClient');
  assert.ok(del.includes(".select('id')") && del.includes('it was not deleted'));
});

check('agent status/delete and knowledge replace zero-row throws', () => {
  const status = fnSlice(data, 'updateAgentStatus', 'listSources');
  assert.ok(status.includes(".select('id')") && status.includes('the status was not saved'));
  const del = fnSlice(data, 'deleteAgent', 'deleteClient');
  assert.ok(del.includes(".select('id')") && del.includes('it was not deleted'));
  const kb = fnSlice(data, 'upsertKnowledge', 'listAgents');
  assert.ok(kb.includes(".delete().in('id', oldIds).select('id')"));
  assert.ok(kb.includes('del.data.length < oldIds.length'));
  assert.ok(kb.includes('could not be fully replaced'));
});

check('knowledge source upsert/delete zero-row throws (toggle/edit/add)', () => {
  const up = fnSlice(data, 'upsertSource', 'deleteSource');
  assert.equal((up.match(/\.upsert\(.*\)\.select\('id'\)/g) ?? []).length, 2, 'main + channel retry');
  assert.ok(up.includes('could not be saved on the server'));
  const del = fnSlice(data, 'deleteSource', 'listProspects');
  assert.ok(del.includes(".select('id')") && del.includes('it was not deleted'));
});

check('branding + invoice upserts row-check (pay details / Paid record)', () => {
  const brand = fnSlice(data, 'saveBranding', 'getPlatformSettings');
  assert.ok(brand.includes(".select('seller_id')"));
  assert.ok(brand.includes('branding and payment details could not be saved'));
  const inv = fnSlice(data, 'createInvoice', 'listPaymentLinks');
  assert.equal((inv.match(/\.upsert\(.*\)\.select\('id'\)/g) ?? []).length, 2, 'main + extras retry');
  assert.ok(inv.includes('payment record could not be saved'));
});

check('payment link update zero-row throws before any Paid invoice', () => {
  const fn = fnSlice(data, 'updatePaymentLink', 'listSubscriptions');
  assert.ok(fn.includes(".select('id')") && fn.includes('it was not updated'));
  // Caller order: link update first, invoice second — the throw now
  // stops the Paid record for a link that never changed server-side.
  const verify = dash.slice(dash.indexOf('function realVerifyPaymentLink'));
  assert.ok(verify.indexOf('await updatePaymentLinkRow(paidLink)') < verify.indexOf('await createInvoice(record)'));
});

check('phone setup delete, booking status, webhook update/delete row-check', () => {
  const phone = fnSlice(data, 'deletePhoneSetup', 'listClientPaymentLinks');
  assert.ok(phone.includes(".select('id')") && phone.includes('it was not deleted'));
  const booking = fnSlice(data, 'updateBookingStatus', 'listWebhooks');
  assert.ok(booking.includes(".select('id')") && booking.includes('the status was not saved'));
  const whUp = fnSlice(data, 'updateWebhook', 'deleteWebhook');
  assert.ok(whUp.includes(".select('id')") && whUp.includes('the change was not saved'));
  const whDel = fnSlice(data, 'deleteWebhook', 'listReferrals');
  assert.ok(whDel.includes(".select('id')") && whDel.includes('it was not deleted'));
});

check('Dashboard enqueue surfaces these throws (reload + honest error)', () => {
  assert.ok(dash.includes('could not be saved.'));
  assert.ok(dash.includes('Your workspace was reloaded from the server.'));
});

check('embed handleLead: rejected appointment is failure, not silent success', () => {
  const fn = app.slice(app.indexOf('async function handleLead'), app.indexOf('const sellerBrand'));
  assert.ok(fn.includes('collectedData.appointment || collectedData.reservation'));
  assert.ok(fn.indexOf('Embed booking insert failed') < fn.indexOf('collectedData.appointment'));
  assert.ok(fn.includes('return false;'));
});

check('addBooking missing-seller path rolls back the optimistic booking', () => {
  const fn = app.slice(app.indexOf('async function addBooking'), app.indexOf('async function maybeBookFromCollected'));
  const guard = fn.indexOf('if (!agent?.sellerId || !b.agentId)');
  assert.ok(guard >= 0);
  assert.ok(fn.indexOf('bookings.filter((x) => x.id !== booking.id)', guard) > guard);
  assert.ok(fn.indexOf('bookings.filter((x) => x.id !== booking.id)', guard) < fn.indexOf('insertPublicBooking'));
});

check('callDone: failed call/lead saves roll back and reach callSyncError', () => {
  const fn = app.slice(app.indexOf('function callDone'), app.indexOf('function addProspect'));
  assert.ok(fn.includes('reportSyncError'));
  assert.ok(fn.includes('calls.filter((c) => c.id !== callRecord.id)'));
  assert.ok(fn.includes('will not appear in Conversations after a reload'));
  assert.ok(fn.includes('leads.filter((l) => l.id !== leadRecord.id)'));
  assert.ok(fn.includes('no booking was made from it'));
  assert.ok(fn.includes('hasLeadDetails && !agent?.sellerId'), 'missing sellerId no longer silent');
  assert.ok(fn.includes('its booking could not be saved'), 'booking failure after lead save surfaced');
  // callSyncError is rendered in the dashboard, not console-only.
  assert.ok(dash.includes('p.callSyncError'));
});

console.log(`\n${passed} checks passed`);
