// Gap-hunt 2026-12-23q (Batch A): realData zero-row false-success.
// A Supabase update/delete matching 0 rows (row deleted in another
// tab / RLS-hidden) resolves with NO PostgREST error, so functions
// that only checked `error` reported success — and wrote audit rows —
// for changes that never happened. Every update/delete in realData.ts
// must carry .select('id') + a zero-row check (best-effort paths log
// instead of failing, but never stay silent).
// Run: node tests/gap-hunt-2026-12-23q.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const real = read('src/lib/realData.ts');
const owner = read('src/views/OwnerDashboard.tsx');
const app = read('src/App.tsx');

function fnSlice(name, nextName) {
  const start = real.indexOf(`export async function ${name}`);
  assert.ok(start >= 0, `${name} not found`);
  const end = nextName ? real.indexOf(`export async function ${nextName}`, start) : real.length;
  assert.ok(end > start, `${name} slice empty`);
  return real.slice(start, end);
}

// Global invariant: no update/delete in the file lacks a row check.
check('every update/delete in realData.ts is followed by .select(id)', () => {
  const lines = real.split('\n');
  let writes = 0;
  lines.forEach((line, i) => {
    if (/\.(update|delete)\(/.test(line)) {
      writes += 1;
      const window = lines.slice(i, i + 7).join('\n');
      assert.ok(window.includes(".select('id')"), `line ${i + 1}: ${line.trim()} has no row check`);
    }
  });
  assert.ok(writes >= 15, `expected >=15 writes, saw ${writes}`);
});

check('promo trio returns honest error on zero rows, audit only after row check', () => {
  for (const [name, next, msg] of [
    ['setPromoActive', 'deletePromoCode', 'Promo code was not changed'],
    ['deletePromoCode', 'updatePromoPercent', 'Promo code was not deleted'],
    ['updatePromoPercent', 'loadPromoUsageCounts', 'Promo discount was not changed'],
  ]) {
    const fn = fnSlice(name, next);
    assert.ok(fn.includes(".select('id')"), name);
    assert.ok(fn.includes('data.length === 0'), name);
    assert.ok(fn.includes(msg), name);
    // Audit row must come after the zero-row guard, never before it.
    assert.ok(fn.indexOf('data.length === 0') < fn.indexOf('logOwnerAction'), `${name} audits before row check`);
  }
});

check('markWhatsAppNotified zero-row is an error, not recorded tracking', () => {
  const fn = fnSlice('markWhatsAppNotified', null);
  assert.ok(fn.includes(".select('id')"));
  assert.ok(fn.includes('WhatsApp tracking was not saved'));
});

check('setSellerStatus direct-update fallback row-checks (RPC path untouched)', () => {
  const fn = fnSlice('setSellerStatus', 'renewSellerPayment');
  assert.ok(fn.includes("rpc('owner_set_seller_status'"), 'RPC first');
  assert.ok(fn.includes('does not exist'), 'pre-delta fallback kept');
  assert.ok(fn.includes(".select('id')"));
  assert.ok(fn.includes('Seller status was not changed'));
  assert.ok(fn.indexOf('data.length === 0') < fn.indexOf('logOwnerAction'));
});

check('renewSellerPayment fallback never reports an unwritten expiry', () => {
  const fn = fnSlice('renewSellerPayment', 'logOwnerAction');
  assert.ok(fn.includes(".select('id')"));
  assert.ok(fn.includes('Renewal was not saved'));
  assert.ok(fn.includes('expiresAt: null'));
});

check('incrementAgentCalls fallback zero-row returns error, not currentCount + 1', () => {
  const fn = fnSlice('incrementAgentCalls', 'incrementAgentChats');
  assert.ok(fn.includes(".select('id')"));
  assert.ok(fn.includes('Call count was not saved'));
  assert.ok(fn.indexOf('bumped.length === 0') < fn.indexOf('newCount: currentCount + 1'));
});

check('verifyPaymentRequest: seller extend zero-row releases claim and fails', () => {
  const fn = fnSlice('verifyPaymentRequest', 'rejectPaymentRequest');
  assert.ok(fn.includes('extended.length === 0'));
  assert.ok(fn.includes('access was not extended'));
  // Release-claim rollback and referral update are best-effort but
  // must log zero-row instead of swallowing it.
  assert.ok(fn.includes('claim could not be released'));
  assert.ok(fn.includes('no referral row was updated'));
});

check('callers already surface these errors (no swallow to fix)', () => {
  for (const hint of [
    'Seller status could not be updated',
    'Renewal failed',
    'Promo code could not be updated',
    'Promo percent could not be updated',
    'Promo code could not be deleted',
    'Payment request could not be verified',
    'tracking could not be saved',
  ]) assert.ok(owner.includes(hint), hint);
  assert.ok(app.includes('Call count could not be saved'));
});

console.log(`\n${passed} checks passed`);
