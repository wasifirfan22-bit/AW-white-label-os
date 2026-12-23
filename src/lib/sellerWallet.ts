// Seller earnings wallet (Safepay client card payments).
//
// Wasif correction (2026-12-18): US/UK clients are priced in USD, so the
// seller wallet is USD-first. Safepay still settles to AW in PKR — this
// is a dual ledger, never a claim that USD cash is held:
//   link priced in USD -> owner USD/PKR rate snapshot -> PKR charged by
//   Safepay -> PKR net settled -> USD net credited from the ACTUAL PKR
//   net at the snapshot rate (floored, conservative).
import { isValidIban } from './ownerMoneyGuard.ts';

// Withdrawals are requested in USD and lock the exact PKR payout from
// available settlement lots (FIFO allocations in SQL; mirrored here for
// demo mode/tests). Separate from the USD phone wallet (prepaid usage).

export type WalletTxStatus = 'pending_settlement' | 'available' | 'duplicate_review' | 'reversed';
export type WithdrawalStatus = 'processing' | 'paid' | 'rejected';

export interface WalletTransaction {
  id: string;
  sellerId: string;
  clientId: string | null;
  clientName?: string;
  paymentLinkId: string | null;
  paymentLinkLabel?: string;
  provider: 'safepay';
  providerReference: string;
  /** USD price the client was quoted (cents). */
  usdGrossMinor: number;
  /** Owner USD/PKR rate snapshot from link creation (PKR per $1). */
  fxRatePkrPerUsd: number;
  /** PKR amount Safepay charged (paisa). */
  pkrGrossMinor: number;
  /** Gateway fee in PKR paisa, only when actually reported/entered. */
  pkrFeeMinor: number | null;
  /** Actual PKR net settled to AW (paisa), null until known. */
  pkrNetMinor: number | null;
  /** USD net credited = floor(pkrNet / rate) cents; null until net known. */
  usdNetMinor: number | null;
  status: WalletTxStatus;
  receivedAt: string;
  availableAt?: string | null;
}

export interface WithdrawalAllocation {
  transactionId: string;
  usdMinor: number;
  pkrMinor: number;
}

export interface WithdrawalRequest {
  id: string;
  sellerId: string;
  sellerName?: string;
  sellerEmail?: string;
  /** USD amount the seller requested (cents). */
  amountUsdMinor: number;
  /** Exact PKR amount the owner sends (paisa), locked from lots. */
  amountPkrMinor: number;
  allocations?: WithdrawalAllocation[];
  payoutMethod: 'bank' | 'jazzcash' | 'easypaisa';
  payoutTitle: string;
  payoutAccount: string;
  status: WithdrawalStatus;
  ownerReference?: string | null;
  ownerNote?: string | null;
  requestedAt: string;
  decidedAt?: string | null;
}

export interface WalletBalances {
  /** USD gross received (pending + available lots). */
  totalReceivedUsdMinor: number;
  totalReceivedPkrMinor: number;
  /** Pending settlement: USD net when known, otherwise USD gross. */
  pendingUsdMinor: number;
  pendingPkrMinor: number;
  availableUsdMinor: number;
  /** PKR actually withdrawable behind the available USD. */
  availablePkrMinor: number;
  processingUsdMinor: number;
  processingPkrMinor: number;
  withdrawnUsdMinor: number;
  withdrawnPkrMinor: number;
}

// ---- FX helpers (owner-controlled rate; no live FX anywhere) ----

export const MIN_USD_PKR_RATE = 50;
export const MAX_USD_PKR_RATE = 2000;

export function saneUsdPkrRate(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= MIN_USD_PKR_RATE && v <= MAX_USD_PKR_RATE
    ? v
    : null;
}

/** PKR paisa Safepay charges for a USD-cent price at the snapshot rate.
 *  Ceiled so AW never under-collects the quoted USD price. */
export function pkrChargeMinor(usdMinor: number, rate: number): number {
  return Math.ceil(usdMinor * rate);
}

/** USD cents credited from an actual PKR net at the snapshot rate.
 *  Floored so the wallet never credits more USD than the PKR covers. */
