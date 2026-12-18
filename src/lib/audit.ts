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
  return AUDIT_ACTION_LABELS[action] ?? action;
}

export function newAuditEntry(
  action: AuditAction,
  targetType: string,
  targetId: string,
  detail: string,
  actor = 'Owner',
  at: Date = new Date(),
): AuditEntry {
  return {
    id: `audit-${at.getTime().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    at: at.toISOString(),
    actor,
    action,
    targetType,
    targetId: targetId || '',
    detail: detail || '',
  };
}

// ---- Demo-mode store (localStorage, newest first, capped at 200) ----

const DEMO_KEY = 'aw_owner_audit_log';
const DEMO_CAP = 200;
const demoMemory: AuditEntry[] = [];

export function loadDemoAudit(): AuditEntry[] {
  try {
    if (typeof globalThis !== 'undefined' && (globalThis as unknown as { localStorage?: Storage }).localStorage) {
      const raw = (globalThis as unknown as { localStorage: Storage }).localStorage.getItem(DEMO_KEY);
      if (raw) return JSON.parse(raw) as AuditEntry[];
    }
  } catch { /* fall through to memory */ }
  return [...demoMemory];
}

export function appendDemoAudit(entry: AuditEntry): AuditEntry[] {
  const list = [entry, ...loadDemoAudit()].slice(0, DEMO_CAP);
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
