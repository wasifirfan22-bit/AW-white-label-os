// Owner announcement to all sellers (Wave 7, Owner A-Z item 9).
// The platform owner composes ONE in-app announcement; every seller sees
// it as a banner at the top of their dashboard. In-app only — nothing
// here sends email or WhatsApp (Phase 2 provider work).
//
// Real mode: rows live in public.announcements (DELTA 18). Admins write
// and read everything; signed-in sellers can only read active, unexpired
// rows (RLS). Until DELTA 18 runs, every call returns a clear
// not-deployed error — never a fake success.
// Demo mode (no Supabase configured): a localStorage store, so an owner
// demo compose shows up as a seller demo banner in the SAME browser.
// That is demo behaviour only; it reaches nobody else.
//
// Composing and (de)activating are audit-logged through the same
// log_owner_action RPC as every other owner action (actions
// 'announcement_create' / 'announcement_change', added to the audit CHECK
// by DELTA 18; demo mode appends to the local audit store).

// .ts extensions so node tests can import this module directly.
import { supabase } from './supabase.ts';
import { appendDemoAudit, type AuditEntry } from './audit.ts';

export const ANNOUNCEMENT_TITLE_MAX = 120;
export const ANNOUNCEMENT_BODY_MAX = 2000;

export interface Announcement {
  id: string;
  title: string;
  body: string;
  active: boolean;
  createdAt: string; // ISO timestamp
  expiresAt: string | null; // ISO timestamp
  createdBy: string | null;
}

export interface AnnouncementInput {
  title: string;
  body: string;
  /** Optional expiry: 'YYYY-MM-DD' (that whole day) or a full ISO datetime. */
  expiresAt?: string | null;
}

export type AnnouncementState = 'active' | 'inactive' | 'expired';

// ---------- Pure validation / normalisation ----------

/**
 * Parse an expiry value. A bare date means "visible through the end of
 * that day" (local time). Returns ISO string, null for no expiry, or
 * undefined when the value cannot be parsed.
 */
export function parseAnnouncementExpiry(raw: string | null | undefined): string | null | undefined {
  if (raw != null && typeof raw !== 'string') return undefined;
  const v = (raw ?? '').trim();
  if (!v) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) {
    const d = new Date(`${v}T23:59:59`);
    // Reject impossible dates (2026-02-31 rolls over in Date parsing).
    if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) < v) return undefined;
    const [y, m, day] = v.split('-').map(Number);
    if (d.getFullYear() !== y || d.getMonth() + 1 !== m || d.getDate() !== day) return undefined;
    return d.toISOString();
  }
  // Full ISO datetime only. Anything else ("05/06/2027" — May 6 or
  // 5 June?) is ambiguous, and an impossible ISO datetime
  // ("2026-02-31T10:00:00Z") silently rolls over to 3 March in
  // Date parsing — both must reject instead of expiring on a day
  // the owner never picked.
  const iso = v.match(
    /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/i,
  );
  if (!iso) return undefined;
  const [, y, m, day, hh, mm, ss] = iso.map((part, i) => (i === 0 ? part : Number(part))) as
    [string, number, number, number, number, number, number];
  const probe = new Date(Date.UTC(y, m - 1, day));
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() + 1 !== m || probe.getUTCDate() !== day) {
    return undefined;
  }
  if (hh > 23 || mm > 59 || (ss !== undefined && !Number.isNaN(ss) && ss > 59)) return undefined;
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function validateAnnouncement(
  input: AnnouncementInput,
  now: Date = new Date(),
): { ok: true; value: { title: string; body: string; expiresAt: string | null } }
  | { ok: false; error: string } {
  const title = typeof input?.title === 'string' ? input.title.trim() : '';
  const body = typeof input?.body === 'string' ? input.body.trim() : '';
  if (!title) return { ok: false, error: 'Please enter a title for the announcement.' };
  if (title.length > ANNOUNCEMENT_TITLE_MAX) {
    return { ok: false, error: `Title is too long — keep it to ${ANNOUNCEMENT_TITLE_MAX} characters or less.` };
  }
  if (!body) return { ok: false, error: 'Please enter the announcement message.' };
  if (body.length > ANNOUNCEMENT_BODY_MAX) {
    return { ok: false, error: `Message is too long — keep it to ${ANNOUNCEMENT_BODY_MAX} characters or less.` };
  }
  const expiresAt = parseAnnouncementExpiry(input?.expiresAt);
  if (expiresAt === undefined) {
    return { ok: false, error: 'The expiry date could not be read — pick a date or leave it blank for no expiry.' };
  }
  // A corrupt `now` NaN-compared past every expiry, accepting an
  // already-expired announcement as valid.
  const at = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  if (expiresAt !== null && new Date(expiresAt).getTime() <= at.getTime()) {
    return { ok: false, error: 'The expiry date is already in the past — pick a future date or leave it blank.' };
  }
  return { ok: true, value: { title, body, expiresAt } };
}

