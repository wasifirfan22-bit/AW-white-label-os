// Pure guards for AgentStudio Conversations / Contacts / Analysis
// (gap-hunt 2026-12-22ad). Display-only: nothing here mutates data.
import { DEFAULT_WIDGET, WIDGET_THEMES, type WidgetSettings } from './types.ts';

/** Count from a possibly stale/corrupt counter: never NaN/negative. */
export function safeCount(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** A recorded duration in seconds; corrupt values count as 0, not NaN. */
export function safeDurationSec(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Exact, readable duration: 45s, 1m 30s, 1h 2m. Never rounds 90s to "2 min". */
export function formatDurationSec(v: unknown): string {
  const total = Math.round(safeDurationSec(v));
  if (total < 60) return `${total}s`;
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) return s ? `${h}h ${m}m ${s}s` : `${h}h ${m}m`;
  return s ? `${m}m ${s}s` : `${m}m`;
}

function atTime(at: unknown): number {
  if (typeof at !== 'string' || !at.trim()) return Number.NaN;
  const clean = at.trim();
  // Impossible calendar dates (2026-02-31, 2026-13-01) silently roll
  // over in Date parsing — Feb 31 sorted as Mar 3, month 13 as next
  // January — instead of keeping their place at the end like other
  // corrupt stamps.
  const iso = clean.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/);
  if (iso) {
    const [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
    const probe = new Date(Date.UTC(y, m - 1, d));
    if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
      return Number.NaN;
    }
    // Date-only stamps sort by that calendar day (UTC noon avoids TZ roll).
    if (clean.length === 10) return Date.UTC(y, m - 1, d, 12);
  }
  return new Date(clean).getTime();
}

/**
 * Newest first, stable. Real-mode calls load newest-first while demo /
 * just-finished calls append oldest-first, and contacts kept their
 * first-occurrence position — so the same list flipped order between
 * modes and a just-finished call landed at the bottom. Rows with a
 * missing/impossible date keep their relative order at the end.
 */
export function sortNewestFirst<T extends { at?: string }>(rows: readonly T[]): T[] {
  return (rows ?? [])
    .map((row, i) => ({ row, i, t: atTime(row?.at) }))
    .sort((x, y) => {
      const xOk = Number.isFinite(x.t);
      const yOk = Number.isFinite(y.t);
      if (xOk && yOk && x.t !== y.t) return y.t - x.t;
      if (xOk !== yOk) return xOk ? -1 : 1;
      return x.i - y.i;
    })
    .map((x) => x.row);
}

const norm = (v: unknown) => String(v ?? '').toLowerCase();

/** Contact search over name / phone (digits too) / note. */
export function contactMatches(
  c: { name?: string; phone?: string; note?: string },
  query: string,
): boolean {
  const q = norm(query).trim();
  if (!q) return true;
  if (norm(c?.name).includes(q) || norm(c?.note).includes(q)) return true;
  if (norm(c?.phone).includes(q)) return true;
  const qDigits = q.replace(/\D/g, '');
  return qDigits.length >= 3 && String(c?.phone ?? '').replace(/\D/g, '').includes(qDigits);
}

/** Call search over caller / summary / transcript text. */
export function callMatches(
  c: { caller?: string; summary?: string; transcript?: Array<{ text?: string }> },
  query: string,
): boolean {
  const q = norm(query).trim();
  if (!q) return true;
  if (norm(c?.caller).includes(q) || norm(c?.summary).includes(q)) return true;
  const qDigits = q.replace(/\D/g, '');
  if (qDigits.length >= 3 && String(c?.caller ?? '').replace(/\D/g, '').includes(qDigits)) return true;
  return (c?.transcript ?? []).some((t) => norm(t?.text).includes(q));
}

/** Only a playable recording URL gets an <audio> player. */
export function playableRecordingUrl(url: unknown): string {
  if (typeof url !== 'string') return '';
  const u = url.trim();
  // Scheme alone ("https://", "data:audio/") is not playable — it used
  // to render a broken <audio> player instead of "not available".
  if (/^https?:\/\/[^\s/]+/i.test(u) || /^blob:[^\s]+/i.test(u)) return u;
  if (/^data:audio\/[a-z0-9.+-]+(?:;[^,]*)?,.+$/i.test(u)) return u;
  return '';
}

