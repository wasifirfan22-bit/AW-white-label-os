// Payment-link guards (gap-hunt 2026-12-21).
//
// A seller could create a payment link the client could never pay:
// the Payments warning only checked that SOME payment detail existed,
// not the detail for the selected method (e.g. only JazzCash saved,
// Bank link created -> pay page dead end), "Other" links had no pay
// route at all, and a bank link counted as payable with only a bank
// NAME and no account number. These pure helpers are the single rule
// used by the create form (Dashboard) and the pay page (PayPage), so
// the two can never disagree again.

import { settingsDetailsIssue } from './settingsGuard.ts';

export interface SellerPayDetails {
  payJazzcash?: string | null;
  payEasypaisa?: string | null;
  payBankName?: string | null;
  payAccountTitle?: string | null;
  payAccountNumber?: string | null;
}

export type PayMethodKey =
  | 'safepay' | 'card' | 'paypal' | 'jazzcash' | 'easypaisa' | 'bank' | 'cash' | 'other';

export function payMethodKey(method: string): PayMethodKey {
  const m = method.trim().toLowerCase().replace(/[^a-z]/g, '');
  if (m === 'safepay') return 'safepay';
  if (m === 'card') return 'card';
  if (m === 'paypal') return 'paypal';
  if (m === 'jazzcash') return 'jazzcash';
  if (m === 'easypaisa') return 'easypaisa';
  if (m === 'bank' || m === 'banktransfer') return 'bank';
  if (m === 'cash') return 'cash';
  return 'other';
}

function filled(value: string | null | undefined): boolean {
  return Boolean(value && value.trim());
}

/**
 * Can the client actually pay a link of this method with these details?
 * Bank needs the account NUMBER (a bank name alone gives the client
 * nowhere to send money). Cash needs no details. Safepay/card/PayPal
 * are gateway routes, never "details ready" here.
 */
export function payDetailsReady(method: string, pay: SellerPayDetails | null): boolean {
  // Cash needs no details at all — a cash link with no saved pay
  // details is still payable, matching paymentLinkMethodIssue.
  if (payMethodKey(method) === 'cash') return true;
  if (!pay) return false;
  // A filled field is not enough: details saved before the Settings
  // guard (or copied from the form example) can be junk — the
  // example 0300 1234567, a fictional +1 …555 01xx number, "test",
  // a placeholder account number. Settings/withdrawal reject those
  // (2026-12-23am); a payment link built on them looked ready while
  // client money was aimed nowhere real. Validate ONLY the selected
  // method's detail with the same Settings rule, so unrelated junk
  // in another field never blocks a payable link.
  switch (payMethodKey(method)) {
    case 'bank':
      return filled(pay.payAccountNumber)
        && !settingsDetailsIssue({ payAccountNumber: pay.payAccountNumber });
    case 'jazzcash':
      return filled(pay.payJazzcash)
        && !settingsDetailsIssue({ payJazzcash: pay.payJazzcash });
    case 'easypaisa':
      return filled(pay.payEasypaisa)
        && !settingsDetailsIssue({ payEasypaisa: pay.payEasypaisa });
    default: return false;
  }
}

/**
 * Why this payment link must not be created yet, or null when it is
 * safe to create. The message tells the seller exactly what to add in
 * Settings, before the link reaches a client who cannot pay it.
 */
export function paymentLinkMethodIssue(method: string, pay: SellerPayDetails | null): string | null {
  switch (payMethodKey(method)) {
    case 'safepay':
      return null; // rate/Setup-pending is checked by the Safepay branch.
    case 'bank':
      if (payDetailsReady(method, pay)) return null;
      return filled(pay?.payAccountNumber)
        ? 'The saved bank account number in Settings looks wrong or like a placeholder — fix it in Settings first, or client money would go nowhere real. The link was not created.'
        : 'Add your bank account number in Settings first — a Bank transfer link cannot be paid without it, so the link was not created.';
    case 'jazzcash':
      if (payDetailsReady(method, pay)) return null;
      return filled(pay?.payJazzcash)
        ? 'The saved JazzCash number in Settings looks wrong or like the example placeholder — fix it in Settings first, or client money would go to a number that is not yours. The link was not created.'
        : 'Add your JazzCash number in Settings first — a JazzCash link cannot be paid without it, so the link was not created.';
    case 'easypaisa':
      if (payDetailsReady(method, pay)) return null;
      return filled(pay?.payEasypaisa)
        ? 'The saved Easypaisa number in Settings looks wrong or like the example placeholder — fix it in Settings first, or client money would go to a number that is not yours. The link was not created.'
        : 'Add your Easypaisa number in Settings first — an Easypaisa link cannot be paid without it, so the link was not created.';
    case 'cash':
      return null;
    default:
      return 'Choose Bank transfer, JazzCash, Easypaisa, Cash or Safepay — an "Other" link gives the client no way to pay, so the link was not created.';
  }
}