// ---------- Pure visibility logic ----------

export function announcementState(a: Announcement, now: Date = new Date()): AnnouncementState {
  // Strict true: a corrupt truthy active ("false" string) must not
  // banner. A corrupt expiry fails closed (expired) instead of
  // NaN-comparing its way to live forever.
  if (!a || a.active !== true) return 'inactive';
  if (a.expiresAt != null && a.expiresAt !== '') {
    // Non-string expiry is corrupt data, not an epoch to trust; a
    // corrupt `now` must not NaN-compare an expired row back to live.
    const expiresMs = typeof a.expiresAt === 'string'
      ? new Date(a.expiresAt).getTime() : Number.NaN;
    const at = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
    if (Number.isNaN(expiresMs) || expiresMs <= at.getTime()) return 'expired';
  }
  return 'active';
}

export function isAnnouncementLive(a: Announcement, now: Date = new Date()): boolean {
  return announcementState(a, now) === 'active';
}

/** What a seller banner shows: live rows the seller has not dismissed. */
export function visibleAnnouncements(
  list: Announcement[],
  dismissedIds: Iterable<string>,
  now: Date = new Date(),
): Announcement[] {
  const dismissed = new Set(
    dismissedIds && typeof dismissedIds !== 'string'
      && typeof (dismissedIds as Iterable<string>)[Symbol.iterator] === 'function'
      ? [...dismissedIds].filter((x) => typeof x === 'string')
      : [],
  );
  // One banner per announcement, newest first. Dedupe AFTER the live
  // check: an inactive duplicate arriving first used to shadow the
  // live row with the same id, hiding a real announcement. A row
  // with no id/title/body is corrupt — it bannered blank.
  const seen = new Set<string>();
  return (Array.isArray(list) ? list : [])
    .filter((a) => a && typeof a.id === 'string' && a.id.trim()
      && typeof a.title === 'string' && a.title.trim()
      && typeof a.body === 'string' && a.body.trim()
      && isAnnouncementLive(a, now) && !dismissed.has(a.id)
      && !seen.has(a.id) && (seen.add(a.id), true))
    .sort((x, y) => {
      const xMs = Date.parse(x.createdAt);
      const yMs = Date.parse(y.createdAt);
      return (Number.isNaN(yMs) ? 0 : yMs) - (Number.isNaN(xMs) ? 0 : xMs);
    });
}

// ---------- Demo store (localStorage, same browser only, capped) ----------

const DEMO_KEY = 'aw_demo_announcements_v1';
const DEMO_CAP = 50;
const DISMISSED_PREFIX = 'aw_dismissed_announcements_v1';
const DISMISSED_CAP = 100;
const demoMemory: Announcement[] = [];
const dismissedMemory = new Map<string, string[]>();

function storage(): Storage | null {
  try {
    return (globalThis as unknown as { localStorage?: Storage }).localStorage ?? null;
  } catch {
    return null;
  }
}

/** Keep only well-shaped rows: corrupt localStorage entries (null,
 *  missing fields, "false" active) used to crash the seller banner. */
