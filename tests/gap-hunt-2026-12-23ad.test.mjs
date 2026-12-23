// Gap-hunt 2026-12-23ad (batch A: contacts CSV, phone wallet/
// billing, seller earnings wallet). Probe-confirmed before fixes:
// - CSV: "Phone Number,Name,Notes" header (swapped order) imported
//   0 rows; semicolon/tab-delimited Excel exports imported 0 rows;
//   a name literally starting "'=" lost its apostrophe on
//   export->import round-trip.
// - Withdraw: Urdu-script account title rejected ("احمد خان");
//   0092… JazzCash/Easypaisa number rejected (Settings accepts it);
//   amount "1e2"/"0x10" accepted as $100/$16; NaN available balance
//   passed the over-balance check; NaN/negative allocations poisoned
//   or inflated Available. Tab-switch remount mid-submit offered a
//   second withdrawal (busy flag was per-mount).
// - Phone: Infinity client rate/markup priced at Infinity (shown
//   $0.00/min); minutesCovered(NaN) rendered "about NaN minutes";
//   a corrupt '' country-code rate shadowed the '*' default; a
//   null rate read became an active $0.00 rate; owner rates editor
//   Save was live on seed defaults before saved rates loaded.
// Valid inputs must behave identically.
// Run: node --test tests/gap-hunt-2026-12-23ad.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { contactsToCsv, parseContactsCsv } from '../src/lib/contactsCsv.ts';
import {
  allocateWithdrawal, computeWalletBalances, validateWithdrawal,
  withdrawalAmountIssue,
} from '../src/lib/sellerWallet.ts';
import {
  clientRateCents, clientRentCents, lookupRate, minutesCovered,
} from '../src/lib/phoneBilling.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');

test('CSV header aliases and semicolon/tab Excel exports import', () => {
  assert.deepEqual(
    parseContactsCsv('Phone Number,Name,Notes\n03001234567,Ali,hi\n03007654321,Bilal,yo'),
    {
      rows: [
        { name: 'Ali', phone: '03001234567', note: 'hi' },
        { name: 'Bilal', phone: '03007654321', note: 'yo' },
      ],
      skipped: 0,
    },
  );
  assert.deepEqual(
    parseContactsCsv('Full Name;Mobile Number;Remarks\nAli;03001234567;hi').rows,
    [{ name: 'Ali', phone: '03001234567', note: 'hi' }],
  );
  assert.deepEqual(
    parseContactsCsv('name\tphone\tnote\nAli\t03001234567\thi').rows,
    [{ name: 'Ali', phone: '03001234567', note: 'hi' }],
  );
  // Bare semicolon rows (no header) also read.
  assert.deepEqual(
    parseContactsCsv('Ali;03001234567;hi').rows,
    [{ name: 'Ali', phone: '03001234567', note: 'hi' }],
  );
  // A real comma file whose notes contain semicolons is untouched.
  assert.deepEqual(
    parseContactsCsv('name,phone,note\nAli,03001234567,call; then; visit').rows,
    [{ name: 'Ali', phone: '03001234567', note: 'call; then; visit' }],
  );
  // Existing behaviour: plain header, bare rows, junk skipped.
  assert.deepEqual(parseContactsCsv('Ali,03001234567,hi').rows,
    [{ name: 'Ali', phone: '03001234567', note: 'hi' }]);
  assert.deepEqual(parseContactsCsv('name,phone,note\n,123,x'),
    { rows: [], skipped: 1 });
});

test('CSV formula guard round-trips a leading guard apostrophe', () => {
  const rows = [{ name: "'=Ali", phone: '03001234567', note: "'+92 note" }];
  assert.deepEqual(parseContactsCsv(contactsToCsv(rows)).rows, rows);
  // Formula cells stay guarded in the exported file.
  const csv = contactsToCsv([{ name: '=2+2', phone: '+92 300 1234567', note: '@cmd' }]);
  assert.match(csv, /"'=2\+2"/);
  assert.match(csv, /"'\+92 300 1234567"/);
  assert.match(csv, /"'@cmd"/);
  assert.deepEqual(parseContactsCsv(csv).rows,
    [{ name: '=2+2', phone: '+92 300 1234567', note: '@cmd' }]);
});

const BAL = { availableUsdMinor: 10000 };

test('withdrawal: Urdu title and 0092 wallet number accepted', () => {
  assert.equal(validateWithdrawal(BAL, 5000, 'احمد خان', '0300 9876543', 'jazzcash'), null);
  assert.equal(validateWithdrawal(BAL, 5000, 'Ahmed Khan', '0092 300 9876543', 'jazzcash'), null);
  assert.equal(validateWithdrawal(BAL, 5000, 'Ahmed Khan', '+92 300 9876543', 'easypaisa'), null);
  // Junk still rejected.
  assert.match(validateWithdrawal(BAL, 5000, '123', '0300 9876543', 'jazzcash'), /account title/);
  assert.match(validateWithdrawal(BAL, 5000, 'Ahmed Khan', '0300 0000000', 'jazzcash'), /looks wrong/);
  assert.match(validateWithdrawal(BAL, 5000, 'Ahmed Khan', '0092 300 0000000', 'jazzcash'), /looks wrong/);
  assert.match(validateWithdrawal(BAL, 20000, 'Ahmed Khan', '0300 9876543', 'jazzcash'), /more than/);
  assert.match(validateWithdrawal(BAL, 0, 'Ahmed Khan', '0300 9876543', 'jazzcash'), /above \$0/);
});

