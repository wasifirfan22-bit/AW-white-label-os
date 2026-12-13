// Real-mode phone-billing data access (DELTA #19). Reads are scoped by
// RLS to the signed-in seller. Money never moves from here: top-ups are
// credited server-side (stripe-webhook / owner), charges are debited by
// the telephony webhook. Until DELTA #19 has run on the live database
// every loader reports unavailable=true so the UI can say so honestly
// instead of showing a fake $0 balance as if it were real.
import { supabase } from './supabase';
import { getSellerId } from './data';
import {
  isTopupDenomination,
  type PhoneRate,
  type SellerPhonePricing,
  type WalletTransaction,
} from './phoneBilling';

export interface OwnedNumber {
  id: string;
  e164: string;
  status: string;
  billingStatus: string;
  monthlyRentCents: number | null;
  clientRentCents: number | null;
  nextRenewalAt: string | null;
  agentId: string | null;
  clientId: string | null;
}

export interface TopupRequest {
  id: string;
  amountCents: number;
  method: string;
  status: string;
  createdAt: string;
}

export interface PhoneBillingState {
  /** True when DELTA #19 tables could not be read (not run yet). */
  unavailable: boolean;
  balanceCents: number;
  transactions: WalletTransaction[];
  rates: PhoneRate[];
  pricing: SellerPhonePricing | null;
  numbers: OwnedNumber[];
  topupRequests: TopupRequest[];
}

const EMPTY: PhoneBillingState = {
  unavailable: true,
  balanceCents: 0,
  transactions: [],
  rates: [],
  pricing: null,
  numbers: [],
  topupRequests: [],
};

function isMissingTable(error: { message: string; code?: string } | null): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const m = error.message.toLowerCase();
  return m.includes('does not exist') || m.includes('schema cache') || m.includes('could not find');
}

interface RateRow {
  id: string;
  country_code: string;
  direction: string;
  per_minute_cents: number;
  number_rent_cents: number;
  active: boolean;
}

function mapRate(r: RateRow): PhoneRate {
  return {
    id: r.id,
    countryCode: r.country_code,
    direction: (['inbound', 'outbound', 'sms'].includes(r.direction)
      ? r.direction
      : 'inbound') as PhoneRate['direction'],
    perMinuteCents: Number(r.per_minute_cents) || 0,
    numberRentCents: Number(r.number_rent_cents) || 0,
    active: r.active !== false,
  };
}

/** Active owner rates (public read). Empty until DELTA #19 runs. */
export async function loadPhoneRates(): Promise<PhoneRate[]> {
  if (!supabase) return [];
  const { data, error } = await supabase
    .from('phone_rates')
    .select('id, country_code, direction, per_minute_cents, number_rent_cents, active')
    .eq('active', true)
    .order('country_code');
  if (error || !data) return [];
  return (data as RateRow[]).map(mapRate);
}

/** All rates including inactive (owner editor; admin RLS). */
export async function loadAllPhoneRates(): Promise<{ rates: PhoneRate[]; unavailable: boolean }> {
  if (!supabase) return { rates: [], unavailable: true };
  const { data, error } = await supabase
    .from('phone_rates')
    .select('id, country_code, direction, per_minute_cents, number_rent_cents, active')
    .order('country_code');
  if (error) return { rates: [], unavailable: isMissingTable(error) };
  return { rates: ((data ?? []) as RateRow[]).map(mapRate), unavailable: false };
}

/** Owner-only rate save (admin RLS on phone_rates). */
export async function savePhoneRate(rate: PhoneRate): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const { error } = await supabase.from('phone_rates').upsert(
    {
      country_code: rate.countryCode,
      direction: rate.direction,
      per_minute_cents: Math.max(0, Math.round(rate.perMinuteCents)),
      number_rent_cents: Math.max(0, Math.round(rate.numberRentCents)),
      active: rate.active,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'country_code,direction' },
  );
  return { error: error ? error.message : null };
}