export function usdNetFromPkrNet(pkrNetMinor: number, rate: number): number {
  return Math.floor(pkrNetMinor / rate);
}

/** Corrupt/legacy minor values (NaN from a bad numeric read) must
 *  never poison a balance: NaN available passed the over-balance
 *  check (amount > NaN is false) and formatted as a confident $0.
 *  Negative money rows are corrupt too (a reversal is a status, not
 *  a negative amount): they used to drag Total received / Pending /
 *  Processing below zero (gap-hunt 2026-12-24ay). */
function safeMinor(v: number | null | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0;
}

export function walletPendingUsdMinor(tx: WalletTransaction): number {
  return tx.usdNetMinor !== null && Number.isFinite(tx.usdNetMinor)
    ? safeMinor(tx.usdNetMinor)
    : safeMinor(tx.usdGrossMinor);
}

/** The same row twice (a duplicated load/join result) must never
 *  count twice: available balance doubled and a withdrawal larger
 *  than the real settled lot allocated against the phantom copy
 *  (gap-hunt 2026-12-23am). First row wins; id-less rows are kept
 *  as-is because they cannot be told apart. */
function dedupeById<T extends { id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((r) => {
    if (!r.id) return true;
    if (seen.has(r.id)) return false;
    seen.add(r.id);
    return true;
  });
}

function allocatedByTx(withdrawals: WithdrawalRequest[]): Map<string, { usd: number; pkr: number }> {
  const map = new Map<string, { usd: number; pkr: number }>();
  for (const w of dedupeById(withdrawals)) {
    if (w.status === 'rejected') continue;
    // One allocation per lot per withdrawal (FIFO mirror); an exact
    // duplicate allocation row would subtract the lot twice.
    const seenAlloc = new Set<string>();
    for (const a of w.allocations ?? []) {
      const allocKey = `${a.transactionId}|${a.usdMinor}|${a.pkrMinor}`;
      if (seenAlloc.has(allocKey)) continue;
      seenAlloc.add(allocKey);
      const cur = map.get(a.transactionId) ?? { usd: 0, pkr: 0 };
      // A negative/NaN allocation would inflate Available past the
      // lot that actually settled.
      cur.usd += Math.max(0, safeMinor(a.usdMinor));
      cur.pkr += Math.max(0, safeMinor(a.pkrMinor));
      map.set(a.transactionId, cur);
    }
  }
  return map;
}

export function computeWalletBalances(
  transactionsIn: WalletTransaction[],
  withdrawalsIn: WithdrawalRequest[],
): WalletBalances {
  const transactions = dedupeById(transactionsIn);
  const withdrawals = dedupeById(withdrawalsIn);
  const received = transactions.filter((t) => t.status === 'pending_settlement' || t.status === 'available');
  const pending = transactions.filter((t) => t.status === 'pending_settlement');
  const available = transactions.filter((t) => t.status === 'available');
  const allocated = allocatedByTx(withdrawals);

  let availableUsdMinor = 0;
  let availablePkrMinor = 0;
  for (const t of available) {
    const used = allocated.get(t.id) ?? { usd: 0, pkr: 0 };
    const lotUsd = safeMinor(t.usdNetMinor) - used.usd;
    const lotPkr = safeMinor(t.pkrNetMinor) - used.pkr;
    // A lot is withdrawable only with BOTH sides known and left
    // (allocateWithdrawal requires both): USD credit with no PKR
    // net behind it showed as Available yet every withdrawal of it
    // failed as "more than your balance", and PKR dust left after
    // the USD was fully allocated showed "Rs X withdrawable" under
    // a $0.00 balance (gap-hunt 2026-12-24ay).
    if (lotUsd > 0 && lotPkr > 0) {
      availableUsdMinor += lotUsd;
      availablePkrMinor += lotPkr;
    }
  }
  const sumW = (status: WithdrawalStatus, pick: (w: WithdrawalRequest) => number) =>
    withdrawals.filter((w) => w.status === status).reduce((s, w) => s + safeMinor(pick(w)), 0);

  return {
    totalReceivedUsdMinor: received.reduce((s, t) => s + safeMinor(t.usdGrossMinor), 0),
    totalReceivedPkrMinor: received.reduce((s, t) => s + safeMinor(t.pkrGrossMinor), 0),
    pendingUsdMinor: pending.reduce((s, t) => s + walletPendingUsdMinor(t), 0),
    pendingPkrMinor: pending.reduce(
      (s, t) => s + (t.pkrNetMinor !== null && Number.isFinite(t.pkrNetMinor)
        ? safeMinor(t.pkrNetMinor)
        : safeMinor(t.pkrGrossMinor)),
      0,
    ),
    availableUsdMinor,
    availablePkrMinor,
    processingUsdMinor: sumW('processing', (w) => w.amountUsdMinor),
    processingPkrMinor: sumW('processing', (w) => w.amountPkrMinor),
    withdrawnUsdMinor: sumW('paid', (w) => w.amountUsdMinor),
    withdrawnPkrMinor: sumW('paid', (w) => w.amountPkrMinor),
  };
}

