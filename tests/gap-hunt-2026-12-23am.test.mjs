// Gap-hunt 2026-12-23am (batch B, website import leftovers + wallet guards).
// Probe-confirmed before the fix:
// - Reader path: cleanReaderText stripped ![alt](url) whole, so an
//   alt-only price survived a direct fetch but vanished whenever the
//   site blocked it and the reader fallback ran.
// - Price-conflict flag stopped at the first conflicting service;
//   a second/third service at two prices quoted whichever came first.
// - The example placeholder 0300 1234567 (the form's own placeholder)
//   passed wallet withdrawal validation in every format, locking USD
//   in Processing with the payout aimed at a number not the seller's.
// - Duplicate wallet tx/withdrawal rows double-counted balances and
//   let allocateWithdrawal lock more USD than the settled lot held.
// Run: node --test tests/gap-hunt-2026-12-23am.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickKnowledgeLines } from '../src/lib/websiteText.ts';
import { cleanReaderText } from '../src/lib/websiteDemo.ts';
import {
  allocateWithdrawal, computeWalletBalances, validateWithdrawal,
} from '../src/lib/sellerWallet.ts';

test('reader markdown: alt price/service facts kept, junk alts stripped', () => {
  const cleaned = cleanReaderText(
    'Title: Glow\n\nURL Source: https://glow.example/\n\nMarkdown Content:\n'
    + 'Welcome to Glow Salon in Karachi for everyone today.\n'
    + '![Bridal makeup package Rs 25000](https://glow.example/bridal.jpg)\n'
    + '![Hair spa treatment for damaged and dry hair](https://glow.example/spa.jpg)\n'
    + '![Glow logo](https://glow.example/logo.png)\n'
    + '![banner](https://glow.example/b.jpg)\n'
    + '![IMG_2041.jpg](https://glow.example/i.jpg)\n'
    + '![salon photo](https://glow.example/p.jpg)\n'
    + '![Bridal makeup package Rs 25000](https://glow.example/bridal2.jpg)\n'
    + '[![Manicure and pedicure combo Rs 1800](https://glow.example/m.jpg)](https://glow.example/book)\n'
    + 'Haircut services for adults and kids every day.',
  );
  assert.ok(cleaned.includes('Bridal makeup package Rs 25000'), cleaned);
  assert.equal(cleaned.split('Bridal makeup package Rs 25000').length - 1, 1, 'alt deduped');
  assert.ok(cleaned.includes('Hair spa treatment'), cleaned);
  assert.ok(cleaned.includes('Manicure and pedicure combo Rs 1800'), 'linked image alt kept');
  assert.ok(!/logo|banner|IMG_2041|salon photo/.test(cleaned), cleaned);
  assert.ok(!cleaned.includes('glow.example'), cleaned);
  const lines = pickKnowledgeLines(cleaned, 'Glow');
  assert.ok(lines.some((l) => l.includes('Rs 25000')), lines.join(' | '));
});

test('every conflicting service gets its own price-conflict flag', () => {
  const lines = pickKnowledgeLines(
    'Haircut Rs 800 for adults. Haircut Rs 1000 for adults. Haircut Rs 1200 for adults. '
    + 'Facial Rs 1500 for everyone. Facial Rs 1800 for everyone. '
    + 'Manicure Rs 900 today. Manicure Rs 900 today.',
    'Glow',
  );
  const flags = lines.filter((l) => l.startsWith('Price conflict on the website:'));
  assert.equal(flags.length, 2, lines.join(' | '));
  assert.ok(flags.some((f) => f.includes('Haircut')), flags.join(' | '));
  assert.ok(flags.some((f) => f.includes('Facial')), flags.join(' | '));
  // Same price repeated is not a conflict.
  assert.ok(!flags.some((f) => f.includes('Manicure')), flags.join(' | '));
});

test('wallet withdraw rejects the example placeholder, real numbers pass', () => {
  const balances = { availableUsdMinor: 100000 };
  for (const n of ['0300 1234567', '+92 300 1234567', '00923001234567', '0345 1234567',
    '0312 3456789', '0300 7654321', '0300 0000000']) {
    assert.match(
      validateWithdrawal(balances, 1000, 'Ahmed Khan', n, 'jazzcash') ?? '',
      /placeholder|looks wrong/, n,
    );
  }
  assert.match(
    validateWithdrawal(balances, 1000, 'Ahmed Khan', '0300 1234567', 'easypaisa') ?? '',
    /example placeholder/,
  );
  for (const n of ['0321 5551234', '0300 1234568', '+92 333 9876543']) {
    assert.equal(validateWithdrawal(balances, 1000, 'Ahmed Khan', n, 'jazzcash'), null, n);
  }
});

const tx = (id, usdNetMinor) => ({
  id, sellerId: 's', clientId: null, paymentLinkId: null, provider: 'safepay',
  providerReference: `ref-${id}`, usdGrossMinor: usdNetMinor, fxRatePkrPerUsd: 280,
  pkrGrossMinor: usdNetMinor * 280, pkrFeeMinor: 0, pkrNetMinor: usdNetMinor * 280,
  usdNetMinor, status: 'available',
  receivedAt: '2026-12-20T00:00:00Z', availableAt: '2026-12-21T00:00:00Z',
});
const wd = (id, allocations) => ({
  id, sellerId: 's', amountUsdMinor: 5000, amountPkrMinor: 1400000, allocations,
  payoutMethod: 'bank', payoutTitle: 'Ahmed', payoutAccount: 'x',
  status: 'processing', requestedAt: '2026-12-22T00:00:00Z',
});

test('duplicate tx/withdrawal/allocation rows never double-count', () => {
  const one = tx('tx1', 10000);
  const single = computeWalletBalances([one], []);
  assert.deepEqual(computeWalletBalances([one, { ...one }], []), single);
  // Distinct lots still sum.
  assert.equal(
    computeWalletBalances([one, tx('tx2', 5000)], []).availableUsdMinor, 15000,
  );
  // Allocation cannot exceed the real lot via a duplicated row.
  assert.equal(allocateWithdrawal([one, { ...one }], [], 15000), null);
  assert.deepEqual(allocateWithdrawal([one, { ...one }], [], 10000),
    [{ transactionId: 'tx1', usdMinor: 10000, pkrMinor: 2800000 }]);
  // Duplicate withdrawal row: processing counted once, lot freed once.
  const w = wd('w1', [{ transactionId: 'tx1', usdMinor: 5000, pkrMinor: 1400000 }]);
  const dupWd = computeWalletBalances([one], [w, { ...w }]);
  assert.equal(dupWd.processingUsdMinor, 5000);
  assert.equal(dupWd.availableUsdMinor, 5000);
  // Duplicate allocation row inside one withdrawal subtracts once.
  const wDupAlloc = wd('w2', [
    { transactionId: 'tx1', usdMinor: 5000, pkrMinor: 1400000 },
    { transactionId: 'tx1', usdMinor: 5000, pkrMinor: 1400000 },
  ]);
  assert.equal(computeWalletBalances([one], [wDupAlloc]).availableUsdMinor, 5000);
});
