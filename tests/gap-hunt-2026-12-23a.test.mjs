// Gap-hunt 2026-12-23a (batch A): demo/sample honesty queue.
// Confirmed gaps fixed:
//  1. Inside #/demo, Dashboard plan/landing cards showed the sample
//     seed fee with no "(indicative)" label (demo CTA already had it).
//  2. Demo Safepay sample rate Rs 280/$1 was labelled "owner rate".
//  3. Sample wallet charged 62 inbound minutes while sample usage
//     shows 8 billed minutes; balance story now exact at $44.12.
//  4. Sample dates frozen Dec 1-6 (+ "December monthly", frozen
//     weekday appointments) — now relative to the open day.
//  5. Fresh scan: demo payment-link success read as a real charge
//     link; "December monthly" label examples went stale monthly.
// Run: node --test tests/gap-hunt-2026-12-23a.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dashboard = read('src/views/Dashboard.tsx');
const demoLib = read('src/lib/demoDashboard.ts');
const store = read('src/lib/store.ts');

// ---- 1. indicative fee inside the demo dashboard ----

test('plan + landing fee cards label the demo/fallback fee indicative', () => {
  assert.ok(dashboard.includes('yearlyFeeIsFallback'));
  assert.ok(dashboard.includes(
    "{formatPkr(effectiveYearlyFee(eff.state.settings))}/year{(p.demoMode || yearlyFeeIsFallback(eff.state.settings)) ? ' (indicative)' : ''}"));
  assert.ok(dashboard.includes(
    "{formatPkr(effectiveYearlyFee(p.state.settings))}/year{(p.demoMode || yearlyFeeIsFallback(p.state.settings)) ? ' (indicative)' : ''}"));
});

// ---- 2. Safepay sample rate labelled honestly in demo only ----

test('demo Safepay rate is a sample rate; real owner wording preserved', () => {
  assert.ok(dashboard.includes("'sample USD/PKR rate in this demo (the owner sets the real rate)'"));
  assert.ok(dashboard.includes("'owner USD/PKR rate'"));
  assert.ok(dashboard.includes("{p.demoMode ? 'sample demo rate' : 'owner rate'}"));
  assert.ok(dashboard.includes('demo links are samples and charge no real money'));
  // No unconditional "owner rate" claim remains on the rate preview line.
  assert.ok(!dashboard.includes("at the owner rate Rs"));
});

// ---- 3. wallet minutes match sample usage, arithmetic exact ----

test('inbound minutes charge equals sample usage minutes x $0.03', () => {
  // Sample call durations per client (store seed + demo additions):
  // salon 84+74, clinic 61, realty 132 -> whole minutes 3+2+3 = 8,
  // exactly what computeUsage shows (per-client ceiling).
  const durations = [...(store + demoLib).matchAll(/durationSec: (\d+)/g)].map((m) => Number(m[1]));
  assert.deepEqual(durations.sort((a, b) => a - b), [61, 74, 84, 132]);
  const usageMin = Math.ceil((84 + 74) / 60) + Math.ceil(61 / 60) + Math.ceil(132 / 60);
  assert.equal(usageMin, 8);
  const minutes = demoLib.match(/Inbound call minutes — (\d+) min \(Sample\)', amountCents: (-?\d+)/);
  assert.ok(minutes, 'minutes ledger line states its minute count');
  assert.equal(Number(minutes[1]), usageMin);
  assert.equal(Number(minutes[2]), -usageMin * 3); // $0.03/min inbound
});

test('sample ledger sums step by step to the sample balance', () => {
  const rows = [...demoLib.matchAll(/amountCents: (-?\d+), balanceAfterCents: (\d+)/g)]
    .map((m) => [Number(m[1]), Number(m[2])]);
  assert.equal(rows.length, 4);
  let running = 0;
  for (const [amount, after] of rows) { running += amount; assert.equal(running, after); }
  assert.equal(running, Number(demoLib.match(/DEMO_WALLET_BALANCE_CENTS = (\d+)/)[1]));
  assert.equal(running, 4412);
});

// ---- 4. sample dates relative to the open day ----

test('no frozen Dec 1-6 sample dates or December labels remain', () => {
  for (const src of [demoLib, store]) {
    assert.ok(!/2026-12-0[1-6]/.test(src), 'no frozen sample date');
    assert.ok(!src.includes('December monthly'), 'no frozen month label');
    assert.ok(!src.includes("'Sample · Dec"), 'no frozen ledger label');
  }
  assert.ok(!dashboard.includes('December monthly'), 'no stale label example');
});

test('relative-date helpers exist and drive seed + demo records', () => {
  for (const fn of ['sampleDateStr', 'sampleAtStr', 'sampleDayLabel', 'sampleMonthName', 'sampleWeekdayAhead']) {
    assert.ok(store.includes(`export function ${fn}`), fn);
    assert.ok(demoLib.includes(fn), `demo uses ${fn}`);
  }
  // Seed rebuilt per call (Reset/long-lived tab never resurrects stale dates).
  assert.ok(store.includes('function buildSeed(): AppState'));
  assert.ok(store.includes('export function demoSeedState(): AppState {\n  return buildSeed();'));
  // Appointments computed ahead of today and shared by lead + booking.
  assert.ok(demoLib.includes('appointment: `${sampleWeekdayAhead(1)} at 4 PM`'));
  assert.ok(demoLib.includes('appointment: `${sampleWeekdayAhead(3)} at 10 AM`'));
  assert.ok(store.includes('appointment: `${sampleWeekdayAhead(1)} at 4 PM`'));
  assert.ok(!demoLib.includes("appointment: 'Sunday at 4 PM'"));
  assert.ok(!demoLib.includes('for Saturday'));
});

// ---- 5. demo link success says sample ----

test('demo payment-link success messages say sample / no real charge', () => {
  assert.ok(dashboard.includes("'Sample Safepay USD payment link created (demo only, no real charge; sample rate'"));
  assert.ok(dashboard.includes("'Sample payment link created (demo only, no real payment)'"));
  // Real-mode wording unchanged.
  assert.ok(dashboard.includes("'Safepay USD payment link created'"));
  assert.ok(dashboard.includes("'Payment link created'"));
});
