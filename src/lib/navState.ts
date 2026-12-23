// Navigation-state persistence (Wasif bug 2026-12-13): leaving the app
// (e.g. Google Maps for a client) and coming back restarted everything
// at the beginning / demo page, losing setup work. Dashboard tab +
// open studio agent, AI Home active chat, and the last signed-in route
// now survive reload / tab discard / navigation away and back.
// Pure helpers, localStorage only, no secrets ever stored here.

export const DASHBOARD_TABS = [
  'home', 'overview', 'agents', 'numbers', 'prospects', 'clients',
  'landing', 'calendar', 'leads', 'payments', 'billing', 'referrals',
  'videos', 'support', 'settings',
] as const;
export type DashboardTab = (typeof DASHBOARD_TABS)[number];

export interface DashboardNavState {
  tab: DashboardTab;
  studioId: string | null;
}

const NAV_PREFIX = 'aw-dashboard-nav-v1';
const LAST_ROUTE_KEY = 'aw-last-route-v1';
const AI_HOME_ACTIVE_PREFIX = 'aw-ai-home-active-v1';

function storage(): Storage | null {
  try {
    return typeof localStorage !== 'undefined' ? localStorage : null;
  } catch {
    return null;
  }
}

/** Stored id: trimmed, non-blank, bounded — else null (no place). */
function cleanNavId(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t && t.length <= 128 ? t : null;
}

/** Owner key: padded keys split one seller's saved place in two. */
function cleanOwnerKey(ownerKey: string): string {
  return (typeof ownerKey === 'string' && ownerKey.trim()) || 'demo';
}

export function isDashboardTab(v: unknown): v is DashboardTab {
  return typeof v === 'string' && (DASHBOARD_TABS as readonly string[]).includes(v);
}

