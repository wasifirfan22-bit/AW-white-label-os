// Gap-hunt 2026-12-23ap (batch A: paymentGuard + ownerMoneyGuard).
// Probe-confirmed before the fix:
// - paymentLinkMethodIssue/payDetailsReady treated any filled field
//   as payable: example 0300 1234567 / 0345 1234567, fictional
//   +1 415 555 0132, "test", 0300 0000000 and bank "1234567890" /
//   "PK00 1234" all created links clients could not really pay
//   (Settings/withdrawal already rejected them, 2026-12-23am).
// - Cash link with no pay details: creation allowed it but
//   payDetailsReady said not ready (pay-page dead end).
// - Manual payment with a whitespace client id saved.
// - linkUsdAmount: fractional Safepay minor (4999.5 -> $49.995),
//   sub-cent manual (10.005) and absurd manual ($1e12) amounts
//   poisoned totals; label showed $499.5 and rounded corrupt cents.
// - sellerInviteIssue rejected a real Urdu-script seller name.
// - isValidIban rejected hyphenated real IBANs (Settings accepts
//   them) and accepted checksum-valid wrong-length country IBANs
//   (17-char "PK…", 16-char "GB…").
// - foundingFeeIssue let NaN / negative / zero founding fees pass
//   (NaN comparisons are false) and become the seller price.
// - Promo/announcement expiry accepted "not-a-date", "2027-13-40",
//   "2027-02-30" as future dates.
// - Phone rates/pricing accepted hex/scientific amounts via
//   Number() ('0x10' rent = $16, '1e-2' per-minute, '0x10' markup).
// Run: node --test tests/gap-hunt-2026-12-23ap.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  payDetailsReady, paymentLinkMethodIssue, manualPaymentIssue,
  linkUsdAmount, payLinkAmountLabel,
} from '../src/lib/paymentGuard.ts';
import {
  foundingFeeIssue, promoIssue, announcementExpiryIssue,
  sellerInviteIssue, phoneRateDraftsIssue, sellerPhonePricingIssue,
  isValidIban, ownerCheckoutDetailsIssue,
} from '../src/lib/ownerMoneyGuard.ts';

test('payment link: example/fictional/junk saved details are not payable', () => {
  for (const [method, pay] of [
    ['JazzCash', { payJazzcash: '0300 1234567' }],
    ['JazzCash', { payJazzcash: '+92 300 1234567' }],
    ['Easypaisa', { payEasypaisa: '0345 1234567' }],
    ['JazzCash', { payJazzcash: '+1 415 555 0132' }],
    ['JazzCash', { payJazzcash: 'test' }],
    ['JazzCash', { payJazzcash: '0300 0000000' }],
    ['Bank', { payAccountNumber: '1234567890' }],
    ['Bank', { payAccountNumber: 'PK00 1234' }],
    ['Bank', { payAccountNumber: 'test' }],
  ]) {
    assert.equal(payDetailsReady(method, pay), false, `${method} ${JSON.stringify(pay)}`);
    assert.match(paymentLinkMethodIssue(method, pay), /Settings/);
  }
  // Missing detail keeps the "add it first" message.
  assert.match(paymentLinkMethodIssue('JazzCash', {}), /Add your JazzCash number in Settings first/);
  assert.match(paymentLinkMethodIssue('Bank', null), /Add your bank account number in Settings first/);
});

test('payment link: real PK/UK details still payable, unrelated junk ignored', () => {
  assert.equal(paymentLinkMethodIssue('JazzCash', { payJazzcash: '0321 9876543' }), null);
  // 555 inside a real Pakistani number is not the fictional NANP range.
  assert.equal(paymentLinkMethodIssue('JazzCash', { payJazzcash: '+92 321 5551234' }), null);
  assert.equal(paymentLinkMethodIssue('Easypaisa', { payEasypaisa: '0092 345 9876543' }), null);
  assert.equal(paymentLinkMethodIssue('Bank', { payAccountNumber: 'PK56 MEZN 0001 2345 6789 0123' }), null);
  assert.equal(paymentLinkMethodIssue('Bank', { payAccountNumber: 'GB29 NWBK 6016 1331 9268 19' }), null);
  assert.equal(paymentLinkMethodIssue('Bank', { payAccountNumber: '60161331926819' }), null);
  // Junk in another method's field must not block a payable link.
  assert.equal(paymentLinkMethodIssue('JazzCash', { payJazzcash: '0321 9876543', payEasypaisa: 'test' }), null);
  assert.equal(payDetailsReady('Bank', { payAccountNumber: 'PK56MEZN0001234567890123', payJazzcash: '0300 1234567' }), true);
});

test('cash link is payable with no pay details at all', () => {
  assert.equal(payDetailsReady('Cash', null), true);
  assert.equal(paymentLinkMethodIssue('Cash', null), null);
});

test('manual payment: whitespace client id is no client', () => {
  assert.match(manualPaymentIssue('   ', '100'), /Add a client first/);
  assert.equal(manualPaymentIssue('c1', '499.50'), null);
});