test('withdrawal amount is plain decimal only', () => {
  for (const ok of ['200', '200.00', '0.01', '5.', '+5', '.5', ' 10.10 ']) {
    assert.equal(withdrawalAmountIssue(ok), null, ok);
  }
  for (const bad of ['1e2', '0x10', '1,000', 'Infinity', 'abc']) {
    assert.match(withdrawalAmountIssue(bad), /plain number/, bad);
  }
  assert.match(withdrawalAmountIssue('10.999'), /2 decimal/);
  assert.match(withdrawalAmountIssue('0'), /above \$0/);
  assert.match(withdrawalAmountIssue(''), /above \$0/);
});

const TX = {
  id: 't1', sellerId: 's', clientId: null, paymentLinkId: null,
  provider: 'safepay', providerReference: 'r', usdGrossMinor: 10000,
  fxRatePkrPerUsd: 280, pkrGrossMinor: 2800000, pkrFeeMinor: null,
  pkrNetMinor: 2700000, usdNetMinor: 9642, status: 'available',
  receivedAt: '2026-01-01',
};

test('wallet balances: NaN/negative corrupt values never inflate Available', () => {
  const nanTx = { ...TX, usdGrossMinor: NaN, usdNetMinor: NaN };
  const b = computeWalletBalances([nanTx], []);
  assert.equal(b.availableUsdMinor, 0);
  assert.equal(b.availablePkrMinor, 0);
  assert.equal(b.totalReceivedUsdMinor, 0);
  assert.equal(allocateWithdrawal([nanTx], [], 100), null);
  assert.match(
    validateWithdrawal({ availableUsdMinor: NaN }, 100, 'Ahmed Khan', '03009876543', 'jazzcash'),
    /could not be confirmed/,
  );
  const negAlloc = {
    id: 'w1', sellerId: 's', amountUsdMinor: -5000, amountPkrMinor: -100,
    allocations: [{ transactionId: 't1', usdMinor: -5000, pkrMinor: -100 }],
    payoutMethod: 'bank', payoutTitle: 'A', payoutAccount: 'x',
    status: 'processing', requestedAt: '2026-01-01',
  };
  assert.equal(computeWalletBalances([TX], [negAlloc]).availableUsdMinor, 9642);
  // Valid path unchanged.
  assert.equal(computeWalletBalances([TX], []).availableUsdMinor, 9642);
  assert.deepEqual(allocateWithdrawal([TX], [], 9642),
    [{ transactionId: 't1', usdMinor: 9642, pkrMinor: 2700000 }]);
});

test('phone pricing: Infinity/absurd corrupt pricing falls back to base', () => {
  const inf = { clientPerMinuteCents: Infinity, clientNumberRentCents: Infinity, markupPercent: null };
  assert.equal(clientRateCents(5, inf), 5);
  assert.equal(clientRentCents(500, inf), 500);
  const infMarkup = { clientPerMinuteCents: null, clientNumberRentCents: null, markupPercent: Infinity };
  assert.equal(clientRateCents(5, infMarkup), 5);
  assert.equal(clientRentCents(500, { ...infMarkup, markupPercent: 5000 }), 500);
  // Valid pricing unchanged.
  assert.equal(clientRateCents(5, { clientPerMinuteCents: 10, clientNumberRentCents: null, markupPercent: null }), 10);
  assert.equal(clientRateCents(5, { clientPerMinuteCents: null, clientNumberRentCents: null, markupPercent: 100 }), 10);
  assert.equal(clientRentCents(500, { clientPerMinuteCents: null, clientNumberRentCents: null, markupPercent: 1000 }), 5500);
  assert.equal(minutesCovered(NaN, 3), 0);
  assert.equal(minutesCovered(100, NaN), 0);
  assert.equal(minutesCovered(Infinity, 3), 0);
  assert.equal(minutesCovered(100, 3), 33);
});

test('lookupRate: corrupt country code never shadows the default', () => {
  const rates = [
    { countryCode: '*', direction: 'inbound', perMinuteCents: 3, numberRentCents: 500, active: true },
    { countryCode: '', direction: 'inbound', perMinuteCents: 99, numberRentCents: 900, active: true },
    { countryCode: '44', direction: 'inbound', perMinuteCents: 2, numberRentCents: 400, active: true },
  ];
  assert.equal(lookupRate(rates, '+44 7123', 'inbound').countryCode, '*');
  const withUk = [...rates,
    { countryCode: '+44', direction: 'inbound', perMinuteCents: 2, numberRentCents: 400, active: true }];
  assert.equal(lookupRate(withUk, '+44 7123', 'inbound').perMinuteCents, 2);
  assert.equal(lookupRate([], '+44', 'inbound'), null);
});

test('data/component guards: honest states, no remount double-submit', () => {
  const wallet = read('../src/components/SellerEarningsWallet.tsx');
  assert.match(wallet, /let withdrawalInFlight = false;/);
  assert.match(wallet, /let ownerDecisionInFlight = false;/);
  assert.match(wallet, /useState\(withdrawalInFlight\)/);
  assert.match(wallet, /if \(withdrawalInFlight\) return;/);

  const phone = read('../src/components/PhoneBilling.tsx');
  assert.match(phone, /loadingRates/);
  assert.match(phone, /disabled=\{busy \|\| unavailable \|\| loadingRates\}/);
  assert.match(phone, /Loading saved rates/);

  const phoneData = read('../src/lib/phoneBillingData.ts');
  assert.match(phoneData, /balanceRead === null/);
  assert.match(phoneData, /finiteOrNull\(pricingRow\.markup_percent\)/);

  const walletData = read('../src/lib/sellerWalletData.ts');
  assert.match(walletData, /duplicate_review/);
  assert.match(walletData, /https:\\\/\\\//);
});