export async function loadPhoneBilling(): Promise<PhoneBillingState> {
  if (!supabase) return EMPTY;
  const sellerId = await getSellerId();
  const [walletRes, txnRes, rates, pricingRes, numbersRes, topupRes] = await Promise.all([
    supabase.from('wallets').select('balance_cents').eq('seller_id', sellerId).maybeSingle(),
    supabase
      .from('wallet_transactions')
      .select('id, kind, amount_cents, balance_after_cents, ref_type, ref_id, created_at')
      .eq('seller_id', sellerId)
      .order('created_at', { ascending: false })
      .limit(100),
    loadPhoneRates(),
    supabase
      .from('seller_phone_pricing')
      .select('client_per_minute_cents, client_number_rent_cents, markup_percent')
      .eq('seller_id', sellerId)
      .maybeSingle(),
    supabase
      .from('phone_numbers')
      .select('id, e164, status, billing_status, monthly_rent_cents, client_rent_cents, next_renewal_at, agent_id, client_id')
      .eq('seller_id', sellerId)
      .order('created_at', { ascending: false }),
    supabase
      .from('topup_requests')
      .select('id, amount_cents, method, status, created_at')
      .eq('seller_id', sellerId)
      .order('created_at', { ascending: false })
      .limit(20),
  ]);
  if (isMissingTable(walletRes.error) || isMissingTable(txnRes.error)) {
    return { ...EMPTY, rates };
  }
  const pricingRow = pricingRes.data as {
    client_per_minute_cents: number | null;
    client_number_rent_cents: number | null;
    markup_percent: number | null;
  } | null;
  return {
    unavailable: false,
    // No wallet row yet = genuinely $0 (nothing topped up), shown as such.
    balanceCents: Number((walletRes.data as { balance_cents: number } | null)?.balance_cents ?? 0),
    transactions: ((txnRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      kind: r.kind as WalletTransaction['kind'],
      amountCents: Number(r.amount_cents) || 0,
      balanceAfterCents: Number(r.balance_after_cents) || 0,
      refType: (r.ref_type as string | null) ?? null,
      refId: (r.ref_id as string | null) ?? null,
      createdAt: String(r.created_at ?? '').slice(0, 16).replace('T', ' '),
    })),
    rates,
    pricing: pricingRow
      ? {
          clientPerMinuteCents: pricingRow.client_per_minute_cents,
          clientNumberRentCents: pricingRow.client_number_rent_cents,
          markupPercent: pricingRow.markup_percent,
        }
      : null,
    numbers: ((numbersRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      e164: String(r.e164),
      status: String(r.status ?? 'pending'),
      billingStatus: String(r.billing_status ?? 'setup_pending'),
      monthlyRentCents: r.monthly_rent_cents == null ? null : Number(r.monthly_rent_cents),
      clientRentCents: r.client_rent_cents == null ? null : Number(r.client_rent_cents),
      nextRenewalAt: (r.next_renewal_at as string | null)?.slice(0, 10) ?? null,
      agentId: (r.agent_id as string | null) ?? null,
      clientId: (r.client_id as string | null) ?? null,
    })),
    topupRequests: ((topupRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      amountCents: Number(r.amount_cents) || 0,
      method: String(r.method ?? 'card'),
      status: String(r.status ?? 'pending'),
      createdAt: String(r.created_at ?? '').slice(0, 10),
    })),
  };
}

/** Seller markup settings (own row only, RLS). */
export async function saveSellerPhonePricing(
  pricing: SellerPhonePricing,
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const sellerId = await getSellerId();
  const { error } = await supabase.from('seller_phone_pricing').upsert(
    {
      seller_id: sellerId,
      client_per_minute_cents: pricing.clientPerMinuteCents,
      client_number_rent_cents: pricing.clientNumberRentCents,
      markup_percent: pricing.markupPercent,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'seller_id' },
  );
  return { error: error ? error.message : null };
}

/** Create a pending top-up request for a fixed denomination. The
 *  wallet is credited only after payment is verified server-side. */
export async function createTopupRequest(
  amountCents: number,
  method: 'card' | 'manual',
): Promise<{ request: TopupRequest | null; error: string | null }> {
  if (!supabase) return { request: null, error: 'Real mode is not configured.' };
  if (!isTopupDenomination(amountCents)) {
    return { request: null, error: 'Choose one of the fixed top-up amounts.' };
  }
  const sellerId = await getSellerId();
  const { data, error } = await supabase
    .from('topup_requests')
    .insert({ seller_id: sellerId, amount_cents: amountCents, method })
    .select('id, amount_cents, method, status, created_at')
    .single();
  if (error || !data) return { request: null, error: error ? error.message : 'Top-up request failed.' };
  const r = data as Record<string, unknown>;
  return {
    request: {
      id: String(r.id),
      amountCents: Number(r.amount_cents) || amountCents,
      method: String(r.method ?? method),
      status: String(r.status ?? 'pending'),
      createdAt: String(r.created_at ?? '').slice(0, 10),
    },
    error: null,
  };
}

/**
 * Card top-up: create the request row, then ask create-checkout for a
 * Stripe session. The amount is re-derived server-side from the
 * request row — this client never dictates the charged amount. When
 * Stripe is not configured the function answers not_configured and the
 * UI shows honest "Setup pending" (the request stays pending for
 * manual payment instead of pretending the wallet was credited).
 */
export async function startCardTopup(
  amountCents: number,
): Promise<{ url: string | null; request: TopupRequest | null; error: string | null; setupPending: boolean }> {
  const { request, error } = await createTopupRequest(amountCents, 'card');
  if (error || !request) return { url: null, request: null, error, setupPending: false };
  if (!supabase) return { url: null, request, error: 'Real mode is not configured.', setupPending: false };
  const origin = window.location.origin + window.location.pathname;
  const { data, error: fnError } = await supabase.functions.invoke('create-checkout', {
    body: {
      purpose: 'wallet_topup',
      topupRequestId: request.id,
      label: 'Phone wallet top-up',
      successUrl: `${origin}#/dashboard`,
      cancelUrl: `${origin}#/dashboard`,
    },
  });
  const payload = (data ?? {}) as { url?: string; error?: string; code?: string };
  if (fnError || !payload.url) {
    const message = payload.error ?? fnError?.message ?? 'Card checkout could not be started.';
    return {
      url: null,
      request,
      error: message,
      setupPending: payload.code === 'not_configured' || /not configured/i.test(message),
    };
  }
  return { url: payload.url, request, error: null, setupPending: false };
}
