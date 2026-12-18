import { supabase } from './supabase';
import { cleanWalletError, type WalletTransaction, type WithdrawalAllocation, type WithdrawalRequest } from './sellerWallet';

// Real-mode seller earnings wallet data (delta23, USD-first dual ledger).
// RLS scopes every row to the signed-in seller; the owner sees all rows
// through the admin policy. Writes go through RPCs only — no direct
// table writes from the browser, so balances cannot be edited client-side.

function requireSupabase() {
  if (!supabase) throw new Error('Seller earnings wallet is not connected in demo mode.');
  return supabase;
}



interface TxRow {
  id: string; seller_id: string; client_id: string | null; payment_link_id: string | null;
  provider_reference: string;
  usd_gross_minor: number; fx_rate_pkr_per_usd: number | string;
  pkr_gross_minor: number; pkr_fee_minor: number | null; pkr_net_minor: number | null;
  usd_net_minor: number | null;
  status: WalletTransaction['status']; received_at: string; available_at: string | null;
  clients?: { business_name: string } | null;
  payment_links?: { label: string } | null;
}

interface WithdrawalRow {
  id: string; seller_id: string; amount_usd_minor: number; amount_pkr_minor: number;
  payout_method: WithdrawalRequest['payoutMethod']; payout_title: string; payout_account: string;
  status: WithdrawalRequest['status']; owner_reference: string | null; owner_note: string | null;
  requested_at: string; decided_at: string | null;
  sellers?: { name: string; email: string } | null;
}

interface AllocationRow {
  withdrawal_id: string; transaction_id: string; usd_minor: number; pkr_minor: number;
}

const TX_SELECT = 'id,seller_id,client_id,payment_link_id,provider_reference,usd_gross_minor,fx_rate_pkr_per_usd,pkr_gross_minor,pkr_fee_minor,pkr_net_minor,usd_net_minor,status,received_at,available_at,clients(business_name),payment_links(label)';
const WD_SELECT = 'id,seller_id,amount_usd_minor,amount_pkr_minor,payout_method,payout_title,payout_account,status,owner_reference,owner_note,requested_at,decided_at';

function txToUi(r: TxRow): WalletTransaction {
  return {
    id: r.id, sellerId: r.seller_id, clientId: r.client_id, clientName: r.clients?.business_name,
    paymentLinkId: r.payment_link_id, paymentLinkLabel: r.payment_links?.label,
    provider: 'safepay', providerReference: r.provider_reference,
    usdGrossMinor: Number(r.usd_gross_minor), fxRatePkrPerUsd: Number(r.fx_rate_pkr_per_usd),
    pkrGrossMinor: Number(r.pkr_gross_minor),
    pkrFeeMinor: r.pkr_fee_minor === null ? null : Number(r.pkr_fee_minor),
    pkrNetMinor: r.pkr_net_minor === null ? null : Number(r.pkr_net_minor),
    usdNetMinor: r.usd_net_minor === null ? null : Number(r.usd_net_minor),
    status: r.status, receivedAt: r.received_at, availableAt: r.available_at,
  };
}

function withdrawalToUi(r: WithdrawalRow, allocations: WithdrawalAllocation[]): WithdrawalRequest {
  return {
    id: r.id, sellerId: r.seller_id, sellerName: r.sellers?.name, sellerEmail: r.sellers?.email,
    amountUsdMinor: Number(r.amount_usd_minor), amountPkrMinor: Number(r.amount_pkr_minor),
    allocations, payoutMethod: r.payout_method,
    payoutTitle: r.payout_title, payoutAccount: r.payout_account, status: r.status,
    ownerReference: r.owner_reference, ownerNote: r.owner_note,
    requestedAt: r.requested_at, decidedAt: r.decided_at,
  };
}

