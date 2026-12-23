// Gap-hunt 2026-12-24ay (batch B, seller wallet / phone billing / dialler).
// Probe-confirmed before the fix:
// - An available lot with a USD credit but no PKR net behind it
//   counted as Available, yet allocateWithdrawal returned null, so
//   every withdrawal failed as "more than your balance" with no
//   preview and no explanation. PKR dust left after the USD was
//   fully allocated showed "Rs X withdrawable" under $0.00.
// - Negative money rows dragged Total received / Pending /
//   Processing below zero.
// - A junk/missing FX snapshot read back as 0 and printed a
//   confident "Rs 0/$1" rate; owner release derived USD from it.
// - mapRate turned active null/"false" into an active rate and an
//   unknown direction into inbound pricing.
// - A failed top-up dedupe read inserted a duplicate pending top-up.
// - Null wallet data with no error crashed loadWallet with a raw
//   TypeError; a long dialler business name could push out Close.
// Run: node --test tests/gap-hunt-2026-12-24ay.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  allocateWithdrawal, computeWalletBalances, validateWithdrawal,
} from '../src/lib/sellerWallet.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const tx = (o = {}) => ({
  id: 't1', sellerId: 's', clientId: null, paymentLinkId: null,
  provider: 'safepay', providerReference: 'r', usdGrossMinor: 10000,
  fxRatePkrPerUsd: 280, pkrGrossMinor: 2800000, pkrFeeMinor: null,
  pkrNetMinor: 2700000, usdNetMinor: 9642, status: 'available',
  receivedAt: '2026-12-20T00:00:00Z', availableAt: '2026-12-22T00:00:00Z',
  ...o,
});
const wd = (o = {}) => ({
  id: 'w1', sellerId: 's', amountUsdMinor: 9642, amountPkrMinor: 2600000,
  allocations: [{ transactionId: 't1', usdMinor: 9642, pkrMinor: 2600000 }],
  payoutMethod: 'bank', payoutTitle: 'Ahmed Khan', payoutAccount: 'x',
  status: 'paid', requestedAt: '2026-12-23T00:00:00Z', ...o,
});

test('available lot needs both USD credit and PKR net behind it', () => {
  // USD credit, no PKR net: not withdrawable, not shown Available.
  const noPkr = computeWalletBalances([tx({ pkrNetMinor: null })], []);
  assert.equal(noPkr.availableUsdMinor, 0);
  assert.equal(noPkr.availablePkrMinor, 0);
  assert.equal(allocateWithdrawal([tx({ pkrNetMinor: null })], [], 5000), null);
  assert.match(
    validateWithdrawal(noPkr, 5000, 'Ahmed Khan', '03009876543', 'jazzcash') ?? '',
    /more than your available/,
  );
  // PKR net, zero USD credit: no "Rs X withdrawable" under $0.00.
  const noUsd = computeWalletBalances([tx({ usdNetMinor: 0 })], []);
  assert.equal(noUsd.availableUsdMinor, 0);
  assert.equal(noUsd.availablePkrMinor, 0);
  // PKR dust after USD fully allocated is not withdrawable.
  const dust = computeWalletBalances([tx()], [wd()]);
  assert.equal(dust.availableUsdMinor, 0);
  assert.equal(dust.availablePkrMinor, 0);
  // Healthy lot still counts and allocates exactly.
  const ok = computeWalletBalances([tx()], []);
  assert.equal(ok.availableUsdMinor, 9642);
  assert.equal(ok.availablePkrMinor, 2700000);
  assert.deepEqual(allocateWithdrawal([tx()], [], 9642),
    [{ transactionId: 't1', usdMinor: 9642, pkrMinor: 2700000 }]);
});

test('negative money rows never drag balances below zero', () => {
  const b = computeWalletBalances(
    [tx({
      status: 'pending_settlement', usdGrossMinor: -5000,
      pkrGrossMinor: -100, usdNetMinor: -4000, pkrNetMinor: -90,
    })],
    [wd({
      id: 'w2', status: 'processing', amountUsdMinor: -3000,
      amountPkrMinor: -800000, allocations: [],
    })],
  );
  assert.equal(b.totalReceivedUsdMinor, 0);
  assert.equal(b.totalReceivedPkrMinor, 0);
  assert.equal(b.pendingUsdMinor, 0);
  assert.equal(b.pendingPkrMinor, 0);
  assert.equal(b.processingUsdMinor, 0);
  assert.equal(b.processingPkrMinor, 0);
});

test('junk FX snapshot never prints Rs 0/$1 or releases settlement', () => {
  const wallet = read('src/components/SellerEarningsWallet.tsx');
  assert.ok(wallet.includes('function fxRateLabel'));
  assert.ok(wallet.includes("'rate not recorded'"));
  assert.ok(!wallet.includes('fxRatePkrPerUsd.toLocaleString'));
  assert.equal(wallet.split('at {fxRateLabel(t)}').length - 1, 2);
  assert.ok(wallet.includes('saneUsdPkrRate(t.fxRatePkrPerUsd) === null'));
  // Allocate-null within balance explains itself, not "more than".
  assert.ok(wallet.includes('cannot be paid out from the settled PKR lots yet'));
});

test('phone rate mapping: only boolean-true active, known direction', () => {
  const data = read('src/lib/phoneBillingData.ts');
  assert.ok(data.includes('active: r.active === true && knownDirection'));
  assert.ok(!data.includes('active: r.active !== false'));
  // Failed dedupe read returns an error instead of inserting blind.
  assert.ok(data.includes('if (pending.error) {'));
  assert.ok(!data.includes('if (!pending.error && pending.data)'));
});

test('wallet load null-data guard and dialler name wrap', () => {
  const data = read('src/lib/sellerWalletData.ts');
  assert.ok(data.includes('((txRes.data ?? []) as unknown as TxRow[])'));
  assert.ok(data.includes('((wdRes.data ?? []) as unknown as WithdrawalRow[])'));
  const dialer = read('src/components/Dialer.tsx');
  assert.ok(dialer.includes("overflowWrap: 'anywhere'"));
});
