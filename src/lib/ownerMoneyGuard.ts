// Owner / phone-billing money guards (gap-hunt 2026-12-22c).
//
// Confirmed traps these close:
// 1. Owner checkout details saved junk ("test" IBAN, placeholder
//    JazzCash, a bank name with no IBAN/title, a broken support
//    email). Checkout then showed that method as ready while the
//    seller had nowhere real to send the yearly fee. The seller
//    Settings side was guarded in 2026-12-21x; the owner side was not.
// 2. A founding fee at/above the standard fee silently became the
//    price every seller pays (effectiveYearlyFee prefers founding),
//    labelled as a discount offer.
// 3. A promo code / announcement with a past expiry saved fine and
//    the success message claimed it worked immediately / every
//    seller sees it, when it was already expired.
// 4. Phone base rates: clearing a field saved $0 (Number('') === 0),
//    a sub-cent rate rounded to $0, and the three direction rows for
//    one country could carry different rents while only the inbound
//    row's rent is ever displayed/charged.
// 5. Seller client pricing: $0 / sub-cent / absurd per-minute prices
//    saved, so the client rate was free or nonsense while the
//    seller wallet is still debited at the base rate.

import { settingsDetailsIssue } from './settingsGuard.ts';

export interface OwnerCheckoutDetails {
  bankName: string;
  accountTitle: string;
  iban: string;
  jazzcash: string;
  easypaisa: string;
  supportEmail: string;
}

/** Why the owner's checkout payment details must not save yet. */
export function ownerCheckoutDetailsIssue(d: OwnerCheckoutDetails): string | null {
  const bankName = d.bankName.trim();
  const accountTitle = d.accountTitle.trim();
  const iban = d.iban.trim();
  const base = settingsDetailsIssue({
    payJazzcash: d.jazzcash,
    payEasypaisa: d.easypaisa,
    payBankName: bankName,
    payAccountTitle: accountTitle,
    payAccountNumber: iban,
  });
  if (base) return base.replace('Settings were not saved', 'Nothing was saved');
  // The owner field is an IBAN (checkout tells sellers to copy the
  // IBAN), but the shared settings check only rejects short junk —
  // "123456" or a one-digit typo saved fine and sellers then sent
  // the yearly fee to an account that does not exist. Require real
  // IBAN shape + mod-97 checksum, which catches typos.
  if (iban && !isValidIban(iban)) {
    return 'IBAN looks wrong — it must be a full IBAN (e.g. PK36 XXXX 0000 0000 0000 0000) and pass the IBAN checksum, so check for a typing mistake. Sellers copy this IBAN to send the yearly fee. Nothing was saved.';
  }
  // Bank transfer is only payable with IBAN + account title together:
  // an IBAN alone gives the seller no title to verify against, and a
  // title/bank alone gives nowhere to send money (settingsDetailsIssue
  // already covers the second half).
  if ((bankName || accountTitle || iban) && !(iban && accountTitle)) {
    return 'Bank transfer needs the IBAN and the account title together — sellers copy both on checkout and verify the title before sending. Add both, or clear all three bank fields. Nothing was saved.';
  }
  const email = d.supportEmail.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return 'Support email looks wrong — it is shown to sellers on pricing and checkout. Fix it or clear the field. Nothing was saved.';
  }
  return null;
}

/** Founding fee must actually be a discount on the standard fee. */
export function foundingFeeIssue(feePkr: number, foundingPkr: number | null): string | null {
  if (foundingPkr === null) return null;
  // NaN comparisons are always false, so a NaN/negative/zero founding
  // fee slipped past the discount check and became the price every
  // seller pays (effectiveYearlyFee prefers founding).
  if (!Number.isFinite(feePkr) || !Number.isFinite(foundingPkr) || foundingPkr <= 0) {
    return 'Founding fee must be a real amount above Rs 0 — otherwise sellers are charged that broken amount while it is labelled a discount offer. Lower it, or clear it for no discount. Nothing was saved.';
  }
  if (foundingPkr >= feePkr) {
    return 'Founding fee must be lower than the standard yearly fee — otherwise sellers are charged the higher founding amount while it is labelled a discount offer. Lower it, or clear it for no discount. Nothing was saved.';
  }
  return null;
}

