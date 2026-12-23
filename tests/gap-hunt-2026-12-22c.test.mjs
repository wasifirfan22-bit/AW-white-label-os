// Gap-hunt 2026-12-22c (owner dashboard + phone numbers/billing/
// wallet + seller Payments honesty): owner checkout junk details,
// founding fee >= standard fee, past-expiry promo/announcement false
// success, junk Add-seller email, phone base-rate blank=$0 / sub-cent
// / split rent, seller client-pricing $0/sub-cent, withdrawal payout
// junk + amount rounding, refunded/disputed top-up shown as pending,
// dead "record a request below" copy, destructive owner actions
// without confirm/latch, owner settings draft lost in demo mode.
// Run: node tests/gap-hunt-2026-12-22c.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  announcementExpiryIssue, foundingFeeIssue, ownerCheckoutDetailsIssue,
  phoneRateDraftsIssue, promoIssue, sellerInviteIssue,
  sellerPhonePricingIssue,
} from '../src/lib/ownerMoneyGuard.ts';
import { validateWithdrawal, withdrawalAmountIssue } from '../src/lib/sellerWallet.ts';
import { topupStatusLabel } from '../src/lib/phoneBilling.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const owner = read('../src/views/OwnerDashboard.tsx');
const phone = read('../src/components/PhoneBilling.tsx');
const wallet = read('../src/components/SellerEarningsWallet.tsx');

const blank = { bankName: '', accountTitle: '', iban: '', jazzcash: '', easypaisa: '', supportEmail: '' };

// ---------- owner checkout details ----------
check('owner junk IBAN / placeholder JazzCash / broken support email blocked', () => {
  assert.ok(ownerCheckoutDetailsIssue({ ...blank, accountTitle: 'AW Tech', iban: 'test' }));
  assert.ok(ownerCheckoutDetailsIssue({ ...blank, jazzcash: '0300 0000000' }));
  assert.ok(ownerCheckoutDetailsIssue({ ...blank, easypaisa: '+1 555 000 0000' }));
  assert.ok(ownerCheckoutDetailsIssue({ ...blank, supportEmail: 'not-an-email' }));
});
check('owner bank transfer needs IBAN + title together; empty methods fine', () => {
  assert.equal(ownerCheckoutDetailsIssue(blank), null);
  assert.ok(ownerCheckoutDetailsIssue({ ...blank, iban: 'PK36MEZN0001234567890123' }));
  assert.ok(ownerCheckoutDetailsIssue({ ...blank, bankName: 'Meezan Bank' }));
  assert.equal(ownerCheckoutDetailsIssue({
    ...blank, bankName: 'Meezan Bank', accountTitle: 'AW Tech Solutions',
    iban: 'PK56 MEZN 0001 2345 6789 0123', jazzcash: '0321 9876543',
    supportEmail: 'support@example.com',
  }), null);
});
check('owner save wires the guards; PKR placeholders, not US/UK examples', () => {
  assert.ok(owner.includes('ownerCheckoutDetailsIssue({ bankName, accountTitle, iban'));
  assert.ok(owner.includes('foundingFeeIssue(feeNum, foundingNum)'));
  assert.ok(!owner.includes('+1 555 000 0000'));
  assert.ok(owner.includes('placeholder="0300 1234567"'));
});

// ---------- founding fee ----------
check('founding fee at/above standard fee blocked (it becomes the price)', () => {
  assert.ok(foundingFeeIssue(69900, 69900));
  assert.ok(foundingFeeIssue(69900, 80000));
  assert.equal(foundingFeeIssue(69900, 49900), null);
  assert.equal(foundingFeeIssue(69900, null), null);
});

// ---------- promo / announcement / invite ----------
check('promo code shape + past expiry blocked before false success', () => {
  assert.ok(promoIssue('AW LAUNCH', '', '2026-12-22'));
  assert.ok(promoIssue('AB', '', '2026-12-22'));
  assert.ok(promoIssue('AW-LAUNCH10', '2026-12-21', '2026-12-22'));
  assert.equal(promoIssue('AW-LAUNCH10', '2026-12-22', '2026-12-22'), null);
  assert.equal(promoIssue('AW-AB12CD', '', '2026-12-22'), null);
  assert.ok(owner.includes('promoIssue(code, promoExpiryInput'));
});
check('announcement past show-until blocked; junk seller invite blocked', () => {
  assert.ok(announcementExpiryIssue('2026-12-01', '2026-12-22'));
  assert.equal(announcementExpiryIssue('', '2026-12-22'), null);
  assert.equal(announcementExpiryIssue('2027-01-01', '2026-12-22'), null);
  assert.ok(sellerInviteIssue('Lahore Digital', 'not-an-email'));
  assert.ok(sellerInviteIssue('x', 'seller@example.com'));
  assert.equal(sellerInviteIssue('Lahore Digital', 'seller@example.com'), null);
  assert.ok(owner.includes('announcementExpiryIssue(annExpiry'));
  assert.ok(owner.includes('sellerInviteIssue(newSellerName, newSellerEmail)'));
});