export function loadDashboardNav(ownerKey: string): DashboardNavState {
  const fallback: DashboardNavState = { tab: 'home', studioId: null };
  const s = storage();
  if (!s) return fallback;
  try {
    const raw = s.getItem(`${NAV_PREFIX}:${cleanOwnerKey(ownerKey)}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DashboardNavState>;
    return {
      tab: isDashboardTab(parsed.tab) ? parsed.tab : 'home',
      studioId: cleanNavId(parsed.studioId),
    };
  } catch {
    return fallback;
  }
}

export function saveDashboardNav(ownerKey: string, nav: DashboardNavState): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(`${NAV_PREFIX}:${cleanOwnerKey(ownerKey)}`, JSON.stringify({
      tab: isDashboardTab(nav.tab) ? nav.tab : 'home',
      studioId: cleanNavId(nav.studioId),
    }));
  } catch { /* storage full/blocked — in-memory state still works */ }
}

/** Only signed-in work routes are restored; public pages never hijack. */
export function isRestorableRoute(hash: string): boolean {
  return hash === '#/dashboard' || hash === '#/owner';
}

export function saveLastRoute(hash: string): void {
  if (!isRestorableRoute(hash)) return;
  const s = storage();
  if (!s) return;
  try { s.setItem(LAST_ROUTE_KEY, hash); } catch { /* ignore */ }
}

export function loadLastRoute(): string | null {
  const s = storage();
  if (!s) return null;
  try {
    const v = s.getItem(LAST_ROUTE_KEY);
    return v && isRestorableRoute(v) ? v : null;
  } catch {
    return null;
  }
}

export function clearLastRoute(): void {
  const s = storage();
  if (!s) return;
  try { s.removeItem(LAST_ROUTE_KEY); } catch { /* ignore */ }
}

export function loadAiHomeActiveChat(ownerKey: string): string | null {
  const s = storage();
  if (!s) return null;
  try {
    return cleanNavId(s.getItem(`${AI_HOME_ACTIVE_PREFIX}:${cleanOwnerKey(ownerKey)}`));
  } catch {
    return null;
  }
}

export function saveAiHomeActiveChat(ownerKey: string, chatId: string | null): void {
  const s = storage();
  if (!s) return;
  try {
    const key = `${AI_HOME_ACTIVE_PREFIX}:${cleanOwnerKey(ownerKey)}`;
    const clean = cleanNavId(chatId);
    if (clean) s.setItem(key, clean);
    else s.removeItem(key);
  } catch { /* ignore */ }
}

// ---- Owner dashboard nav (2026-12-22 gap-hunt) ----
// The seller dashboard restored its tab on reload/return, but the owner
// dashboard always restarted on Payment Requests with no seller open —
// Wasif lost his place mid-review. Same pattern: tab + selected
// seller/client survive reload; ids are validated again against the
// loaded data by the view, so a stale id just shows the list.
export const OWNER_TABS = [
  'requests', 'withdrawals', 'sellers', 'leads', 'promos',
  'announcements', 'settings', 'audit',
] as const;
export type OwnerTab = (typeof OWNER_TABS)[number];

export interface OwnerNavState {
  tab: OwnerTab;
  selectedSellerId: string | null;
  selectedClientId: string | null;
}

const OWNER_NAV_KEY = 'aw-owner-nav-v1';

export function isOwnerTab(v: unknown): v is OwnerTab {
  return typeof v === 'string' && (OWNER_TABS as readonly string[]).includes(v);
}

function navId(v: unknown): string | null {
  return cleanNavId(v);
}

export function loadOwnerNav(): OwnerNavState {
  const fallback: OwnerNavState = { tab: 'requests', selectedSellerId: null, selectedClientId: null };
  const st = storage();
  if (!st) return fallback;
  try {
    const raw = st.getItem(OWNER_NAV_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<OwnerNavState>;
    return {
      tab: isOwnerTab(parsed.tab) ? parsed.tab : 'requests',
      selectedSellerId: navId(parsed.selectedSellerId),
      // A client detail only makes sense inside its seller.
      selectedClientId: navId(parsed.selectedSellerId) ? navId(parsed.selectedClientId) : null,
    };
  } catch {
    return fallback;
  }
}

export function saveOwnerNav(nav: OwnerNavState): void {
  const st = storage();
  if (!st) return;
  try {
    st.setItem(OWNER_NAV_KEY, JSON.stringify({
      tab: isOwnerTab(nav.tab) ? nav.tab : 'requests',
      selectedSellerId: navId(nav.selectedSellerId),
      selectedClientId: navId(nav.selectedSellerId) ? navId(nav.selectedClientId) : null,
    }));
  } catch { /* storage full/blocked — in-memory state still works */ }
}

// ---- Dashboard scroll + in-tab UI state (2026-12-22 gap-hunt) ----
// Tab/studio already restored, but returning from the widget demo,
// test call or client-portal preview (or a reload) landed at the top
// of a long list with the Agents/Leads search and filters wiped:
// Dashboard unmounts for those screens and nothing kept the place.
// Scroll is kept per owner + tab + studio; the search/filter state
// per owner. Values are validated on load so a stale or hand-edited
// entry can never wedge the dashboard.
const SCROLL_PREFIX = 'aw-dashboard-scroll-v1';
const UI_PREFIX = 'aw-dashboard-ui-v1';

export function saveDashboardScroll(ownerKey: string, tab: DashboardTab, studioId: string | null, y: number): void {
  const s = storage();
  if (!s || !isDashboardTab(tab) || !Number.isFinite(y) || y < 0) return;
  try {
    s.setItem(`${SCROLL_PREFIX}:${cleanOwnerKey(ownerKey)}:${tab}:${cleanNavId(studioId) || '-'}`, String(Math.min(Math.round(y), 1_000_000)));
  } catch { /* storage full/blocked */ }
}

export function loadDashboardScroll(ownerKey: string, tab: DashboardTab, studioId: string | null): number {
  const s = storage();
  if (!s || !isDashboardTab(tab)) return 0;
  try {
    const raw = s.getItem(`${SCROLL_PREFIX}:${cleanOwnerKey(ownerKey)}:${tab}:${cleanNavId(studioId) || '-'}`);
    const v = raw !== null && /^\d+(\.\d+)?$/.test(raw.trim()) ? Number(raw) : Number.NaN;
    return Number.isFinite(v) && v > 0 && v <= 1_000_000 ? v : 0;
  } catch {
    return 0;
  }
}

export interface DashboardUiState {
  agentsSearch: string;
  agentsType: 'all' | 'voice' | 'chat' | 'both';
  agentsStatus: 'all' | 'draft' | 'active' | 'paused';
  leadsQuery: string;
  leadsStatus: 'all' | 'new' | 'contacted' | 'booked' | 'closed' | 'lost';
}

const UI_DEFAULTS: DashboardUiState = {
  agentsSearch: '', agentsType: 'all', agentsStatus: 'all', leadsQuery: '', leadsStatus: 'all',
};

function uiText(v: unknown): string {
  return typeof v === 'string' ? v.slice(0, 200) : '';
}
function uiPick<T extends string>(v: unknown, allowed: readonly T[], fallback: T): T {
  return typeof v === 'string' && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;
}

export function loadDashboardUiState(ownerKey: string): DashboardUiState {
  const s = storage();
  if (!s) return { ...UI_DEFAULTS };
  try {
    const raw = s.getItem(`${UI_PREFIX}:${cleanOwnerKey(ownerKey)}`);
    if (!raw) return { ...UI_DEFAULTS };
    const p = JSON.parse(raw) as Partial<DashboardUiState>;
    return {
      agentsSearch: uiText(p.agentsSearch),
      agentsType: uiPick(p.agentsType, ['all', 'voice', 'chat', 'both'] as const, 'all'),
      agentsStatus: uiPick(p.agentsStatus, ['all', 'draft', 'active', 'paused'] as const, 'all'),
      leadsQuery: uiText(p.leadsQuery),
      leadsStatus: uiPick(p.leadsStatus, ['all', 'new', 'contacted', 'booked', 'closed', 'lost'] as const, 'all'),
    };
  } catch {
    return { ...UI_DEFAULTS };
  }
}

export function saveDashboardUiState(ownerKey: string, patch: Partial<DashboardUiState>): void {
  const s = storage();
  if (!s) return;
  try {
    const next = { ...loadDashboardUiState(ownerKey), ...patch };
    // Re-validate through the loader shape before writing.
    s.setItem(`${UI_PREFIX}:${cleanOwnerKey(ownerKey)}`, JSON.stringify({
      agentsSearch: uiText(next.agentsSearch),
      agentsType: uiPick(next.agentsType, ['all', 'voice', 'chat', 'both'] as const, 'all'),
      agentsStatus: uiPick(next.agentsStatus, ['all', 'draft', 'active', 'paused'] as const, 'all'),
      leadsQuery: uiText(next.leadsQuery),
      leadsStatus: uiPick(next.leadsStatus, ['all', 'new', 'contacted', 'booked', 'closed', 'lost'] as const, 'all'),
    }));
  } catch { /* storage full/blocked */ }
}

// ---- Widget/test-call history entry (2026-12-22 gap-hunt) ----
// Those screens are in-app state on the #/dashboard hash, so browser
// Back used to leave the dashboard entirely instead of returning to
// the list. Opening one now pushes a history entry carrying this
// marker (same URL); Back pops it and the app returns to the
// dashboard, Forward reopens the same screen.
export interface OverlayHistoryState {
  awOverlay: { kind: 'widget' | 'call'; clientId: string; agentId?: string; dialledNumber?: string };
}

export function makeOverlayHistoryState(kind: 'widget' | 'call', clientId: string, agentId?: string, dialledNumber?: string): OverlayHistoryState {
  const cleanClient = cleanNavId(clientId) ?? clientId;
  const cleanAgent = cleanNavId(agentId);
  const cleanDialled = typeof dialledNumber === 'string' && dialledNumber.trim() ? dialledNumber.trim() : null;
  return { awOverlay: { kind, clientId: cleanClient, ...(cleanAgent ? { agentId: cleanAgent } : {}), ...(cleanDialled ? { dialledNumber: cleanDialled } : {}) } };
}

export function parseOverlayHistoryState(state: unknown): OverlayHistoryState['awOverlay'] | null {
  if (!state || typeof state !== 'object') return null;
  const o = (state as { awOverlay?: unknown }).awOverlay;
  if (!o || typeof o !== 'object') return null;
  const { kind, clientId, agentId, dialledNumber } = o as Record<string, unknown>;
  if (kind !== 'widget' && kind !== 'call') return null;
  const idOk = (v: unknown): v is string => typeof v === 'string' && !!v && v.length <= 128 && !/[\s/?#\u0000-\u001f]/.test(v);
  if (!idOk(clientId)) return null;
  return {
    kind,
    clientId,
    ...(idOk(agentId) ? { agentId } : {}),
    ...(typeof dialledNumber === 'string' && dialledNumber.trim() && dialledNumber.trim().length <= 32
      ? { dialledNumber: dialledNumber.trim() } : {}),
  };
}
