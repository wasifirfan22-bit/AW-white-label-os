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
  const active = rates.filter((r) => r.active === true && r.direction === direction
    && Number.isFinite(r.perMinuteCents) && r.perMinuteCents >= 0
    && Number.isFinite(r.numberRentCents) && r.numberRentCents >= 0);
  const exact = active
    // A corrupt country code ('' matches every target via
    // startsWith, '44' never matches '+44…') must not shadow the
    // '*' default or silently price a country at the wrong row.
    // A hand-edited ' +44 ' is the same row, though — trim first.
    // `active` must be boolean true: a corrupt string "false" is
    // truthy and used to price calls off a disabled rate row.
    .filter((r) => /^\+\d+$/.test((r.countryCode ?? '').trim())
      && target.startsWith((r.countryCode ?? '').trim()))
    .sort((a, b) => (b.countryCode ?? '').trim().length - (a.countryCode ?? '').trim().length)[0];
  if (exact) return exact;
  return active.find((r) => (r.countryCode ?? '').trim() === '*') ?? null;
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
function saneMarkup(pricing: SellerPhonePricing | null): number | null {
  const m = pricing?.markupPercent;
  // Save/DB cap markup at 1000%; an Infinity/absurd corrupt value
  // priced the client rate at Infinity (displayed as $0.00/min).
  return m != null && Number.isFinite(m) && m > 0 && m <= 1000 ? m : null;
}

/** Money is integer cents: a fractional/negative/NaN base rate
 *  (corrupt row) must never price a call at fractional cents, a
 *  negative charge (a credit), or NaN. */
function saneBaseCents(cents: number): number {
  return Number.isFinite(cents) && cents > 0 ? Math.round(cents) : 0;
}

export function clientRateCents(baseRateCents: number, pricing: SellerPhonePricing | null): number {
  if (pricing?.clientPerMinuteCents != null
    && Number.isFinite(pricing.clientPerMinuteCents) && pricing.clientPerMinuteCents >= 0) {
    return Math.round(pricing.clientPerMinuteCents);
  }
  const base = saneBaseCents(baseRateCents);
  const markup = saneMarkup(pricing);
  if (markup !== null) {
    return Math.round(base * (1 + markup / 100));
  }
  return base;
}

/** Client monthly rent from seller pricing (explicit, then markup). */
export function clientRentCents(baseRentCents: number, pricing: SellerPhonePricing | null): number {
  if (pricing?.clientNumberRentCents != null
    && Number.isFinite(pricing.clientNumberRentCents) && pricing.clientNumberRentCents >= 0) {
    return Math.round(pricing.clientNumberRentCents);
  }
  const base = saneBaseCents(baseRentCents);
  const markup = saneMarkup(pricing);
  if (markup !== null) {
    return Math.round(base * (1 + markup / 100));
  }
  return base;
}

export function computeCallCharge(
  durationSec: number,
  rate: PhoneRate,
  pricing: SellerPhonePricing | null,
): CallCharge {
  const minutesBilled = ceilMinutes(durationSec);
  const rateCents = saneBaseCents(rate.perMinuteCents);
  const clientRate = clientRateCents(rateCents, pricing);
  return {
    minutesBilled,
    costCents: minutesBilled * rateCents,
    clientChargeCents: minutesBilled * clientRate,
    rateCents,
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
    // A negative balance (rent debited past zero) must read as the
    // real figure, not $0.00 — the seller owes the difference first.
    const shown = Number.isFinite(balanceCents) && balanceCents < 0
      ? formatCents(balanceCents)
      : '$0.00';
    return `Wallet balance is ${shown} — phone calls and SMS are paused until you top up. No number can be bought with an empty wallet.`;
  }
  if (state === 'low') {
    return `Wallet balance is low (${formatCents(balanceCents)}). Top up soon so calls are not cut off when it reaches $0.00.`;
  }
  return null;
}

/** Rough minutes the balance covers at a rate (display only). */
export function minutesCovered(balanceCents: number, perMinuteCents: number): number {
  // NaN comparisons are all false, so a NaN balance rendered
  // "Covers about NaN inbound minutes".
  if (!Number.isFinite(balanceCents) || !Number.isFinite(perMinuteCents)
    || perMinuteCents <= 0 || balanceCents <= 0) return 0;
  return Math.floor(balanceCents / perMinuteCents);
}

/** Top-up request status as the seller should read it. Refunded /
 *  disputed requests used to render "Pending verification" — the
 *  opposite of what happened to their money. */
export function topupStatusLabel(status: string): string {
  switch (status) {
    case 'paid': return 'Paid';
    case 'pending': return 'Pending verification';
    case 'cancelled': return 'Cancelled';
    case 'refunded': return 'Refunded';
    case 'disputed': return 'Disputed — under review';
    default: return status ? status.replace(/_/g, ' ') : 'Unknown status';
  }
}

/** Owned-number tag: billing state wins over the raw number status.
 *  A released/inactive-billing number whose status row still says
 *  'active' used to render a lowercase raw "active" tag. */
export function ownedNumberStatusLabel(billingStatus: string, status: string): string {
  if (billingStatus === 'released' || status === 'released') return 'Released';
  if (billingStatus === 'inactive') return 'Inactive';
  if (billingStatus === 'past_due') return 'Past due';
  if (billingStatus === 'setup_pending' || status === 'pending') return 'Setup pending';
  if (billingStatus === 'active' && status === 'active') return 'Active';
  // A missing half ('' billing or '' status) used to fall through
  // to the other field and render "Active" — claiming a working,
  // billing number on half a record. Unknown stays Setup pending.
  if (!billingStatus || !status) return 'Setup pending';
  const raw = billingStatus || status || 'setup_pending';
  return raw.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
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