// ---------- phone base rates ----------
const row = (direction, perMinute, rent, countryCode = '*') => ({ countryCode, direction, perMinute, rent });
check('phone rates: blank/$0/sub-cent/absurd blocked, seed rates pass', () => {
  assert.ok(phoneRateDraftsIssue([row('inbound', '', '5.00')]));
  assert.ok(phoneRateDraftsIssue([row('inbound', '0', '5.00')]));
  assert.ok(phoneRateDraftsIssue([row('inbound', '0.004', '5.00')]));
  assert.ok(phoneRateDraftsIssue([row('inbound', '0.03', '')]));
  assert.ok(phoneRateDraftsIssue([row('inbound', '99', '5.00')]));
  assert.equal(phoneRateDraftsIssue([
    row('inbound', '0.03', '5.00'), row('outbound', '0.05', '5.00'), row('sms', '0.02', '5.00'),
  ]), null);
});
check('phone rates: split rent per country blocked; wired into editor', () => {
  assert.ok(phoneRateDraftsIssue([
    row('inbound', '0.03', '5.00'), row('sms', '0.02', '7.00'),
  ]));
  assert.ok(phone.includes('phoneRateDraftsIssue(drafts)'));
  assert.ok(phone.includes('disabled={busy || unavailable || loadingRates} onClick={() => void saveAll()}'));
});

// ---------- seller client pricing ----------
check('client pricing: $0/sub-cent/absurd blocked, blank and real prices pass', () => {
  assert.ok(sellerPhonePricingIssue('0', '', ''));
  assert.ok(sellerPhonePricingIssue('0.001', '', ''));
  assert.ok(sellerPhonePricingIssue('', '99999', ''));
  assert.ok(sellerPhonePricingIssue('', '', '12.5'));
  assert.equal(sellerPhonePricingIssue('', '', ''), null);
  assert.equal(sellerPhonePricingIssue('0.10', '10', ''), null);
  assert.equal(sellerPhonePricingIssue('', '', '100'), null);
  assert.ok(phone.includes('sellerPhonePricingIssue(clientPerMinute, clientRent, markup)'));
});

// ---------- top-up status + buy copy ----------
check('refunded/disputed top-up never reads Pending verification', () => {
  assert.equal(topupStatusLabel('pending'), 'Pending verification');
  assert.equal(topupStatusLabel('paid'), 'Paid');
  assert.equal(topupStatusLabel('refunded'), 'Refunded');
  assert.match(topupStatusLabel('disputed'), /Disputed/);
  assert.ok(phone.includes('topupStatusLabel(r.status)'));
  assert.ok(!phone.includes('record a request below'));
  assert.ok(phone.includes('no request is recorded on this screen'));
});

// ---------- withdrawal payout ----------
const balances = { availableUsdMinor: 50000 };
check('withdrawal payout junk blocked per method; real details pass', () => {
  assert.ok(validateWithdrawal(balances, 10000, 'Seller Name', 'abcdefgh', 'bank'));
  assert.ok(validateWithdrawal(balances, 10000, 'Seller Name', '123', 'bank'));
  assert.ok(validateWithdrawal(balances, 10000, 'Seller Name', 'test1234', 'jazzcash'));
  assert.ok(validateWithdrawal(balances, 10000, 'Seller Name', '0300 0000000', 'easypaisa'));
  assert.ok(validateWithdrawal(balances, 10000, 'x', '0300 1234567', 'jazzcash'));
  assert.equal(validateWithdrawal(balances, 10000, 'Seller Name', 'PK56 MEZN 0001 2345 6789 0123', 'bank'), null);
  assert.equal(validateWithdrawal(balances, 10000, 'Seller Name', '+92 321 5551234', 'jazzcash'), null);
  assert.ok(wallet.includes('validateWithdrawal(balances, amountUsdMinor, title, account, method)'));
});
check('withdrawal amount never silently rounds past cents', () => {
  assert.ok(withdrawalAmountIssue('10.999'));
  assert.ok(withdrawalAmountIssue(''));
  assert.ok(withdrawalAmountIssue('-5'));
  assert.equal(withdrawalAmountIssue('10.99'), null);
  assert.ok(wallet.includes('withdrawalAmountIssue(amount)'));
});

// ---------- destructive owner actions + draft ----------
check('suspend seller / delete promo confirm; wallet decide/release latch+confirm', () => {
  assert.ok(owner.includes('Suspend ${s.name}'));
  assert.ok(owner.includes('Delete promo code ${p.code}'));
  assert.ok(wallet.includes('Mark Paid: ${formatPkrMinor(w.amountPkrMinor)}'));
  assert.ok(wallet.includes('Release settlement:'));
  assert.ok(wallet.includes('disabled={deciding}'));
});
check('owner settings draft restored from first render (demo too)', () => {
  assert.ok(owner.includes("loadSettingsDraft<Record<string, string>>('owner')"));
  assert.ok(owner.includes("draftOr('iban', state.settings.iban ?? '')"));
});

console.log(`\n${passed} checks passed`);
