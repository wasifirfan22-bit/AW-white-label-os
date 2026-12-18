// Seller earnings wallet (Safepay client card payments).
//
// Wasif correction (2026-12-18): US/UK clients are priced in USD, so the
// seller wallet is USD-first. Safepay still settles to AW in PKR — this
// is a dual ledger, never a claim that USD cash is held:
//   link priced in USD -> owner USD/PKR rate snapshot -> PKR charged by
//   Safepay -> PKR net settled -> USD net credited from the ACTUAL PKR
//   net at the snapshot rate (floored, conservative).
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

export function walletPendingUsdMinor(tx: WalletTransaction): number {
  return tx.usdNetMinor ?? tx.usdGrossMinor;
}

function allocatedByTx(withdrawals: WithdrawalRequest[]): Map<string, { usd: number; pkr: number }> {
  const map = new Map<string, { usd: number; pkr: number }>();
  for (const w of withdrawals) {
    if (w.status === 'rejected') continue;
    for (const a of w.allocations ?? []) {
      const cur = map.get(a.transactionId) ?? { usd: 0, pkr: 0 };
      cur.usd += a.usdMinor;
      cur.pkr += a.pkrMinor;
      map.set(a.transactionId, cur);
    }
  }
  return map;
}

export function computeWalletBalances(
  transactions: WalletTransaction[],
  withdrawals: WithdrawalRequest[],
): WalletBalances {
  const received = transactions.filter((t) => t.status === 'pending_settlement' || t.status === 'available');
  const pending = transactions.filter((t) => t.status === 'pending_settlement');
  const available = transactions.filter((t) => t.status === 'available');
  const allocated = allocatedByTx(withdrawals);

  let availableUsdMinor = 0;
  let availablePkrMinor = 0;
  for (const t of available) {
    const used = allocated.get(t.id) ?? { usd: 0, pkr: 0 };
    availableUsdMinor += Math.max(0, (t.usdNetMinor ?? 0) - used.usd);
    availablePkrMinor += Math.max(0, (t.pkrNetMinor ?? 0) - used.pkr);
  }
  const sumW = (status: WithdrawalStatus, pick: (w: WithdrawalRequest) => number) =>
    withdrawals.filter((w) => w.status === status).reduce((s, w) => s + pick(w), 0);

  return {
    totalReceivedUsdMinor: received.reduce((s, t) => s + t.usdGrossMinor, 0),
    totalReceivedPkrMinor: received.reduce((s, t) => s + t.pkrGrossMinor, 0),
    pendingUsdMinor: pending.reduce((s, t) => s + walletPendingUsdMinor(t), 0),
    pendingPkrMinor: pending.reduce((s, t) => s + (t.pkrNetMinor ?? t.pkrGrossMinor), 0),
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
  const lots = transactions
    .filter((t) => t.status === 'available' && t.usdNetMinor !== null && t.pkrNetMinor !== null)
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

export function validateWithdrawal(
  balances: WalletBalances,
  amountUsdMinor: number,
  payoutTitle: string,
  payoutAccount: string,
): string | null {
  if (!Number.isInteger(amountUsdMinor) || amountUsdMinor <= 0) return 'Enter a USD amount above $0.';
  if (amountUsdMinor > balances.availableUsdMinor) return 'Amount is more than your available USD balance.';
  if (!payoutTitle.trim()) return 'Enter the account title for payout.';
  if (payoutAccount.replace(/[\s-]/g, '').length < 8) return 'Enter a valid IBAN or mobile wallet number.';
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
  return `$${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function formatPkrMinor(minor: number): string {
  const rupees = minor / 100;
  return `Rs ${rupees.toLocaleString('en-US', { minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2, maximumFractionDigits: 2 })}`;
}

// Sample/demo data (labelled in UI; sample rate Rs 280/$1 — not a live
// rate and never used for real links).
export const DEMO_WALLET_TRANSACTIONS: WalletTransaction[] = [
  {
    id: 'demo-wallet-tx-1', sellerId: 'demo-seller', clientId: 'demo-client-1', clientName: 'Demo Salon (sample)',
    paymentLinkId: 'demo-link-1', paymentLinkLabel: 'Monthly agent fee (sample)', provider: 'safepay',
    providerReference: 'SAMPLE-TRACKER-001',
    usdGrossMinor: 59900, fxRatePkrPerUsd: 280, pkrGrossMinor: pkrChargeMinor(59900, 280),
    pkrFeeMinor: 519932, pkrNetMinor: pkrChargeMinor(59900, 280) - 519932,
    usdNetMinor: usdNetFromPkrNet(pkrChargeMinor(59900, 280) - 519932, 280),
    status: 'available', receivedAt: '2026-12-15T10:30:00.000Z', availableAt: '2026-12-17T10:30:00.000Z',
  },
  {
    id: 'demo-wallet-tx-2', sellerId: 'demo-seller', clientId: 'demo-client-2', clientName: 'Demo Clinic (sample)',
    paymentLinkId: 'demo-link-2', paymentLinkLabel: 'Chatbot setup (sample)', provider: 'safepay',
    providerReference: 'SAMPLE-TRACKER-002',
    usdGrossMinor: 29900, fxRatePkrPerUsd: 280, pkrGrossMinor: pkrChargeMinor(29900, 280),
    pkrFeeMinor: null, pkrNetMinor: null, usdNetMinor: null,
    status: 'pending_settlement', receivedAt: '2026-12-18T09:15:00.000Z', availableAt: null,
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
    requestedAt: '2026-12-18T11:00:00.000Z', decidedAt: null,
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
