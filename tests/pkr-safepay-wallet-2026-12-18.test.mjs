// PKR seller subscription + USD-first Safepay Wallet dual ledger (2026-12-18).
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { SEED_YEARLY_FEE_PKR, effectiveYearlyFee, formatPkr } from '../src/lib/config.ts';
import {
  allocateWithdrawal, applyWithdrawalDecision, computeWalletBalances,
  formatPkrMinor, formatUsdMinor, pkrChargeMinor, saneUsdPkrRate,
  cleanWalletError, usdNetFromPkrNet, validateWithdrawal,
} from '../src/lib/sellerWallet.ts';
import {
  buildSafepayCheckoutUrl, parseSafepayWebhook, verifySafepaySignature,
} from '../supabase/functions/_shared/safepay.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
async function acheck(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }

check('PKR fallback: USD-era 249 never renders as Rs 249', () => {
  assert.equal(SEED_YEARLY_FEE_PKR, 69900);
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 249, foundingFeePkr: 199 }), 69900);
  assert.equal(formatPkr(effectiveYearlyFee({ yearlyFeePkr: 249, foundingFeePkr: null })), 'Rs 69,900');
});

check('PKR seller fee never renders with $/USD anywhere in src (visible or hidden DOM)', () => {
  // Regression 2026-12-18: Marketing FAQ intro + CTA rendered the PKR fee
  // as "$69,900 USD". Scan every ts/tsx source for fee-with-dollar patterns.
  const walk = (dir) => readdirSync(new URL(`../${dir}`, import.meta.url), { withFileTypes: true })
    .flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  const sources = walk('src').filter((p) => /\.(ts|tsx)$/.test(p));
  assert.ok(sources.length > 20, 'source scan covers the app');
  for (const p of sources) {
    const text = read(p);
    assert.ok(!/\$\{[^}]*\bfee\b[^}]*\}\s*USD/i.test(text), `${p}: fee rendered with USD`);
    assert.ok(!/\$\$\{[^}]*\bfee\b/i.test(text), `${p}: fee rendered with $ prefix`);
    assert.ok(!/fee\.toLocaleString/.test(text) || p === 'src/lib/marketing.ts',
      `${p}: raw fee number formatted outside the Rs-prefixed FAQ builder`);
    assert.ok(!/\$69,?900|69,?900\s*USD/.test(text), `${p}: hard-coded $69,900 USD`);
  }
  const marketing = read('src/views/Marketing.tsx');
  assert.ok(marketing.includes('One yearly plan at {formatPkr(fee)}/year in Pakistani rupees'));
  // 2026-12-22d: fallback fee now carries an "(indicative)" label between
  // the amount and "Billed annually" — assert both halves instead.
  assert.ok(marketing.includes('Annual Plan Fee · {formatPkr(fee)}'));
  assert.ok(marketing.includes('· Billed annually'));
});

check('checkout: IBAN copy, screenshot required, pending/verify-only activation', () => {
  const checkout = read('src/views/Checkout.tsx');
  assert.ok(checkout.includes("bank: 'Bank transfer (PKR)'"));
  assert.ok(checkout.includes('<CopyField label="IBAN"'));
  assert.ok(checkout.includes('aria-label={`Copy ${label}`}'), 'copy button labelled');
  assert.ok(checkout.includes('Payment screenshot / receipt (image or PDF, required)'));
  assert.ok(checkout.includes('Boolean(receipt)'), 'receipt gates submit');
  assert.ok(checkout.includes('Pending owner verification'));
  assert.ok(checkout.includes('activates only after owner verification'));
  assert.ok(checkout.includes('only then is your seller account activated'));
  assert.ok(!checkout.includes('USD/year'));
});

check('owner PKR labels and validation', () => {
  const owner = read('src/views/OwnerDashboard.tsx');
  assert.ok(owner.includes('Yearly platform fee (PKR Rs)'));
  assert.ok(owner.includes('Founding / discount fee (PKR Rs'));
  assert.ok(owner.includes('MIN_YEARLY_FEE_PKR'));
  assert.ok(owner.includes("'Amount PKR'"));
  assert.ok(owner.includes('Withdrawals'));
});

