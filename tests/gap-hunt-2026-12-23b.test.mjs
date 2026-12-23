// Gap-hunt 2026-12-23b (batch B): seller phone-numbers + wallet.
// Confirmed gaps fixed:
//  1. Seller withdrawal IBAN only had a length check — a one-digit
//     typo (bad mod-97) locked USD in Processing with nowhere to pay.
//     Owner checkout IBAN got the checksum in 22z; seller side missed.
//  2. Earnings wallet hero showed a confident $0.00 while loading /
//     after a failed load; submit had no double-submit ref guard and
//     form edits during submit were wiped by the success clear;
//     payout preview went stale when 10.999 -> 11.00 (same minor);
//     owner settlement net "100.999" silently rounded to Rs 101.00.
//  3. Owned-number tag fell back to the raw status: a released /
//     inactive-billing number still tagged lowercase "active", with a
//     future "renews" date. Real-mode empty rate list showed seed
//     prices as if configured. Pricing/numbers/top-up read failures
//     rendered as "nothing set" and pricing Save overwrote real data.
//  4. "+44 (0)20 ..." saved as +44020... (trunk marker kept); SIP
//     username accepted a full user@host address. Negative hand-edited
//     phone rates matched lookupRate; data layer silently clamped
//     negative rates to $0 and accepted any checkout URL scheme.
//  5. Dialer keypad had no way to enter + (country code) and
//     "*******1234567" enabled Call.
// Run: node --test tests/gap-hunt-2026-12-23b.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  computeWalletBalances, formatPkrMinor, formatUsdMinor, validateWithdrawal,
} from '../src/lib/sellerWallet.ts';
import { lookupRate, ownedNumberStatusLabel } from '../src/lib/phoneBilling.ts';
import { normalizePhoneNumber, validateInternationalNumber, validatePhoneSetup } from '../src/lib/phoneSetup.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const wallet = read('src/components/SellerEarningsWallet.tsx');
const phoneBilling = read('src/components/PhoneBilling.tsx');
const phoneData = read('src/lib/phoneBillingData.ts');
const dialer = read('src/components/Dialer.tsx');

const balances = { availableUsdMinor: 100000 };

// ---- 1. withdrawal IBAN checksum ----
test('withdrawal bank payout requires a checksum-valid IBAN', () => {
  assert.equal(validateWithdrawal(balances, 10000, 'Seller Name', 'PK56 MEZN 0001 2345 6789 0123', 'bank'), null);
  // One-digit typo: right shape/length, bad mod-97.
  assert.match(validateWithdrawal(balances, 10000, 'Seller Name', 'PK36 MEZN 0001 2345 6789 0123', 'bank') ?? '', /IBAN looks wrong/);
  assert.ok(validateWithdrawal(balances, 10000, 'Seller Name', 'PK00TEST1234', 'bank'));
  // Mobile wallets unaffected.
  assert.equal(validateWithdrawal(balances, 10000, 'Seller Name', '0321 5551234', 'jazzcash'), null);
});

test('money formatters put the sign before the currency and survive NaN', () => {
  assert.equal(formatUsdMinor(-500), '-$5.00');
  assert.equal(formatPkrMinor(-150), '-Rs 1.50');
  assert.equal(formatUsdMinor(Number.NaN), '$0.00');
  assert.equal(formatPkrMinor(Number.NaN), 'Rs 0');
});

test('available PKR is not withdrawable without a known USD credit', () => {
  const b = computeWalletBalances([{
    id: 't1', sellerId: 's', clientId: null, paymentLinkId: null, provider: 'safepay',
    providerReference: 'R1', usdGrossMinor: 10000, fxRatePkrPerUsd: 280,
    pkrGrossMinor: 2800000, pkrFeeMinor: 0, pkrNetMinor: 2800000, usdNetMinor: null,
    status: 'available', receivedAt: '2026-12-20T00:00:00Z',
  }], []);
  assert.equal(b.availableUsdMinor, 0);
  assert.equal(b.availablePkrMinor, 0);
});