function normalizeDemoAnnouncements(list: unknown): Announcement[] {
  if (!Array.isArray(list)) return [];
  const out: Announcement[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const r = entry as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id
      || typeof r.title !== 'string' || typeof r.body !== 'string') continue;
    out.push({
      id: r.id,
      title: r.title,
      body: r.body,
      active: r.active === true,
      createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
      expiresAt: typeof r.expiresAt === 'string' ? r.expiresAt : null,
      createdBy: typeof r.createdBy === 'string' ? r.createdBy : null,
    });
  }
  return out;
}

export function loadDemoAnnouncements(): Announcement[] {
  try {
    const raw = storage()?.getItem(DEMO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Announcement[];
      if (Array.isArray(parsed)) return normalizeDemoAnnouncements(parsed);
    }
  } catch { /* fall through to memory */ }
  return [...demoMemory];
}

function saveDemoAnnouncements(list: Announcement[]): Announcement[] {
  const capped = list.slice(0, DEMO_CAP);
  try {
    const s = storage();
    if (s) s.setItem(DEMO_KEY, JSON.stringify(capped));
    else demoMemory.splice(0, demoMemory.length, ...capped);
  } catch {
    demoMemory.splice(0, demoMemory.length, ...capped);
  }
  return capped;
}

function dismissedKey(sellerKey: string): string {
  const k = typeof sellerKey === 'string' ? sellerKey.trim() : '';
  return k ? `${DISMISSED_PREFIX}:${k}` : DISMISSED_PREFIX;
}

export function loadDismissedAnnouncements(sellerKey: string): string[] {
  const key = dismissedKey(sellerKey);
  try {
    const raw = storage()?.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw) as string[];
      if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === 'string');
    }
  } catch { /* fall through to memory */ }
  return [...(dismissedMemory.get(key) ?? [])];
}

export function dismissAnnouncement(sellerKey: string, id: string): string[] {
  if (typeof id !== 'string' || !id.trim()) return loadDismissedAnnouncements(sellerKey);
  const key = dismissedKey(sellerKey);
  const cleanId = id.trim();
  const next = [cleanId, ...loadDismissedAnnouncements(sellerKey).filter((x) => x !== cleanId)]
    .slice(0, DISMISSED_CAP);
  try {
    const s = storage();
    if (s) s.setItem(key, JSON.stringify(next));
    else dismissedMemory.set(key, next);
  } catch {
    dismissedMemory.set(key, next);
  }
  return next;
}

// ---------- Data functions (real Supabase, or demo store) ----------

interface AnnouncementRow {
  id: string;
  title: string;
  body: string;
  active: boolean;
  created_at: string;
  expires_at: string | null;
  created_by: string | null;
}

function fromRow(r: AnnouncementRow): Announcement {
  return {
    id: r.id,
    title: r.title,
    body: r.body,
    active: r.active,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
    createdBy: r.created_by,
  };
}

const NOT_DEPLOYED =
  'Announcements are not set up on the server yet — run supabase/delta18_announcements.sql in the Supabase SQL editor (after delta17c), then try again. Nothing was saved.';

function honestError(message: string): string {
  return /does not exist|schema cache|PGRST205|42P01/i.test(message) ? NOT_DEPLOYED : message;
}

/** Audit one announcement action. Best-effort, like every owner audit
 *  write — it never turns a saved announcement into a reported failure. */
