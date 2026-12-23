// Owner audit log — Batch 9, Owner A–Z item 4.
// Every owner money/status action leaves a record: who, what, when, on what.
// Real mode writes to the owner_audit_log table (realData.logOwnerAction);
// demo mode keeps the same entries in this browser (localStorage, capped).
// The log never contains API keys, passwords or receipt contents.

export type AuditAction =
  | 'verify_payment'
  | 'reject_payment'
  | 'seller_added'
  | 'suspend_seller'
  | 'activate_seller'
  | 'renew_seller'
  | 'fee_change'
  | 'promo_create'
  | 'promo_change'
  | 'promo_delete'
  | 'announcement_create'
  | 'announcement_change'
  | 'settings_change'
  | 'withdrawal_paid'
  | 'withdrawal_rejected';

// Action names match the owner_audit_log CHECK constraint (DELTA #9,
// extended by DELTA #18 for announcements)
// (supabase/schema.sql) exactly — one set of names everywhere, so a log
// row written by the RPC and one written in demo mode are the same shape.
export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  verify_payment: 'Payment verified',
  reject_payment: 'Payment rejected',
  seller_added: 'Seller added',
  suspend_seller: 'Seller suspended',
  activate_seller: 'Seller activated',
  renew_seller: 'Seller renewed (1 year)',
  fee_change: 'Platform fee changed',
  promo_create: 'Promo code added',
  promo_change: 'Promo code updated',
  promo_delete: 'Promo code deleted',
  announcement_create: 'Announcement sent to sellers',
  announcement_change: 'Announcement updated',
  settings_change: 'Platform settings saved',
  withdrawal_paid: 'Seller withdrawal paid',
  withdrawal_rejected: 'Seller withdrawal rejected',
};

export interface AuditEntry {
  id: string;
  at: string; // ISO timestamp
  actor: string; // owner email, or "Owner" when unknown
  action: AuditAction;
  targetType: string; // 'seller' | 'payment_request' | 'promo_code' | 'platform_settings'
  targetId: string;
  detail: string; // plain text, no secrets
}

export function auditActionLabel(action: AuditAction): string {
  // An action written by a newer build still reads as words in the
  // log ("future_action_x" -> "Future action x"), never raw snake_case.
  return AUDIT_ACTION_LABELS[action]
    ?? String(action).replace(/_/g, ' ').replace(/^./, (ch) => ch.toUpperCase());
}

export function newAuditEntry(
  action: AuditAction,
  targetType: string,
  targetId: string,
  detail: string,
  actor = 'Owner',
  at: Date = new Date(),
): AuditEntry {
  // An invalid Date used to throw here — an audit write must never
  // break the owner action it records. Blank actor reads as Owner.
  const when = at instanceof Date && !Number.isNaN(at.getTime()) ? at : new Date();
  return {
    id: `audit-${when.getTime().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    at: when.toISOString(),
    actor: typeof actor === 'string' && actor.trim() ? actor : 'Owner',
    action,
    targetType: typeof targetType === 'string' ? targetType : '',
    targetId: typeof targetId === 'string' ? targetId : '',
    detail: typeof detail === 'string' ? detail : '',
  };
}

// ---- Demo-mode store (localStorage, newest first, capped at 200) ----

const DEMO_KEY = 'aw_owner_audit_log';
const DEMO_CAP = 200;
const demoMemory: AuditEntry[] = [];

/** Keep only well-shaped, de-duplicated rows (newest first): a
 *  corrupt stored value (non-array, null entries) used to crash
 *  appendDemoAudit and the owner log view. */
function normalizeDemoAudit(list: unknown): AuditEntry[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: AuditEntry[] = [];
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue;
    const r = entry as Record<string, unknown>;
    if (typeof r.id !== 'string' || !r.id || seen.has(r.id)
      || typeof r.action !== 'string' || !r.action) continue;
    seen.add(r.id);
    out.push({
      id: r.id,
      // A corrupt timestamp renders as blank in the log, never as
      // junk text ("not-a-date · Owner") next to a money action.
      at: typeof r.at === 'string' && !Number.isNaN(Date.parse(r.at)) ? r.at : '',
      actor: typeof r.actor === 'string' && r.actor.trim() ? r.actor : 'Owner',
      action: r.action as AuditAction,
      targetType: typeof r.targetType === 'string' ? r.targetType : '',
      targetId: typeof r.targetId === 'string' ? r.targetId : '',
      detail: typeof r.detail === 'string' ? r.detail : '',
    });
  }
  return out.slice(0, DEMO_CAP);
}

export function loadDemoAudit(): AuditEntry[] {
  try {
    if (typeof globalThis !== 'undefined' && (globalThis as unknown as { localStorage?: Storage }).localStorage) {
      const raw = (globalThis as unknown as { localStorage: Storage }).localStorage.getItem(DEMO_KEY);
      if (raw) return normalizeDemoAudit(JSON.parse(raw) as AuditEntry[]);
    }
  } catch { /* fall through to memory */ }
  return [...demoMemory];
}

export function appendDemoAudit(entry: AuditEntry): AuditEntry[] {
  // Re-appending the same entry (a retry) replaces it at the front
  // instead of logging the owner action twice.
  const list = [entry, ...loadDemoAudit().filter((e) => e.id !== entry.id)].slice(0, DEMO_CAP);
  try {
    if (typeof globalThis !== 'undefined' && (globalThis as unknown as { localStorage?: Storage }).localStorage) {
      (globalThis as unknown as { localStorage: Storage }).localStorage.setItem(DEMO_KEY, JSON.stringify(list));
    } else {
      demoMemory.splice(0, demoMemory.length, ...list);
    }
  } catch {
    demoMemory.splice(0, demoMemory.length, ...list);
  }
  return list;
}
