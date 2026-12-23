// Gap-hunt batch A 2026-12-21t: a Safepay payment link stores its
// whole-rupee PKR charge in `amountPkr`, but verifying it copied that
// raw value into the USD payment record (and the monthly-fee check,
// subscription amount and webhook payload), inflating Paid totals
// roughly 280x. ClientPortal also rendered the PKR charge as dollars.
// Fix: linkUsdAmount() is the single USD value of a link; a Safepay
// link without its USD snapshot has no honest USD value (null).
// Run: node tests/gap-hunt-2026-12-21t.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { linkUsdAmount } from '../src/lib/paymentGuard.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dash = read('src/views/Dashboard.tsx');
const app = read('src/App.tsx');
const portal = read('src/views/ClientPortal.tsx');

check('Safepay: USD snapshot wins, PKR charge never becomes dollars', () => {
  // $499 priced, Rs 139,720 charged at Rs 280/$1.
  assert.equal(linkUsdAmount({ method: 'Safepay', amountPkr: 139720, amountUsdMinor: 49900 }), 499);
  assert.equal(linkUsdAmount({ method: 'Safepay', amountPkr: 139860, amountUsdMinor: 49950 }), 499.5);
  assert.equal(linkUsdAmount({ method: 'safepay', amountPkr: 28000, amountUsdMinor: 10000 }), 100);
});

check('manual links unchanged: amountPkr already holds the USD amount', () => {
  assert.equal(linkUsdAmount({ method: 'Bank', amountPkr: 499 }), 499);
  assert.equal(linkUsdAmount({ method: 'JazzCash', amountPkr: 250, amountUsdMinor: null }), 250);
  assert.equal(linkUsdAmount({ method: 'Cash', amountPkr: 1 }), 1);
  // A stray snapshot on a non-Safepay link must not convert it.
  assert.equal(linkUsdAmount({ method: 'Bank', amountPkr: 499, amountUsdMinor: 12300 }), 499);
});

check('Safepay without USD snapshot: null, never the PKR charge as USD', () => {
  assert.equal(linkUsdAmount({ method: 'Safepay', amountPkr: 139720 }), null);
  assert.equal(linkUsdAmount({ method: 'Safepay', amountPkr: 139720, amountUsdMinor: null }), null);
  assert.equal(linkUsdAmount({ method: 'Safepay', amountPkr: 139720, amountUsdMinor: 0 }), null);
  assert.equal(linkUsdAmount({ method: 'Safepay', amountPkr: 139720, amountUsdMinor: NaN }), null);
});

check('Dashboard verify: record, webhook, monthly check, subscription all USD', () => {
  const fn = dash.slice(dash.indexOf('function realVerifyPaymentLink'), dash.indexOf('// Phone setups (real mode)'));
  assert.ok(fn.includes('const usdAmount = linkUsdAmount(link);'));
  assert.ok(fn.includes('amount: usdAmount, method: link.method, status: \'Paid\''), 'Paid record USD');
  assert.ok(fn.includes("amount: usdAmount, currency: link.currency ?? 'USD'"), 'webhook USD');
  assert.ok(fn.includes('clientLinkIsMonthlyFee(link.label, usdAmount, client.monthlyPrice)'));
  assert.ok(fn.includes('amount: usdAmount,\n            paymentDate:'), 'subscription USD');
  assert.ok(!fn.includes('link.amountPkr'), 'no raw PKR charge left in verify');
  // Missing snapshot: refuse honestly, record nothing.
  assert.ok(fn.includes('if (usdAmount === null)'));
  assert.ok(fn.includes('no USD price snapshot'));
  assert.ok(fn.includes('return Promise.resolve(false);'));
});

check('Dashboard already-verified fallback compares the USD value', () => {
  assert.ok(dash.includes('x.amount === linkUsdAmount(link)'));
  // Legacy pre-fix records (PKR charge stored) still count as verified,
  // so they cannot be verified and counted a second time.
  assert.ok(dash.includes("(link.method === 'Safepay' && x.amount === link.amountPkr)"));
});

check('Dashboard Payments list: Safepay label honest with/without snapshot', () => {
  assert.ok(dash.includes('const amountLabel = link.method === \'Safepay\''));
  assert.ok(dash.includes('`${formatUsdMinor(link.amountUsdMinor)} (charged ${formatPkrMinor(link.amountPkrMinor ?? link.amountPkr * 100)})`'));
  assert.ok(dash.includes('charged (USD price not recorded)'));
  assert.equal((dash.match(/amountLabel/g) ?? []).length, 5, 'list + WhatsApp + email + cancel confirm share one label');
});

check('App local verify/pending use the same USD value', () => {
  const fn = app.slice(app.indexOf('function verifyPaymentLink'), app.indexOf('async function confirmPaymentLinkPaid'));
  assert.ok(fn.includes('const usdAmount = linkUsdAmount(link);'));
  assert.ok(fn.includes('if (usdAmount === null) return Promise.resolve(false);'));
  assert.ok(fn.includes("amount: usdAmount, method: link.method, status: 'Paid'"));
  assert.ok(fn.includes("amount: usdAmount, currency: link.currency ?? 'USD'"), 'webhook USD');
  assert.ok(app.includes("amount: linkUsdAmount(link) ?? 0, method: link.method, status: 'Pending'"));
  assert.ok(!app.includes('amount: link.amountPkr'), 'no raw PKR charge recorded in App');
});

check('ClientPortal: Safepay link USD + PKR charged; subscription not re-converted', () => {
  assert.ok(portal.includes("import { formatPkrMinor, formatUsdMinor } from '../lib/sellerWallet';"));
  assert.ok(portal.includes("l.method === 'Safepay'"));
  assert.ok(portal.includes('`${formatUsdMinor(l.amountUsdMinor)} (charged ${formatPkrMinor(l.amountPkrMinor ?? l.amountPkr * 100)})`'));
  assert.ok(portal.includes('charged (USD price not recorded)'), 'missing snapshot honest');
  assert.ok(portal.includes("<strong>{l.method === 'Safepay'"),
    'headline amount branches on Safepay before any formatMoney(amountPkr)');
  // Subscription amount is already USD once verify is fixed: rendered
  // as-is, exactly once, with no linkUsdAmount / rate conversion.
  assert.ok(portal.includes('formatMoney(subscription.amountPkr, sellerCurrency())'));
  assert.ok(!portal.includes('linkUsdAmount(subscription'));
});

check('demo creation keeps the Safepay snapshot; demo pay snapshot is USD', () => {
  const demo = read('src/views/DemoDashboard.tsx');
  assert.ok(demo.includes('amountUsdMinor: input.amountUsdMinor ?? null'));
  assert.ok(demo.includes('amountPkrMinor: input.amountPkrMinor ?? null'));
  const links = read('src/lib/demoLinks.ts');
  assert.ok(links.includes('const usd = linkUsdAmount(link)'));
  assert.ok(!links.includes('Math.max(0, link.amountPkr)'));
});

console.log(`\n${passed} checks passed`);
