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

export function isDashboardTab(v: unknown): v is DashboardTab {
  return typeof v === 'string' && (DASHBOARD_TABS as readonly string[]).includes(v);
}

export function loadDashboardNav(ownerKey: string): DashboardNavState {
  const fallback: DashboardNavState = { tab: 'home', studioId: null };
  const s = storage();
  if (!s) return fallback;
  try {
    const raw = s.getItem(`${NAV_PREFIX}:${ownerKey || 'demo'}`);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DashboardNavState>;
    return {
      tab: isDashboardTab(parsed.tab) ? parsed.tab : 'home',
      studioId: typeof parsed.studioId === 'string' && parsed.studioId ? parsed.studioId : null,
    };
  } catch {
    return fallback;
  }
}

export function saveDashboardNav(ownerKey: string, nav: DashboardNavState): void {
  const s = storage();
  if (!s) return;
  try {
    s.setItem(`${NAV_PREFIX}:${ownerKey || 'demo'}`, JSON.stringify({
      tab: isDashboardTab(nav.tab) ? nav.tab : 'home',
      studioId: nav.studioId || null,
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
    return s.getItem(`${AI_HOME_ACTIVE_PREFIX}:${ownerKey || 'demo'}`) || null;
  } catch {
    return null;
  }
}

export function saveAiHomeActiveChat(ownerKey: string, chatId: string | null): void {
  const s = storage();
  if (!s) return;
  try {
    const key = `${AI_HOME_ACTIVE_PREFIX}:${ownerKey || 'demo'}`;
    if (chatId) s.setItem(key, chatId);
    else s.removeItem(key);
  } catch { /* ignore */ }
}
