// The platform name is changed here — Wasif can rename it later from this one place.
export const PLATFORM_NAME = 'AW White Label Hub';
export const COMPANY_NAME = 'AW Tech Solutions';
export const PLATFORM_TAGLINE = 'Build • Automate • Grow';
export const REPO_NAME_SUGGESTION = 'aw-white-label-hub';
export const SUPPORT_WHATSAPP = '923368261319';

// Seller fee model (Wasif, 2026-12-18): AW's OWN yearly seller
// subscription is priced and paid in Pakistani rupees by normal bank
// transfer to AW's IBAN; the seller uploads the payment screenshot and
// the owner verifies before the account is activated. This is scoped to
// the seller subscription only — seller-client billing/payment links and
// phone/domain extras keep their existing USD pricing below.
// Migration guard: settings rows from the USD era may still hold 249 (or
// another USD-sized value <= 5,000). That must NEVER render as Rs 249, so
// only a sane PKR-sized stored value is honoured; otherwise the original
// PKR seed (Rs 69,900) is shown until the owner saves a PKR fee.
export const SEED_YEARLY_FEE_PKR = 69900;
export const MIN_YEARLY_FEE_PKR = 5001;
export const MAX_YEARLY_FEE_PKR = 10000000;
export function sanePkrFee(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && Number.isInteger(v)
    && v >= MIN_YEARLY_FEE_PKR && v <= MAX_YEARLY_FEE_PKR ? v : null;
}
export function effectiveYearlyFee(s: { yearlyFeePkr: number; foundingFeePkr: number | null }): number {
  return sanePkrFee(s.foundingFeePkr) ?? sanePkrFee(s.yearlyFeePkr) ?? SEED_YEARLY_FEE_PKR;
}
/** True when the displayed fee is the seed fallback, not an owner-saved
 *  PKR fee — public pages must label it indicative, never present the
 *  fallback as the owner's set price. */
export function yearlyFeeIsFallback(s: { yearlyFeePkr: number; foundingFeePkr: number | null }): boolean {
  return sanePkrFee(s.foundingFeePkr) === null && sanePkrFee(s.yearlyFeePkr) === null;
}
export function formatPkr(amount: number): string {
  const n = Number.isFinite(amount) ? amount : 0;
  // Sign before the currency ("-Rs 1,234", never "Rs -1,234"), and a
  // value that rounds to zero at display precision is "Rs 0", never
  // "Rs -0" (calculator losses of a few paisa hit exactly that).
  const body = Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: Number.isInteger(n) ? 0 : 2 });
  return `${n < 0 && Number(body.replace(/,/g, '')) > 0 ? '-' : ''}Rs ${body}`;
}

// Optional monthly extras (phone number rent, custom domain). Owner
// settings drive the real price, but a missing / zero / absurd stored
// value must never render as "$0/month" (that reads as free) — fall
// back to the same seeds the settings loader uses ($5 number, $1 domain).
export const SEED_PHONE_PRICE_USD = 5;
export const SEED_DOMAIN_PRICE_USD = 1;
export const MAX_MONTHLY_EXTRA_USD = 500;
export function saneMonthlyUsd(v: number | null | undefined, seed: number): number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_MONTHLY_EXTRA_USD ? v : seed;
}
export function effectivePhonePriceUsd(s: { phonePriceUsd: number }): number {
  return saneMonthlyUsd(s.phonePriceUsd, SEED_PHONE_PRICE_USD);
}
export function effectiveDomainPriceUsd(s: { domainPriceUsd: number }): number {
  return saneMonthlyUsd(s.domainPriceUsd, SEED_DOMAIN_PRICE_USD);
}

// Seller-client billing currency: USD (Wasif, 2026-12-12; Safepay wallet
// correction 2026-12-18). Client billing, manual payment links, pay page,
// phone wallet and the seller earnings wallet are entered/shown in US
// dollars. AW's own seller subscription is the one PKR exception above.
// Safepay links are USD-priced and PKR-charged at the owner-set USD/PKR
// rate snapshot (sellerWallet.ts) — the only FX conversion, owner
// controlled, never a live FX feed.
export interface Currency { code: string; symbol: string; label: string }
export const CURRENCIES: Currency[] = [
  { code: 'USD', symbol: '$', label: 'US Dollar' },
];
export const DEFAULT_CURRENCY = 'USD';
export function currencySymbol(_code?: string): string {
  return '$';
}
export function formatMoney(amount: number, _code: string = DEFAULT_CURRENCY): string {
  const n = Number.isFinite(amount) ? amount : 0;
  // Sign before the symbol ("-$1,234.50", never "$-1,234.5" — the
  // income calculator shows real losses), and a value that rounds to
  // zero at display precision is "$0", never "$-0".
  const body = Math.abs(n).toLocaleString('en-US', { maximumFractionDigits: Number.isInteger(n) ? 0 : 2 });
  return `${n < 0 && Number(body.replace(/,/g, '')) > 0 ? '-' : ''}$${body}`;
}
export function formatUsd(amount: number): string { return formatMoney(amount, 'USD'); }