/**
 * Manual/imported contact phone: 7–15 digits (E.164 max) and only
 * phone characters — "call-me-1234567" and 30-digit strings used to pass.
 */
export function contactPhoneIssue(phone: string): string | null {
  const raw = String(phone ?? '').trim();
  if (!raw) return 'Enter a contact name and a valid phone number.';
  if (!/^\+?[\d\s().-]+$/.test(raw)) {
    return 'That phone number has letters or symbols in it — use digits, spaces and an optional leading +.';
  }
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7) return 'That phone number is too short — check it and try again.';
  if (digits.length > 15) return 'That phone number is too long — check it and try again.';
  if (/^(\d)\1+$/.test(digits)) return 'That phone number looks like a placeholder — check it and try again.';
  return null;
}

/** Import caps: a huge CSV used to fire one save per row, unbounded. */
export const MAX_CONTACT_IMPORT_BYTES = 1024 * 1024;
export const MAX_CONTACT_IMPORT_ROWS = 500;

export function contactImportIssue(fileName: string, sizeBytes: number): string | null {
  if (!/\.csv$/i.test(String(fileName ?? '').trim())) {
    return `"${fileName}" is not a .csv file — no contacts were imported. Export/save it as CSV (name, phone, note) and try again.`;
  }
  if (sizeBytes === 0) return `"${fileName}" is empty — no contacts were imported.`;
  if (sizeBytes > MAX_CONTACT_IMPORT_BYTES) {
    return `"${fileName}" is over 1MB — split it into smaller CSV files (up to ${MAX_CONTACT_IMPORT_ROWS} contacts each) and import each part. Nothing was imported.`;
  }
  return null;
}