/** Manual payment record: a real client and a positive amount. */
export function manualPaymentIssue(clientId: string, amountRaw: string): string | null {
  if (!clientId.trim()) return 'Add a client first — a payment record needs a client.';
  // Number() alone accepted '0x10' (16), '1e15' and sub-cent
  // '12.345' — a typo'd record then polluted Paid totals. Only a
  // plain dollars-and-cents amount is a real manual payment.
  const raw = amountRaw.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(raw) || Number(raw) <= 0) {
    return 'Enter an amount above 0 (whole dollars or cents, e.g. 499 or 499.50) — the payment record was not saved.';
  }
  if (Number(raw) > 1000000) {
    return 'That amount looks too large (maximum $1,000,000) — check for a misplaced decimal. The payment record was not saved.';
  }
  return null;
}

/** The amount fields that decide what a payment link is worth in USD. */
export interface PaymentLinkAmount {
  method: string;
  /** Manual links: the USD amount. Safepay links: the whole-rupee PKR
   *  charge (legacy column name) — NEVER a USD amount. */
  amountPkr: number;
  /** Safepay snapshot: USD price in cents, locked at link creation. */
  amountUsdMinor?: number | null;
}

/**
 * USD value of a payment link, for USD payment records, Paid totals,
 * subscription amounts and webhook payloads.
 *
 * Manual links already store their USD amount in `amountPkr`.
 * Safepay links store the PKR charge there, so their USD value comes
 * only from the creation-time snapshot (`amountUsdMinor` / 100).
 * A Safepay link without that snapshot has no honest USD value:
 * return null instead of treating the PKR charge as dollars (which
 * inflated Paid totals roughly 280x). Callers must surface that
 * instead of recording an invented amount — no rate is ever guessed.
 */
/** Same ceiling as a manual payment record: above this a stored
 *  amount is corrupt, not a real client charge. */
const MAX_LINK_USD = 1000000;

function validUsdAmount(n: number): boolean {
  // Cent-exact only: a sub-cent stored amount (10.005) has no honest
  // USD value and silently rounded in totals/labels.
  return Number.isFinite(n) && n > 0 && n <= MAX_LINK_USD
    && Math.abs(Math.round(n * 100) - n * 100) < 1e-6;
}

export function linkUsdAmount(link: PaymentLinkAmount): number | null {
  if (payMethodKey(link.method) === 'safepay') {
    // Minor units are whole cents by definition — a fractional
    // snapshot (4999.5) is corrupt and produced $49.995.
    return typeof link.amountUsdMinor === 'number'
      && Number.isInteger(link.amountUsdMinor) && link.amountUsdMinor > 0
      && validUsdAmount(link.amountUsdMinor / 100)
      ? link.amountUsdMinor / 100
      : null;
  }
  // A corrupt manual amount (NaN / negative / 0 / sub-cent / absurd)
  // has no honest USD value either — returning it poisoned Paid
  // totals. Null, like the Safepay-no-snapshot arm.
  return validUsdAmount(link.amountPkr) ? link.amountPkr : null;
}

/**
 * Headline amount label for a payment link (pay page big amount).
 *
 * Safepay links are priced in USD and charged in PKR: with the USD
 * snapshot the headline is the USD price; WITHOUT it the only honest
 * figure is the PKR charge — never `$` on the PKR amount (a client
 * saw e.g. "$139,720" for a Rs 139,720 card charge). Manual links
 * store their USD amount in `amountPkr`, so `$` is correct there.
 */
export function payLinkAmountLabel(
  link: PaymentLinkAmount & { amountPkrMinor?: number | null },
): string {
  if (payMethodKey(link.method) === 'safepay') {
    if (typeof link.amountUsdMinor === 'number'
      && Number.isInteger(link.amountUsdMinor) && link.amountUsdMinor > 0
      && validUsdAmount(link.amountUsdMinor / 100)) {
      return `$${(link.amountUsdMinor / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    }
    const rupees = typeof link.amountPkrMinor === 'number'
      && Number.isInteger(link.amountPkrMinor) && link.amountPkrMinor > 0
      ? link.amountPkrMinor / 100
      : link.amountPkr;
    if (!Number.isFinite(rupees) || rupees <= 0) {
      return 'Amount to confirm with your seller';
    }
    const body = rupees.toLocaleString('en-US', {
      minimumFractionDigits: Number.isInteger(rupees) ? 0 : 2,
      maximumFractionDigits: 2,
    });
    return `Rs ${body} charged by card (USD price not recorded)`;
  }
  const n = link.amountPkr;
  if (!validUsdAmount(n)) {
    return 'Amount to confirm with your seller';
  }
  // Cents always show both digits ($499.50, never $499.5).
  return `$${n.toLocaleString('en-US', {
    minimumFractionDigits: Number.isInteger(n) ? 0 : 2,
    maximumFractionDigits: Number.isInteger(n) ? 0 : 2,
  })}`;
}