check('delta23 SQL: PKR guard, wallet tables, RLS, idempotent record RPC', () => {
  const sql = read('supabase/delta23_pkr_safepay_wallet.sql');
  assert.ok(sql.includes('else 69900'));
  assert.ok(sql.includes('yearly_fee_pkr <= 5000'));
  assert.ok(sql.includes('create table if not exists public.seller_wallet_transactions'));
  assert.ok(sql.includes('unique (provider, provider_reference)'));
  assert.ok(sql.includes('seller_id = public.my_seller_id() or public.is_platform_admin()'));
  assert.ok(sql.includes('usd_pkr_rate numeric(12,4)'));
  assert.ok(sql.includes('amount_usd_minor'));
  assert.ok(sql.includes('fx_rate_pkr_per_usd'));
  assert.ok(sql.includes('amount_pkr_minor = ceil(amount_usd_minor * fx_rate_pkr_per_usd)'));
  assert.ok(sql.includes('Safepay USD links are Setup pending — the owner has not set the USD/PKR rate yet'));
  assert.ok(sql.includes('create table if not exists public.seller_withdrawal_allocations'));
  assert.ok(sql.includes('request_seller_withdrawal(\n  p_amount_usd_minor'));
  assert.ok(sql.includes('floor(v_net / v_row.fx_rate_pkr_per_usd)'));
  assert.ok(sql.includes('Safepay PKR amount does not match the payment link PKR charge'));
  assert.ok(sql.includes('record_safepay_payment'));
  assert.ok(sql.includes('duplicate_review'));
  assert.ok(sql.includes('pg_advisory_xact_lock'));
  assert.ok(sql.includes('owner_decide_withdrawal'));
  assert.ok(sql.includes('owner_release_wallet_transaction'));
  assert.ok(sql.includes("grant execute on function public.record_safepay_payment(uuid, text, text, bigint, bigint, bigint)\n  to service_role"));
});

check('Stripe can never charge/activate the PKR seller fee', () => {
  const create = read('supabase/functions/create-checkout/index.ts');
  const webhook = read('supabase/functions/stripe-webhook/index.ts');
  assert.ok(create.includes('Seller subscription is paid by PKR bank transfer'));
  assert.ok(webhook.includes('ignored_payment_request_pkr_bank_only'));
  assert.ok(!webhook.includes('rpc/activate_seller_from_payment_request'));
});

await acheck('Safepay webhook signature: valid passes, tampered fails', async () => {
  const secret = 'test-webhook-secret';
  const body = JSON.stringify({ type: 'payment.succeeded', data: { tracker: { token: 'trk_1' }, metadata: { order_id: 'link-1', source: 'aw' }, amount: 15000000, currency: 'PKR' } });
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign']);
  const sig = [...new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)))]
    .map((b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(await verifySafepaySignature(body, sig, secret), true);
  assert.equal(await verifySafepaySignature(body.replace('15000000', '100'), sig, secret), false);
  assert.equal(await verifySafepaySignature(body, null, secret), false);
  assert.equal(await verifySafepaySignature(body, sig, 'wrong-secret'), false);
});

check('Safepay webhook parse + idempotency key is tracker reference', () => {
  const payload = { id: 'evt_1', type: 'payment.succeeded', data: { tracker: { token: 'trk_1', state: 'TRACKER_ENDED' }, metadata: { order_id: 'link-1', source: 'aw' }, amount: 15000000, currency: 'PKR' } };
  const parsed = parseSafepayWebhook(payload);
  assert.equal(parsed.trackerToken, 'trk_1');
  assert.equal(parsed.paymentLinkId, 'link-1');
  assert.equal(parsed.grossMinor, 15000000);
  assert.equal(parsed.feeMinor, null, 'fee never invented');
  assert.equal(parseSafepayWebhook({ type: 'payment.failed', data: {} }), null);
  const webhookFn = read('supabase/functions/safepay-webhook/index.ts');
  assert.ok(webhookFn.includes('x-sfpy-signature'));
  assert.ok(webhookFn.includes('rpc/record_safepay_payment'));
});

