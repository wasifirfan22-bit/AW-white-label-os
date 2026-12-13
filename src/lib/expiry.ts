// Seller subscription expiry — pure date logic (Batch 9, Owner A–Z item 1).
// A seller pays a yearly fee; paid_at/expires_at live on the sellers row.
// Expiry is never silent: an expired seller is blocked with a clear message,
// and a seller within 30 days of expiry shows as "expiring soon" to the owner.
//
// Wave 5: status is always DERIVED at read time from the end date — the
// stored row status ('active') is never trusted past its period end, so
// no cron is needed for a subscription/seller to read Expired. Date-only
// values ('YYYY-MM-DD', how subscription period_end and demo seller
// expiresAt are stored) mean the END of that day: a period ending today
// is still live today, not already expired at 00:00 UTC.

export const EXPIRING_SOON_DAYS = 30;

export type ExpiryStatus = 'none' | 'active' | 'expiring-soon' | 'expired';

const DAY_MS = 24 * 60 * 60 * 1000;
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** Same calendar date one year later (365 days keeps it simple and testable). */
export function addYear(date: Date): Date {
  return new Date(date.getTime() + 365 * 24 * 60 * 60 * 1000);
}

/**
 * Parse an expiry value to the instant access ends. Full timestamps are
 * used as-is; a date-only value ends at 23:59:59.999 UTC that day.
 * Returns null for empty/invalid values (including rolled-over dates
 * like 2026-02-30, which Date would silently turn into 2 Mar).
 */
export function parseExpiry(expiresAt: string | null | undefined): Date | null {
  if (!expiresAt) return null;
  const m = DATE_ONLY.exec(expiresAt.trim());
  if (m) {
    const end = new Date(`${expiresAt.trim()}T23:59:59.999Z`);
    if (Number.isNaN(end.getTime())) return null;
    // Reject impossible calendar dates that rolled into the next month.
    if (end.getUTCFullYear() !== Number(m[1]) || end.getUTCMonth() + 1 !== Number(m[2]) || end.getUTCDate() !== Number(m[3])) {
      return null;
    }
    return end;
  }
  const end = new Date(expiresAt);
  return Number.isNaN(end.getTime()) ? null : end;
}

/** Whole days from `now` until expiry. Null when no (valid) expiry is set. Negative when expired. */
export function daysUntilExpiry(expiresAt: string | null | undefined, now: Date = new Date()): number | null {
  const end = parseExpiry(expiresAt);
  if (!end) return null;
  return Math.floor((end.getTime() - now.getTime()) / DAY_MS);
}

export function expiryStatus(expiresAt: string | null | undefined, now: Date = new Date()): ExpiryStatus {
  const end = parseExpiry(expiresAt);
  if (!end) return 'none';
  const diff = end.getTime() - now.getTime();
  if (diff <= 0) return 'expired';
  if (diff <= EXPIRING_SOON_DAYS * DAY_MS) return 'expiring-soon';
  return 'active';
}

export function isSellerExpired(expiresAt: string | null | undefined, now: Date = new Date()): boolean {
  return expiryStatus(expiresAt, now) === 'expired';
}

/** Short human label for the owner dashboard, e.g. "Expires 12 Jan 2027". */
export function expiryLabel(expiresAt: string | null | undefined, now: Date = new Date()): string {
  if (!expiresAt) return 'No expiry set';
  const end = parseExpiry(expiresAt);
  if (!end) return 'Expiry date invalid';
  // Date-only values name a calendar day — format that exact day (UTC),
  // not the local date of the end-of-day instant, which shifts by zone.
  const date = DATE_ONLY.test(expiresAt.trim())
    ? new Date(`${expiresAt.trim()}T12:00:00Z`).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    : end.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
  if (expiryStatus(expiresAt, now) === 'expired') return `Expired ${date}`;
  const days = daysUntilExpiry(expiresAt, now) as number;
  if (days <= 0) return `Expires ${date} (less than a day left)`;
  return `Expires ${date} (${days} ${days === 1 ? 'day' : 'days'} left)`;
}

/**
 * Display status for a seller row: the stored status combined with the
 * derived expiry, so a seller past expires_at never reads "Active".
 * Suspended wins (renewing alone does not restore a suspended seller);
 * the expiry is still shown separately via expiryLabel.
 */
export function sellerDisplayStatus(
  status: string,
  expiresAt: string | null | undefined,
  now: Date = new Date(),
): 'Active' | 'Suspended' | 'Expired' | 'Expiring soon' {
  if (status !== 'active') return 'Suspended';
  const derived = expiryStatus(expiresAt, now);
  if (derived === 'expired') return 'Expired';
  if (derived === 'expiring-soon') return 'Expiring soon';
  return 'Active';
}

/**
 * Display status for a subscriptions row: stored 'active' is re-derived
 * from period_end at read time (past = Expired, within 30 days =
 * Expiring soon). A stored non-active status (e.g. cancelled) is shown
 * as stored. An unparseable period end is named, never shown Active.
 */
export function subscriptionStatusLabel(
  storedStatus: string,
  periodEnd: string | null | undefined,
  now: Date = new Date(),
): string {
  if (storedStatus !== 'active') {
    return storedStatus ? storedStatus.charAt(0).toUpperCase() + storedStatus.slice(1) : 'Unknown';
  }
  if (periodEnd && !parseExpiry(periodEnd)) return 'Expiry date invalid';
  const derived = expiryStatus(periodEnd, now);
  if (derived === 'expired') return 'Expired';
  if (derived === 'expiring-soon') return 'Expiring soon';
  return 'Active';
}

/** True when a subscriptions row still grants access right now. */
export function isSubscriptionLive(
  storedStatus: string,
  periodEnd: string | null | undefined,
  now: Date = new Date(),
): boolean {
  return storedStatus === 'active' && expiryStatus(periodEnd, now) !== 'expired' && (!periodEnd || parseExpiry(periodEnd) !== null);
}
