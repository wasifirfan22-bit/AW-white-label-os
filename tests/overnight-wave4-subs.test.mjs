// Overnight wave 4: subscription records are actually created.
// Seller_platform row on owner verify of a yearly payment request;
// client_agent row on seller verify of a payment link ONLY when the link
// is clearly the client's monthly agent fee. Static checks + the pure
// period/evidence helpers executed from the real source.
// Run: node tests/overnight-wave4-subs.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
async function checkAsync(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const real = read('src/lib/realData.ts');
const owner = read('src/views/OwnerDashboard.tsx');
const dash = read('src/views/Dashboard.tsx');
const portal = read('src/views/ClientPortal.tsx');

// Execute the pure helpers from the actual source (types stripped).
const blockStart = real.indexOf('// ---- Subscription records');
const blockEnd = real.indexOf('async function insertSubscriptionRow');
assert.ok(blockStart > -1 && blockEnd > blockStart, 'subscription helper block present');
const js = transformSync(real.slice(blockStart, blockEnd), { loader: 'ts' }).code;
const helpers = await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);

await checkAsync('seller platform period aligns with paid year (first + renewal)', async () => {
  assert.deepEqual(
    helpers.sellerPlatformPeriod(new Date('2026-12-12T10:00:00Z'), '2027-12-12T10:00:00.000Z'),
    { periodStart: '2026-12-12', periodEnd: '2027-12-12' },
  );
  // Early renewal: period starts at the previous expiry, not today.
  assert.deepEqual(
    helpers.sellerPlatformPeriod(new Date('2027-06-01T00:00:00Z'), '2028-06-01T00:00:00.000Z'),
    { periodStart: '2027-06-01', periodEnd: '2028-06-01' },
  );
});

await checkAsync('client link monthly evidence: label or exact monthly price only', async () => {
  const f = helpers.clientLinkIsMonthlyFee;
  assert.equal(f('December monthly', 499, 499), true);
  assert.equal(f('Monthly agent fee', 450, 499), true, 'seller label says monthly');
  assert.equal(f('Agent fee', 499, 499), true, 'amount equals set monthly price');
  assert.equal(f('Setup fee', 999, 499), false, 'generic one-off: no invented period');
  assert.equal(f('December payment', 400, 499), false);
  assert.equal(f('Agent fee', 0, 0), false, 'zero price is not evidence');
});

await checkAsync('client agent period: 30 days, extends from future previous end', async () => {
  assert.deepEqual(
    helpers.clientAgentPeriod(new Date('2026-12-12T00:00:00Z'), null),
    { periodStart: '2026-12-12', periodEnd: '2027-01-11' },
  );
  // Paid early: starts when the previous period ends (no overlap/shortening).
  assert.deepEqual(
    helpers.clientAgentPeriod(new Date('2026-12-20T00:00:00Z'), '2027-01-11'),
    { periodStart: '2027-01-11', periodEnd: '2027-02-10' },
  );
  // Paid late: restarts on the payment date.
  assert.deepEqual(
    helpers.clientAgentPeriod(new Date('2027-03-01T00:00:00Z'), '2027-01-11'),
    { periodStart: '2027-03-01', periodEnd: '2027-03-31' },
  );
});

check('insert dedupes on seller+kind(+client)+period_end before inserting', () => {
  const fn = real.slice(real.indexOf('async function insertSubscriptionRow'), real.indexOf('export async function recordSellerPlatformSubscription'));
  assert.ok(fn.includes(".eq('seller_id', args.sellerId)"));
  assert.ok(fn.includes(".eq('kind', args.kind)"));
  assert.ok(fn.includes(".eq('period_end', args.periodEnd)"));
  assert.ok(fn.includes("check.is('client_id', null)"), 'seller_platform dedupe uses null client');
  assert.ok(fn.indexOf('alreadyExisted') < fn.indexOf(".insert({"), 'pre-check before insert');
  assert.ok(fn.includes("status: 'active'"));
  assert.ok(fn.includes('amount_pkr: Math.round(args.amount)'), 'int column amount');
});

