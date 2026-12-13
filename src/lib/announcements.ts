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
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? undefined : d.toISOString();
}

export function validateAnnouncement(
  input: AnnouncementInput,
  now: Date = new Date(),
): { ok: true; value: { title: string; body: string; expiresAt: string | null } }
  | { ok: false; error: string } {
  const title = (input.title ?? '').trim();
  const body = (input.body ?? '').trim();
  if (!title) return { ok: false, error: 'Please enter a title for the announcement.' };
  if (title.length > ANNOUNCEMENT_TITLE_MAX) {
    return { ok: false, error: `Title is too long — keep it to ${ANNOUNCEMENT_TITLE_MAX} characters or less.` };
  }
  if (!body) return { ok: false, error: 'Please enter the announcement message.' };
  if (body.length > ANNOUNCEMENT_BODY_MAX) {
    return { ok: false, error: `Message is too long — keep it to ${ANNOUNCEMENT_BODY_MAX} characters or less.` };
  }
  const expiresAt = parseAnnouncementExpiry(input.expiresAt);
  if (expiresAt === undefined) {
    return { ok: false, error: 'The expiry date could not be read — pick a date or leave it blank for no expiry.' };
  }
  if (expiresAt !== null && new Date(expiresAt).getTime() <= now.getTime()) {
    return { ok: false, error: 'The expiry date is already in the past — pick a future date or leave it blank.' };
  }
  return { ok: true, value: { title, body, expiresAt } };
}

// ---------- Pure visibility logic ----------

export function announcementState(a: Announcement, now: Date = new Date()): AnnouncementState {
  if (!a.active) return 'inactive';
  if (a.expiresAt && new Date(a.expiresAt).getTime() <= now.getTime()) return 'expired';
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
  const dismissed = new Set(dismissedIds);
  return list.filter((a) => isAnnouncementLive(a, now) && !dismissed.has(a.id));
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

export function loadDemoAnnouncements(): Announcement[] {
  try {
    const raw = storage()?.getItem(DEMO_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Announcement[];
      if (Array.isArray(parsed)) return parsed;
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
  const k = (sellerKey ?? '').trim();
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
  const key = dismissedKey(sellerKey);
  const next = [id, ...loadDismissedAnnouncements(sellerKey).filter((x) => x !== id)]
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
