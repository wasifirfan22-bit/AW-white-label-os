// Phone billing (DELTA #19): wallet, per-minute charges, number rent,
// seller markup, top-up denominations + SQL/UI/function honesty guards.
// Run: node tests/phone-billing.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DEMO_PHONE_RATES,
  TOPUP_DENOMINATIONS_CENTS,
  balanceState,
  balanceWarning,
  ceilMinutes,
  clientRateCents,
  clientRentCents,
  computeCallCharge,
  formatCents,
  formatRatePerMinute,
  isTopupDenomination,
  lookupRate,
  minutesCovered,
  walletKindLabel,
} from '../src/lib/phoneBilling.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// ---------- pure helpers ----------
check('ceilMinutes: started minute bills in full, 0s bills 0', () => {
  assert.equal(ceilMinutes(0), 0);
  assert.equal(ceilMinutes(1), 1);
  assert.equal(ceilMinutes(60), 1);
  assert.equal(ceilMinutes(61), 2);
  assert.equal(ceilMinutes(3600), 60);
  assert.equal(ceilMinutes(-5), 0);
  assert.equal(ceilMinutes(NaN), 0);
});

check('formatCents dollar-only formatting', () => {
  assert.equal(formatCents(0), '$0.00');
  assert.equal(formatCents(5), '$0.05');
  assert.equal(formatCents(500), '$5.00');
  assert.equal(formatCents(123456), '$1,234.56');
  assert.equal(formatCents(-250), '-$2.50');
  assert.equal(formatRatePerMinute(3), '$0.03/min');
});

check('top-up denominations are fixed', () => {
  assert.deepEqual([...TOPUP_DENOMINATIONS_CENTS], [1000, 2500, 5000, 10000]);
  assert.equal(isTopupDenomination(2500), true);
  assert.equal(isTopupDenomination(1234), false);
  assert.equal(isTopupDenomination(0), false);
});

const rates = [
  { countryCode: '*', direction: 'inbound', perMinuteCents: 3, numberRentCents: 500, active: true },
  { countryCode: '+44', direction: 'inbound', perMinuteCents: 2, numberRentCents: 400, active: true },
  { countryCode: '+4420', direction: 'inbound', perMinuteCents: 1, numberRentCents: 300, active: true },
  { countryCode: '+44', direction: 'outbound', perMinuteCents: 9, numberRentCents: 400, active: false },
];

check('rate lookup: longest dial prefix, then default, inactive ignored', () => {
  assert.equal(lookupRate(rates, '+442079460958', 'inbound').perMinuteCents, 1);
  assert.equal(lookupRate(rates, '+441234567890', 'inbound').perMinuteCents, 2);
  assert.equal(lookupRate(rates, '+14155550123', 'inbound').perMinuteCents, 3);
  assert.equal(lookupRate(rates, '+44', 'inbound').perMinuteCents, 2);
  // Inactive outbound +44 row never matches; no default outbound here.
  assert.equal(lookupRate(rates, '+442079460958', 'outbound'), null);
  assert.equal(lookupRate([], '+44', 'inbound'), null);
});

check('client rate: explicit wins, then markup, then base', () => {
  assert.equal(clientRateCents(3, null), 3);
  assert.equal(clientRateCents(3, { clientPerMinuteCents: 10, clientNumberRentCents: null, markupPercent: 100 }), 10);
  assert.equal(clientRateCents(3, { clientPerMinuteCents: null, clientNumberRentCents: null, markupPercent: 100 }), 6);
  assert.equal(clientRentCents(500, { clientPerMinuteCents: null, clientNumberRentCents: 1000, markupPercent: null }), 1000);
  assert.equal(clientRentCents(500, { clientPerMinuteCents: null, clientNumberRentCents: null, markupPercent: 50 }), 750);
});

check('call charge: wallet cost vs client charge', () => {
  const charge = computeCallCharge(61, rates[0], {
    clientPerMinuteCents: 10, clientNumberRentCents: null, markupPercent: null,
  });
  assert.deepEqual(charge, {
    minutesBilled: 2, costCents: 6, clientChargeCents: 20,
    rateCents: 3, clientRateCents: 10,
  });
  assert.equal(computeCallCharge(0, rates[0], null).costCents, 0);
});