test('link USD amount: corrupt minor/sub-cent/absurd amounts are null', () => {
  assert.equal(linkUsdAmount({ method: 'Safepay', amountPkr: 1, amountUsdMinor: 4999.5 }), null);
  assert.equal(linkUsdAmount({ method: 'Safepay', amountPkr: 1, amountUsdMinor: 49950 }), 499.5);
  assert.equal(linkUsdAmount({ method: 'Bank', amountPkr: 10.005 }), null);
  assert.equal(linkUsdAmount({ method: 'Bank', amountPkr: 1e12 }), null);
  assert.equal(linkUsdAmount({ method: 'Bank', amountPkr: 499.5 }), 499.5);
  assert.equal(payLinkAmountLabel({ method: 'Bank', amountPkr: 499.5 }), '$499.50');
  assert.equal(payLinkAmountLabel({ method: 'Bank', amountPkr: 499 }), '$499');
  assert.equal(payLinkAmountLabel({ method: 'Bank', amountPkr: 10.005 }), 'Amount to confirm with your seller');
  assert.match(
    payLinkAmountLabel({ method: 'Safepay', amountPkr: 139720, amountUsdMinor: 4999.5 }),
    /^Rs 139,720 charged by card/,
  );
});

test('seller invite: Urdu-script name passes, junk name still blocked', () => {
  assert.equal(sellerInviteIssue('احمد خان', 'ahmad.khan@gmail.com'), null);
  assert.equal(sellerInviteIssue('Ali Khan', 'ali.khan@gmail.com'), null);
  assert.match(sellerInviteIssue('123', 'ali.khan@gmail.com'), /seller name/);
  assert.match(sellerInviteIssue('A', 'ali.khan@gmail.com'), /seller name/);
});

test('IBAN: hyphenated real IBANs pass, wrong-length country IBANs fail', () => {
  assert.equal(isValidIban('PK56-MEZN-0001-2345-6789-0123'), true);
  assert.equal(isValidIban('GB29-NWBK-6016-1331-9268-19'), true);
  assert.equal(isValidIban('PK56 MEZN 0001 2345 6789 0123'), true);
  assert.equal(isValidIban('GB29NWBK60161331926819'), true);
  // Checksum-valid but missing characters: banks reject these.
  assert.equal(isValidIban('PK61MEZN000123456'), false);
  assert.equal(isValidIban('GB06NWBK60161331'), false);
  assert.equal(isValidIban('DE6437040044053201'), false);
  assert.equal(isValidIban('PK36MEZN0001234567890123'), false); // typo'd check digits
});

test('owner checkout: Urdu account title + real IBAN passes', () => {
  assert.equal(ownerCheckoutDetailsIssue({
    bankName: 'Meezan', accountTitle: 'احمد خان',
    iban: 'PK56-MEZN-0001-2345-6789-0123',
    jazzcash: '', easypaisa: '', supportEmail: '',
  }), null);
  assert.match(ownerCheckoutDetailsIssue({
    bankName: '', accountTitle: '', iban: '',
    jazzcash: '0300 1234567', easypaisa: '', supportEmail: '',
  }), /example placeholder/);
});

test('founding fee: NaN/negative/zero cannot become the seller price', () => {
  assert.match(foundingFeeIssue(69900, NaN), /above Rs 0/);
  assert.match(foundingFeeIssue(69900, -5000), /above Rs 0/);
  assert.match(foundingFeeIssue(69900, 0), /above Rs 0/);
  assert.match(foundingFeeIssue(NaN, 49900), /above Rs 0/);
  assert.equal(foundingFeeIssue(69900, 49900), null);
  assert.equal(foundingFeeIssue(69900, null), null);
  assert.match(foundingFeeIssue(69900, 69900), /lower than the standard/);
});

test('promo/announcement expiry must be a real date', () => {
  assert.match(promoIssue('AW-LAUNCH10', 'not-a-date', '2026-12-23'), /not a real date/);
  assert.match(promoIssue('AW-LAUNCH10', '2027-13-40', '2026-12-23'), /not a real date/);
  assert.match(announcementExpiryIssue('2027-02-30', '2026-12-23'), /not a real date/);
  assert.equal(promoIssue('AW-LAUNCH10', '2027-01-31', '2026-12-23'), null);
  assert.equal(promoIssue('AW-LAUNCH10', '', '2026-12-23'), null);
  assert.equal(announcementExpiryIssue('2026-12-23', '2026-12-23'), null);
  assert.match(promoIssue('AW-LAUNCH10', '2026-12-22', '2026-12-23'), /already past/);
});

test('phone rates/pricing: plain decimal amounts only', () => {
  const row = (perMinute, rent) => [{ countryCode: 'PK', direction: 'inbound', perMinute, rent }];
  assert.match(phoneRateDraftsIssue(row('0.05', '0x10')), /plain amount/);
  assert.match(phoneRateDraftsIssue(row('1e-2', '5')), /plain amount/);
  assert.equal(phoneRateDraftsIssue(row('0.05', '5')), null);
  assert.equal(phoneRateDraftsIssue(row('.05', '5.00')), null);
  assert.match(sellerPhonePricingIssue('', '', '0x10'), /whole percent/);
  assert.match(sellerPhonePricingIssue('', '', '1e2'), /whole percent/);
  assert.equal(sellerPhonePricingIssue('0.07', '6', '20'), null);
  assert.equal(sellerPhonePricingIssue('', '', ''), null);
});
