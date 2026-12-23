// Public conversion-flow guards (gap-hunt 2026-12-22m): pure checks
// shared only by the public pages (Checkout, ClientSignup,
// SellerLanding, PayPage, Pricing, Marketing, Landing) so junk data
// is stopped with a clear message instead of silently saving an
// account the seller/client can never claim, and copy never promises
// a payment method that is not actually shown.

/**
 * Public-form email check. The old /^[^\s@]+@[^\s@]+\.[^\s@]+$/
 * accepted a@b.. , a@..b, .a@c.com and a@c.c0m — checkout then stored
 * an address the account could never be claimed with. This rejects
 * empty/leading/trailing-dot local parts, hyphen-edged domain labels
 * and non-letter or one-letter TLDs, while keeping normal addresses
 * (plus-tags, subdomains, country TLDs) valid.
 */
export function isValidPublicEmail(email: string): boolean {
  const clean = email.trim();
  if (!clean || clean.length > 254) return false;
  const at = clean.lastIndexOf('@');
  if (at <= 0 || at !== clean.indexOf('@')) return false;
  const local = clean.slice(0, at);
  const domain = clean.slice(at + 1);
  if (local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  if (!/^[A-Za-z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local)) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  for (const label of labels) {
    // A DNS label is at most 63 chars: a longer one can never receive
    // mail, so the account could never be claimed with it.
    if (label.length > 63 || !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(label)) return false;
  }
  const tld = labels[labels.length - 1] ?? '';
  return /^[A-Za-z]{2,}$/.test(tld);
}

export interface ReceiptFileLike {
  name: string;
  type: string;
  size: number;
}

const RECEIPT_IMAGE_TYPES = new Set([
  'image/png', 'image/jpeg', 'image/webp', 'image/gif',
  'image/heic', 'image/heif', 'image/avif', 'image/bmp',
]);

/**
 * Checkout receipt check. SVG is rejected (a script-bearing image is
 * not a payment screenshot and must never reach the owner's receipt
 * viewer), and a mismatched MIME type can no longer sneak through on
 * the file extension alone — the extension is only trusted when the
 * browser reports no type at all (some Android pickers do that).
 */
export function receiptFileIssue(file: ReceiptFileLike): string | null {
  const type = (file.type || '').trim().toLowerCase();
  const extOk = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp|pdf)$/i.test(file.name);
  const typeOk = RECEIPT_IMAGE_TYPES.has(type) || type === 'application/pdf';
  if (type === 'image/svg+xml' || /\.svg$/i.test(file.name) || !(type ? typeOk : extOk)) {
    return 'Please upload an image or PDF receipt.';
  }
  if (file.size === 0) {
    return 'That receipt file is empty. Please upload the payment screenshot image or PDF.';
  }
  if (file.size > 10 * 1024 * 1024) {
    return 'Receipt file is too large. Please upload a file under 10 MB.';
  }
  return null;
}

/** Country codes whose national numbers carry a trunk 0 that must
 *  drop after the country code (+92 0300… is not dialable; +92 300…
 *  is). Italy (39) keeps its 0 and Spain/Singapore/Qatar/Kuwait/
 *  Bahrain/Oman have no trunk 0, so they are deliberately absent.
 *  Mirrors waDigits in clientShare.ts. */
const TRUNK_ZERO_CODES = '880|971|966|353|254|234|94|92|91|90|81|64|61|60|49|44|41|33|31|27|20';
export function dropTrunkZero(digits: string): string {
  const m = digits.match(new RegExp(`^(${TRUNK_ZERO_CODES})0(\\d{6,12})$`));
  return m ? `${m[1]}${m[2]}` : digits;
}

/** Normalise a client-signup phone to +<dial><number>. */
export function normalizeSignupPhone(phone: string, dial: string): string {
  const raw = phone.trim();
  if (!raw) return '';
  // "+92 0300…" / "0092 0300…" used to store the undialable
  // +920300… as the client's contact number (waDigits fixed the
  // WhatsApp link, but the stored number itself stayed wrong).
  if (raw.startsWith('+')) return `+${dropTrunkZero(raw.replace(/\D/g, ''))}`;
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
  const dialDigits = dial.replace(/\D/g, '');
  if (digits.startsWith(dialDigits) && digits.length > dialDigits.length + 6) {
    return `+${dropTrunkZero(digits)}`;
  }
  return `+${dialDigits}${digits}`;
}