check('balance states + warnings', () => {
  assert.equal(balanceState(0), 'empty');
  assert.equal(balanceState(-1), 'empty');
  assert.equal(balanceState(499), 'low');
  assert.equal(balanceState(500), 'ok');
  assert.match(balanceWarning(0), /\$0\.00/);
  assert.match(balanceWarning(250), /low/);
  assert.equal(balanceWarning(5000), null);
  assert.equal(minutesCovered(1000, 3), 333);
  assert.equal(minutesCovered(0, 3), 0);
});

check('demo rates mirror the SQL seed defaults', () => {
  const sql = read('supabase/delta19_phone_billing.sql');
  for (const r of DEMO_PHONE_RATES) {
    assert.ok(
      sql.includes(`('*', '${r.direction}', ${r.perMinuteCents}, ${r.numberRentCents})`),
      `seed row for ${r.direction}`,
    );
  }
  assert.equal(walletKindLabel('call_charge'), 'Call usage');
  assert.equal(walletKindLabel('number_rent'), 'Number rent');
});

// ---------- SQL guards ----------
const sql = read('supabase/delta19_phone_billing.sql');
const schema = read('supabase/schema.sql');

check('delta19 tables + extensions exist', () => {
  for (const t of ['wallets', 'wallet_transactions', 'phone_rates', 'seller_phone_pricing', 'topup_requests']) {
    assert.ok(sql.includes(`create table if not exists public.${t}`), t);
  }
  for (const col of ['provider_sid', 'monthly_rent_cents', 'client_rent_cents', 'next_renewal_at', 'billing_status']) {
    assert.ok(sql.includes(`phone_numbers add column if not exists ${col}`), col);
  }
  for (const col of ['call_id', 'minutes_billed', 'rate_cents', 'cost_cents', 'charge_cents']) {
    assert.ok(sql.includes(`usage_events add column if not exists ${col}`), col);
  }
  assert.ok(sql.includes('balance_cents int not null default 0 check (balance_cents >= 0)'));
  assert.ok(sql.includes('idempotency_key text not null unique'));
  assert.ok(sql.includes("amount_cents in (1000, 2500, 5000, 10000)"));
});

check('seller cannot self-credit or self-activate (grants + RLS)', () => {
  assert.ok(sql.includes('revoke all on public.wallets from anon, authenticated'));
  assert.ok(sql.includes('grant select on public.wallets to authenticated'));
  assert.ok(sql.includes('grant select on public.wallet_transactions to authenticated'));
  assert.ok(sql.includes('revoke all on public.phone_numbers from anon, authenticated'));
  assert.ok(sql.includes('grant select on public.phone_numbers to authenticated'));
  assert.ok(sql.includes('drop policy if exists numbers_seller on public.phone_numbers'));
  assert.ok(sql.includes('revoke all on public.usage_events from anon, authenticated'));
  // Top-up requests: insert pending only, no update grant.
  assert.ok(sql.includes('grant select, insert on public.topup_requests to authenticated'));
  assert.ok(sql.includes("status = 'pending' and paid_at is null"));
});

check('money RPCs are authorized + atomic + idempotent', () => {
  for (const fn of ['wallet_topup_credit', 'wallet_debit', 'charge_call_usage', 'buy_number_record']) {
    assert.ok(sql.includes(`create or replace function public.${fn}`), fn);
  }
  assert.ok(sql.includes('_phone_billing_authorized()'));
  assert.ok(sql.includes("raise exception 'not_authorized'"));
  assert.ok(sql.includes("raise exception 'insufficient_balance'"));
  assert.ok(sql.includes('for update')); // wallet row lock
  assert.ok(sql.includes("'call_charge:' || p_call_id::text"));
  assert.ok(sql.includes('usage_events_call_id_uidx'));
  assert.ok(sql.includes("raise exception 'provider_confirmation_required'"));
  assert.ok(sql.includes('ceil(greatest(coalesce(v_call.duration_sec, 0), 0) / 60.0)'));
});