/** FIFO lot allocation for a USD withdrawal: oldest available lots
 *  first; partial-lot PKR is floored (dust stays in the lot), taking a
 *  whole remaining lot takes its exact remaining PKR. Mirrors SQL. */
export function allocateWithdrawal(
  transactions: WalletTransaction[],
  withdrawals: WithdrawalRequest[],
  amountUsdMinor: number,
): WithdrawalAllocation[] | null {
  if (!Number.isInteger(amountUsdMinor) || amountUsdMinor <= 0) return null;
  const allocated = allocatedByTx(withdrawals);
  const lots = dedupeById(transactions)
    .filter((t) => t.status === 'available'
      && t.usdNetMinor !== null && Number.isFinite(t.usdNetMinor)
      && t.pkrNetMinor !== null && Number.isFinite(t.pkrNetMinor))
    .sort((a, b) => (a.availableAt ?? a.receivedAt).localeCompare(b.availableAt ?? b.receivedAt)
      || a.receivedAt.localeCompare(b.receivedAt) || a.id.localeCompare(b.id));
  let remaining = amountUsdMinor;
  const out: WithdrawalAllocation[] = [];
  for (const t of lots) {
    if (remaining <= 0) break;
    const used = allocated.get(t.id) ?? { usd: 0, pkr: 0 };
    const lotUsd = (t.usdNetMinor ?? 0) - used.usd;
    const lotPkr = (t.pkrNetMinor ?? 0) - used.pkr;
    if (lotUsd <= 0 || lotPkr <= 0) continue;
    const takeUsd = Math.min(lotUsd, remaining);
    const takePkr = takeUsd === lotUsd
      ? lotPkr
      : Math.floor(((t.pkrNetMinor ?? 0) * takeUsd) / (t.usdNetMinor ?? 1));
    if (takePkr <= 0) continue;
    out.push({ transactionId: t.id, usdMinor: takeUsd, pkrMinor: Math.min(takePkr, lotPkr) });
    remaining -= takeUsd;
  }
  return remaining === 0 ? out : null;
}

/** Typed withdrawal amount: at most 2 decimals — "10.999" must not
 *  silently round up to $11.00 of locked balance. */
export function withdrawalAmountIssue(raw: string): string | null {
  const v = raw.trim();
  if (!v) return 'Enter a USD amount above $0.';
  // Plain decimal only: Number() also accepts "1e2" ($100) and
  // "0x10" ($16), which a restored draft could carry past a seller
  // who never typed that amount.
  if (!/^\+?(?:\d+(?:\.\d*)?|\.\d+)$/.test(v)) {
    return 'Enter the USD amount as a plain number like 200.00.';
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 'Enter a USD amount above $0.';
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-9) {
    return 'Amount can have at most 2 decimal places (cents) — check it and try again.';
  }
  return null;
}

