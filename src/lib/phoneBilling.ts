// Pure phone-billing helpers (DELTA #19): wallet, per-minute call
// charges, number rent, seller markup. No imports, no I/O — unit-tested
// directly. All money is USD cents (dollar-only platform); the database
// is the source of truth for balances — nothing here invents a balance,
// a purchased number, or a transaction.

export type PhoneDirection = 'inbound' | 'outbound' | 'sms';

export interface PhoneRate {
  id?: string;
  /** Dial code this rate applies to, e.g. '+44'. '*' = default rate. */
  countryCode: string;
  direction: PhoneDirection;
  /** Cents charged per billed minute (per SMS for direction 'sms'). */
  perMinuteCents: number;
  /** Monthly rent in cents for a number in this country. */
  numberRentCents: number;
  active: boolean;
}

export interface SellerPhonePricing {
  clientPerMinuteCents: number | null;
  clientNumberRentCents: number | null;
  markupPercent: number | null;
}

export interface WalletTransaction {
  id: string;
  kind: 'topup' | 'number_rent' | 'call_charge' | 'sms_charge' | 'refund' | 'adjustment';
  amountCents: number; // signed: credit positive, debit negative
  balanceAfterCents: number;
  refType: string | null;
  refId: string | null;
  createdAt: string;
}

/** Fixed top-up denominations (USD cents). The server re-validates
 *  against this same list — a caller-supplied amount is never trusted. */
export const TOPUP_DENOMINATIONS_CENTS = [1000, 2500, 5000, 10000] as const;

export function isTopupDenomination(cents: number): boolean {
  return (TOPUP_DENOMINATIONS_CENTS as readonly number[]).includes(cents);
}

/** Whole billed minutes for a call: any started minute counts in full.
 *  A 0-second (unanswered) call bills 0 minutes. */
export function ceilMinutes(durationSec: number): number {
  if (!Number.isFinite(durationSec) || durationSec <= 0) return 0;
  return Math.ceil(durationSec / 60);
}

/** Format USD cents as dollars: 0 -> "$0.00", 123456 -> "$1,234.56",
 *  -250 -> "-$2.50". */
export function formatCents(cents: number): string {
  const n = Number.isFinite(cents) ? Math.round(cents) : 0;
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const dollars = Math.floor(abs / 100).toLocaleString('en-US');
  const rest = String(abs % 100).padStart(2, '0');
  return `${sign}$${dollars}.${rest}`;
}

/** Per-minute display: 5 -> "$0.05/min". */
export function formatRatePerMinute(cents: number): string {
  return `${formatCents(cents)}/min`;
}

/**
 * Rate lookup with fallback: exact dial-code match first (longest dial
 * code wins, so +1 numbers can still have a more specific rate), then
 * the '*' default row for the direction. Inactive rows never match.
 * Returns null when no rate is configured — callers must show
 * "Setup pending", never a made-up price.
 */
export function lookupRate(
  rates: PhoneRate[],
  dialCodeOrNumber: string,
  direction: PhoneDirection,
): PhoneRate | null {
  const target = (dialCodeOrNumber ?? '').trim();
  const active = rates.filter((r) => r.active && r.direction === direction);
  const exact = active
    .filter((r) => r.countryCode !== '*' && target.startsWith(r.countryCode))
    .sort((a, b) => b.countryCode.length - a.countryCode.length)[0];
  if (exact) return exact;
  return active.find((r) => r.countryCode === '*') ?? null;
}

export interface CallCharge {
  minutesBilled: number;
  /** What the seller's wallet is debited (owner base rate). */
  costCents: number;
  /** What the seller charges their client (their pricing / markup). */
  clientChargeCents: number;
  rateCents: number;
  clientRateCents: number;
}

/** Client per-minute rate from seller pricing: explicit client rate
 *  wins, then markup percent over the base rate, then the base rate. */
export function clientRateCents(baseRateCents: number, pricing: SellerPhonePricing | null): number {
  if (pricing?.clientPerMinuteCents != null && pricing.clientPerMinuteCents >= 0) {
    return Math.round(pricing.clientPerMinuteCents);
  }
  if (pricing?.markupPercent != null && pricing.markupPercent > 0) {
    return Math.round(baseRateCents * (1 + pricing.markupPercent / 100));
  }
  return baseRateCents;
}

/** Client monthly rent from seller pricing (explicit, then markup). */
export function clientRentCents(baseRentCents: number, pricing: SellerPhonePricing | null): number {
  if (pricing?.clientNumberRentCents != null && pricing.clientNumberRentCents >= 0) {
    return Math.round(pricing.clientNumberRentCents);
  }
  if (pricing?.markupPercent != null && pricing.markupPercent > 0) {
    return Math.round(baseRentCents * (1 + pricing.markupPercent / 100));
  }
  return baseRentCents;
}

export function computeCallCharge(
  durationSec: number,
  rate: PhoneRate,
  pricing: SellerPhonePricing | null,
): CallCharge {
  const minutesBilled = ceilMinutes(durationSec);
  const clientRate = clientRateCents(rate.perMinuteCents, pricing);
  return {
    minutesBilled,
    costCents: minutesBilled * rate.perMinuteCents,
    clientChargeCents: minutesBilled * clientRate,
    rateCents: rate.perMinuteCents,
    clientRateCents: clientRate,
  };
}

/** Low-balance thresholds: empty blocks calls; low warns the seller. */
export const LOW_BALANCE_CENTS = 500; // $5.00

export type BalanceState = 'empty' | 'low' | 'ok';

export function balanceState(balanceCents: number): BalanceState {
  if (!Number.isFinite(balanceCents) || balanceCents <= 0) return 'empty';
  if (balanceCents < LOW_BALANCE_CENTS) return 'low';
  return 'ok';
}

export function balanceWarning(balanceCents: number): string | null {
  const state = balanceState(balanceCents);
  if (state === 'empty') {
    return 'Wallet balance is $0.00 — phone calls and SMS are paused until you top up. No number can be bought with an empty wallet.';
  }
  if (state === 'low') {
    return `Wallet balance is low (${formatCents(balanceCents)}). Top up soon so calls are not cut off when it reaches $0.00.`;
  }
  return null;
}

/** Rough minutes the balance covers at a rate (display only). */
export function minutesCovered(balanceCents: number, perMinuteCents: number): number {
  if (perMinuteCents <= 0 || balanceCents <= 0) return 0;
  return Math.floor(balanceCents / perMinuteCents);
}

export function walletKindLabel(kind: WalletTransaction['kind']): string {
  switch (kind) {
    case 'topup': return 'Wallet top-up';
    case 'number_rent': return 'Number rent';
    case 'call_charge': return 'Call usage';
    case 'sms_charge': return 'SMS usage';
    case 'refund': return 'Refund';
    case 'adjustment': return 'Adjustment';
    default: return 'Wallet entry';
  }
}

/** Demo-mode display rates, mirroring the DELTA #19 seed defaults.
 *  Display only: demo never buys a number or moves money. The owner
 *  edits the real rates in Owner Dashboard → Settings. */
export const DEMO_PHONE_RATES: PhoneRate[] = [
  { countryCode: '*', direction: 'inbound', perMinuteCents: 3, numberRentCents: 500, active: true },
  { countryCode: '*', direction: 'outbound', perMinuteCents: 5, numberRentCents: 500, active: true },
  { countryCode: '*', direction: 'sms', perMinuteCents: 2, numberRentCents: 500, active: true },
];