/** Per-client export filename, so exports for two clients do not clash. */
export function contactsExportFilename(businessName: string): string {
  const slug = String(businessName ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return slug ? `contacts-${slug}.csv` : 'contacts.csv';
}

/**
 * Contacts feedback lives next to the Contacts form, not only in the
 * studio topbar (offscreen once the seller has scrolled to the form).
 * The last result is also kept per agent for a short window: an import
 * that finishes after the seller leaves the studio (or switches
 * agent) used to set state on an unmounted/other-agent screen and the
 * result was simply lost, even though the contacts were saved.
 */
export const CONTACT_NOTICE_TTL_MS = 15 * 60 * 1000;

export function contactNoticeStorageKey(agentId: string): string {
  return `awsp_contact_notice_v1:${agentId}`;
}

export function serializeContactNotice(text: string, now: number): string {
  return JSON.stringify({ text, at: now });
}

/** Stored notice text, or '' when missing/corrupt/expired. */
export function parseContactNotice(raw: string | null, now: number): string {
  if (!raw) return '';
  try {
    const v = JSON.parse(raw) as { text?: unknown; at?: unknown };
    if (typeof v.text !== 'string' || !v.text) return '';
    if (typeof v.at !== 'number' || now - v.at > CONTACT_NOTICE_TTL_MS || v.at > now) return '';
    return v.text;
  } catch {
    return '';
  }
}

/**
 * Import saves with bounded concurrency. Firing one save per row in
 * parallel (Promise.all, up to 500) could hammer the backend, and a
 * single rejected save rejected the whole import — reported as "file
 * could not be read, no contacts imported" even when most rows had
 * already saved. Here at most `limit` saves run at once, a row that
 * returns false OR throws counts as failed, and the rest continue.
 */
/**
 * In-flight contact writes (manual add / CSV import), keyed by agent
 * and held at module level — NOT in component state. The busy flag
 * used to live in the studio component, so leaving the studio
 * mid-import and coming straight back mounted a fresh component with
 * busy=false while the first import was still saving: a second import
 * (or manual add) could then run in parallel against a contacts list
 * that did not yet include the in-flight rows, creating duplicates.
 * The registry survives unmount/remount and agent switches; a write
 * for a different agent is a different target and may proceed. The
 * progress text lives here too, so a returning seller sees the import
 * is already in progress instead of a blank, apparently idle form.
 */
export type ContactWriteKind = 'import' | 'manual';

const contactWritesInFlight = new Map<string, { kind: ContactWriteKind; text: string }>();
const contactWriteListeners = new Set<() => void>();

function notifyContactWriteListeners(): void {
  for (const listener of [...contactWriteListeners]) listener();
}

export function subscribeContactWrites(listener: () => void): () => void {
  contactWriteListeners.add(listener);
  return () => { contactWriteListeners.delete(listener); };
}

export function contactWriteInFlightKind(agentId: string): ContactWriteKind | null {
  return contactWritesInFlight.get(agentId)?.kind ?? null;
}

export function contactWriteInFlightText(agentId: string): string {
  return contactWritesInFlight.get(agentId)?.text ?? '';
}

export function isContactWriteInFlight(agentId: string): boolean {
  return contactWritesInFlight.has(agentId);
}

/**
 * Claim the contact-write slot for an agent. Returns false (claiming
 * nothing) when a write for that agent is already running — the
 * caller must refuse honestly instead of starting a parallel write.
 * Synchronous, so a same-tick double-click cannot slip two claims in.
 */
export function tryBeginContactWrite(agentId: string, kind: ContactWriteKind, text: string): boolean {
  if (!agentId || contactWritesInFlight.has(agentId)) return false;
  contactWritesInFlight.set(agentId, { kind, text });
  notifyContactWriteListeners();
  return true;
}

/** Progress for the running write; ignored if that write already ended. */
export function updateContactWriteProgress(agentId: string, text: string): void {
  const entry = contactWritesInFlight.get(agentId);
  if (!entry || entry.text === text) return;
  entry.text = text;
  notifyContactWriteListeners();
}

/** Release the slot. Only the write that claimed it may end it. */
export function endContactWrite(agentId: string): void {
  if (contactWritesInFlight.delete(agentId)) notifyContactWriteListeners();
}

export async function saveContactsBounded<T>(
  rows: readonly T[],
  save: (row: T) => Promise<boolean | void> | boolean | void,
  limit = 3,
  onProgress?: (done: number, total: number) => void,
): Promise<{ imported: number; failed: number }> {
  const total = rows.length;
  let next = 0;
  let done = 0;
  let imported = 0;
  let failed = 0;
  const worker = async () => {
    while (next < total) {
      const row = rows[next];
      next += 1;
      try {
        const ok = await save(row);
        if (ok === false) failed += 1;
        else imported += 1;
      } catch {
        failed += 1;
      }
      done += 1;
      onProgress?.(done, total);
    }
  };
  // A NaN/non-finite limit used to spawn zero workers: nothing was
  // saved and the import reported 0 imported / 0 failed.
  const saneLimit = Number.isFinite(limit) && limit >= 1 ? Math.floor(limit) : 3;
  const workers = Math.max(1, Math.min(saneLimit, total));
  await Promise.all(Array.from({ length: workers }, () => worker()));
  return { imported, failed };
}

/**
 * Bot Builder field guards (gap-hunt 2026-12-23y).
 *
 * Bot Builder values arrive from three places that are not type-safe
 * at runtime: the widget_settings jsonb (hand-edited rows, older
 * builds), the studio draft in localStorage (older/corrupt drafts),
 * and the demo store (a plain spread over defaults). They were cast
 * straight into state, so a non-string avatarUrl crashed Appearance
 * (`avatarUrl.startsWith is not a function`), a non-string offline
 * message crashed offlineState's trim, and leadCapture saved as the
 * string "false" stayed truthy — capture could not be turned off.
 * Everything below normalises to the exact shapes the builder,
 * preview and widget already expect; valid saved values pass through
 * unchanged.
 */
/** A text field from an untyped source; junk becomes the fallback. */
export function botTextField(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

/**
 * Lead capture is ON unless explicitly off. A real boolean wins; the
 * string/number spellings a hand-edited row can carry ("false", 0)
 * are honoured instead of reading as truthy; anything else is the
 * default ON, matching leadCaptureEnabled.
 */
export function botLeadCaptureField(value: unknown): boolean {
  if (typeof value === 'boolean') return value;
  if (value === 0) return false;
  if (value === 1) return true;
  if (typeof value === 'string') {
    // "False" / " FALSE " / "0" (Excel/Python/hand-edited spellings)
    // read as truthy before, so capture could not be turned off.
    const clean = value.trim().toLowerCase();
    if (clean === 'false' || clean === '0') return false;
    if (clean === 'true' || clean === '1') return true;
  }
  return true;
}

/** The `bot` object inside widget_settings, field by field. */
export function parseBotSettings(raw: unknown): WidgetSettings['bot'] {
  if (!raw || typeof raw !== 'object') return undefined;
  const o = raw as Record<string, unknown>;
  const text = (v: unknown) => (typeof v === 'string' ? v : undefined);
  return {
    llmModel: text(o.llmModel),
    personality: text(o.personality),
    goal: text(o.goal),
    additionalInfo: text(o.additionalInfo),
    waitTime: text(o.waitTime),
    answerStyle: text(o.answerStyle),
    offlineMessage: text(o.offlineMessage),
    leadCapture: o.leadCapture === undefined ? undefined : botLeadCaptureField(o.leadCapture),
  };
}

// Renderer cap (safeWidgetImageUrl): a longer stored image never
// displays, so it is dropped at parse instead of riding every load.
const MAX_WIDGET_IMAGE_CHARS = 2_000_000;

/** Complete, safe widget settings from any untyped source. */
export function normalizeWidgetSettings(raw: unknown): WidgetSettings {
  const base = structuredClone(DEFAULT_WIDGET);
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Record<string, unknown>;
  const image = (v: unknown) =>
    typeof v === 'string' && v.length <= MAX_WIDGET_IMAGE_CHARS ? v : '';
  return {
    size: (['compact', 'normal', 'large', 'custom'].includes(String(o.size))
      ? o.size
      : base.size) as WidgetSettings['size'],
    icon: (['dots', 'stack', 'bubbles', 'phone', 'doodle', 'upload'].includes(String(o.icon))
      ? o.icon
      : base.icon) as WidgetSettings['icon'],
    avatarUrl: image(o.avatarUrl),
    shade: typeof o.shade === 'string' && o.shade ? o.shade : base.shade,
    theme: WIDGET_THEMES.some((t) => t.name === o.theme)
      ? (o.theme as WidgetSettings['theme'])
      : base.theme,
    customColor: typeof o.customColor === 'string' ? o.customColor : base.customColor,
    customWidth:
      typeof o.customWidth === 'number' && Number.isFinite(o.customWidth) && o.customWidth > 0
        ? o.customWidth
        : base.customWidth,
    iconUrl: image(o.iconUrl),
    position: o.position === 'left' ? 'left' : 'right',
    bot: parseBotSettings(o.bot),
  };
}

/**
 * Select options that always include the currently saved value. A
 * legacy saved wait time / answer style outside today's list left
 * the <select> showing its first option (Instant / Friendly) while
 * state — and the next Save — kept the legacy value: the seller saw
 * one setting and saved another. The saved value now appears as its
 * own option, labelled, until the seller deliberately changes it.
 */
export function selectOptionsWithSaved(
  options: readonly string[],
  current: string,
): { value: string; label: string }[] {
  const list = options.map((value) => ({ value, label: value }));
  if (current && !options.includes(current)) {
    list.push({ value: current, label: `${current} (saved)` });
  }
  return list;
}

/**
 * Editable-field caps (gap-hunt 2026-12-24bb).
 *
 * The same fields are editable in more than one place, but only some
 * inputs carried a maxLength: Bot Builder capped the chatbot goal at
 * 2000 while the Agent-tab textarea for the SAME state had no cap, so
 * a 5000-char goal typed there saved verbatim (and crowded the
 * personality/additional-info out of the brain's 1500-char builder
 * block). Voice goal, system prompt, base knowledge, integration
 * request, KB paste/text/edit, action names, SMS message and custom
 * field labels were likewise uncapped — a multi-MB paste landed in
 * the draft, the agent row and every brain prompt, while the KB file
 * route already capped content at 20,000 chars. One cap table now
 * drives every input's maxLength, draft restore and save validation,
 * so the places cannot drift apart again. Caps match the limits that
 * already existed where they did (goal/personality 2000, additional
 * info 4000, KB file content 20000, URL 2048).
 */
export const STUDIO_CAPS = {
  name: 60,
  businessName: 80,
  website: 2048,
  firstMessage: 300,
  offlineMessage: 300,
  voiceGoal: 2000,
  chatbotGoal: 2000,
  botPersonality: 2000,
  botAdditionalInfo: 4000,
  systemPrompt: 20000,
  knowledge: 20000,
  integrationRequest: 2000,
  kbTitle: 120,
  kbContent: 20000,
  kbUrl: 2048,
  actionName: 80,
  transferPhone: 32,
  smsMessage: 1000,
  customLabel: 80,
  contactName: 80,
  contactPhone: 32,
  contactNote: 200,
} as const;

/**
 * A draft-restored text field: non-strings become the fallback and
 * oversized values are cut to the field cap (maxLength cannot stop a
 * restored value — the browser only limits typing/pasting). A value
 * within the cap passes through byte-identical. Saved (non-draft)
 * values are NOT cut here; save validation below reports them so the
 * seller trims deliberately instead of losing text silently.
 */
export function capStudioText(value: unknown, fallback: string, cap: number): string {
  const text = typeof value === 'string' ? value : fallback;
  if (text.length <= cap) return text;
  const cut = text.slice(0, cap);
  // Never leave half of a surrogate pair at the cut.
  return /[\uD800-\uDBFF]$/.test(cut) ? cut.slice(0, -1) : cut;
}

export interface StudioFieldCheck {
  label: string;
  value: unknown;
  cap: number;
  /** One-line fields (name, greeting): control characters break them. */
  singleLine?: boolean;
  /**
   * The last saved value. An unchanged legacy value over the cap does
   * not block saving unrelated edits — it round-trips as saved; only
   * a value the seller actually changed past the cap is refused.
   */
  savedValue?: unknown;
}

/**
 * Save-time validation for editable studio fields. maxLength stops
 * typing/pasting past a cap, but values can still arrive oversized
 * (legacy rows, regenerated prompt, the other tab before this fix)
 * or carry a NUL/control character a draft or hand-edited row held —
 * Postgres text cannot store NUL, so that save failed server-side
 * with a raw error. Returns an honest, field-named message or null.
 * Valid values are never altered by this check.
 */
export function studioFieldIssue(checks: readonly StudioFieldCheck[]): string | null {
  for (const check of checks) {
    if (typeof check.value !== 'string') {
      return `${check.label} could not be read — retype it before saving. Nothing was saved.`;
    }
    if (check.value.includes('\u0000')) {
      return `${check.label} contains a hidden character that cannot be saved — retype that field and save again. Nothing was saved.`;
    }
    if (check.singleLine && /[\u0001-\u001F\u007F]/.test(check.value)) {
      return `${check.label} contains a hidden character that cannot be saved — retype that field and save again. Nothing was saved.`;
    }
    if (check.value.length > check.cap && check.value !== check.savedValue) {
      return `${check.label} is too long (${check.value.length} characters, limit ${check.cap}) — shorten it before saving. Nothing was saved.`;
    }
  }
  return null;
}

/**
 * Transfer-action phone: the old check only required 7+ digits, so a
 * 100-digit string or "0000000" saved and was then read out to chat
 * visitors as the human-contact number. Same shape rules as contact
 * phones (7–15 digits, no placeholder), transfer wording.
 */
export function transferPhoneIssue(phone: string): string | null {
  const raw = String(phone ?? '').trim();
  if (!raw) return 'A phone number is required for a transfer action.';
  if (!/^[+()\d][\d\s().-]*$/.test(raw)) {
    return 'That does not look like a phone number — use digits with the country code, e.g. +44 20 7946 0958. Nothing was added.';
  }
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 7) {
    return 'That phone number is too short — use digits with the country code, e.g. +44 20 7946 0958. Nothing was added.';
  }
  if (digits.length > 15) {
    return 'That phone number is too long — check it and try again. Nothing was added.';
  }
  if (/^(\d)\1+$/.test(digits)) {
    return 'That phone number looks like a placeholder — check it and try again. Nothing was added.';
  }
  return null;
}

/**
 * Custom data-field label: it is asked to every booking visitor and
 * stored with the lead, so a symbol-only label ("!!!") or a duplicate
 * of an existing field (asked twice in one booking) is refused —
 * transfer/SMS actions already refused duplicates, fields did not.
 */
export function customFieldLabelIssue(
  label: string,
  existingLabels: readonly string[],
): string | null {
  const clean = String(label ?? '').trim();
  if (!clean) return 'Type a field name first — e.g. "Preferred stylist".';
  if (!/[\p{L}\p{N}]/u.test(clean)) {
    return 'That field name has no letters or numbers — the agent asks it during a booking, so give it a readable name.';
  }
  if (existingLabels.some((l) => l.trim().toLowerCase() === clean.toLowerCase())) {
    return `"${clean}" is already a field — it would be asked twice. Nothing was added.`;
  }
  return null;
}