// ---- 2. earnings wallet component ----
test('wallet hero is unknown while loading/failed, submit is double-guarded', () => {
  assert.ok(wallet.includes('const balanceUnknown = realWallet'));
  assert.ok(wallet.includes("balanceUnknown ? (loading ? 'Loading…' : '—')"));
  assert.ok(wallet.includes('disabled={submitting || balanceUnknown}'));
  assert.ok(wallet.includes('if (withdrawalInFlight) return;'));
  assert.ok(wallet.includes('disabled={submitting} onChange={(e) => setAmount'));
  // Preview recomputes when the typed text changes, not only the minor.
  assert.ok(wallet.includes('[transactions, withdrawals, amountUsdMinor, amount]'));
  assert.ok(wallet.includes('That is more than your available balance'));
  assert.ok(wallet.includes('payoutMethodLabel(w.payoutMethod)'));
  // Owner settlement net: strict 2 decimals, no silent rounding.
  assert.ok(wallet.includes('/^\\d+(\\.\\d{1,2})?$/.test(netText)'));
});

// ---- 3. phone billing ----
test('owned number label: billing state wins over raw status', () => {
  assert.equal(ownedNumberStatusLabel('released', 'active'), 'Released');
  assert.equal(ownedNumberStatusLabel('inactive', 'active'), 'Inactive');
  assert.equal(ownedNumberStatusLabel('setup_pending', 'pending'), 'Setup pending');
  assert.equal(ownedNumberStatusLabel('past_due', 'active'), 'Past due');
  assert.equal(ownedNumberStatusLabel('active', 'active'), 'Active');
  assert.ok(phoneBilling.includes('ownedNumberStatusLabel(n.billingStatus, n.status)'));
  assert.ok(phoneBilling.includes("n.billingStatus !== 'released'"));
});

test('real-mode empty rates show Setup pending, not seed prices', () => {
  assert.ok(phoneBilling.includes('realMode && billing && !billing.unavailable'));
  assert.ok(phoneBilling.includes('usingDefaultRates && inbound'));
});

test('partial phone-billing read failure pauses pricing instead of blanking it', () => {
  assert.ok(phoneData.includes('const partialError = pricingRes.error || numbersRes.error || topupRes.error;'));
  // Pricing / owner-rate inputs cannot be edited mid-save.
  assert.ok(phoneBilling.includes('disabled={busy} onChange={(e) => { pricingTypedRef.current = true; setClientPerMinute'));
  assert.ok(phoneBilling.includes('value={d.perMinute} disabled={busy || loadingRates}'));
});

// ---- 4. phone setup + rate/data guards ----
test('UK trunk marker (0) is not saved as a dialled digit', () => {
  assert.equal(normalizePhoneNumber('+44 (0)20 7946 0958'), '+442079460958');
  const v = validateInternationalNumber('+44 (0)20 7123 4567', '+44');
  assert.equal(v.ok, true);
  assert.equal(v.normalized, '+442071234567');
});

test('SIP username rejects slash paste; email-like username stays allowed', () => {
  const v = validatePhoneSetup({
    kind: 'sip', agentId: 'a1', country: 'United Kingdom', dialCode: '+44',
    existingNumber: '+442071234567', sipHost: 'sip.example.com', sipUsername: 'user/evil',
  });
  assert.equal(v.ok, false);
  const emailLike = validatePhoneSetup({
    kind: 'sip', agentId: 'a1', country: 'United Kingdom', dialCode: '+44',
    existingNumber: '+442071234567', sipHost: 'sip.example.com', sipUsername: 'user@provider.com',
  });
  assert.equal(emailLike.ok, true);
});

test('negative hand-edited rates never match; data layer refuses to clamp', () => {
  const bad = [{ countryCode: '*', direction: 'inbound', perMinuteCents: -5, numberRentCents: -500, active: true }];
  assert.equal(lookupRate(bad, '+44', 'inbound'), null);
  const good = [{ countryCode: '*', direction: 'inbound', perMinuteCents: 3, numberRentCents: 500, active: true }];
  assert.equal(lookupRate(good, '+44', 'inbound')?.perMinuteCents, 3);
  assert.ok(phoneData.includes('Phone rates cannot be negative'));
  assert.ok(!phoneData.includes('Math.max(0, Math.round(rate.perMinuteCents))'));
  assert.ok(phoneData.includes('Client pricing values look wrong'));
  assert.ok(phoneData.includes('/^https:\\/\\//i.test(payload.url)'));
});

// ---- 5. dialer ----
test('dialer keypad can enter + and *# junk cannot call', () => {
  assert.ok(dialer.includes('+ country code'));
  assert.ok(dialer.includes("sanitizeDialNumber(`+${n}`)"));
  assert.ok(dialer.includes('/^\\+?\\d+$/.test(number)'));
});