/**
 * Client-signup phone check. The old rule accepted +9212345 (a
 * 5-digit "number" with the Pakistan dial code glued on) and, for
 * the "Other" country (dial "+"), silently turned a local number
 * into a wrong-country international one. Now: at least 9 digits
 * total, no all-same-digit placeholder run, and "Other" requires
 * the full +<dial code> form the placeholder promises.
 */
export function isValidSignupPhone(phone: string, dial: string): boolean {
  if (/[A-Za-z]/.test(phone)) return false;
  if (!dial.replace(/\D/g, '') && !phone.trim().startsWith('+')) return false;
  const normalized = normalizeSignupPhone(phone, dial);
  if (!/^\+[1-9]\d{8,14}$/.test(normalized)) return false;
  // NANP (+1 US/Canada/Caribbean) is exactly 11 digits and the area
  // code never starts with 0/1: +1 0555… / +1 1555… / a 9-digit
  // subscriber used to register as an unreachable contact number.
  if (normalized.startsWith('+1') && !/^\+1[2-9]\d{9}$/.test(normalized)) return false;
  const digits = normalized.slice(1);
  if (/^(\d)\1+$/.test(digits)) return false;
  // The placeholder the form itself suggests (555 000 0000) must not
  // register as a real contact number — same rule as Settings WhatsApp.
  if (/0{7,}$/.test(digits)) return false;
  // Placeholder run in the subscriber part (9999999999 typed locally
  // hides behind the dial code in the full number).
  const local = phone.replace(/\D/g, '').replace(/^0+/, '');
  if (local.length >= 7 && /^(\d)\1+$/.test(local)) return false;
  // Full sequential runs (123456789 / 987654321) are placeholder typing,
  // same rule checkoutPhoneValid applies to 1234567890.
  if (local.length >= 7 && ('1234567890'.includes(local) || '0987654321'.includes(local))) return false;
  return true;
}

/** Pay-page reference: required for manual methods, never a paste-bomb. */
export function payReferenceIssue(reference: string, required: boolean): string | null {
  const clean = reference.trim();
  if (required && !clean) {
    return 'Enter the payment reference from your bank / JazzCash / Easypaisa receipt, then tap “I Have Paid”.';
  }
  if (clean.length > 120) {
    return 'That payment reference is too long — enter just the reference code from your receipt (120 characters or fewer), then tap “I Have Paid”.';
  }
  return null;
}

export interface CopyDeps {
  clipboard?: { writeText: (text: string) => Promise<void> } | null;
  doc?: {
    createElement: (tag: string) => {
      value: string;
      select: () => void;
    };
    body: { appendChild: (el: unknown) => void; removeChild: (el: unknown) => void };
    execCommand: (command: string) => boolean;
  } | null;
}

/**
 * Copy with the textarea fallback: navigator.clipboard is missing on
 * non-secure origins and in some in-app browsers, where the pay-page
 * and seller-landing copy buttons used to fail even though the
 * fallback would have worked. Returns false only when both routes
 * fail, so callers can say so honestly instead of staying silent.
 */
export async function copyTextWithFallback(text: string, deps: CopyDeps = {}): Promise<boolean> {
  const clipboard = deps.clipboard !== undefined
    ? deps.clipboard
    : (typeof navigator !== 'undefined' ? navigator.clipboard : null);
  if (clipboard?.writeText) {
    try {
      await clipboard.writeText(text);
      return true;
    } catch { /* fall through to the textarea route */ }
  }
  const doc = deps.doc !== undefined
    ? deps.doc
    : (typeof document !== 'undefined' ? document as unknown as NonNullable<CopyDeps['doc']> : null);
  if (!doc) return false;
  let ta: ReturnType<NonNullable<CopyDeps['doc']>['createElement']> | null = null;
  try {
    ta = doc.createElement('textarea');
    ta.value = text;
    doc.body.appendChild(ta);
    ta.select();
    return doc.execCommand('copy');
  } catch {
    return false;
  } finally {
    // execCommand/select can throw (denied permission): the helper
    // textarea must not stay behind in the page either way.
    if (ta) {
      try { doc.body.removeChild(ta); } catch { /* already gone */ }
    }
  }
}