// Billing currency is locked to USD; any old stored preference is ignored.
export function sellerCurrency(): string {
  return DEFAULT_CURRENCY;
}
export function setSellerCurrency(_code: string): void {
  try { window.localStorage.setItem('aw_seller_currency', DEFAULT_CURRENCY); } catch { /* private mode */ }
}

// Worldwide countries with dial codes. US/UK/UAE first (target markets).
export interface Country { name: string; dial: string; currency: string }
export const COUNTRIES: Country[] = [
  { name: 'United States', dial: '+1', currency: 'USD' },
  { name: 'United Kingdom', dial: '+44', currency: 'USD' },
  { name: 'United Arab Emirates', dial: '+971', currency: 'USD' },
  { name: 'Canada', dial: '+1', currency: 'USD' },
  { name: 'Australia', dial: '+61', currency: 'USD' },
  { name: 'Saudi Arabia', dial: '+966', currency: 'USD' },
  { name: 'Qatar', dial: '+974', currency: 'USD' },
  { name: 'Kuwait', dial: '+965', currency: 'USD' },
  { name: 'Pakistan', dial: '+92', currency: 'USD' },
  { name: 'India', dial: '+91', currency: 'USD' },
  { name: 'Germany', dial: '+49', currency: 'USD' },
  { name: 'France', dial: '+33', currency: 'USD' },
  { name: 'Spain', dial: '+34', currency: 'USD' },
  { name: 'Italy', dial: '+39', currency: 'USD' },
  { name: 'Netherlands', dial: '+31', currency: 'USD' },
  { name: 'Ireland', dial: '+353', currency: 'USD' },
  { name: 'Switzerland', dial: '+41', currency: 'USD' },
  { name: 'Singapore', dial: '+65', currency: 'USD' },
  { name: 'Malaysia', dial: '+60', currency: 'USD' },
  { name: 'Bangladesh', dial: '+880', currency: 'USD' },
  { name: 'Sri Lanka', dial: '+94', currency: 'USD' },
  { name: 'South Africa', dial: '+27', currency: 'USD' },
  { name: 'Nigeria', dial: '+234', currency: 'USD' },
  { name: 'Turkey', dial: '+90', currency: 'USD' },
  { name: 'Japan', dial: '+81', currency: 'USD' },
  { name: 'New Zealand', dial: '+64', currency: 'USD' },
  { name: 'Bahrain', dial: '+973', currency: 'USD' },
  { name: 'Oman', dial: '+968', currency: 'USD' },
  { name: 'Egypt', dial: '+20', currency: 'USD' },
  { name: 'Kenya', dial: '+254', currency: 'USD' },
  { name: 'Other', dial: '+', currency: 'USD' },
];

// Worldwide timezones, target markets first.
export const TIMEZONES = [
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'Europe/London', 'Europe/Dublin', 'Europe/Berlin', 'Europe/Paris',
  'Asia/Dubai', 'Asia/Riyadh', 'Asia/Qatar', 'Asia/Kuwait',
  'Asia/Karachi', 'Asia/Kolkata', 'Asia/Dhaka', 'Asia/Colombo',
  'Asia/Singapore', 'Asia/Kuala_Lumpur', 'Australia/Sydney', 'Pacific/Auckland',
  'Africa/Johannesburg', 'Africa/Lagos', 'Asia/Tokyo', 'UTC',
];
export const DEFAULT_TIMEZONE = 'UTC';

/**
 * Default timezone for a NEW agent: the seller's own browser timezone
 * (a Karachi seller creating an Other business must not silently get
 * America/New_York bookings). Falls back to UTC when the browser does
 * not report a usable IANA name. Existing agents keep their saved zone.
 */
export function defaultTimezone(): string {
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && /^[A-Za-z_]+(?:\/[A-Za-z_+-]+)+$/.test(tz)) return tz;
    if (tz === 'UTC') return 'UTC';
  } catch { /* no Intl timezone — UTC below */ }
  return DEFAULT_TIMEZONE;
}
