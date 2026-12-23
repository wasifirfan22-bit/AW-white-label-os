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

// Raw database/function errors never reach the seller UI.
export function maskPhoneBillingError(error: { message: string } | null, fallback: string): string {
  if (!error) return fallback;
  const m = error.message.toLowerCase();
  if (m.includes('does not exist') || m.includes('schema cache') || m.includes('could not find')) {
    return 'Phone billing is not set up on the database yet (Setup pending).';
  }
  if (m.includes('permission') || m.includes('row-level security') || m.includes('not authorized') || m.includes('jwt')) {
    return 'Your session could not be verified for phone billing. Sign in again and retry.';
  }
  return fallback;
}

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
  const knownDirection = ['inbound', 'outbound', 'sms'].includes(r.direction);
  return {
    id: r.id,
    countryCode: r.country_code,
    direction: (knownDirection ? r.direction : 'inbound') as PhoneRate['direction'],
    // A null/junk rate read used to become an active $0.00 rate
    // (free calls, $0 rent) instead of honest Setup pending;
    // lookupRate already excludes non-finite rates.
    perMinuteCents: Number.isFinite(Number(r.per_minute_cents)) && r.per_minute_cents !== null
      ? Number(r.per_minute_cents) : NaN,
    numberRentCents: Number.isFinite(Number(r.number_rent_cents)) && r.number_rent_cents !== null
      ? Number(r.number_rent_cents) : NaN,
    // Only a real boolean true is active: `!== false` turned a
    // null / "false" read into an active rate that priced calls,
    // defeating lookupRate's boolean check. An unknown direction
    // must never silently price as inbound either
    // (gap-hunt 2026-12-24ay).
    active: r.active === true && knownDirection,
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
  if (!Number.isFinite(rate.perMinuteCents) || rate.perMinuteCents < 0
    || !Number.isFinite(rate.numberRentCents) || rate.numberRentCents < 0) {
    return { error: 'Phone rates cannot be negative — nothing was saved.' };
  }
  if ((rate.countryCode !== '*' && !/^\+\d{1,5}$/.test(rate.countryCode))
    || !['inbound', 'outbound', 'sms'].includes(rate.direction)) {
    return { error: 'Phone rate country/direction looks wrong — nothing was saved.' };
  }
  const { error } = await supabase.from('phone_rates').upsert(
    {
      country_code: rate.countryCode,
      direction: rate.direction,
      per_minute_cents: Math.round(rate.perMinuteCents),
      number_rent_cents: Math.round(rate.numberRentCents),
      active: rate.active,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'country_code,direction' },
  );
  return { error: error ? maskPhoneBillingError(error, 'The phone rate could not be saved. Please try again.') : null };
}