export function validateWithdrawal(
  balances: WalletBalances,
  amountUsdMinor: number,
  payoutTitle: string,
  payoutAccount: string,
  payoutMethod: WithdrawalRequest['payoutMethod'] = 'bank',
): string | null {
  if (!Number.isInteger(amountUsdMinor) || amountUsdMinor <= 0) return 'Enter a USD amount above $0.';
  if (!Number.isFinite(balances.availableUsdMinor)) {
    return 'Your available balance could not be confirmed — reload the wallet and try again.';
  }
  if (amountUsdMinor > balances.availableUsdMinor) return 'Amount is more than your available USD balance.';
  // Account titles are not always Latin script ("احمد خان" is a real
  // title); any letter counts, digits/symbols alone do not.
  if (payoutTitle.trim().length < 2 || !/\p{L}/u.test(payoutTitle)) {
    return 'Enter the real account title for payout.';
  }
  const account = payoutAccount.trim();
  if (payoutMethod === 'jazzcash' || payoutMethod === 'easypaisa') {
    // A junk wallet number locks the USD in Processing while the
    // owner has nowhere real to send the PKR payout.
    const label = payoutMethod === 'jazzcash' ? 'JazzCash' : 'Easypaisa';
    if (/[A-Za-z]/.test(account)) return `${label} number looks wrong — enter digits only, like 0300 1234567.`;
    let digits = account.replace(/\D/g, '');
    // 0092… is the same international form as +92… (Settings accepts
    // both; the withdrawal form rejected it).
    if (digits.startsWith('00')) digits = digits.slice(2);
    const local = digits.startsWith('92') && digits.length === 12 ? `0${digits.slice(2)}` : digits;
    if (!/^03\d{9}$/.test(local) || /^0+$/.test(local.slice(3)) || /^(\d)\1+$/.test(local.slice(2))) {
      return `${label} number looks wrong — a Pakistani mobile number like 0300 1234567 is needed, or the owner cannot send your payout.`;
    }
    // The example number itself (0300 1234567 is the placeholder in
    // the form and in the message above) and straight-run sequences
    // are placeholders, not the seller's wallet: copying the example
    // locked the USD in Processing with the payout aimed at a
    // number that is not theirs (gap-hunt 2026-12-23am).
    if (/(?:1234567|7654321)$/.test(local)
      || local.slice(2) === '123456789' || local.slice(2) === '987654321') {
      return `${label} number looks like the example placeholder — enter your real ${label} number, or the owner cannot send your payout.`;
    }
    return null;
  }
  if (!/^[A-Za-z0-9\s-]+$/.test(account)) {
    return 'IBAN contains characters that do not belong there — check it and try again.';
  }
  // Full IBAN shape + mod-97 checksum, same as the owner checkout
  // IBAN: a one-digit typo used to pass the old length check, lock
  // the USD in Processing, and leave the owner nowhere real to pay.
  if (!isValidIban(account)) {
    return 'IBAN looks wrong — enter the full IBAN (e.g. PK56 XXXX 0000 0000 0000 0000) and check for a typing mistake, or the owner cannot send your payout.';
  }
  return null;
}

/** Pure state transition mirror of the SQL RPCs, used by demo mode/tests. */
export function applyWithdrawalDecision(
  withdrawals: WithdrawalRequest[],
  id: string,
  decision: 'paid' | 'rejected',
  ownerReference: string,
): WithdrawalRequest[] {
  const target = withdrawals.find((w) => w.id === id);
  if (!target) throw new Error('Withdrawal not found.');
  if (target.status !== 'processing') {
    if (target.status === decision) return withdrawals;
    throw new Error('Withdrawal already decided.');
  }
  if (decision === 'paid' && !ownerReference.trim()) throw new Error('Enter the bank/wallet reference before marking Paid.');
  return withdrawals.map((w) => (w.id === id
    ? { ...w, status: decision, ownerReference: ownerReference.trim() || null, decidedAt: new Date().toISOString() }
    : w));
}

export function formatUsdMinor(minor: number): string {
  const n = Number.isFinite(minor) ? minor : 0;
  const sign = n < 0 ? '-' : '';
  return `${sign}$${(Math.abs(n) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatPkrMinor(minor: number): string {
  const n = Number.isFinite(minor) ? minor : 0;
  const sign = n < 0 ? '-' : '';
  const rupees = Math.abs(n) / 100;
  return `${sign}Rs ${rupees.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

// Sample/demo data (labelled in UI; sample rate Rs 280/$1 — not a live
// rate and never used for real links). Dates are relative to today
// (like the demo dashboard samples) so the sample story never looks
// stale: received -> available two days later -> withdrawal requested
// after that, with the newest payment still settling. Fixed UTC
// times at least a day back keep every stamp in the past.
function sampleDaysAgoIso(daysAgo: number, timeUtc: string): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() - daysAgo);
  return `${d.toISOString().slice(0, 10)}T${timeUtc}.000Z`;
}

