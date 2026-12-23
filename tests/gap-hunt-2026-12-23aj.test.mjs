// Gap-hunt 2026-12-23aj (batch A): checkout -> payment screenshot ->
// owner verification/activation + pricing display.
// Probe-confirmed before the fix:
// 1. Checkout never labelled the seed fallback fee "indicative"
//    (Landing/Pricing/Marketing/Dashboard all do) — the page where
//    the seller actually pays presented Rs 69,900 as the set price.
//    Pricing's bottom CTA line was unlabelled too, and its FAQ was
//    built without the indicative flag.
// 2. addYear was a flat +365 days: 1 Mar 2023 -> 29 Feb 2024, a day
//    short of the paid calendar year across a leap day.
// 3. parseExpiry('2026-2-3') fell to the bare Date parser (UTC
//    midnight) instead of end-of-day, cutting access at day start.
// 4. legacyVerifyIssue(NaN / negative) returned null — Verify could
//    activate a seller at a nonsense amount shown as "Rs 0".
// 5. manualPaymentIssue accepted '0x10', '1e15', sub-cent '12.345';
//    linkUsdAmount returned NaN/negative dollars for corrupt manual
//    links; payLinkAmountLabel rendered "$-50" / "$0".
// 6. Owner promo toggle/percent messages claimed "checkout accepts
//    it now / uses the new percent immediately" for expired,
//    used-up or inactive codes checkout still rejects.
// 7. Pending-request WhatsApp text quoted a legacy USD-era amount
//    as a PKR fee ("Rs 249").
// 8. Demo renew parsed a date-only expiry as UTC midnight, so
//    renewing ON the expiry day restarted from today and lost it.
// 9. Any junk ?ref= rode into the payment-request insert, risking
//    the whole submission after the seller had already paid.
// Run: node --test tests/gap-hunt-2026-12-23aj.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const expiry = await import('../src/lib/expiry.ts');
const ownerGuard = await import('../src/lib/ownerGuard.ts');
const paymentGuard = await import('../src/lib/paymentGuard.ts');
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const checkout = read('src/views/Checkout.tsx');
const pricing = read('src/views/Pricing.tsx');
const owner = read('src/views/OwnerDashboard.tsx');

test('addYear is a calendar year, leap-safe', () => {
  assert.equal(expiry.addYear(new Date('2023-03-01T00:00:00Z')).toISOString(), '2024-03-01T00:00:00.000Z');
  assert.equal(expiry.addYear(new Date('2024-02-29T00:00:00Z')).toISOString(), '2025-02-28T00:00:00.000Z');
  assert.equal(expiry.addYear(new Date('2026-12-23T10:30:00Z')).toISOString(), '2027-12-23T10:30:00.000Z');
  assert.equal(expiry.addYear(new Date('2027-01-31T23:59:59.999Z')).toISOString(), '2028-01-31T23:59:59.999Z');
});

test('non-padded date-only expiry still ends at end of day', () => {
  assert.equal(expiry.parseExpiry('2026-2-3')?.toISOString(), '2026-02-03T23:59:59.999Z');
  assert.equal(expiry.parseExpiry('2026-02-03')?.toISOString(), '2026-02-03T23:59:59.999Z');
  assert.equal(expiry.parseExpiry('2026-2-30'), null);
  assert.match(expiry.expiryLabel('2026-2-3', new Date('2026-01-01T00:00:00Z')), /Expires Feb 3, 2026/);
});

test('verify guard blocks broken amounts, keeps 0-promo and real fees', () => {
  assert.match(ownerGuard.legacyVerifyIssue(NaN), /broken amount/);
  assert.match(ownerGuard.legacyVerifyIssue(-500), /broken amount/);
  assert.match(ownerGuard.legacyVerifyIssue(Infinity), /broken amount/);
  assert.equal(ownerGuard.legacyVerifyIssue(0), null);
  assert.equal(ownerGuard.legacyVerifyIssue(69900), null);
  assert.match(ownerGuard.legacyVerifyIssue(249), /legacy/);
});

test('manual payment amount is plain dollars-and-cents only', () => {
  assert.equal(paymentGuard.manualPaymentIssue('c1', '499'), null);
  assert.equal(paymentGuard.manualPaymentIssue('c1', '499.50'), null);
  assert.match(paymentGuard.manualPaymentIssue('c1', '0x10'), /above 0/);
  assert.match(paymentGuard.manualPaymentIssue('c1', '12.345'), /above 0/);
  assert.match(paymentGuard.manualPaymentIssue('c1', '1e15'), /above 0/);
  assert.match(paymentGuard.manualPaymentIssue('c1', '1000001'), /too large/);
  assert.match(paymentGuard.manualPaymentIssue('', '499'), /Add a client first/);
});

test('corrupt manual link amounts have no honest USD value or label', () => {
  assert.equal(paymentGuard.linkUsdAmount({ method: 'bank', amountPkr: 499 }), 499);
  assert.equal(paymentGuard.linkUsdAmount({ method: 'bank', amountPkr: -50 }), null);
  assert.equal(paymentGuard.linkUsdAmount({ method: 'bank', amountPkr: NaN }), null);
  assert.equal(paymentGuard.linkUsdAmount({ method: 'bank', amountPkr: 0 }), null);
  assert.equal(paymentGuard.payLinkAmountLabel({ method: 'bank', amountPkr: 499 }), '$499');
  assert.equal(paymentGuard.payLinkAmountLabel({ method: 'bank', amountPkr: -50 }), 'Amount to confirm with your seller');
  assert.equal(paymentGuard.payLinkAmountLabel({ method: 'bank', amountPkr: NaN }), 'Amount to confirm with your seller');
});

test('checkout labels the fallback fee indicative before payment', () => {
  assert.match(checkout, /yearlyFeeIsFallback\(publicSettings\)/);
  assert.match(checkout, /Indicative fee — the final yearly fee is confirmed by the owner/);
  assert.match(checkout, /feeIndicative && !totalZero \? ' \(indicative\)'/);
});

test('checkout drops junk referral refs before submit', () => {
  assert.match(checkout, /\^\[A-Za-z0-9_-\]\{1,64\}\$/);
});

test('pricing CTA and FAQ carry the indicative label', () => {
  assert.match(pricing, /pricing-cta-fee">Annual Plan Fee · \{formatPkr\(fee\)\}\{yearlyFeeIsFallback\(settings\) \? ' \(indicative\)'/);
  assert.match(pricing, /buildFaq\(fee, effectivePhonePriceUsd\(settings\), effectiveDomainPriceUsd\(settings\), yearlyFeeIsFallback\(settings\)\)/);
});

test('owner promo messages stay honest for expired/used-up/inactive codes', () => {
  assert.match(owner, /function promoBlockReason/);
  assert.match(owner, /checkout still rejects it because/);
  assert.match(owner, /checkout does not accept it yet because/);
});

test('pending WhatsApp text never quotes a legacy amount as PKR', () => {
  assert.match(owner, /isLegacyAmountPkr\(r\.amountPkr\) \? '' : ` \(\$\{formatPkr\(r\.amountPkr\)\}\)`/);
});

test('demo renew extends from the end of the expiry day', () => {
  assert.match(owner, /const currentEnd = parseExpiry\(s\.expiresAt \?\? null\)/);
});