function finiteOrNull(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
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
  const balanceRead = finiteOrNull(
    (walletRes.data as { balance_cents: number } | null)?.balance_cents ?? 0,
  );
  if (walletRes.error || txnRes.error || balanceRead === null) {
    // Never present a fake $0 balance when the wallet could not be
    // read (a junk balance value is a failed read, not $0.00).
    return { ...EMPTY, rates };
  }
  const partialError = pricingRes.error || numbersRes.error || topupRes.error;
  if (partialError) {
    // A failed pricing/numbers/top-up read used to render as "nothing
    // set / no numbers" — and Save client pricing then overwrote the
    // seller's real pricing from a blank form. Mark unavailable (the
    // UI disables top-up/pricing) but keep the real balance/history.
    return {
      ...EMPTY,
      rates,
      balanceCents: balanceRead,
      transactions: ((txnRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
        id: String(r.id),
        kind: r.kind as WalletTransaction['kind'],
        amountCents: Number(r.amount_cents) || 0,
        balanceAfterCents: Number(r.balance_after_cents) || 0,
        refType: (r.ref_type as string | null) ?? null,
        refId: (r.ref_id as string | null) ?? null,
        createdAt: String(r.created_at ?? '').slice(0, 16).replace('T', ' '),
      })),
    };
  }
  const pricingRow = pricingRes.data as {
    client_per_minute_cents: number | null;
    client_number_rent_cents: number | null;
    markup_percent: number | null;
  } | null;
  return {
    unavailable: false,
    // No wallet row yet = genuinely $0 (nothing topped up), shown as such.
    balanceCents: balanceRead,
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
          clientPerMinuteCents: finiteOrNull(pricingRow.client_per_minute_cents),
          clientNumberRentCents: finiteOrNull(pricingRow.client_number_rent_cents),
          markupPercent: finiteOrNull(pricingRow.markup_percent),
        }
      : null,
    numbers: ((numbersRes.data ?? []) as Array<Record<string, unknown>>).map((r) => ({
      id: String(r.id),
      e164: String(r.e164),
      status: String(r.status ?? 'pending'),
      billingStatus: String(r.billing_status ?? 'setup_pending'),
      monthlyRentCents: finiteOrNull(r.monthly_rent_cents),
      clientRentCents: finiteOrNull(r.client_rent_cents),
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
  const centsOk = (v: number | null) => v === null || (Number.isInteger(v) && v >= 0);
  if (!centsOk(pricing.clientPerMinuteCents) || !centsOk(pricing.clientNumberRentCents)
    || (pricing.markupPercent !== null
      && (!Number.isFinite(pricing.markupPercent) || pricing.markupPercent < 0 || pricing.markupPercent > 1000))) {
    return { error: 'Client pricing values look wrong — nothing was saved.' };
  }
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
  return { error: error ? maskPhoneBillingError(error, 'Your phone pricing could not be saved. Please try again.') : null };
}

/** Create a pending top-up request for a fixed denomination. The
 *  wallet is credited only after payment is verified server-side. */
const topupInFlight = new Map<string, Promise<{ request: TopupRequest | null; error: string | null }>>();

export async function createTopupRequest(
  amountCents: number,
  method: 'card' | 'manual',
): Promise<{ request: TopupRequest | null; error: string | null }> {
  if (!supabase) return { request: null, error: 'Real mode is not configured.' };
  if (!isTopupDenomination(amountCents)) {
    return { request: null, error: 'Choose one of the fixed top-up amounts.' };
  }
  const sellerId = await getSellerId();
  // Dedupe: double-clicks / retries share one in-flight call, and an
  // identical still-pending request is reused instead of stacking
  // duplicate pending top-ups for the same amount + method.
  const key = `${sellerId}:${amountCents}:${method}`;
  const existing = topupInFlight.get(key);
  if (existing) return existing;
  const run = (async (): Promise<{ request: TopupRequest | null; error: string | null }> => {
    const pending = await supabase
      .from('topup_requests')
      .select('id, amount_cents, method, status, created_at')
      .eq('seller_id', sellerId)
      .eq('amount_cents', amountCents)
      .eq('method', method)
      .eq('status', 'pending')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (pending.error) {
      // A failed dedupe read must not insert blind: that stacked a
      // second identical pending top-up the seller could be asked
      // to pay twice (gap-hunt 2026-12-24ay).
      return { request: null, error: maskPhoneBillingError(pending.error, 'Top-up request could not be created. Please try again.') };
    }
    if (pending.data) {
      const r = pending.data as Record<string, unknown>;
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
    const { data, error } = await supabase
      .from('topup_requests')
      .insert({ seller_id: sellerId, amount_cents: amountCents, method })
      .select('id, amount_cents, method, status, created_at')
      .single();
    if (error || !data) {
      return { request: null, error: maskPhoneBillingError(error, 'Top-up request could not be created. Please try again.') };
    }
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
  })();
  topupInFlight.set(key, run);
  try {
    return await run;
  } finally {
    topupInFlight.delete(key);
  }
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
    const rawMessage = payload.error ?? fnError?.message ?? 'Card checkout could not be started.';
    const setupPending = payload.code === 'not_configured' || /not configured/i.test(rawMessage);
    return {
      url: null,
      request,
      error: setupPending
        ? 'Card top-up is Setup pending — your top-up request is saved as pending for manual payment.'
        : maskPhoneBillingError({ message: rawMessage }, 'Card checkout could not be started. Please try again.'),
      setupPending,
    };
  }
  if (!/^https:\/\//i.test(payload.url)) {
    return { url: null, request, error: 'Card checkout could not be started. Please try again.', setupPending: false };
  }
  return { url: payload.url, request, error: null, setupPending: false };
}