function isPastDate(isoDate: string, todayIso: string): boolean {
  return isoDate !== '' && isoDate < todayIso;
}

/** A real calendar date in YYYY-MM-DD form. String comparison alone
 *  let "not-a-date" / "2027-13-40" / "2027-02-30" save as a future
 *  expiry that checkout/banner logic could never honour. */
function isRealIsoDate(isoDate: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(isoDate);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.getUTCFullYear() === Number(m[1])
    && d.getUTCMonth() === Number(m[2]) - 1
    && d.getUTCDate() === Number(m[3]);
}

/** Promo code shape + expiry, checked before the success message. */
export function promoIssue(code: string, expiryDate: string, todayIso: string): string | null {
  if (!/^[A-Z0-9][A-Z0-9-]{2,31}$/.test(code)) {
    return 'Promo code must be 3–32 characters: letters, numbers and hyphens only, starting with a letter or number (e.g. AW-LAUNCH10). Sellers type it exactly on checkout, so spaces and symbols would never match.';
  }
  if (expiryDate && !isRealIsoDate(expiryDate)) {
    return 'That expiry date is not a real date — pick a future date or leave expiry blank.';
  }
  if (isPastDate(expiryDate, todayIso)) {
    return 'That expiry date is already past — the code would be expired the moment it is created and checkout would reject it. Pick a future date or leave expiry blank.';
  }
  return null;
}

/** Announcement "show until" must not already be over. */
export function announcementExpiryIssue(expiryDate: string, todayIso: string): string | null {
  if (expiryDate && !isRealIsoDate(expiryDate)) {
    return 'That "show until" date is not a real date — pick a future date or leave it blank for no expiry. Nothing was published.';
  }
  if (isPastDate(expiryDate, todayIso)) {
    return 'That "show until" date is already past — the announcement would never show in seller dashboards. Pick a future date or leave it blank for no expiry. Nothing was published.';
  }
  return null;
}

/** Manual Add seller: a junk email creates an account nobody can claim. */
export function sellerInviteIssue(name: string, email: string): string | null {
  // Seller names are not always Latin script ("احمد خان" is a real
  // name) — any letter counts, same rule as account titles.
  if (name.trim().length < 2 || !/\p{L}/u.test(name)) {
    return 'Enter the seller name (at least 2 characters).';
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    return 'Seller email looks wrong — the seller claims the account by signing up with exactly this email, so a typo locks them out. Nothing was added.';
  }
  return null;
}

export interface PhoneRateDraftLike {
  countryCode: string;
  direction: string;
  perMinute: string;
  rent: string;
}

const MAX_RATE_PER_MINUTE_USD = 10;
const MAX_NUMBER_RENT_USD = 500;

function moneyIssue(label: string, raw: string, max: number): string | null {
  const v = raw.trim();
  if (!v) return `${label} is blank — a blank rate would save as $0 and make calls free while the provider still charges. Enter an amount above $0. Nothing was saved.`;
  // Number() alone accepted '0x10' ($16) and '1e-2' — only a plain
  // decimal amount is a real rate (same rule as manual payments).
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(v)) {
    return `${label} must be a plain amount above $0, like 0.05 or 5. Nothing was saved.`;
  }
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) {
    return `${label} must be above $0 — $0 makes it free for sellers while the provider still charges. Nothing was saved.`;
  }
  if (n > max) return `${label} looks too large (maximum $${max}). Check for a misplaced decimal. Nothing was saved.`;
  if (Math.abs(Math.round(n * 100) - n * 100) > 1e-9) {
    return `${label} can have at most 2 decimal places (cents) — a sub-cent rate rounds to $0 or the wrong cent. Nothing was saved.`;
  }
  return null;
}