check('amount unit documented honestly: seller PKR, client USD by kind', () => {
  assert.ok(real.includes('genuinely PKR'));
  assert.ok(real.includes('stores PKR for seller_platform rows'));
  assert.ok(real.includes('USD for client_agent rows'));
  for (const src of [real, owner, dash]) {
    assert.ok(!/Rs\.?\s*249\b/.test(src), 'never Rs 249');
  }
});

check('owner verify records seller_platform after extension, failure is a warning not a failed verify', () => {
  const fn = real.slice(real.indexOf('export async function verifyPaymentRequest'), real.indexOf('export async function rejectPaymentRequest'));
  assert.ok(fn.includes('recordSellerPlatformSubscription({'));
  assert.ok(fn.includes('amount: req.amountPkr'), 'verified amount, PKR');
  assert.ok(fn.includes('base,') && fn.includes('newExpiryIso: newExpiry'), 'period aligned with expiry logic');
  assert.ok(fn.includes('subscriptionWarning'), 'failure surfaced');
  assert.ok(fn.includes('return { error: null, subscriptionRecorded, subscriptionWarning }'), 'verify still succeeds');
  assert.ok(!fn.includes('releaseClaim(); return { error: sub'), 'sub failure never rolls back verify');
  // Claim guard still first (idempotency backbone).
  assert.ok(fn.indexOf(".eq('status', 'pending')") < fn.indexOf('recordSellerPlatformSubscription'));
});

check('owner UI shows subscription warning honestly', () => {
  assert.ok(owner.includes('subscriptionWarning'));
  assert.ok(owner.includes('if (subscriptionWarning) setError(subscriptionWarning)'));
});

check('seller verify wires client_agent only behind monthly evidence, invoice first', () => {
  const fn = dash.slice(dash.indexOf('function realVerifyPaymentLink'), dash.indexOf('// Phone setups (real mode)'));
  assert.ok(fn.indexOf('await createInvoice(record)') < fn.indexOf('recordClientAgentSubscription'), 'Paid record first');
  assert.ok(fn.includes('clientLinkIsMonthlyFee(link.label, usdAmount, client.monthlyPrice)')); // USD value, not Safepay PKR charge
  assert.ok(fn.includes('amount: usdAmount')); // subscription amount is USD (linkUsdAmount)
  assert.ok(fn.includes('subscription record could not be saved'), 'honest failure, payment stands');
  assert.ok(fn.includes('await loadReal(false)'), 'Billing/portal reflect saved row');
});

check('client helper extends from latest existing client_agent period end', () => {
  const fn = real.slice(real.indexOf('export async function recordClientAgentSubscription'), real.indexOf('/**\n * Verify a payment request'));
  assert.ok(fn.includes(".eq('kind', 'client_agent')"));
  assert.ok(fn.includes(".order('period_end', { ascending: false })"));
  assert.ok(fn.includes('clientAgentPeriod(args.paymentDate, previousPeriodEnd)'));
});

check('demo mode untouched: no fake subscription rows claimed', () => {
  assert.ok(dash.includes('subscriptions={realMode ? subscriptions : []}'), 'demo Billing shows no subs');
  assert.ok(!owner.includes('recordSellerPlatformSubscription'), 'demo owner verify writes nothing');
  assert.ok(portal.includes('No subscription record yet'), 'portal empty state stays honest');
});

check('readers display seller fee in PKR, client amounts in USD', () => {
  assert.ok(portal.includes('formatMoney(subscription.amountPkr, sellerCurrency())'));
  assert.ok(dash.includes('formatMoney(sub.amountPkr, currency)'));
  assert.ok(owner.includes('formatPkr(latest.amountPkr)'));
});

console.log(`\n${passed} checks passed`);
