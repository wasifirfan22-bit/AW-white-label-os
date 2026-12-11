// The platform name is changed here — Wasif can rename it later from this one place.
export const PLATFORM_NAME = 'AW White Label Hub';
export const COMPANY_NAME = 'AW Tech Solutions';
export const PLATFORM_TAGLINE = 'Build • Automate • Grow';
export const REPO_NAME_SUGGESTION = 'aw-white-label-hub';
export const SUPPORT_WHATSAPP = '923368261319';

// Seller fee model: ONE yearly fee in USD, edited by the owner in the
// owner dashboard and read by landing/pricing/checkout. The seed below is
// only a starting value — Wasif changes the real fee from the owner
// dashboard EDIT option. Guard: a stored fee outside the sane USD range
// (e.g. an old PKR value like 69900 or 10000 left in the settings row)
// falls back to the seed, so checkout/landing never show PKR amounts.
export const SEED_YEARLY_FEE_USD = 249;
export const MAX_YEARLY_FEE_USD = 5000;
export function saneUsdFee(v: number | null | undefined): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v > 0 && v <= MAX_YEARLY_FEE_USD ? v : null;
}
export function effectiveYearlyFee(s: { yearlyFeePkr: number; foundingFeePkr: number | null }): number {
  // Field names keep their DB column names (yearly_fee_pkr); values are USD.
  return saneUsdFee(s.foundingFeePkr) ?? saneUsdFee(s.yearlyFeePkr) ?? SEED_YEARLY_FEE_USD;
}

// Worldwide currencies. USD is the default (UK/US + Dubai/UAE + global
// client base); the seller picks their own currency for client billing
// and payment links. Amounts are entered/displayed in the chosen
// currency — no silent FX conversion is applied anywhere.
export interface Currency { code: string; symbol: string; label: string }
export const CURRENCIES: Currency[] = [
  { code: 'USD', symbol: '$', label: 'US Dollar' },
  { code: 'GBP', symbol: '£', label: 'British Pound' },
  { code: 'EUR', symbol: '€', label: 'Euro' },
  { code: 'AED', symbol: 'AED ', label: 'UAE Dirham' },
  { code: 'SAR', symbol: 'SAR ', label: 'Saudi Riyal' },
  { code: 'QAR', symbol: 'QAR ', label: 'Qatari Riyal' },
  { code: 'KWD', symbol: 'KWD ', label: 'Kuwaiti Dinar' },
  { code: 'PKR', symbol: 'Rs. ', label: 'Pakistani Rupee' },
  { code: 'INR', symbol: '₹', label: 'Indian Rupee' },
  { code: 'CAD', symbol: 'CA$', label: 'Canadian Dollar' },
  { code: 'AUD', symbol: 'A$', label: 'Australian Dollar' },
  { code: 'SGD', symbol: 'S$', label: 'Singapore Dollar' },
  { code: 'CHF', symbol: 'CHF ', label: 'Swiss Franc' },
  { code: 'JPY', symbol: '¥', label: 'Japanese Yen' },
  { code: 'ZAR', symbol: 'R', label: 'South African Rand' },
  { code: 'NGN', symbol: '₦', label: 'Nigerian Naira' },
  { code: 'BDT', symbol: '৳', label: 'Bangladeshi Taka' },
  { code: 'LKR', symbol: 'Rs. ', label: 'Sri Lankan Rupee' },
  { code: 'MYR', symbol: 'RM', label: 'Malaysian Ringgit' },
  { code: 'TRY', symbol: '₺', label: 'Turkish Lira' },
];
export const DEFAULT_CURRENCY = 'USD';
export function currencySymbol(code: string | undefined): string {
  return CURRENCIES.find((c) => c.code === code)?.symbol ?? '$';
}
export function formatMoney(amount: number, code: string = DEFAULT_CURRENCY): string {
  const n = Number.isFinite(amount) ? amount : 0;
  const body = n.toLocaleString('en-US', { maximumFractionDigits: Number.isInteger(n) ? 0 : 2 });
  return `${currencySymbol(code)}${body}`;
}
export function formatUsd(amount: number): string { return formatMoney(amount, 'USD'); }

// Seller currency preference (client billing + payment links default).
const CURRENCY_KEY = 'aw_seller_currency';
export function sellerCurrency(): string {
  try {
    const v = window.localStorage.getItem(CURRENCY_KEY);
    return v && CURRENCIES.some((c) => c.code === v) ? v : DEFAULT_CURRENCY;
  } catch { return DEFAULT_CURRENCY; }
}
export function setSellerCurrency(code: string): void {
  try { window.localStorage.setItem(CURRENCY_KEY, code); } catch { /* private mode */ }
}

// Worldwide countries with dial codes. US/UK/UAE first (target markets).
export interface Country { name: string; dial: string; currency: string }
export const COUNTRIES: Country[] = [
  { name: 'United States', dial: '+1', currency: 'USD' },
  { name: 'United Kingdom', dial: '+44', currency: 'GBP' },
  { name: 'United Arab Emirates', dial: '+971', currency: 'AED' },
  { name: 'Canada', dial: '+1', currency: 'CAD' },
  { name: 'Australia', dial: '+61', currency: 'AUD' },
  { name: 'Saudi Arabia', dial: '+966', currency: 'SAR' },
  { name: 'Qatar', dial: '+974', currency: 'QAR' },
  { name: 'Kuwait', dial: '+965', currency: 'KWD' },
  { name: 'Pakistan', dial: '+92', currency: 'PKR' },
  { name: 'India', dial: '+91', currency: 'INR' },
  { name: 'Germany', dial: '+49', currency: 'EUR' },
  { name: 'France', dial: '+33', currency: 'EUR' },
  { name: 'Spain', dial: '+34', currency: 'EUR' },
  { name: 'Italy', dial: '+39', currency: 'EUR' },
  { name: 'Netherlands', dial: '+31', currency: 'EUR' },
  { name: 'Ireland', dial: '+353', currency: 'EUR' },
  { name: 'Switzerland', dial: '+41', currency: 'CHF' },
  { name: 'Singapore', dial: '+65', currency: 'SGD' },
  { name: 'Malaysia', dial: '+60', currency: 'MYR' },
  { name: 'Bangladesh', dial: '+880', currency: 'BDT' },
  { name: 'Sri Lanka', dial: '+94', currency: 'LKR' },
  { name: 'South Africa', dial: '+27', currency: 'ZAR' },
  { name: 'Nigeria', dial: '+234', currency: 'NGN' },
  { name: 'Turkey', dial: '+90', currency: 'TRY' },
  { name: 'Japan', dial: '+81', currency: 'JPY' },
  { name: 'New Zealand', dial: '+64', currency: 'AUD' },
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
export const DEFAULT_TIMEZONE = 'America/New_York';
