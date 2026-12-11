// Seller subscription expiry — pure date logic (Batch 9, Owner A–Z item 1).
// A seller pays a yearly fee; paid_at/expires_at live on the sellers row.
// Expiry is never silent: an expired seller is blocked with a clear message,
// and a seller within 30 days of expiry shows as "expiring soon" to the owner.

export const EXPIRING_SOON_DAYS = 30;

export type ExpiryStatus = 'none' | 'active' | 'expiring-soon' | 'expired';

/** Same calendar date one year later (365 days keeps it simple and testable). */
export function addYear(date: Date): Date {
  return new Date(date.getTime() + 365 * 24 * 60 * 60 * 1000);
}

/** Whole days from `now` until expiry. Null when no expiry is set. Negative when expired. */
export function daysUntilExpiry(expiresAt: string | null | undefined, now: Date = new Date()): number | null {
  if (!expiresAt) return null;
  const end = new Date(expiresAt);
  if (Number.isNaN(end.getTime())) return null;
  return Math.floor((end.getTime() - now.getTime()) / (24 * 60 * 60 * 1000));
}

export function expiryStatus(expiresAt: string | null | undefined, now: Date = new Date()): ExpiryStatus {
  const days = daysUntilExpiry(expiresAt, now);
  if (days === null) return 'none';
  if (days < 0) return 'expired';
  if (days <= EXPIRING_SOON_DAYS) return 'expiring-soon';
  return 'active';
}

export function isSellerExpired(expiresAt: string | null | undefined, now: Date = new Date()): boolean {
  return expiryStatus(expiresAt, now) === 'expired';
}

/** Short human label for the owner dashboard, e.g. "Expires 12 Jan 2027". */
export function expiryLabel(expiresAt: string | null | undefined, now: Date = new Date()): string {
  const status = expiryStatus(expiresAt, now);
  if (status === 'none') return 'No expiry set';
  const d = new Date(expiresAt as string);
  const date = d.toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric' });
  if (status === 'expired') return `Expired ${date}`;
  const days = daysUntilExpiry(expiresAt, now) as number;
  return days === 0 ? `Expires today (${date})` : `Expires ${date} (${days} days left)`;
}