/**
 * Checkout Step 1 payment note must name a method that is actually
 * available: with only JazzCash/Easypaisa set up, sellers were told
 * to "Copy the IBAN" — an IBAN that never appears at Step 2.
 */
export function checkoutMethodsNote(methods: string[]): string {
  if (methods.includes('bank')) {
    return 'Copy the IBAN at Step 2, transfer the PKR amount, then upload your payment screenshot.';
  }
  if (methods.includes('jazzcash') || methods.includes('easypaisa')) {
    return 'Copy the JazzCash / Easypaisa number at Step 2, send the PKR amount, then upload your payment screenshot.';
  }
  return 'Payment details are confirmed at Step 2 before you pay.';
}

/**
 * Checkout success copy must match how the seller actually paid:
 * JazzCash/Easypaisa payers (and 100%-promo Rs 0 checkouts, who paid
 * nothing) were told the owner would check their "bank transfer".
 */
export function checkoutSuccessCopy(method: string, totalZero: boolean): string {
  if (totalZero) {
    return 'Your seller account is not active yet. The owner will verify your promo checkout; only after verification is your account activated. Then sign up or sign in with the same email to claim it.';
  }
  const rail = method === 'jazzcash' ? 'JazzCash payment'
    : method === 'easypaisa' ? 'Easypaisa payment'
    : 'bank transfer';
  return `Your seller account is not active yet. The owner will check your payment screenshot and ${rail}; only after verification is your account activated. Then sign up or sign in with the same email to claim it.`;
}

/**
 * A founding offer only reads as an offer when it is actually below
 * the regular fee (or the regular fee is not set, so the founding
 * fee is simply the fee). A founding fee at/above the regular fee
 * must not be dressed up as a discount next to a lower "regular".
 */
export function foundingOfferVisible(
  foundingFee: number | null,
  regularFee: number | null,
): boolean {
  if (foundingFee === null) return false;
  return regularFee === null || foundingFee < regularFee;
}

/**
 * Income-calculator field parsing: the raw text the seller typed
 * (so "99." and "" survive while typing) becomes a clamped number
 * only for the maths. Junk/blank counts as 0, never NaN.
 */
export function calculatorNumber(raw: string, max: number, integer = false): number {
  const n = Number(raw);
  const sane = Number.isFinite(n) ? n : 0;
  const clamped = Math.min(max, Math.max(0, sane));
  return integer ? Math.floor(clamped) : clamped;
}

/**
 * Checkout full-name check. The old rule accepted any non-empty text,
 * so "1", "123" or a 500-character paste became the seller name on
 * the payment request and the account the owner verifies. Same shape
 * as the owner Add-seller rule: at least 2 characters, a real letter,
 * and a sane length.
 */
export function checkoutNameIssue(name: string): string | null {
  const clean = name.trim();
  // Any script's letters count: a seller typing their name in Urdu
  // (or Chinese, accented Latin…) is a real name, not junk.
  if (clean.length < 2 || !/\p{L}/u.test(clean)) {
    return 'Please enter your full name (at least 2 characters).';
  }
  if (clean.length > 80) {
    return 'That name is too long — please enter your full name in 80 characters or less.';
  }
  return null;
}

/**
 * Promo percent sanity. Owner-created codes are 1–100, but a stale or
 * hand-edited row could carry 150 or -10: checkout then showed a
 * negative total (submitted as "Rs 0 with promo") or quietly raised
 * the fee. Anything outside 1–100 is not a discount we can honour.
 */
export function sanePromoPercent(percentOff: number | null): number | null {
  if (percentOff === null || !Number.isFinite(percentOff)) return null;
  if (percentOff < 1 || percentOff > 100) return null;
  return percentOff;
}
