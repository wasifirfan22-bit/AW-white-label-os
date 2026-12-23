// Settings save guards (gap-hunt 2026-12-21x).
//
// Two seller-flow traps lived in Settings:
// 1. Junk payment details saved happily ("test", "123", a bank name
//    with no account number, the placeholder JazzCash number). The
//    pay page then looked ready while the client had nowhere real
//    to send money. Validate on save, with a clear reason, and do
//    not save junk.
// 2. Saving Settings always wrote whatsappStatus 'pending' whenever
//    a number was present — so an unrelated settings save silently
//    downgraded a CONNECTED WhatsApp number back to pending. The
//    status must never silently downgrade (same number stays
//    connected) and never self-promote (a new/changed number is
//    pending until the provider connection is real — Setup pending).

export interface SettingsDetails {
  payJazzcash?: string | null;
  payEasypaisa?: string | null;
  payBankName?: string | null;
  payAccountTitle?: string | null;
  payAccountNumber?: string | null;
  whatsappNumber?: string | null;
  googleCalendarEmail?: string | null;
}

function clean(value: string | null | undefined): string {
  return (value ?? '').trim();
}

function digitsOf(value: string): string {
  return value.replace(/\D/g, '');
}

/** Pakistani mobile wallet number: 03xxxxxxxxx or +92 3xxxxxxxxx. */
function pkWalletIssue(label: string, value: string): string | null {
  if (!value) return null;
  if (/[a-zA-Z]/.test(value) || !/^\+?[\d\s()-]+$/.test(value)) {
    // Symbols like "0300#9876543" used to save as-is and reach the
    // pay page, where clients could not dial/send to it as shown.
    return `${label} number looks wrong — enter digits only, like 0300 1234567. Settings were not saved.`;
  }
  let digits = digitsOf(value);
  // 0092… is the same international form as +92… — accept both.
  if (digits.startsWith('00')) digits = digits.slice(2);
  const local = digits.startsWith('92') && digits.length === 12
    ? `0${digits.slice(2)}`
    : digits;
  if (!/^03\d{9}$/.test(local)) {
    return `${label} number looks wrong — a Pakistani mobile number like 0300 1234567 is needed. Settings were not saved.`;
  }
  // Placeholder junk: 0300 0000000, 0333 3333333 and friends.
  const tail = local.slice(3);
  if (/^0+$/.test(tail) || /^(\d)\1+$/.test(local.slice(2))) {
    return `${label} number looks like a placeholder — enter the real number your clients should pay. Settings were not saved.`;
  }
  // The example number itself (0300 1234567 is the placeholder in
  // the form and in the messages above) and straight-run sequences
  // are placeholders, not the seller's wallet — same rejection the
  // withdrawal form already applies (sellerWallet, 2026-12-23am);
  // Settings accepting it made payment links look ready while
  // client money was aimed at a number that is not the seller's.
  if (/(?:1234567|7654321)$/.test(local)
    || local.slice(2) === '123456789' || local.slice(2) === '987654321') {
    return `${label} number looks like the example placeholder — enter the real number your clients should pay. Settings were not saved.`;
  }
  return null;
}

function bankAccountIssue(value: string): string | null {
  if (!value) return null;
  if (!/^[A-Za-z0-9\s-]+$/.test(value)) {
    return 'Bank account number / IBAN contains characters that do not belong there — check it and save again. Settings were not saved.';
  }
  const alnum = value.replace(/[^A-Za-z0-9]/g, '');
  const digitCount = digitsOf(value).length;
  // Sort codes are 6 digits, IBANs and account numbers are longer;
  // letters-only junk ("test", "asdf") has nowhere to send money.
  if (alnum.length < 6 || digitCount < 4) {
    return 'Bank account number / IBAN looks too short to be real — enter the full account number or IBAN. Settings were not saved.';
  }
  if (/^0+$/.test(digitsOf(value))) {
    return 'Bank account number looks like a placeholder — enter the real account number or IBAN. Settings were not saved.';
  }
  // Plain-number placeholder junk ("123456", "1111111111",
  // "1234567890") saved happily and made payment links look ready
  // with nowhere real for client money to land.
  const onlyDigits = digitsOf(value);
  if (!/[A-Za-z]/.test(value)
    && (/^(\d)\1+$/.test(onlyDigits)
      || '01234567890123456789'.includes(onlyDigits)
      || '09876543210987654321'.includes(onlyDigits))) {
    return 'Bank account number looks like a placeholder — enter the real account number or IBAN. Settings were not saved.';
  }
  // A PK-prefixed value is meant to be a Pakistani IBAN, which is
  // always 24 characters — a shorter one (even with a passing
  // checksum) is rejected by every bank it is sent to.
  const compactPk = value.replace(/[\s-]/g, '').toUpperCase();
  if (/^PK\d{2}/.test(compactPk) && compactPk.length !== 24) {
    return 'IBAN looks wrong — a Pakistani IBAN is 24 characters, so check for missing or extra characters. Settings were not saved.';
  }
  // IBAN-shaped values must pass the mod-97 checksum: a one-digit
  // typo otherwise saves happily and client money goes to a
  // non-existent account. Plain account numbers / sort codes (not
  // IBAN-shaped) are unaffected.
  const compact = value.replace(/[\s-]/g, '').toUpperCase();
  if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(compact)) {
    const rearranged = compact.slice(4) + compact.slice(0, 4);
    let remainder = 0;
    for (const ch of rearranged) {
      const digits = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
      for (const d of digits) remainder = (remainder * 10 + (d.charCodeAt(0) - 48)) % 97;
    }
    if (remainder !== 1) {
      return 'IBAN looks wrong — it fails the IBAN checksum, so check for a typing mistake. Settings were not saved.';
    }
  }
  return null;
}