check('Safepay checkout URL adapter shape', () => {
  const url = buildSafepayCheckoutUrl({
    environment: 'sandbox', trackerToken: 'trk_1', authToken: 'tbt_1',
    redirectUrl: 'https://example.com/#/pay/x', cancelUrl: 'https://example.com/#/pay/x',
  });
  assert.ok(url.startsWith('https://sandbox.api.getsafepay.com/checkout/pay?'));
  assert.ok(url.includes('tracker=trk_1'));
  assert.ok(url.includes('source=hosted'));
});

check('FX math: PKR charge ceils, USD credit floors, rate sanity', () => {
  assert.equal(pkrChargeMinor(59900, 280), 16772000);
  assert.equal(pkrChargeMinor(10001, 280.5), Math.ceil(10001 * 280.5));
  assert.equal(usdNetFromPkrNet(16252068, 280), 58043, 'floor: never credits more USD than PKR covers');
  assert.equal(saneUsdPkrRate(null), null);
  assert.equal(saneUsdPkrRate(10), null);
  assert.equal(saneUsdPkrRate(280), 280);
  assert.equal(formatUsdMinor(58043), '$580.43');
  assert.equal(formatPkrMinor(16252068), 'Rs 162,520.68');
});

// USD-priced lots at Rs 280/$1: $599 gross -> Rs 167,720 charged,
// Rs 162,520.68 settled -> $580.43 credited. $299 pending.
const tx = (id, sellerId, status, usdGross, pkrNet = null, receivedAt = '2026-12-18T00:00:00Z') => ({
  id, sellerId, clientId: 'c1', paymentLinkId: 'l1', provider: 'safepay',
  providerReference: `trk_${id}`,
  usdGrossMinor: usdGross, fxRatePkrPerUsd: 280,
  pkrGrossMinor: pkrChargeMinor(usdGross, 280),
  pkrFeeMinor: pkrNet === null ? null : pkrChargeMinor(usdGross, 280) - pkrNet,
  pkrNetMinor: pkrNet,
  usdNetMinor: pkrNet === null ? null : usdNetFromPkrNet(pkrNet, 280),
  status, receivedAt, availableAt: status === 'available' ? receivedAt : null,
});
const wd = (id, sellerId, usd, pkr, allocations, status = 'processing') => ({
  id, sellerId, amountUsdMinor: usd, amountPkrMinor: pkr, allocations,
  payoutMethod: 'bank', payoutTitle: 'Seller', payoutAccount: 'PK00TEST',
  status, requestedAt: '2026-12-18T00:00:00Z',
});