/** Owner base-rate rows: no blank/$0/sub-cent/absurd amounts, and one
 *  rent per country (only the inbound row's rent is displayed). */
export function phoneRateDraftsIssue(drafts: PhoneRateDraftLike[]): string | null {
  for (const d of drafts) {
    const where = `${d.countryCode} ${d.direction}`;
    const perMinute = moneyIssue(`${where} price`, d.perMinute, MAX_RATE_PER_MINUTE_USD);
    if (perMinute) return perMinute;
    const rent = moneyIssue(`${where} number rent`, d.rent, MAX_NUMBER_RENT_USD);
    if (rent) return rent;
  }
  const rentByCountry = new Map<string, string>();
  for (const d of drafts) {
    const rent = String(Number(d.rent));
    const seen = rentByCountry.get(d.countryCode);
    if (seen !== undefined && seen !== rent) {
      return `Number rent for ${d.countryCode} differs between its inbound/outbound/SMS rows — only one rent is charged and shown, so set the same rent on all ${d.countryCode} rows. Nothing was saved.`;
    }
    rentByCountry.set(d.countryCode, rent);
  }
  return null;
}

/** Seller client pricing: blank = base rate/markup; an entered price
 *  must be a real cent amount, never $0/sub-cent/absurd. */
export function sellerPhonePricingIssue(
  perMinute: string,
  rent: string,
  markup: string,
): string | null {
  if (perMinute.trim()) {
    const issue = moneyIssue('Client price per minute', perMinute, MAX_RATE_PER_MINUTE_USD);
    if (issue) return issue.replace('Nothing was saved.', 'Leave it blank to use the base rate or markup instead.');
  }
  if (rent.trim()) {
    const issue = moneyIssue('Client number rent', rent, MAX_NUMBER_RENT_USD * 10);
    if (issue) return issue.replace('Nothing was saved.', 'Leave it blank to use the base rate or markup instead.');
  }
  const m = markup.trim();
  if (m) {
    // Plain whole percent only — Number() accepted '0x10' / '1e2'.
    const n = /^\d+$/.test(m) ? Number(m) : NaN;
    if (!Number.isInteger(n) || n < 0 || n > 1000) {
      return 'Markup must be a whole percent between 0 and 1000, or blank.';
    }
  }
  return null;
}

/** Registered IBAN length per country (ISO 13616) for the countries
 *  sellers/owners here actually use; unknown countries keep the
 *  generic shape + checksum check. */
const IBAN_LENGTHS: Record<string, number> = {
  PK: 24, GB: 22, DE: 22, FR: 27, IT: 27, ES: 24, NL: 18, BE: 16,
  CH: 21, AT: 20, IE: 22, AE: 23, SA: 24, QA: 29, KW: 30, BH: 22,
  TR: 26, PL: 28, CZ: 24, SK: 24, HU: 28, LU: 20, PT: 25, GR: 27,
  DK: 18, FI: 18, SE: 24, NO: 15, IS: 26, EE: 20, LV: 21, LT: 20,
  SI: 19, HR: 21, BG: 22, RO: 24, CY: 28, MT: 31, AL: 28, AD: 24,
  LI: 21, MC: 27, SM: 27,
};

/** IBAN shape + ISO 13616 mod-97 checksum (spaces/hyphens ignored,
 *  matching how Settings accepts a written IBAN). */
export function isValidIban(raw: string): boolean {
  const iban = raw.replace(/[\s-]+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(iban)) return false;
  // A checksum-valid but wrong-length IBAN (e.g. a 17-character
  // "PK…" missing characters) is rejected by every bank it is sent
  // to — length is part of validity, not just the checksum.
  const expected = IBAN_LENGTHS[iban.slice(0, 2)];
  if (expected !== undefined && iban.length !== expected) return false;
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let remainder = 0;
  for (const ch of rearranged) {
    const digits = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of digits) remainder = (remainder * 10 + (d.charCodeAt(0) - 48)) % 97;
  }
  return remainder === 1;
}