async function loadWallet(owner: boolean): Promise<{ transactions: WalletTransaction[]; withdrawals: WithdrawalRequest[] }> {
  const sb = requireSupabase();
  const [txRes, wdRes, allocRes] = await Promise.all([
    sb.from('seller_wallet_transactions')
      .select(owner ? `${TX_SELECT},sellers(name,email)` : TX_SELECT)
      .order('received_at', { ascending: false }),
    sb.from('seller_withdrawal_requests')
      .select(owner ? `${WD_SELECT},sellers(name,email)` : WD_SELECT)
      .order('requested_at', { ascending: false }),
    sb.from('seller_withdrawal_allocations')
      .select('withdrawal_id,transaction_id,usd_minor,pkr_minor'),
  ]);
  if (txRes.error) throw new Error(cleanWalletError(txRes.error.message, 'Wallet could not be loaded. Please try again.'));
  if (wdRes.error) throw new Error(cleanWalletError(wdRes.error.message, 'Wallet could not be loaded. Please try again.'));
  if (allocRes.error) throw new Error(cleanWalletError(allocRes.error.message, 'Wallet could not be loaded. Please try again.'));
  const byWithdrawal = new Map<string, WithdrawalAllocation[]>();
  for (const a of (allocRes.data ?? []) as unknown as AllocationRow[]) {
    const list = byWithdrawal.get(a.withdrawal_id) ?? [];
    list.push({ transactionId: a.transaction_id, usdMinor: Number(a.usd_minor), pkrMinor: Number(a.pkr_minor) });
    byWithdrawal.set(a.withdrawal_id, list);
  }
  return {
    transactions: (txRes.data as unknown as TxRow[]).map(txToUi),
    withdrawals: (wdRes.data as unknown as WithdrawalRow[])
      .map((r) => withdrawalToUi(r, byWithdrawal.get(r.id) ?? [])),
  };
}

export async function loadSellerWallet(): Promise<{ transactions: WalletTransaction[]; withdrawals: WithdrawalRequest[] }> {
  return loadWallet(false);
}

export async function requestWithdrawal(args: {
  amountUsdMinor: number;
  payoutMethod: WithdrawalRequest['payoutMethod'];
  payoutTitle: string;
  payoutAccount: string;
}): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc('request_seller_withdrawal', {
    p_amount_usd_minor: args.amountUsdMinor,
    p_payout_method: args.payoutMethod,
    p_payout_title: args.payoutTitle,
    p_payout_account: args.payoutAccount,
  });
  if (error) throw new Error(cleanWalletError(error.message, 'Withdrawal request failed. Please try again.'));
}

export async function loadOwnerWalletQueue(): Promise<{ transactions: WalletTransaction[]; withdrawals: WithdrawalRequest[] }> {
  return loadWallet(true);
}

export async function decideWithdrawal(id: string, decision: 'paid' | 'rejected', reference: string, note: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc('owner_decide_withdrawal', {
    p_withdrawal_id: id, p_decision: decision, p_reference: reference, p_note: note,
  });
  if (error) throw new Error(cleanWalletError(error.message, 'Decision failed. Please try again.'));
}

/** Owner confirms actual PKR settlement. pkrNetMinor is the real settled
 *  amount; the RPC derives the USD credit from it at the snapshot rate. */
export async function releaseWalletTransaction(id: string, pkrFeeMinor: number | null, pkrNetMinor: number | null): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.rpc('owner_release_wallet_transaction', {
    p_transaction_id: id, p_fee_minor: pkrFeeMinor, p_net_minor: pkrNetMinor,
  });
  if (error) throw new Error(cleanWalletError(error.message, 'Settlement release failed. Please try again.'));
}

export async function startSafepayCheckout(token: string): Promise<string> {
  const sb = requireSupabase();
  const { data, error } = await sb.functions.invoke('safepay-create-checkout', { body: { token } });
  if (error) throw new Error(cleanWalletError(error.message, 'Safepay checkout is Setup pending.'));
  const url = (data as { checkoutUrl?: string } | null)?.checkoutUrl;
  if (!url) throw new Error('Safepay checkout is Setup pending.');
  return url;
}