check('schema.sql mirrors delta19', () => {
  assert.ok(schema.includes('mirrored from supabase/delta19_phone_billing.sql'));
  assert.ok(schema.includes('create table if not exists public.wallets'));
  assert.ok(schema.includes('create or replace function public.charge_call_usage'));
  assert.ok(schema.includes('create or replace function public.buy_number_record'));
});

// ---------- UI honesty ----------
const panel = read('src/components/PhoneBilling.tsx');
const dashboard = read('src/views/Dashboard.tsx');
const owner = read('src/views/OwnerDashboard.tsx');
const portal = read('src/views/ClientPortal.tsx');

check('dashboard wallet panel wired, buy disabled Setup pending, no fake number', () => {
  assert.ok(dashboard.includes('<PhoneBillingPanel'));
  assert.ok(panel.includes('Buy number — Setup pending'));
  assert.ok(panel.includes('disabled title="Telephony provider is not connected yet"'));
  assert.ok(panel.includes('Nothing is bought or charged until then'));
  assert.ok(panel.includes('Wallet balance'));
  assert.ok(panel.includes('Usage &amp; wallet history'));
  assert.ok(panel.includes('Your client pricing (markup)'));
  assert.ok(!/\+1 555|\+44 20 7946/.test(panel), 'no invented number in billing UI');
});

check('owner rates editor + client portal usage cost wired', () => {
  assert.ok(owner.includes('<OwnerPhoneRatesEditor'));
  assert.ok(panel.includes('Phone billing base rates (USD)'));
  assert.ok(portal.includes('phoneUsage'));
  assert.ok(portal.includes('billed minutes'));
});

// ---------- Edge Functions ----------
const telephony = read('supabase/functions/telephony-webhook/index.ts');
const checkout = read('supabase/functions/create-checkout/index.ts');
const stripe = read('supabase/functions/stripe-webhook/index.ts');

check('telephony: balance gate, call-end charge, SMS seller-only debit', () => {
  assert.ok(telephony.includes('walletBalanceCents(db, phone.seller_id)'));
  assert.ok(telephony.includes('account balance is empty'));
  assert.ok(telephony.includes("'charge_call_usage'"));
  assert.ok(telephony.includes('Only an active seller account can send SMS.'));
  assert.ok(telephony.includes("'wallet_debit'"));
  assert.ok(telephony.includes('insufficient_balance'));
  assert.ok(telephony.includes('refundDebit'));
  assert.ok(telephony.includes('verifyTwilioSignature')); // signature verify kept
});

check('checkout top-up amount is server-derived, webhook credits idempotently', () => {
  assert.ok(checkout.includes("body.purpose === 'wallet_topup'"));
  assert.ok(checkout.includes('TOPUP_DENOMINATIONS_CENTS'));
  assert.ok(checkout.includes('Amount does not match the top-up request.'));
  assert.ok(checkout.includes("form.set('metadata[purpose]', 'wallet_topup')"));
  assert.ok(stripe.includes('rpc/wallet_topup_credit'));
  assert.ok(stripe.includes('stripe_topup:'));
  assert.ok(stripe.includes('wallet_topup_credited'));
  assert.ok(stripe.includes('verifyStripeSignature')); // signature verify kept
});

check('dollar-only + no reference founder name in new files', () => {
  for (const [name, text] of [['panel', panel], ['sql', sql], ['telephony', telephony]]) {
    // gap-hunt 2026-12-24bd: telephony now carries the ported price
    // guard, whose regexes legitimately name PKR/Rs/rupee to DETECT
    // invented prices — that section is not pricing. Scan the rest.
    const scanned = name === 'telephony'
      ? text.replace(/\/\/ --- brain guard[\s\S]*?\/\/ --- end brain guard ---/, '')
      : text;
    assert.ok(!/\bPKR\b|\bRs\.|rupee/i.test(scanned), `${name} dollar-only`);
    assert.ok(!/afaq/i.test(text), `${name} founder name absent`);
  }
});

console.log(`\n${passed} tests passed`);