check('USD wallet balances: pending -> available, FIFO lock, reject returns both, paid withdraws', () => {
  const txs = [
    tx('1', 's1', 'available', 59900, 16252068, '2026-12-18T01:00:00Z'),
    tx('2', 's1', 'pending_settlement', 29900, null, '2026-12-18T02:00:00Z'),
  ];
  let balances = computeWalletBalances(txs, []);
  assert.equal(balances.totalReceivedUsdMinor, 89800);
  assert.equal(balances.pendingUsdMinor, 29900);
  assert.equal(balances.availableUsdMinor, 58043);
  assert.equal(balances.availablePkrMinor, 16252068);

  // $200 withdraw allocates FIFO from lot 1 with exact PKR payout.
  const allocList = allocateWithdrawal(txs, [], 20000);
  const alloc = { allocations: allocList, amountPkrMinor: allocList.reduce((s, a) => s + a.pkrMinor, 0) };
  assert.equal(alloc.allocations.length, 1);
  assert.equal(alloc.allocations[0].transactionId, '1');
  assert.equal(alloc.amountPkrMinor, Math.floor(16252068 * 20000 / 58043));
  assert.equal(allocateWithdrawal(txs, [], 58044), null, 'overdraw cannot allocate');

  let withdrawals = [wd('w1', 's1', 20000, alloc.amountPkrMinor, alloc.allocations)];
  balances = computeWalletBalances(txs, withdrawals);
  assert.equal(balances.availableUsdMinor, 38043);
  assert.equal(balances.availablePkrMinor, 16252068 - alloc.amountPkrMinor);
  assert.equal(balances.processingUsdMinor, 20000);
  assert.ok(validateWithdrawal(balances, 38044, 'Seller', 'PK56 MEZN 0001 2345 6789 0123'), 'overdraw blocked');
  assert.equal(validateWithdrawal(balances, 38043, 'Seller', 'PK56 MEZN 0001 2345 6789 0123'), null);

  // Reject returns USD and PKR to available.
  withdrawals = applyWithdrawalDecision(withdrawals, 'w1', 'rejected', '');
  balances = computeWalletBalances(txs, withdrawals);
  assert.equal(balances.availableUsdMinor, 58043);
  assert.equal(balances.availablePkrMinor, 16252068);
  assert.equal(balances.withdrawnUsdMinor, 0);

  // Paid requires a reference; double-decide blocked; same decision idempotent.
  withdrawals = [wd('w2', 's1', 20000, alloc.amountPkrMinor, alloc.allocations)];
  assert.throws(() => applyWithdrawalDecision(withdrawals, 'w2', 'paid', ''), /reference/);
  withdrawals = applyWithdrawalDecision(withdrawals, 'w2', 'paid', 'BANK-REF-1');
  balances = computeWalletBalances(txs, withdrawals);
  assert.equal(balances.withdrawnUsdMinor, 20000);
  assert.equal(balances.withdrawnPkrMinor, alloc.amountPkrMinor);
  assert.equal(balances.availableUsdMinor, 38043);
  assert.equal(applyWithdrawalDecision(withdrawals, 'w2', 'paid', 'BANK-REF-1'), withdrawals);
  assert.throws(() => applyWithdrawalDecision(withdrawals, 'w2', 'rejected', ''), /already decided/);
});

check('FIFO across lots: whole lot exact PKR, partial lot floored', () => {
  const txs = [
    tx('1', 's1', 'available', 10000, 2800000, '2026-12-18T01:00:00Z'), // $100.00 net
    tx('2', 's1', 'available', 10000, 2700001, '2026-12-18T02:00:00Z'), // $96.42 net
  ];
  const alloc = allocateWithdrawal(txs, [], 15000);
  assert.equal(alloc[0].pkrMinor, 2800000, 'whole remaining lot = exact PKR');
  assert.equal(alloc[1].usdMinor, 5000);
  assert.equal(alloc[1].pkrMinor, Math.floor(2700001 * 5000 / 9642));
});

check('cross-seller isolation: balances only count own rows; SQL RLS scopes reads', () => {
  const txs = [tx('1', 's1', 'available', 10000, 2800000), tx('2', 's2', 'available', 990000, 277200000)];
  const mine = computeWalletBalances(txs.filter((x) => x.sellerId === 's1'), []);
  assert.equal(mine.availableUsdMinor, 10000);
  const sql = read('supabase/delta23_pkr_safepay_wallet.sql');
  assert.ok((sql.match(/my_seller_id\(\)/g) ?? []).length >= 4, 'RLS + RPC seller scoping');
  assert.ok(sql.includes('revoke all on public.seller_wallet_transactions from anon, authenticated'));
  assert.ok(sql.includes('revoke all on public.seller_withdrawal_allocations from anon, authenticated'));
});