async function auditAnnouncement(
  action: 'announcement_create' | 'announcement_change',
  id: string,
  detail: string,
): Promise<void> {
  if (!supabase) {
    appendDemoAudit({
      id: `audit-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      at: new Date().toISOString(),
      actor: 'owner',
      action,
      targetType: 'announcement',
      targetId: id,
      detail,
    } as unknown as AuditEntry);
    return;
  }
  try {
    await supabase.rpc('log_owner_action', {
      p_action: action,
      p_target_type: 'announcement',
      p_target_id: id,
      p_detail: detail,
    });
  } catch { /* audit is best-effort — never break the owner action itself */ }
}

/** Owner list: every announcement ever sent, newest first (the record). */
export async function listAnnouncements(): Promise<{ data: Announcement[]; error: string | null }> {
  if (!supabase) return { data: loadDemoAnnouncements(), error: null };
  const { data, error } = await supabase
    .from('announcements')
    .select('id, title, body, active, created_at, expires_at, created_by')
    .order('created_at', { ascending: false })
    .limit(200)
    .returns<AnnouncementRow[]>();
  if (error) return { data: [], error: honestError(error.message) };
  return { data: (data ?? []).map(fromRow), error: null };
}

export async function createAnnouncement(
  input: AnnouncementInput,
): Promise<{ data: Announcement | null; error: string | null }> {
  const check = validateAnnouncement(input);
  if (!check.ok) return { data: null, error: check.error };
  const { title, body, expiresAt } = check.value;

  if (!supabase) {
    const created: Announcement = {
      id: `ann-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
      title,
      body,
      active: true,
      createdAt: new Date().toISOString(),
      expiresAt,
      createdBy: null,
    };
    saveDemoAnnouncements([created, ...loadDemoAnnouncements()]);
    await auditAnnouncement('announcement_create', created.id, `Announcement sent to all sellers: "${title}"`);
    return { data: created, error: null };
  }

  let createdBy: string | null = null;
  try {
    const { data: userData } = await supabase.auth.getUser();
    createdBy = userData.user?.id ?? null;
  } catch { /* created_by stays null — the row still records the message */ }

  const { data, error } = await supabase
    .from('announcements')
    .insert({ title, body, expires_at: expiresAt, created_by: createdBy })
    .select('id, title, body, active, created_at, expires_at, created_by')
    .single()
    .returns<AnnouncementRow>();
  if (error || !data) return { data: null, error: honestError(error?.message ?? 'The announcement could not be saved.') };
  const created = fromRow(data);
  await auditAnnouncement('announcement_create', created.id, `Announcement sent to all sellers: "${title}"`);
  return { data: created, error: null };
}

export async function setAnnouncementActive(
  id: string,
  active: boolean,
): Promise<{ data: Announcement | null; error: string | null }> {
  if (!supabase) {
    const list = loadDemoAnnouncements();
    const target = list.find((a) => a.id === id);
    if (!target) return { data: null, error: 'That announcement no longer exists.' };
    const updated = { ...target, active };
    saveDemoAnnouncements(list.map((a) => (a.id === id ? updated : a)));
    await auditAnnouncement(
      'announcement_change', id,
      `Announcement "${target.title}" ${active ? 'reactivated' : 'deactivated'}`,
    );
    return { data: updated, error: null };
  }

  const { data, error } = await supabase
    .from('announcements')
    .update({ active })
    .eq('id', id)
    .select('id, title, body, active, created_at, expires_at, created_by')
    .returns<AnnouncementRow[]>();
  if (error) return { data: null, error: honestError(error.message) };
  // RLS hides rows a non-admin cannot touch: zero rows back means the
  // update did not happen — say so instead of claiming success.
  if (!data || data.length === 0) {
    return { data: null, error: 'That announcement could not be updated — it may no longer exist, or this account is not the platform owner.' };
  }
  const updated = fromRow(data[0]);
  await auditAnnouncement(
    'announcement_change', id,
    `Announcement "${updated.title}" ${active ? 'reactivated' : 'deactivated'}`,
  );
  return { data: updated, error: null };
}

/** Seller banner feed: live announcements only. RLS already restricts
 *  the rows; the client filter is a second guard, never the only one. */
export async function loadActiveAnnouncements(): Promise<{ data: Announcement[]; error: string | null }> {
  if (!supabase) {
    return { data: loadDemoAnnouncements().filter((a) => isAnnouncementLive(a)), error: null };
  }
  const nowIso = new Date().toISOString();
  const { data, error } = await supabase
    .from('announcements')
    .select('id, title, body, active, created_at, expires_at, created_by')
    .eq('active', true)
    .or(`expires_at.is.null,expires_at.gt.${nowIso}`)
    .order('created_at', { ascending: false })
    .limit(20)
    .returns<AnnouncementRow[]>();
  if (error) return { data: [], error: honestError(error.message) };
  return { data: (data ?? []).map(fromRow).filter((a) => isAnnouncementLive(a)), error: null };
}
