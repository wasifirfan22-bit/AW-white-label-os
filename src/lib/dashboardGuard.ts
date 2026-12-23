// Pure helpers for the seller Agents / Clients / Referrals / Support /
// Notifications surfaces (gap-hunt 2026-12-22an). Kept side-effect
// free so the list-management rules are unit-testable without React.
import { phoneSearchMatches } from './contactsCsv.ts';

/** Trim, collapse inner spaces, lower-case and strip accents so
 *  "  Rose " / "ROSÉ" find the agent the seller typed. */
export function normalizeSearchText(v: string): string {
  return (typeof v === 'string' ? v : '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export interface AgentSearchFields {
  name: string;
  industry: string;
  status: string;
  typeLabel: string;
}

/** Agents-list search: name / industry / client / status / type as
 *  text, plus the client phone as typed digits (0300 / +92 300 …),
 *  matching the phone search the Leads tab already uses. */
export function agentMatchesSearch(
  agent: AgentSearchFields,
  clientName: string,
  clientPhone: string,
  query: string,
): boolean {
  const q = normalizeSearchText(query);
  if (!q) return true;
  if (!agent || typeof agent !== 'object') return false;
  const haystack = [agent.name, agent.industry, agent.status, agent.typeLabel, clientName]
    .map(normalizeSearchText)
    .join(' ');
  if (haystack.includes(q)) return true;
  const digits = q.replace(/\D/g, '');
  return digits.length >= 3 && typeof clientPhone === 'string' && Boolean(clientPhone) && phoneSearchMatches(clientPhone, digits);
}

/** Avatar initials that survive emoji / accented first letters
 *  (String indexing split surrogate pairs into a replacement glyph). */
export function agentInitials(name: string): string {
  const parts = (typeof name === 'string' ? name : '').trim().split(/\s+/).filter(Boolean);
  const initials = parts.slice(0, 2).map((part) => Array.from(part)[0] ?? '').join('');
  return initials.toUpperCase() || '?';
}

/** Strict email shape for client contact / mailto use: no header
 *  smuggling (? & #), no double dots, real domain labels + TLD.
 *  The old regex accepted a@b..com, which can never sign in to a
 *  portal or receive the invite. */
export function strictEmailUsable(v: string): boolean {
  const email = (typeof v === 'string' ? v : '').trim();
  if (!email || /[\s?&#]/.test(email)) return false;
  const at = email.lastIndexOf('@');
  if (at <= 0 || at !== email.indexOf('@')) return false;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const labels = domain.split('.');
  if (labels.length < 2) return false;
  if (labels.some((l) => !/^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?$/.test(l))) return false;
  return /^[A-Za-z]{2,}$/.test(labels[labels.length - 1]);
}

/** Client contact/business phone: 7–15 digits, and not a placeholder
 *  run (+92 300 0000000, +1 555 000 0000, 0000000) that would make
 *  WhatsApp/portal invites silently dead. */
export function contactPhoneValid(v: string): boolean {
  if (typeof v !== 'string' || /[A-Za-z]/.test(v)) return false;
  const digits = v.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  if (/0{7,}$/.test(digits)) return false;
  if (digits === '1234567890' || digits === '0123456789') return false;
  return true;
}

/** Commission total counts paid referrals only — a signed-up
 *  referral's recorded commission is not earned money yet. */
export function referralCommissionTotal(
  referrals: Array<{ status: string; commissionPkr: number }>,
): number {
  if (!Array.isArray(referrals)) return 0;
  return referrals.reduce((n, r) => {
    if (!r || typeof r !== 'object') return n;
    if (typeof r.status !== 'string' || r.status.trim().toLowerCase() !== 'paid') return n;
    const v = Number(r.commissionPkr);
    return n + (Number.isFinite(v) && v > 0 ? v : 0);
  }, 0);
}

/** Newest support thread first, so a fresh client message is never
 *  buried under older threads. Stable for equal/unknown stamps. */
export function sortByLatestMessage<T>(threads: T[], latestAt: (t: T) => number): T[] {
  if (!Array.isArray(threads)) return [];
  return threads
    .map((t, i) => ({ t, i, at: typeof latestAt === 'function' ? latestAt(t) : Number.NaN }))
    .sort((a, b) => {
      // Non-finite stamps (NaN/Infinity from corrupt rows) sink last;
      // Infinity - Infinity used to NaN the comparator and pin them top.
      const av = Number.isFinite(a.at) ? a.at : -Infinity;
      const bv = Number.isFinite(b.at) ? b.at : -Infinity;
      return (bv === av ? 0 : bv - av) || a.i - b.i;
    })
    .map((x) => x.t);
}

/** Is a lead/message newer than the last notifications-panel open?
 *  Future-dated stamps (clock skew / imported rows) are capped at
 *  now, otherwise the badge could never clear. Date-only legacy
 *  stamps count their whole local day, as before. */
export function isNotificationNewer(
  atMs: number,
  seenMs: number,
  isDateOnly: boolean,
  nowMs: number,
): boolean {
  if (!Number.isFinite(atMs) || !Number.isFinite(seenMs)) return false;
  const effective = isDateOnly ? atMs + 24 * 60 * 60 * 1000 - 1 : atMs;
  // A corrupt clock must not hide a genuinely newer item forever.
  const cap = Number.isFinite(nowMs) ? nowMs : effective;
  return Math.min(effective, cap) > seenMs;
}
