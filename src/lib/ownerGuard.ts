// Owner-dashboard guards (gap-hunt 2026-12-22o).
//
// Confirmed traps these close:
// 1. A legacy USD-era payment request (amount 1..5000 stored from the
//    old $249 era) showed a "do not verify as PKR" warning but the
//    Verify button still worked — one click activated a seller for a
//    year at a nonsense PKR amount.
// 2. "Send WhatsApp" marked the request notified and claimed
//    "WhatsApp opened" even when the browser blocked the popup, and
//    the stamp was UTC, so a Karachi owner read a time 5 hours off.
// 3. Reactivating an expired announcement claimed "sellers see the
//    banner again" while the expiry kept it hidden.
// 4. Settings accepted sub-cent phone/domain prices ($0.001/month on
//    the public pricing page), fractional affiliate percents, junk
//    support emails the weak regex passed, and unbounded landing
//    copy; Add seller accepted junk emails the same weak regex
//    passed (account nobody can claim) and unbounded names.
// 5. Demo-mode owner actions never set busy, so double-clicks could
//    verify twice / publish duplicate announcements / add duplicate
//    promo codes; the latch makes every owner action single-flight.
// 6. CSV export formula guard missed leading-space cells
//    (" =cmd"), which some sheets trim before evaluating.
// 7. The audit log showed the raw actor UUID as "who did it".

import { isValidPublicEmail } from './publicFlowGuard.ts';

/** Legacy USD-era amount: positive but far below any real PKR fee.
 *  0 is a legitimate 100%-promo request; >5000 is a PKR amount. */
export function isLegacyAmountPkr(amountPkr: number): boolean {
  return Number.isFinite(amountPkr) && amountPkr > 0 && amountPkr <= 5000;
}

export function legacyVerifyIssue(amountPkr: number): string | null {
  // NaN / negative amounts slipped past the legacy range check
  // (both comparisons false) and Verify activated the seller at a
  // nonsense amount shown as "Rs 0". 0 stays legitimate (100% promo).
  if (!Number.isFinite(amountPkr) || amountPkr < 0) {
    return 'This request carries a broken amount, not a PKR fee — verifying it would activate the seller for a year at the wrong amount. Reject it and ask the seller to re-submit at the current PKR fee. Nothing was verified.';
  }
  if (!isLegacyAmountPkr(amountPkr)) return null;
  return 'This request carries a legacy USD-era amount, not a PKR fee — verifying it would activate the seller for a year at the wrong amount. Reject it and ask the seller to re-submit at the current PKR fee. Nothing was verified.';
}

/** Local 'YYYY-MM-DD HH:MM' stamp (owner reads their own clock time). */
export function localStamp(d: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Single-flight latch for owner actions (synchronous, unlike the
 *  busy state which demo mode never sets). */
export function createActionLatch(): { tryAcquire: () => boolean; release: () => void; isBusy: () => boolean } {
  let held = false;
  return {
    tryAcquire() {
      if (held) return false;
      held = true;
      return true;
    },
    release() {
      held = false;
    },
    isBusy() {
      return held;
    },
  };
}

export const FOUNDING_LABEL_MAX = 80;
export const LANDING_HEADLINE_MAX = 120;
export const LANDING_FEATURES_MAX = 2000;
export const LANDING_FAQ_MAX = 4000;
export const SELLER_NAME_MAX = 80;

function hasSubCent(raw: string): boolean {
  const n = Number(raw);
  return Number.isFinite(n) && Math.abs(Math.round(n * 100) - n * 100) > 1e-9;
}

export interface OwnerSettingsExtras {
  phonePrice: string;
  domainPrice: string;
  affiliatePercent: string;
  foundingLabel: string;
  landingHeadline: string;
  landingFeatures: string;
  landingFaq: string;
  supportEmail: string;
}

/** Settings checks ownerExtrasIssue/ownerCheckoutDetailsIssue miss. */
export function ownerSettingsExtrasIssue(d: OwnerSettingsExtras): string | null {
  if (hasSubCent(d.phonePrice)) {
    return 'Phone number price can have at most 2 decimal places (cents) — a sub-cent price shows as $0.001/month on the pricing page. Nothing was saved.';
  }
  if (hasSubCent(d.domainPrice)) {
    return 'Custom domain price can have at most 2 decimal places (cents) — a sub-cent price shows as a fraction of a cent on the pricing page. Nothing was saved.';
  }
  const affiliate = Number(d.affiliatePercent);
  if (d.affiliatePercent.trim() && (!Number.isInteger(affiliate) || affiliate < 0 || affiliate > 100)) {
    return 'Affiliate commission must be a whole percent between 0 and 100. Nothing was saved.';
  }
  if (d.foundingLabel.trim().length > FOUNDING_LABEL_MAX) {
    return `Founding offer label is too long — keep it to ${FOUNDING_LABEL_MAX} characters or less so it fits the pricing page. Nothing was saved.`;
  }
  if (d.landingHeadline.trim().length > LANDING_HEADLINE_MAX) {
    return `Landing headline is too long — keep it to ${LANDING_HEADLINE_MAX} characters or less. Nothing was saved.`;
  }
  if (d.landingFeatures.trim().length > LANDING_FEATURES_MAX) {
    return `Landing features text is too long — keep it to ${LANDING_FEATURES_MAX} characters or less. Nothing was saved.`;
  }
  if (d.landingFaq.trim().length > LANDING_FAQ_MAX) {
    return `Landing FAQ text is too long — keep it to ${LANDING_FAQ_MAX} characters or less. Nothing was saved.`;
  }
  const email = d.supportEmail.trim();
  if (email && !isValidPublicEmail(email)) {
    return 'Support email looks wrong — it is shown to sellers on pricing and checkout, and replies to a junk address go nowhere. Fix it or clear the field. Nothing was saved.';
  }
  return null;
}

/** Add-seller checks sellerInviteIssue misses (strict email, name cap). */
export function sellerInviteExtraIssue(name: string, email: string): string | null {
  if (name.trim().length > SELLER_NAME_MAX) {
    return `Seller name is too long — keep it to ${SELLER_NAME_MAX} characters or less. Nothing was added.`;
  }
  if (!isValidPublicEmail(email)) {
    return 'Seller email looks wrong — the seller claims the account by signing up with exactly this email, so a typo locks them out. Nothing was added.';
  }
  return null;
}

/** Honest message after toggling an announcement, by resulting state. */
export function announcementToggleMessage(state: 'active' | 'inactive' | 'expired'): string {
  if (state === 'active') return 'Announcement reactivated — sellers see the banner again.';
  if (state === 'expired') {
    return 'Announcement reactivated, but its "show until" date has already passed, so sellers still do not see it. Publish a new announcement with a future date instead.';
  }
  return 'Announcement deactivated — the banner no longer shows in seller dashboards.';
}

/** Extra warning for the renew confirm when the seller is suspended. */
export function renewSuspendedWarning(status: string): string {
  return status === 'active'
    ? ''
    : ' Note: this seller is suspended — renewing extends the expiry but does NOT restore access until you also Activate them.';
}

/** Audit actor: real rows carry the owner's auth UUID, not a name. */
export function auditActorLabel(actor: string): string {
  const a = (actor ?? '').trim();
  if (!a || /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(a)) {
    return 'Platform owner';
  }
  return a;
}

/** CSV cell escaping incl. formula-injection guard (leading spaces too). */
export function escapeCsvCell(v: string | number): string {
  const raw = String(v);
  const safe = /^\s*[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${safe.replace(/"/g, '""')}"`;
}
