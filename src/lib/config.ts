// The platform name is changed here — Wasif can rename it later from this one place.
export const PLATFORM_NAME = 'AW White Label Hub';
export const COMPANY_NAME = 'AW Tech Solutions';
export const PLATFORM_TAGLINE = 'Build • Automate • Grow';
export const REPO_NAME_SUGGESTION = 'aw-white-label-hub';
export const SUPPORT_WHATSAPP = '923368261319';

// Seller fee model: ONE yearly fee, edited by the owner in the owner
// dashboard and read by landing/pricing/checkout. If the settings row is
// missing or carries no usable fee, the seed below is shown — never a
// monthly price and never a stray test amount.
export const SEED_YEARLY_FEE_PKR = 69900;
export function effectiveYearlyFee(s: { yearlyFeePkr: number; foundingFeePkr: number | null }): number {
  const fee = s.foundingFeePkr ?? s.yearlyFeePkr;
  return Number.isFinite(fee) && fee > 0 ? fee : SEED_YEARLY_FEE_PKR;
}