function nameIssue(label: string, value: string): string | null {
  if (!value) return null;
  // Bank names / account titles are not always Latin script
  // ("احمد خان" is a real title) — any letter counts.
  if (value.length < 2 || !/\p{L}/u.test(value)) {
    return `${label} looks wrong — enter the real name, or clear the field. Settings were not saved.`;
  }
  return null;
}

function whatsappIssue(value: string): string | null {
  if (!value) return null;
  if (/[a-zA-Z]/.test(value) || !/^\+?[\d\s()-]+$/.test(value)) {
    return 'WhatsApp number looks wrong — enter it with country code, like +92 300 1234567. Settings were not saved.';
  }
  const digits = digitsOf(value);
  if (digits.length < 7 || digits.length > 15 || /^0+$/.test(digits)) {
    return 'WhatsApp number looks wrong — enter it with country code, like +92 300 1234567. Settings were not saved.';
  }
  // Placeholder junk the form itself suggests (+92 300 0000000,
  // +1 555 000 0000, +11111111111) must not save as a real channel.
  if (/^(\d)\1+$/.test(digits) || /0{7,}$/.test(digits)) {
    return 'WhatsApp number looks like a placeholder — enter the real number with country code. Settings were not saved.';
  }
  // The example in the message above (+92 300 1234567) and the
  // reserved fictional NANP range (+1 xxx 555 01xx) are not real
  // channels a client can message.
  if ((digits.startsWith('92') && /(?:1234567|7654321)$/.test(digits))
    || /^1\d{3}55501\d{2}$/.test(digits)) {
    return 'WhatsApp number looks like the example placeholder — enter the real number with country code. Settings were not saved.';
  }
  return null;
}

/**
 * Why these Settings details must not be saved yet, or null when
 * they are safe. Empty fields are fine (hidden on the pay page);
 * half-filled bank details are not — a bank name/title with no
 * account number makes payment links look ready but unpayable.
 */
export function settingsDetailsIssue(details: SettingsDetails): string | null {
  const jazzcash = clean(details.payJazzcash);
  const easypaisa = clean(details.payEasypaisa);
  const bankName = clean(details.payBankName);
  const accountTitle = clean(details.payAccountTitle);
  const accountNumber = clean(details.payAccountNumber);

  return (
    pkWalletIssue('JazzCash', jazzcash)
    ?? pkWalletIssue('Easypaisa', easypaisa)
    ?? nameIssue('Bank name', bankName)
    ?? nameIssue('Account title', accountTitle)
    ?? bankAccountIssue(accountNumber)
    ?? ((bankName || accountTitle) && !accountNumber
      ? 'Add your bank account number / IBAN as well — a bank name alone gives clients nowhere to send money. Settings were not saved.'
      : null)
    ?? whatsappIssue(clean(details.whatsappNumber))
    ?? (clean(details.googleCalendarEmail)
      && !/^[^\s@.]+(\.[^\s@.]+)*@[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)*\.[A-Za-z]{2,}$/.test(clean(details.googleCalendarEmail))
      ? 'Google Calendar email looks wrong — check it and save again. Settings were not saved.'
      : null)
  );
}

/**
 * Brand name as clients will see it. Client-facing surfaces
 * (sellerBrand.normalizeSellerBrand) show at most 80 characters and
 * collapse whitespace/control characters — a longer name saved here
 * would preview in full in the dashboard but reach clients silently
 * cut, so reject it on save instead of truncating behind the seller.
 */
export const BRAND_NAME_MAX = 80;

export function brandNameIssue(name: string): string | null {
  const cleanName = clean(name);
  if (!cleanName) return 'Brand name is required — settings were not saved.';
  // Symbol/zero-width-only names ("!!!") saved fine and reached
  // clients as a blank-looking brand.
  if (!/[\p{L}\p{N}]/u.test(cleanName)) {
    return 'Brand name looks wrong — enter the real brand name clients should see. Settings were not saved.';
  }
  if (cleanName.length > BRAND_NAME_MAX) {
    return `Brand name is too long — keep it to ${BRAND_NAME_MAX} characters or less, or clients would see it cut short. Settings were not saved.`;
  }
  return null;
}

export type WhatsappStatus = 'not_connected' | 'pending' | 'connected';

/**
 * The WhatsApp status a Settings save may write. Never silently
 * downgrades: a connected number that did not change stays
 * connected. Never self-promotes: a new or changed number is
 * 'pending' (live connection is Setup pending), and clearing the
 * number is the only way back to 'not_connected'.
 */
export function nextWhatsappStatus(
  currentStatus: WhatsappStatus | null | undefined,
  currentNumber: string | null | undefined,
  nextNumber: string | null | undefined,
): WhatsappStatus {
  const next = clean(nextNumber);
  if (!next) return 'not_connected';
  // Same number in a different format (+92 300… vs 0300…) is the
  // same connected number, not a change.
  const norm = (v: string) => {
    let d = digitsOf(v);
    if (d.startsWith('00')) d = d.slice(2);
    if (d.startsWith('92') && d.length === 12) d = `0${d.slice(2)}`;
    return d;
  };
  const sameNumber = norm(clean(currentNumber)) === norm(next)
    && norm(next).length > 0;
  if (currentStatus === 'connected' && sameNumber) return 'connected';
  return 'pending';
}

/** True when saving would drop a connected number to pending. */
export function whatsappDowngradedByEdit(
  currentStatus: WhatsappStatus | null | undefined,
  currentNumber: string | null | undefined,
  nextNumber: string | null | undefined,
): boolean {
  return currentStatus === 'connected'
    && nextWhatsappStatus(currentStatus, currentNumber, nextNumber) !== 'connected';
}