check('premium USD Wallet UI + pay page + owner rate field', () => {
  const dash = read('src/views/Dashboard.tsx');
  assert.ok(dash.includes('Card via Safepay (USD price, PKR charge)'));
  assert.ok(dash.includes('Safepay USD links are Setup pending — the owner has not set the USD/PKR rate yet'));
  assert.ok(dash.includes('<option value="JazzCash">JazzCash</option>'), 'manual links unchanged');
  const wallet = read('src/components/SellerEarningsWallet.tsx');
  assert.ok(wallet.includes('wallet-premium'));
  assert.ok(wallet.includes('>Wallet<'));
  assert.ok(wallet.includes('Available balance'));
  assert.ok(wallet.includes('separate from your USD phone wallet'));
  assert.ok(wallet.includes('Sample data'));
  assert.ok(wallet.includes('Amount (USD $)'));
  const pay = read('src/views/PayPage.tsx');
  assert.ok(pay.includes('Safepay will charge'));
  assert.ok(pay.includes('locked on this link'));
  const owner = read('src/views/OwnerDashboard.tsx');
  assert.ok(owner.includes('USD/PKR rate for Safepay links (Rs per $1, blank = Setup pending)'));
  assert.ok(owner.includes('USD/PKR rate ${state.settings.usdPkrRate'));
  const create = read('supabase/functions/safepay-create-checkout/index.ts');
  assert.ok(create.includes('amount_pkr_minor'));
  assert.ok(create.includes('Setup pending'));
});

check('schema.sql ends with the exact delta25, delta24 mirrored', () => {
  const schema = read('supabase/schema.sql');
  assert.ok(schema.includes(read('supabase/delta24_public_business_name.sql').trimEnd()), 'delta24 mirrored');
  assert.ok(schema.endsWith(read('supabase/delta25_public_offline_message.sql')), 'fresh installs match delta25 byte for byte');
});


check('public demo wallet: sample mode never queries real wallet tables', () => {
  const wallet = read('src/components/SellerEarningsWallet.tsx');
  assert.ok(wallet.includes('sampleMode = false'));
  assert.ok(wallet.includes('const realWallet = isRealMode && !sampleMode'));
  assert.ok(!wallet.includes('useState<WalletTransaction[]>(isRealMode'), 'sample rows seed in demo');
  assert.ok(wallet.includes('if (!realWallet) return;'), 'reload is a no-op in sample mode');
  const dash = read('src/views/Dashboard.tsx');
  assert.ok(dash.includes("<SellerEarningsWallet sampleMode={Boolean(p.demoMode) || p.dataMode === 'demo'} />"));
  const demo = read('src/views/DemoDashboard.tsx');
  assert.ok(demo.includes('dataMode="demo"') && demo.includes('demoMode'), 'demo route flags sample mode');
  const owner = read('src/views/OwnerDashboard.tsx');
  assert.ok(owner.includes('<OwnerWithdrawQueue sampleMode={!realMode} />'));
});

check('wallet errors: raw DB errors never reach the UI', () => {
  assert.equal(
    cleanWalletError('permission denied for table seller_wallet_transactions', 'Wallet could not be loaded.'),
    'Please sign in with your seller account to view your wallet.',
  );
  assert.equal(
    cleanWalletError('relation "public.seller_withdrawal_requests" does not exist', 'Wallet could not be loaded.'),
    'Wallet could not be loaded.',
  );
  assert.equal(
    cleanWalletError('Insufficient available balance for this withdrawal', 'Withdrawal request failed.'),
    'Insufficient available balance for this withdrawal',
  );
  const data = read('src/lib/sellerWalletData.ts');
  assert.ok(!data.includes('throw new Error(error.message)'), 'no raw RPC error passthrough');
  assert.ok(!data.includes('throw new Error(txRes.error.message)'), 'no raw table error passthrough');
  const sql = read('supabase/delta23_pkr_safepay_wallet.sql');
  assert.ok(!/grant select on public\.seller_wallet_transactions to anon/.test(sql), 'anon never granted wallet tables');
});

console.log(`\n${passed}/${passed} PASS`);
