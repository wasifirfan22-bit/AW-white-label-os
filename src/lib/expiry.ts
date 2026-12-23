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
// Non-padded month/day ('2026-2-3') is still a date-only value: it
// must get end-of-day semantics, not the UTC-midnight instant the
// bare Date parser gives it (access cut at the START of that day).
const DATE_ONLY = /^(\d{4})-(\d{1,2})-(\d{1,2})$/;

function dateOnlyParts(value: unknown): { y: number; m: number; d: number } | null {
  if (typeof value !== 'string') return null;
  const m = DATE_ONLY.exec(value.trim());
  return m ? { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) } : null;
}

/** A corrupt `now` must not NaN-compare its way to "active" forever. */
function validNow(now: Date): Date {
  return now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
}

/** Stored status, normalised: ' Active ' is active, junk is neither. */
function normStatus(status: unknown): string {
  return typeof status === 'string' ? status.trim().toLowerCase() : '';
}

/** Non-blank expiry text (blank means "no expiry set", like null). */
function hasExpiryText(expiresAt: unknown): boolean {
  return typeof expiresAt === 'string' && expiresAt.trim() !== '';
}

/**
 * Same calendar date one year later (UTC, time-of-day kept).
 * A flat +365 days short-changed sellers across a leap day:
 * 1 Mar 2023 + 365d landed on 29 Feb 2024, a day short of the
 * paid year. 29 Feb clamps to 28 Feb in the non-leap year.
 */
export function addYear(date: Date): Date {
  const next = new Date(date.getTime());
  const day = next.getUTCDate();
  next.setUTCDate(1);
  next.setUTCFullYear(next.getUTCFullYear() + 1);
  const lastDay = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  next.setUTCDate(Math.min(day, lastDay));
  return next;
}

/**
 * Parse an expiry value to the instant access ends. Full timestamps are
 * used as-is; a date-only value ends at 23:59:59.999 UTC that day.
 * Returns null for empty/invalid values (including rolled-over dates
 * like 2026-02-30, which Date would silently turn into 2 Mar).
 */
export function parseExpiry(expiresAt: string | null | undefined): Date | null {
  if (typeof expiresAt !== 'string' || !expiresAt.trim()) return null;
  const value = expiresAt.trim();
  const parts = dateOnlyParts(value);
  if (parts) {
    const end = new Date(Date.UTC(parts.y, parts.m - 1, parts.d, 23, 59, 59, 999));
    // Reject impossible calendar dates that rolled into the next month.
    if (end.getUTCFullYear() !== parts.y || end.getUTCMonth() + 1 !== parts.m || end.getUTCDate() !== parts.d) {
      return null;
    }
    return end;
  }
  // Full ISO datetime only (space separator / short offset tolerated,
  // as Postgres emits). Anything else is ambiguous or rolls over in
  // Date parsing — "05/06/2027" (May 6 or 5 June?) and an impossible
  // "2027-02-31T10:00:00Z" (silently 3 March) must not read as a
  // real expiry a seller is then shown Active against.
  const iso = value.match(
    /^(\d{4})-(\d{1,2})-(\d{1,2})[T ](\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}(?::?\d{2})?)?$/i,
  );
  if (!iso) return null;
  const [y, m, d, hh, mm, ss] = iso.slice(1, 7).map((part) => (part === undefined ? 0 : Number(part)));
  const probe = new Date(Date.UTC(y, m - 1, d));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() + 1 !== m || probe.getUTCDate() !== d
    || hh > 23 || mm > 59 || ss > 59) return null;
  const end = new Date(value);
  return Number.isNaN(end.getTime()) ? null : end;
}

/** Whole days from `now` until expiry. Null when no (valid) expiry is set. Negative when expired. */
export function daysUntilExpiry(expiresAt: string | null | undefined, now: Date = new Date()): number | null {
  const end = parseExpiry(expiresAt);
  if (!end) return null;
  return Math.floor((end.getTime() - validNow(now).getTime()) / DAY_MS);
}

export function expiryStatus(expiresAt: string | null | undefined, now: Date = new Date()): ExpiryStatus {
  const end = parseExpiry(expiresAt);
  if (!end) return 'none';
  const diff = end.getTime() - validNow(now).getTime();
  if (diff <= 0) return 'expired';
  if (diff <= EXPIRING_SOON_DAYS * DAY_MS) return 'expiring-soon';
  return 'active';
}

export function isSellerExpired(expiresAt: string | null | undefined, now: Date = new Date()): boolean {
  return expiryStatus(expiresAt, now) === 'expired';
}

/** Short human label for the owner dashboard, e.g. "Expires 12 Jan 2027". */
export function expiryLabel(expiresAt: string | null | undefined, now: Date = new Date()): string {
  if (!hasExpiryText(expiresAt)) {
    return expiresAt == null || (typeof expiresAt === 'string' && !expiresAt.trim())
      ? 'No expiry set' : 'Expiry date invalid';
  }
  const end = parseExpiry(expiresAt);
  if (!end) return 'Expiry date invalid';
  // Date-only values name a calendar day — format that exact day (UTC),
  // not the local date of the end-of-day instant, which shifts by zone.
  const parts = dateOnlyParts(expiresAt);
  const date = parts
    ? new Date(Date.UTC(parts.y, parts.m - 1, parts.d, 12)).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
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
): 'Active' | 'Suspended' | 'Expired' | 'Expiring soon' | 'Expiry date invalid' | 'Unknown' {
  const stored = normStatus(status);
  if (stored === 'suspended') return 'Suspended';
  // Only a stored 'active' may read Active — a corrupt/unknown status
  // used to be labelled Suspended, and an unparseable expiry Active.
  if (stored !== 'active') return 'Unknown';
  if (hasExpiryText(expiresAt) && !parseExpiry(expiresAt)) return 'Expiry date invalid';
  if (expiresAt != null && !hasExpiryText(expiresAt)
    && !(typeof expiresAt === 'string' && !expiresAt.trim())) return 'Expiry date invalid';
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
  const stored = normStatus(storedStatus);
  if (stored !== 'active') {
    // 'ACTIVE' / ' active ' with a past period end used to print
    // verbatim — an expired subscription still claiming Active.
    return stored ? stored.charAt(0).toUpperCase() + stored.slice(1) : 'Unknown';
  }
  if (periodEnd != null && hasExpiryText(periodEnd) && !parseExpiry(periodEnd)) return 'Expiry date invalid';
  if (periodEnd != null && !hasExpiryText(periodEnd)
    && !(typeof periodEnd === 'string' && !periodEnd.trim())) return 'Expiry date invalid';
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
  if (normStatus(storedStatus) !== 'active') return false;
  if (periodEnd == null || (typeof periodEnd === 'string' && !periodEnd.trim())) return true;
  return parseExpiry(periodEnd) !== null && expiryStatus(periodEnd, now) !== 'expired';
}