export const DEMO_WALLET_TRANSACTIONS: WalletTransaction[] = [
  {
    id: 'demo-wallet-tx-1', sellerId: 'demo-seller', clientId: 'demo-client-1', clientName: 'Demo Salon (sample)',
    paymentLinkId: 'demo-link-1', paymentLinkLabel: 'Monthly agent fee (sample)', provider: 'safepay',
    providerReference: 'SAMPLE-TRACKER-001',
    usdGrossMinor: 59900, fxRatePkrPerUsd: 280, pkrGrossMinor: pkrChargeMinor(59900, 280),
    pkrFeeMinor: 519932, pkrNetMinor: pkrChargeMinor(59900, 280) - 519932,
    usdNetMinor: usdNetFromPkrNet(pkrChargeMinor(59900, 280) - 519932, 280),
    status: 'available', receivedAt: sampleDaysAgoIso(4, '10:30:00'), availableAt: sampleDaysAgoIso(2, '10:30:00'),
  },
  {
    id: 'demo-wallet-tx-2', sellerId: 'demo-seller', clientId: 'demo-client-2', clientName: 'Demo Clinic (sample)',
    paymentLinkId: 'demo-link-2', paymentLinkLabel: 'Chatbot setup (sample)', provider: 'safepay',
    providerReference: 'SAMPLE-TRACKER-002',
    usdGrossMinor: 29900, fxRatePkrPerUsd: 280, pkrGrossMinor: pkrChargeMinor(29900, 280),
    pkrFeeMinor: null, pkrNetMinor: null, usdNetMinor: null,
    status: 'pending_settlement', receivedAt: sampleDaysAgoIso(1, '09:15:00'), availableAt: null,
  },
];

export const DEMO_WITHDRAWALS: WithdrawalRequest[] = [
  {
    id: 'demo-withdrawal-1', sellerId: 'demo-seller', sellerName: 'Demo Seller (sample)', sellerEmail: 'seller@example.com',
    amountUsdMinor: 20000,
    amountPkrMinor: Math.floor(((DEMO_WALLET_TRANSACTIONS[0].pkrNetMinor ?? 0) * 20000) / (DEMO_WALLET_TRANSACTIONS[0].usdNetMinor ?? 1)),
    allocations: [{
      transactionId: 'demo-wallet-tx-1', usdMinor: 20000,
      pkrMinor: Math.floor(((DEMO_WALLET_TRANSACTIONS[0].pkrNetMinor ?? 0) * 20000) / (DEMO_WALLET_TRANSACTIONS[0].usdNetMinor ?? 1)),
    }],
    payoutMethod: 'bank', payoutTitle: 'Demo Seller (sample)',
    payoutAccount: 'PK00 DEMO 0000 0000 0000 0000', status: 'processing', ownerReference: null,
    requestedAt: sampleDaysAgoIso(1, '11:00:00'), decidedAt: null,
  },
];

/** Never surface raw database/PostgREST errors (table names, permission
 *  details) in the UI. Known user-facing RPC messages pass through;
 *  everything else becomes a clean, honest sentence. */
export function cleanWalletError(message: string, fallback: string): string {
  const m = (message || '').trim();
  const userFacing = [
    /insufficient/i, /available balance/i, /already (paid|rejected|decided|processed)/i,
    /reference is required/i, /setup pending/i, /not set the USD\/PKR rate/i,
    /amount must be/i, /payout (title|account|method)/i, /not your/i, /only the owner/i,
    /settlement/i,
  ];
  if (m && userFacing.some((re) => re.test(m)) && !/permission denied|relation|table|column|function .* does not exist|violates|duplicate key|syntax/i.test(m)) {
    return m;
  }
  if (/permission denied|not authorized|unauthorized|jwt|row-level security/i.test(m)) {
    return 'Please sign in with your seller account to view your wallet.';
  }
  return fallback;
}
