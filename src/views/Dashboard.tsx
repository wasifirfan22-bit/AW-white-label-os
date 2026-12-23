import { useEffect, useRef, useState } from 'react';
import type { Agent, AgentStatus, AgentType, AppState, Booking, Brand, BusinessType, Client, CreatedRecord, KnowledgeSource, PaymentLink, PaymentRecord, PhoneSetup, Prospect, ProspectStatus, Webhook } from '../lib/types';
import { DEFAULT_DATA_FIELDS, DEFAULT_WIDGET } from '../lib/types';
import { INDUSTRIES, generateSystemPrompt, industryChangeUpdate, industryTemplate, prospectDemoKnowledge, suggestGoal } from '../lib/industries';
import { brandNameIssue, nextWhatsappStatus, settingsDetailsIssue, whatsappDowngradedByEdit } from '../lib/settingsGuard';
import { COUNTRIES, PLATFORM_NAME, SUPPORT_WHATSAPP, defaultTimezone, effectiveDomainPriceUsd, effectivePhonePriceUsd, effectiveYearlyFee, formatMoney, formatPkr, sanePkrFee, sellerCurrency, setSellerCurrency, yearlyFeeIsFallback } from '../lib/config';
import { duplicateClientEmailIssue, duplicateProspectEmailIssue, logoUrlIssue, monthlyPriceIssue, normalizeWebsiteUrl, paymentLinkSendable, paymentLinkStatusLabel, pendingClientDuplicateNote } from '../lib/sellerFlowGuard';
import { contactsToCsv, phoneSearchMatches } from '../lib/contactsCsv';
import { agentInitials, agentMatchesSearch, normalizeSearchText, contactPhoneValid, isNotificationNewer, referralCommissionTotal, sortByLatestMessage, strictEmailUsable } from '../lib/dashboardGuard';
import { formatPkrMinor, formatUsdMinor, pkrChargeMinor, saneUsdPkrRate } from '../lib/sellerWallet';
import { linkUsdAmount, manualPaymentIssue, paymentLinkMethodIssue } from '../lib/paymentGuard';
import { publishIssue } from '../lib/knowledge';
import CurrencySelect from '../components/CurrencySelect';
import { isRealMode, isSupabaseConfigured } from '../lib/supabase';
import { fireWebhookEvent, isSafeWebhookUrl } from '../lib/webhooks';
import { getGeminiProxyStatus, initGeminiStatus, isGeminiConfigured } from '../lib/gemini';
import {
  createAgent as createAgentRow,
  createBooking as createBookingRow,
  createClient as createClientRow,
  createInvoice,
  createLeadRow,
  createPaymentLink as createPaymentLinkRow,
  createPhoneSetup as createPhoneSetupRow,
  deletePhoneSetup as deletePhoneSetupRow,
  createProspect as createProspectRow,
  createWebhook as createWebhookRow,
  deleteAgent as deleteAgentRow,
  deleteClient as deleteClientRow,
  deleteSource as deleteSourceRow,
  deleteWebhook as deleteWebhookRow,
  getSellerId,
  loadSellerData,
  newUuid,
  replySupport as replySupportRow,
  saveBranding,
  updateAgent as updateAgentRow,
  updateAgentStatus,
  updateBookingStatus as updateBookingStatusRow,
  updateClient as updateClientRow,
  updateClientPrice,
  updatePaymentLink as updatePaymentLinkRow,
  updateProspect as updateProspectRow,
  updateWebhook as updateWebhookRow,
  upsertSource,
  type SubscriptionRecord,
} from '../lib/data';
import { clientLinkIsMonthlyFee, recordClientAgentSubscription } from '../lib/realData';
import AgentStudio, { copyText, paymentLinkFor, portalLinkFor, testLinkFor, type StudioTab } from '../components/AgentStudio';
import { demoPayLinkFor, demoTestLinkFor } from '../lib/demoLinks';
import { portalInviteText, waDigits, clientSignupLink, checkoutLink } from '../lib/clientShare';
import { sellerLandingLink } from '../lib/sellerLanding';
import { computeUsage, formatMinutes } from '../lib/usage';
import {
  clearBrandDraft,
  clearFormDraft,
  clearTabDraft,
  guidedDashboardDraftId,
  loadBrandDraft,
  loadFormDraft,
  loadListUiState,
  loadTabDraft,
  pickSettingsDraft,
  saveBrandDraft,
  saveFormDraft,
  saveListUiState,
  saveTabDraft,
  type FormDraft,
} from '../lib/drafts';
import Dialer from '../components/Dialer';
import SellerEarningsWallet from '../components/SellerEarningsWallet';
import { loadDashboardNav, loadDashboardScroll, loadDashboardUiState, saveDashboardNav, saveDashboardScroll, saveDashboardUiState } from '../lib/navState';
import {
  phoneSetupKindLabel,
  phoneSetupStatusLabel,
  phoneSetupSummary,
  validatePhoneSetup,
} from '../lib/phoneSetup';
import AIHome, { GuidedBuilder, typeLabel, type GuidedAgentInput } from './AIHome';
import { PhoneBillingPanel } from '../components/PhoneBilling';
import { TutorialVideo, TUTORIAL_VIDEOS } from '../components/TutorialVideo';
import { getSellerKeyStatus, setSellerKey, deleteSellerKey, type SellerKeyStatus } from '../lib/sellerKeyClient';
import { normalizeDomain, domainDnsInstructions, checkDomainTxt, domainCheckLabel, serverDomainCheckLabel, type DomainCheckResult } from '../lib/domainVerify';
import { verifyDomainOnServer } from '../lib/domainVerifyClient';
import {
  dismissAnnouncement,
  loadActiveAnnouncements,
  loadDismissedAnnouncements,
  visibleAnnouncements,
  type Announcement,
} from '../lib/announcements';
import { expiryLabel, expiryStatus, subscriptionStatusLabel } from '../lib/expiry';
import { bookingCalendarInput, buildBookingIcs, formatBookingAppointment, googleCalendarUrl, groupBookings, parseAppointmentDateTime } from '../lib/bookings';

interface Props {
  state: AppState;
  onAddClient: (c: Omit<Client, 'id' | 'createdAt' | 'demo'>) => CreatedRecord;
  // Optional so App can wire demo-mode editing without a breaking change;
  // real mode always supplies it via the wrappers below.
  onUpdateClient?: (clientId: string, patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>>) => Promise<boolean> | void;
  // Delete a client (used to reject a self-signup request). Optional in
  // demo mode — ClientsTab falls back to suspending when absent.
  onDeleteClient?: (clientId: string) => Promise<boolean> | void;
  // Public self-signup link for this seller (#/join/<sellerId>). Set by
  // Dashboard (real seller id, or 'demo' in demo mode).
  signupLink?: string;
  // Public white-label landing page for this seller (#/s/<sellerId>).
  landingLink?: string;
  onSaveAgent: (a: Omit<Agent, 'id' | 'demo'>, existingId?: string) => CreatedRecord;
  onSaveAgentFull: (a: Agent) => Promise<boolean> | void;
  onSetAgentStatus: (agentId: string, status: AgentStatus) => Promise<boolean> | void;
  onDeleteAgent?: (agentId: string) => Promise<boolean> | void;
  onSetPrice: (clientId: string, price: number) => Promise<boolean> | void;
  onSetBrand: (name: string, accent: string, logoUrl: string, pay?: Partial<Pick<Brand, 'payJazzcash' | 'payEasypaisa' | 'payBankName' | 'payAccountTitle' | 'payAccountNumber'>>, extra?: Partial<Pick<Brand, 'customDomain' | 'domainStatus' | 'whatsappNumber' | 'whatsappStatus' | 'googleCalendarEmail'>>) => Promise<boolean> | void;
  onSupportReply: (clientId: string, text: string) => Promise<boolean> | void;
  onAddProspect: (p: Omit<Prospect, 'id' | 'demo' | 'createdAt' | 'testAgentId'>) => Promise<boolean> | void;
  onUpdateProspect: (id: string, patch: Partial<Prospect>) => Promise<boolean> | void;
  onAddBooking?: (b: Omit<Booking, 'id' | 'demo' | 'at'>) => Promise<boolean> | void | string;
  onUpdateBookingStatus?: (id: string, status: Booking['status']) => Promise<boolean> | void;
  onAddWebhook?: (w: Omit<Webhook, 'id' | 'demo' | 'createdAt'>) => Promise<boolean> | void | string;
  onUpdateWebhook?: (id: string, patch: Partial<Webhook>) => Promise<boolean> | void;
  onDeleteWebhook?: (id: string) => Promise<boolean> | void;
  onCreateProspectDemo: (prospectId: string) => Promise<boolean> | void;
  onAddSource: (s: Omit<KnowledgeSource, 'id' | 'demo'>) => Promise<boolean> | void;
  onUpdateSource?: (s: KnowledgeSource) => Promise<boolean> | void;
  onAddAgentLead?: (agentId: string, clientId: string, name: string, phone: string, note: string) => Promise<boolean> | void;
  onUpdateLeadStatus?: (leadId: string, status: NonNullable<import('../lib/types').Lead['status']>) => Promise<boolean> | void;
  onToggleSource: (id: string) => Promise<boolean> | void;
  onDeleteSource: (id: string) => Promise<boolean> | void;
  onAddPayment: (pay: Omit<PaymentRecord, 'id' | 'demo' | 'at'>) => Promise<boolean> | void;
  onCreatePaymentLink: (input: { clientId: string; label: string; amountPkr: number; currency: string; method: PaymentLink['method']; amountUsdMinor?: number | null; fxRatePkrPerUsd?: number | null; amountPkrMinor?: number | null }) => PaymentLink & { saveDone?: Promise<boolean> };
  onCancelPaymentLink: (id: string) => Promise<boolean> | void;
  onVerifyPayment: (id: string) => Promise<boolean> | void;
  onVerifyPaymentLink: (link: PaymentLink) => Promise<boolean> | void;
  // Phone number setup requests. Real mode saves to
  // phone_setup_requests; demo mode keeps them in local app state.
  // The returned promise resolves with the saved setup (real mode: the
  // DB row) and rejects with an honest error — never a fake save.
  onAddPhoneSetup?: (setup: PhoneSetup) => Promise<PhoneSetup>;
  onDeletePhoneSetup?: (id: string) => Promise<void>;
  onOpenWidget: (clientId: string, agentId?: string) => Promise<boolean> | void;
  // dialledNumber: the number entered in the Dialer (simulation only,
  // shown on the test-call screen; absent for plain Test call buttons).
  onOpenCall: (clientId: string, agentId?: string, dialledNumber?: string) => Promise<boolean> | void;
  // Last number dialled per client this session (held by App, which
  // stays mounted while the test call replaces the dashboard), so Back
  // + reopening the Dialer keeps an edited number instead of silently
  // reverting to the client's stored phone.
  lastDialledByClient?: Record<string, string>;
  onOpenPortal: (clientId: string) => Promise<boolean> | void;
  onOpenLanding: () => Promise<boolean> | void;
  onLogout: () => Promise<boolean> | void;
  // Real mode: report the Supabase workspace up to App so App-rendered
  // screens (test call, widget demo) resolve the same clients/agents.
  onRealState?: (s: AppState) => Promise<boolean> | void;
  // Seller community waitlist (Step 7): App records a platform lead with
  // interest 'Community waitlist'. The community itself opens in Phase 2.
  onJoinCommunity?: () => Promise<boolean> | void;
  // Last test-call database sync failure, if any (App sets this when the
  // call-count save fails) — shown under the KPI cards, never silent.
  callSyncError?: string;
  dataMode: string;
  // Public demo dashboard sandbox (#/demo): sample data only, no server
  // reads/writes beyond the rate-limited Gemini proxy for AI answers.
  demoMode?: boolean;
  sellerName?: string;
  sellerEmail?: string;
  /** Yearly plan end (real seller row). Shown as a renew banner inside
   *  the last 30 days so expiry never arrives as a surprise block. */
  sellerExpiresAt?: string | null;
  onRenew?: () => void;
}

type Tab =
  | 'home' | 'overview' | 'agents' | 'numbers' | 'prospects'
  | 'clients' | 'landing' | 'calendar' | 'leads'
  | 'payments' | 'billing' | 'referrals' | 'videos' | 'support' | 'settings';

// Grouped sidebar: Dashboard; BUILD / MANAGE / FINANCE / HELP.
// Leads and Prospects are not left-nav items — they stay
// reachable from the Advanced Dashboard overview cards and from Studio.
// Reference sidebar: 12 items in 4 small groups. Referrals and Help
// Videos live in the account menu at the rail bottom, not the main menu.
const NAV_SECTIONS: { label: string | null; items: { tab: Tab; label: string }[] }[] = [
  { label: null, items: [{ tab: 'home', label: 'Dashboard' }, { tab: 'agents', label: 'AI Agents' }, { tab: 'numbers', label: 'Phone Numbers' }] },
  { label: 'MANAGE', items: [{ tab: 'clients', label: 'Clients' }, { tab: 'landing', label: 'Landing Page' }, { tab: 'calendar', label: 'Calendar' }] },
  { label: 'FINANCE', items: [{ tab: 'payments', label: 'Payments' }, { tab: 'billing', label: 'Client Billing' }] },
  { label: 'HELP', items: [{ tab: 'support', label: 'Support Inbox' }] },
];


// Clean line icons for the sidebar (no emoji in the interior chrome).
const NAV_ICONS: Record<string, string> = {
  home: 'M4 11.5 12 4l8 7.5M6.5 9.5V20h11V9.5',
  agents: 'M12 3v3M5 10a7 7 0 0 1 14 0v6a3 3 0 0 1-3 3h-8a3 3 0 0 1-3-3v-6ZM9 14h.01M15 14h.01',
  numbers: 'M5 4h4l2 5-2.5 1.5a12 12 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z',
  clients: 'M16 19v-1a4 4 0 0 0-4-4H7a4 4 0 0 0-4 4v1M9.5 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7ZM17 11a3.5 3.5 0 0 0 0-6.6M21 19v-1a4 4 0 0 0-3-3.9',
  landing: 'M4 5h16v11H4zM2 20h20',
  calendar: 'M5 6h14v14H5zM5 10h14M8 3v4M16 3v4',
  payments: 'M3 7h18v11H3zM3 10h18M7 15h4',
  billing: 'M6 3h12v18l-2-1.5L14 21l-2-1.5L10 21l-2-1.5L6 21zM9 8h6M9 12h6',
  referrals: 'M12 21s-7-4.6-9.3-9A5.4 5.4 0 0 1 12 6.5 5.4 5.4 0 0 1 21.3 12C19 16.4 12 21 12 21Z',
  videos: 'M4 5h16v14H4zM10 9.5v5l4.5-2.5z',
  support: 'M21 12a8 8 0 0 1-8 8H4l2-3a8 8 0 1 1 15-5Z',
  overview: 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM19 12a7 7 0 0 0-.1-1.2l2-1.6-2-3.4-2.4 1a7 7 0 0 0-2-1.2L14 3h-4l-.5 2.6a7 7 0 0 0-2 1.2l-2.4-1-2 3.4 2 1.6A7 7 0 0 0 5 12c0 .4 0 .8.1 1.2l-2 1.6 2 3.4 2.4-1a7 7 0 0 0 2 1.2L10 21h4l.5-2.6a7 7 0 0 0 2-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2Z',
  notifications: 'M18 16v-5a6 6 0 1 0-12 0v5l-2 3h16zM10 21a2.2 2.2 0 0 0 4 0',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
};
function NavIcon({ name }: { name: string }) {
  return (
    <svg className="side-icon" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={NAV_ICONS[name] ?? NAV_ICONS.overview} />
    </svg>
  );
}

function emptyRealState(): AppState {
  return {
    brand: { name: PLATFORM_NAME, accent: '#111111', logoUrl: '' },
    settings: { yearlyFeePkr: 69900, foundingFeePkr: null, foundingLabel: 'Founding seller offer', phonePriceUsd: 5, domainPriceUsd: 1, usdPkrRate: null, bankName: null, accountTitle: null, iban: null, jazzcash: null, easypaisa: null, supportEmail: null },
    sellers: [],
    platformLeads: [],
    promoCodes: [],
    paymentRequests: [],
    clients: [],
    agents: [],
    knowledgeSources: [],
    prospects: [],
    payments: [],
    paymentLinks: [],
    bookings: [],
    phoneSetups: [],
    webhooks: [],
    referrals: [],
    chats: {},
    calls: [],
    leads: [],
    support: [],
  };
}

function todayStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function nowStr(): string {
  return new Date().toISOString();
}

// Client reuse: match on email or phone first; business name alone is
// NOT identity (two same-name businesses must not merge). Name only
// counts together with a matching website.
export function findReusableClient(
  clients: Client[],
  input: { businessName: string; email?: string; phone?: string; website?: string },
): Client | undefined {
  const email = (input.email ?? '').trim().toLowerCase();
  if (email) {
    const byEmail = clients.find((c) => (c.contactEmail ?? '').trim().toLowerCase() === email);
    if (byEmail) return byEmail;
  }
  const digits = (v?: string) => (v ?? '').replace(/\D/g, '');
  const phone = digits(input.phone);
  if (phone.length >= 7) {
    const byPhone = clients.find((c) => [c.contactPhone, c.phone].some((raw) => {
      const d = digits(raw);
      return d.length >= 7 && (d === phone || (d.length >= 9 && phone.length >= 9 && d.slice(-9) === phone.slice(-9)));
    }));
    if (byPhone) return byPhone;
  }
  const site = (v?: string) => (v ?? '').trim().toLowerCase()
    .replace(/^https?:\/\//, '').replace(/^www\./, '').replace(/\/+$/, '');
  const website = site(input.website);
  if (website) {
    return clients.find((c) => site(c.website) === website
      && c.businessName.trim().toLowerCase() === input.businessName.trim().toLowerCase());
  }
  return undefined;
}

export function formatAtDisplay(at: string): string {
  // Date-only stamps carry no time: show the date alone instead of an
  // invented local time (UTC midnight read as 05:00 in Karachi, or the
  // previous evening in the Americas).
  const dateOnly = at.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const d = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    const valid = d.getFullYear() === Number(dateOnly[1])
      && d.getMonth() === Number(dateOnly[2]) - 1 && d.getDate() === Number(dateOnly[3]);
    return valid ? d.toLocaleDateString('en-GB') : at;
  }
  const t = parseNotificationAt(at);
  return Number.isNaN(t) ? at : new Date(t).toLocaleString('en-GB');
}

export function parseNotificationAt(at: string): number {
  // Date-only: local midnight of that day (never UTC midnight, which
  // is a different local day/time). Impossible dates are invalid,
  // not rolled into the next month.
  const dateOnly = at.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const d = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    const valid = d.getFullYear() === Number(dateOnly[1])
      && d.getMonth() === Number(dateOnly[2]) - 1 && d.getDate() === Number(dateOnly[3]);
    return valid ? d.getTime() : Number.NaN;
  }
  const direct = Date.parse(at);
  if (!Number.isNaN(direct)) return direct;
  // Legacy en-GB display dates: 16/12/2026, 10:30:00
  const m = at.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]),
      Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
    const valid = d.getFullYear() === Number(m[3]) && d.getMonth() === Number(m[2]) - 1
      && d.getDate() === Number(m[1]) && d.getHours() === Number(m[4] ?? 0)
      && d.getMinutes() === Number(m[5] ?? 0);
    return valid ? d.getTime() : Number.NaN;
  }
  return Number.NaN;
}

export function isActiveClient(c: Client): boolean {
  return c.status === undefined || c.status === 'active';
}

// List search shared by Clients / Prospects / Support (2026-12-23):
// same accent/case-insensitive text match as the Agents search, plus
// phone-digit matching so a partial number finds the row. Pure and
// read-only — filtering never mutates the stored lists.
export function listSearchMatches(
  fields: (string | undefined)[],
  phones: (string | undefined)[],
  query: string,
): boolean {
  const q = normalizeSearchText(query);
  if (!q) return true;
  const haystack = fields.map((f) => normalizeSearchText(f ?? '')).join(' ');
  if (haystack.includes(q)) return true;
  const digits = q.replace(/\D/g, '');
  return digits.length >= 3 && phones.some((ph) => Boolean(ph) && phoneSearchMatches(ph as string, digits));
}

// Sort copies only — the seller's stored order is never rewritten.
export function sortClientsForList(clients: Client[], sort: string): Client[] {
  const copy = [...clients];
  if (sort === 'name') copy.sort((a, b) => a.businessName.localeCompare(b.businessName));
  else if (sort === 'price-high') copy.sort((a, b) => b.monthlyPrice - a.monthlyPrice || a.businessName.localeCompare(b.businessName));
  else if (sort === 'price-low') copy.sort((a, b) => a.monthlyPrice - b.monthlyPrice || a.businessName.localeCompare(b.businessName));
  return copy;
}

export function sortAgentsForList(agents: Agent[], sort: string): Agent[] {
  const copy = [...agents];
  if (sort === 'name') copy.sort((a, b) => a.name.localeCompare(b.name));
  else if (sort === 'newest') copy.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? '') || a.name.localeCompare(b.name));
  else if (sort === 'calls') copy.sort((a, b) => b.callsCount - a.callsCount || a.name.localeCompare(b.name));
  return copy;
}

export function newAgentFields(opts: {
  clientId: string;
  name: string;
  businessName: string;
  industry: string;
  agentType: AgentType;
  voiceGoal: string;
  chatbotGoal: string;
  firstMessage: string;
  knowledge: string;
  website?: string;
}): Omit<Agent, 'id' | 'demo'> {
  return {
    clientId: opts.clientId,
    name: opts.name,
    greeting: opts.firstMessage,
    knowledge: opts.knowledge,
    voice: 'OpenAI — Alloy',
    llmKey: '',
    voiceKey: '',
    active: false,
    industry: opts.industry,
    agentType: opts.agentType,
    status: 'draft',
    voiceGoal: opts.voiceGoal,
    chatbotGoal: opts.chatbotGoal,
    firstMessage: opts.firstMessage,
    systemPrompt: generateSystemPrompt({
      businessName: opts.businessName,
      agentName: opts.name,
      industry: opts.industry,
      voiceGoal: opts.voiceGoal,
      chatbotGoal: opts.chatbotGoal,
      knowledge: opts.knowledge,
    }),
    personalityDefault: true,
    timezone: defaultTimezone(),
    language: 'English',
    llmModel: 'gemini-3.5-flash-lite',
    responsiveness: 50,
    voiceProvider: 'OpenAI',
    voiceName: 'Alloy',
    dataFields: structuredClone(DEFAULT_DATA_FIELDS),
    widget: structuredClone(DEFAULT_WIDGET),
    callsCount: 0,
    chatsCount: 0,
    createdAt: new Date().toISOString().slice(0, 10),
    website: opts.website || undefined,
  };
}

export default function Dashboard(p: Props) {
  // Restore last tab + open studio agent after reload / navigation
  // away and back (2026-12-13) instead of restarting at home.
  const navOwnerKey = p.sellerEmail || 'demo';
  const [initialNav] = useState(() => {
    const own = loadDashboardNav(navOwnerKey);
    // Seller email may not be resolved on first paint; the demo-key
    // copy written then still holds the last place.
    return own.tab !== 'home' || own.studioId || isRealMode ? own : loadDashboardNav('demo');
  });
  const [tab, setTab] = useState<Tab>(initialNav.tab);
  const [studioId, setStudioId] = useState<string | null>(initialNav.studioId);
  // Explicit studio entry intent (gap-hunt 2026-12-23h): set only by
  // openStudio (e.g. "Edit Agent" -> 'agent'), never restored from
  // nav state — a reload or nav-return starts null so the studio
  // restores the seller's last sub-tab instead.
  const [studioEntryTab, setStudioEntryTab] = useState<StudioTab | null>(null);
  useEffect(() => {
    saveDashboardNav(navOwnerKey, { tab, studioId });
    // Demo copy only in demo mode — in real mode it leaked the last
    // seller's tab/studio to the next account on this browser.
    if (!isRealMode) saveDashboardNav('demo', { tab, studioId });
  }, [navOwnerKey, tab, studioId]);
  // Scroll place (2026-12-22): returning from widget demo / test call /
  // portal preview or a reload used to land at the top of a long list.
  // Save continuously per tab+studio; restore once on mount (content
  // may still be loading in real mode, so retry briefly), unless the
  // seller scrolls first or deliberately switches tab/studio.
  const scrollPlaceRef = useRef({ owner: navOwnerKey, tab: initialNav.tab as Tab, studioId: initialNav.studioId });
  const pendingScrollRef = useRef<number>(0);
  if (pendingScrollRef.current === 0) {
    const y = loadDashboardScroll(navOwnerKey, initialNav.tab, initialNav.studioId)
      || (!isRealMode ? loadDashboardScroll('demo', initialNav.tab, initialNav.studioId) : 0);
    pendingScrollRef.current = y > 40 ? y : -1;
  }
  useEffect(() => { scrollPlaceRef.current = { owner: navOwnerKey, tab, studioId }; }, [navOwnerKey, tab, studioId]);
  useEffect(() => {
    let raf = 0;
    const save = () => {
      // While a restore is still waiting for content to load, the
      // clamped scroll position must not overwrite the saved place.
      if (pendingScrollRef.current > 40 && window.scrollY < pendingScrollRef.current - 2) return;
      const pl = scrollPlaceRef.current;
      saveDashboardScroll(pl.owner, pl.tab, pl.studioId, window.scrollY);
      if (!isRealMode) saveDashboardScroll('demo', pl.tab, pl.studioId, window.scrollY);
    };
    const onScroll = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; save(); }); };
    const cancelRestore = () => { pendingScrollRef.current = -1; };
    const tryRestore = () => {
      const y = pendingScrollRef.current;
      if (y <= 40) return;
      window.scrollTo({ top: y, behavior: 'auto' });
      const maxY = document.documentElement.scrollHeight - window.innerHeight;
      if (window.scrollY >= y - 2 || maxY >= y - 2) pendingScrollRef.current = -1;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('wheel', cancelRestore, { passive: true });
    window.addEventListener('touchmove', cancelRestore, { passive: true });
    const timers = [0, 120, 400, 1000, 2000].map((ms) => window.setTimeout(tryRestore, ms));
    return () => {
      save();
      if (raf) cancelAnimationFrame(raf);
      timers.forEach((t) => window.clearTimeout(t));
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('wheel', cancelRestore);
      window.removeEventListener('touchmove', cancelRestore);
    };
  }, []);
  const [dialerTarget, setDialerTarget] = useState<{ clientId: string; agentId?: string } | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);
  const [navOpen, setNavOpen] = useState(false);

  // Wave 7: platform-owner announcements, shown as a banner at the top.
  // Load failure (e.g. DELTA 18 not run yet) = no banner, no crash, and
  // no raw error shown to the seller. Dismissals are per seller, kept in
  // this browser.
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [dismissedAnnouncements, setDismissedAnnouncements] = useState<string[]>([]);
  useEffect(() => {
    if (p.demoMode) return;
    let cancelled = false;
    loadActiveAnnouncements()
      .then(({ data, error }) => {
        if (!cancelled && !error) setAnnouncements(data);
      })
      .catch(() => { /* no banner on failure */ });
    return () => { cancelled = true; };
  }, []);

  // Real mode: seller rows come from Supabase via src/lib/data.ts. Demo seed
  // data passed in props is never shown or written in real mode.
  const realMode = p.dataMode === 'supabase' && isSupabaseConfigured;
  const [realState, setRealState] = useState<AppState>(() => emptyRealState());

  const onRealStateRef = useRef(p.onRealState);
  onRealStateRef.current = p.onRealState;
  // Report the real workspace up to App whenever it changes. App renders
  // the test-call / widget screens, and in real mode its own state is
  // empty — without this, Call Now always lands on "No agent has been
  // created for this client yet."
  useEffect(() => {
    if (realMode) onRealStateRef.current?.(realState);
  }, [realState, realMode]);
  const [realStatus, setRealStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [realError, setRealError] = useState('');
  const [subscriptions, setSubscriptions] = useState<SubscriptionRecord[]>([]);
  // Seller id for the public client-signup link (#/join/<sellerId>).
  const [sellerIdForLink, setSellerIdForLink] = useState('');
  const signupLink = sellerIdForLink ? clientSignupLink(sellerIdForLink) : '';
  const landingLink = sellerIdForLink ? sellerLandingLink(sellerIdForLink) : '';
  const writeChain = useRef<Promise<void>>(Promise.resolve());

  async function loadReal(showLoading: boolean) {
    if (showLoading) setRealStatus('loading');
    try {
      const data = await loadSellerData();
      setRealState(data.state);
      setSubscriptions(data.subscriptions);
      try { setSellerIdForLink(await getSellerId()); } catch { /* link stays hidden */ }
      setRealStatus('ready');
      setRealError('');
    } catch (e) {
      setRealStatus('error');
      setRealError(e instanceof Error ? e.message : 'Your workspace could not be loaded. Please try again.');
    }
  }

  useEffect(() => {
    if (realMode) void loadReal(true);
    else setSellerIdForLink('demo');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realMode]);

  function enqueue(label: string, fn: () => Promise<void>): Promise<boolean> {
    const run = writeChain.current.then(fn).then(
      () => true,
      async (e) => {
        const msg = `${label} could not be saved. ${e instanceof Error ? e.message : 'Please try again.'} Your workspace was reloaded from the server.`;
        await loadReal(false);
        setRealError(msg);
        return false;
      },
    );
    writeChain.current = run.then(() => undefined);
    return run;
  }

  // --- Real-mode mutation wrappers: optimistic UI, serialized Supabase writes ---
  function realAddClient(c: Omit<Client, 'id' | 'createdAt' | 'demo'>): CreatedRecord {
    const client: Client = { ...c, id: newUuid(), demo: false, createdAt: todayStr() };
    setRealState((s) => ({ ...s, clients: [...s.clients, client] }));
    const saveDone = enqueue('Client', async () => { await createClientRow(client); });
    return { id: client.id, saveDone };
  }

  function realSaveAgent(a: Omit<Agent, 'id' | 'demo'>, existingId?: string): CreatedRecord {
    const agent: Agent = { ...a, id: existingId ?? newUuid(), demo: false };
    setRealState((s) => ({
      ...s,
      agents: s.agents.some((x) => x.id === agent.id) ? s.agents.map((x) => (x.id === agent.id ? agent : x)) : [...s.agents, agent],
    }));
    const saveDone = enqueue('Agent', async () => {
      if (existingId) await updateAgentRow(agent);
      else await createAgentRow(agent);
    });
    return { id: agent.id, saveDone };
  }

  function realSaveAgentFull(a: Agent): Promise<boolean> {
    setRealState((s) => ({ ...s, agents: s.agents.map((x) => (x.id === a.id ? { ...a, active: a.status === 'active' } : x)) }));
    return enqueue('Agent settings', async () => { await updateAgentRow(a); });
  }

  function realSetAgentStatus(agentId: string, status: AgentStatus): Promise<boolean> {
    setRealState((s) => ({ ...s, agents: s.agents.map((a) => (a.id === agentId ? { ...a, status, active: status === 'active' } : a)) }));
    return enqueue('Agent status', async () => { await updateAgentStatus(agentId, status); });
  }

  function realDeleteAgent(agentId: string) {
    setRealState((s) => ({ ...s, agents: s.agents.filter((a) => a.id !== agentId) }));
    return enqueue('Agent delete', async () => { await deleteAgentRow(agentId); });
  }

  function realSetPrice(clientId: string, price: number) {
    setRealState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, monthlyPrice: price } : c)) }));
    return enqueue('Price', async () => { await updateClientPrice(clientId, price); });
  }

  function realUpdateClient(clientId: string, patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>>) {
    setRealState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, ...patch } : c)) }));
    return enqueue('Client update', async () => { await updateClientRow(clientId, patch); });
  }

  function realDeleteClient(clientId: string) {
    setRealState((s) => ({ ...s, clients: s.clients.filter((c) => c.id !== clientId) }));
    return enqueue('Client delete', async () => { await deleteClientRow(clientId); });
  }

  function realAddBooking(b: Omit<Booking, 'id' | 'demo' | 'at'>) {
    // Structured datetime safety net (same rule as App.addBooking): only
    // an untouched record is parsed now, in the agent's timezone; a
    // null appointmentAt means already tried and ambiguous.
    const agent = b.agentId ? realState.agents.find((a) => a.id === b.agentId) : undefined;
    const parsed = b.appointmentAt === undefined
      ? parseAppointmentDateTime(b.appointment, { timezone: agent?.timezone })
      : null;
    const enriched: Omit<Booking, 'id' | 'demo' | 'at'> = b.appointmentAt === undefined
      ? {
        ...b,
        appointmentAt: parsed?.appointmentAt ?? null,
        appointmentTimezone: parsed?.timezone ?? null,
      }
      : b;
    const booking: Booking = { ...enriched, id: newUuid(), at: nowStr(), demo: false };
    setRealState((s) => ({ ...s, bookings: [...s.bookings, booking] }));
    return enqueue('Booking', async () => { await createBookingRow(booking); void fireWebhookEvent('booking_created', { bookingId: booking.id, clientId: booking.clientId, agentId: booking.agentId, name: booking.name, phone: booking.phone, service: booking.service, appointment: booking.appointment, appointmentAt: booking.appointmentAt ?? null, appointmentTimezone: booking.appointmentTimezone ?? null, status: booking.status }); });
    return booking.id;
  }

  function realUpdateBookingStatus(id: string, status: Booking['status']) {
    setRealState((s) => ({ ...s, bookings: s.bookings.map((x) => (x.id === id ? { ...x, status } : x)) }));
    return enqueue('Booking update', async () => { await updateBookingStatusRow(id, status); });
  }

  function realAddWebhook(w: Omit<Webhook, 'id' | 'demo' | 'createdAt'>) {
    const webhook: Webhook = { ...w, id: newUuid(), createdAt: todayStr(), demo: false };
    setRealState((s) => ({ ...s, webhooks: [...s.webhooks, webhook] }));
    return enqueue('Webhook', async () => { await createWebhookRow(webhook); });
    return webhook.id;
  }

  function realUpdateWebhook(id: string, patch: Partial<Webhook>) {
    setRealState((s) => ({ ...s, webhooks: s.webhooks.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
    return enqueue('Webhook update', async () => { await updateWebhookRow(id, patch); });
  }

  function realDeleteWebhook(id: string) {
    setRealState((s) => ({ ...s, webhooks: s.webhooks.filter((x) => x.id !== id) }));
    return enqueue('Webhook delete', async () => { await deleteWebhookRow(id); });
  }

  function realSetBrand(name: string, accent: string, logoUrl: string, pay?: Partial<Pick<Brand, 'payJazzcash' | 'payEasypaisa' | 'payBankName' | 'payAccountTitle' | 'payAccountNumber'>>, extra?: Partial<Pick<Brand, 'customDomain' | 'domainStatus' | 'whatsappNumber' | 'whatsappStatus' | 'googleCalendarEmail'>>) {
    // Merge over the current brand and save the WHOLE brand: saveBranding
    // upserts every column, so saving a partial object would wipe the
    // domain/WhatsApp/calendar fields that were not in this edit.
    const merged: Brand = { ...realState.brand, name, accent, logoUrl, ...pay, ...extra };
    setRealState((s) => ({ ...s, brand: merged }));
    return enqueue('Branding', async () => { await saveBranding(merged); });
  }

  function realSupportReply(clientId: string, text: string) {
    setRealState((s) => ({ ...s, support: [...s.support, { id: newUuid(), clientId, from: 'seller' as const, text, at: nowStr() }] }));
    return enqueue('Support reply', async () => { await replySupportRow(clientId, text); });
  }

  function realAddProspect(pr: Omit<Prospect, 'id' | 'demo' | 'createdAt' | 'testAgentId'>) {
    const prospect: Prospect = { ...pr, id: newUuid(), testAgentId: '', demo: false, createdAt: todayStr() };
    setRealState((s) => ({ ...s, prospects: [...s.prospects, prospect] }));
    return enqueue('Prospect', async () => { await createProspectRow(prospect); });
  }

  function realUpdateProspect(id: string, patch: Partial<Prospect>) {
    setRealState((s) => ({ ...s, prospects: s.prospects.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
    return enqueue('Prospect update', async () => { await updateProspectRow(id, patch); });
  }

  function realCreateProspectDemo(prospectId: string) {
    const prospect = realState.prospects.find((x) => x.id === prospectId);
    if (!prospect) return Promise.resolve(false);
    // A testAgentId whose agent was deleted is a dead link, not a demo:
    // allow recreating instead of silently claiming success.
    if (prospect.testAgentId && realState.agents.some((a) => a.id === prospect.testAgentId)) {
      return Promise.resolve(false);
    }
    const typeMap: Record<string, BusinessType> = {
      'Healthcare & Medical': 'clinic',
      'Food & Beverage': 'restaurant',
      'Fitness & Wellness': 'gym',
      'Salon & Beauty': 'salon',
    };
    const existing = findReusableClient(realState.clients, { businessName: prospect.businessName, email: prospect.email, phone: prospect.whatsapp });
    const client: Client = existing ?? {
      id: newUuid(),
      businessName: prospect.businessName,
      type: typeMap[prospect.industry] ?? 'other',
      phone: prospect.whatsapp || '—',
      city: prospect.city || '—',
      monthlyPrice: 0,
      // Keep the prospect's email on the client row: it is the address
      // portal access is sent to, and the claim matches on it.
      contactEmail: prospect.email,
      contactPhone: prospect.whatsapp,
      demo: false,
      createdAt: todayStr(),
    };
    // Prospect demo knowledge is sample-labelled: we know nothing
    // about this business yet, so template timings/prices/policies
    // must never be presented as theirs (prospectDemoKnowledge).
    // Prospect demo agents are created active so the public test link works
    // under row-level security (only active agents are publicly readable).
    const agent: Agent = {
      ...newAgentFields({
        clientId: client.id,
        name: `${prospect.businessName.split(' ')[0]} Assistant`,
        businessName: prospect.businessName,
        industry: prospect.industry,
        agentType: 'both',
        voiceGoal: suggestGoal(prospect.industry, prospect.businessName, 'voice'),
        chatbotGoal: suggestGoal(prospect.industry, prospect.businessName, 'chat'),
        firstMessage: `Hello! Welcome to ${prospect.businessName}. I can help you with bookings and answer your questions.`,
        knowledge: prospectDemoKnowledge(prospect.industry, prospect.businessName),
      }),
      id: newUuid(),
      demo: false,
      status: 'active',
      active: true,
    };
    setRealState((s) => ({
      ...s,
      clients: existing ? s.clients : [...s.clients, client],
      agents: [...s.agents, agent],
      prospects: s.prospects.map((x) => (x.id === prospectId ? { ...x, testAgentId: agent.id } : x)),
    }));
    return enqueue('Prospect demo', async () => {
      if (!existing) await createClientRow(client);
      await createAgentRow(agent);
      await updateProspectRow(prospectId, { testAgentId: agent.id });
    });
  }

  function realAddSource(src: Omit<KnowledgeSource, 'id' | 'demo'>) {
    const source: KnowledgeSource = { ...src, id: newUuid(), demo: false };
    setRealState((s) => ({ ...s, knowledgeSources: [...s.knowledgeSources, source] }));
    return enqueue('Knowledge source', async () => { await upsertSource(source); });
  }

  function realToggleSource(id: string) {
    const current = realState.knowledgeSources.find((s) => s.id === id);
    setRealState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x)) }));
    if (current) return enqueue('Knowledge source', async () => { await upsertSource({ ...current, enabled: !current.enabled }); });
    return Promise.resolve(false);
  }

  function realUpdateSource(source: KnowledgeSource) {
    setRealState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.map((x) => (x.id === source.id ? source : x)) }));
    return enqueue('Knowledge source', async () => { await upsertSource(source); });
  }

  function realAddAgentLead(agentId: string, clientId: string, name: string, phone: string, note: string) {
    const lead = {
      id: newUuid(), clientId, agentId, name, phone, note,
      status: 'new' as const, at: nowStr(), demo: false,
    };
    setRealState((s) => ({ ...s, leads: [...s.leads, lead] }));
    return enqueue('Contact', async () => {
      await createLeadRow(lead);
      void fireWebhookEvent('lead_captured', { leadId: lead.id, clientId, agentId, name, phone, note });
    });
  }

  function realUpdateLeadStatus(leadId: string, status: NonNullable<import('../lib/types').Lead['status']>) {
    setRealState((s) => ({ ...s, leads: s.leads.map((l) => (l.id === leadId ? { ...l, status } : l)) }));
    return enqueue('Lead status', async () => {
      const { updateLeadStatus } = await import('../lib/data');
      await updateLeadStatus(leadId, status);
    });
  }

  function realDeleteSource(id: string) {
    setRealState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.filter((x) => x.id !== id) }));
    return enqueue('Knowledge source', async () => { await deleteSourceRow(id); });
  }

  function realAddPayment(pay: Omit<PaymentRecord, 'id' | 'demo' | 'at'>) {
    const record: PaymentRecord = { ...pay, id: newUuid(), demo: false, at: todayStr() };
    setRealState((s) => ({ ...s, payments: [...s.payments, record] }));
    return enqueue('Payment record', async () => {
      await createInvoice(record);
      if (record.status === 'Paid') {
        void fireWebhookEvent('payment_paid', { paymentId: record.id, clientId: record.clientId, label: record.label, amountUsd: record.amount, method: record.method });
      }
    });
  }

  // ---- Real-mode payment links (Batch 5) ----
  function realCreatePaymentLink(input: { clientId: string; label: string; amountPkr: number; currency: string; method: PaymentLink['method']; amountUsdMinor?: number | null; fxRatePkrPerUsd?: number | null; amountPkrMinor?: number | null }): PaymentLink & { saveDone: Promise<boolean> } {
    const link: PaymentLink = { ...input, currency: 'USD', provider: input.method === 'Safepay' ? 'safepay' : null, id: newUuid(), token: `${newUuid()}-${newUuid()}`, sellerId: '', status: 'active', createdAt: todayStr(), demo: false };
    setRealState((s) => ({ ...s, paymentLinks: [link, ...s.paymentLinks] }));
    const saveDone = enqueue('Payment link', async () => { await createPaymentLinkRow(link); });
    return { ...link, saveDone };
  }

  function realCancelPaymentLink(id: string) {
    const link = realState.paymentLinks.find((l) => l.id === id);
    if (!link) return;
    const updated: PaymentLink = { ...link, status: 'cancelled' };
    setRealState((s) => ({ ...s, paymentLinks: s.paymentLinks.map((l) => (l.id === id ? updated : l)) }));
    return enqueue('Payment link', async () => { await updatePaymentLinkRow(updated); });
  }

  function realVerifyPayment(id: string) {
    const record = realState.payments.find((x) => x.id === id);
    setRealState((s) => ({ ...s, payments: s.payments.map((x) => (x.id === id ? { ...x, status: 'Paid' } : x)) }));
    if (record && record.status !== 'Paid') return enqueue('Payment record', async () => {
      await createInvoice({ ...record, status: 'Paid' });
      void fireWebhookEvent('payment_paid', { paymentId: record.id, clientId: record.clientId, label: record.label, amountUsd: record.amount, method: record.method });
    });
  }

  function realVerifyPaymentLink(link: PaymentLink) {
    // Batch 9: linkId ties the record to this link (double-verify guard —
    // the Payments tab hides Verify once a record with this linkId exists).
    // createInvoice upserts by record id, so even a retried write cannot
    // duplicate the invoice.
    // Safepay links store the PKR charge in amountPkr; the USD record
    // amount must come from the link's USD snapshot (linkUsdAmount).
    // Without that snapshot there is no honest USD amount — refuse to
    // verify rather than record the PKR charge as dollars.
    const usdAmount = linkUsdAmount(link);
    if (usdAmount === null) {
      setRealError('This Safepay link has no USD price snapshot, so its USD amount cannot be recorded honestly — it was NOT verified or recorded as Paid. Create a new Safepay link, or record the USD payment manually in Payments.');
      return Promise.resolve(false);
    }
    const record: PaymentRecord = { id: newUuid(), clientId: link.clientId, label: `${link.label} (payment link)`, amount: usdAmount, method: link.method, status: 'Paid', at: todayStr(), linkId: link.id, demo: false };
    const paidLink: PaymentLink = { ...link, status: 'paid', paidAt: todayStr() };
    setRealState((s) => ({
      ...s,
      payments: [...s.payments, record],
      paymentLinks: s.paymentLinks.map((l) => (l.id === link.id ? paidLink : l)),
    }));
    return enqueue('Payment record', async () => {
      await updatePaymentLinkRow(paidLink);
      await createInvoice(record);
      void fireWebhookEvent('payment_paid', { paymentId: record.id, paymentLinkId: link.id, clientId: link.clientId, label: link.label, amount: usdAmount, currency: link.currency ?? 'USD', method: link.method });
      // Subscription record: only when this link is clearly the client's
      // monthly agent fee (label says monthly, or amount equals the
      // client's monthly price). Generic one-off links stay payment
      // records only — no invented subscription period. A failed insert
      // never undoes the verified payment; it is shown honestly and the
      // workspace reloads so Billing/portal reflect what actually saved.
      const client = realState.clients.find((c) => c.id === link.clientId);
      if (client && clientLinkIsMonthlyFee(link.label, usdAmount, client.monthlyPrice)) {
        const paidAt = link.paidAt ? new Date(link.paidAt) : new Date();
        let subError: string | null = null;
        try {
          const sub = await recordClientAgentSubscription({
            sellerId: await getSellerId(),
            clientId: link.clientId,
            amount: usdAmount,
            paymentDate: Number.isNaN(paidAt.getTime()) ? new Date() : paidAt,
          });
          if (!sub.recorded) subError = sub.error ?? 'unknown error';
        } catch (e) {
          subError = e instanceof Error ? e.message : 'unknown error';
        }
        await loadReal(false);
        if (subError) {
          setRealError(`Payment verified and recorded as Paid, but the subscription record could not be saved: ${subError}`);
        }
      }
    });
  }

  // Phone setups (real mode): save to the DB first, then show the row
  // the DB returned — a failed save shows an error, never a phantom
  // "saved" setup. Status always comes back as the DB default
  // 'setup_pending' until a verified connection moves it.
  async function realAddPhoneSetup(setup: PhoneSetup): Promise<PhoneSetup> {
    const saved = await createPhoneSetupRow(setup);
    setRealState((s) => ({ ...s, phoneSetups: [saved, ...(s.phoneSetups ?? [])] }));
    return saved;
  }

  async function realDeletePhoneSetup(id: string): Promise<void> {
    await deletePhoneSetupRow(id);
    setRealState((s) => ({ ...s, phoneSetups: (s.phoneSetups ?? []).filter((x) => x.id !== id) }));
  }

  const eff: Props = realMode
    ? {
        ...p,
        state: realState,
        onAddClient: realAddClient,
        onUpdateClient: realUpdateClient,
        onDeleteClient: realDeleteClient,
        onAddBooking: realAddBooking,
        onUpdateBookingStatus: realUpdateBookingStatus,
        onAddWebhook: realAddWebhook,
        onUpdateWebhook: realUpdateWebhook,
        onDeleteWebhook: realDeleteWebhook,
        signupLink,
        landingLink,
        onSaveAgent: realSaveAgent,
        onSaveAgentFull: realSaveAgentFull,
        onSetAgentStatus: realSetAgentStatus,
        onDeleteAgent: realDeleteAgent,
        onSetPrice: realSetPrice,
        onSetBrand: realSetBrand,
        onSupportReply: realSupportReply,
        onAddProspect: realAddProspect,
        onUpdateProspect: realUpdateProspect,
        onCreateProspectDemo: realCreateProspectDemo,
        onAddSource: realAddSource,
        onUpdateSource: realUpdateSource,
        onAddAgentLead: realAddAgentLead,
        onUpdateLeadStatus: realUpdateLeadStatus,
        onToggleSource: realToggleSource,
        onDeleteSource: realDeleteSource,
        onAddPayment: realAddPayment,
        onCreatePaymentLink: realCreatePaymentLink,
        onCancelPaymentLink: realCancelPaymentLink,
        onVerifyPayment: realVerifyPayment,
        onVerifyPaymentLink: realVerifyPaymentLink,
        onAddPhoneSetup: realAddPhoneSetup,
        onDeletePhoneSetup: realDeletePhoneSetup,
      }
    : p;

  // Guided-create client price: the explicit default monthly price (USD)
  // for a client created through AI Home. It is shown in the Clients tab
  // form ("Monthly price (USD)", default 499) and editable per client in
  // Clients / Client Billing — never a silent charge.
  const GUIDED_CLIENT_MONTHLY_PRICE_USD = 499;

  // Shared guided-builder creation: finds or creates the client, builds the
  // knowledge lines, and saves a draft agent. Works in demo and real mode
  // because it goes through the effective callbacks above.
  function createGuidedAgent(input: GuidedAgentInput): CreatedRecord {
    const existing = findReusableClient(eff.state.clients, {
      businessName: input.businessName, website: input.website,
    });
    const saves: Promise<boolean | void>[] = [];
    if (existing && input.website && !existing.website) {
      saves.push(Promise.resolve(eff.onUpdateClient?.(existing.id, { website: input.website })));
    }
    const typeMap: Record<string, BusinessType> = {
      'Healthcare & Medical': 'clinic',
      'Food & Beverage': 'restaurant',
      'Fitness & Wellness': 'gym',
      'Salon & Beauty': 'salon',
    };
    let clientId: string;
    if (existing) {
      clientId = existing.id;
    } else {
      const createdClient = eff.onAddClient({
        businessName: input.businessName,
        type: typeMap[input.industry] ?? 'other',
        phone: '—',
        city: '—',
        monthlyPrice: GUIDED_CLIENT_MONTHLY_PRICE_USD,
        website: input.website || undefined,
      });
      clientId = createdClient.id;
      if (createdClient.saveDone) saves.push(createdClient.saveDone);
    }
    const t = industryTemplate(input.industry);
    const knowledge = [
      // Website facts first — the business's own words, read from its site.
      // The goal is an instruction to the agent, NOT a business fact: it
      // must never sit in knowledge, where the offline keyword fallback
      // would echo it verbatim to a visitor (self-test fail 2026-12-16).
      ...(input.knowledge ?? []),
      ...t.knowledge,
    ].join('\n');
    const createdAgent = eff.onSaveAgent(newAgentFields({
      clientId,
      name: input.agentName,
      businessName: input.businessName,
      industry: input.industry,
      agentType: input.agentType,
      voiceGoal: input.goal,
      chatbotGoal: input.goal,
      firstMessage: `Hello! Welcome to ${input.businessName}. I can help you with bookings and questions.`,
      knowledge,
      website: input.website || undefined,
    }));
    const agentId = createdAgent.id;
    if (createdAgent.saveDone) saves.push(createdAgent.saveDone);
    // Keep the website as a visible knowledge source in Studio, so the
    // seller can see (and remove) where the facts came from.
    if (input.knowledge && input.knowledge.length > 0 && input.website) {
      saves.push(Promise.resolve(eff.onAddSource({
        agentId,
        kind: input.knowledgeSource === 'pasted' ? 'text' : 'url',
        title: `Website — ${input.businessName}`,
        content: input.knowledge.join('\n'),
        url: input.website,
        enabled: true,
      })));
    }
    // One saveDone for the whole build: the guided form clears its
    // draft and claims success only when every write confirmed.
    return {
      id: agentId,
      saveDone: saves.length ? Promise.all(saves).then((rs) => rs.every((r) => r !== false)) : undefined,
    };
  }

  function selectTab(t: Tab) {
    pendingScrollRef.current = -1;
    scrollPlaceRef.current = { owner: navOwnerKey, tab: t, studioId: null };
    setShowNotifications(false);
    setStudioId(null);
    setStudioEntryTab(null);
    setTab(t);
    setNavOpen(false);
    // New section starts at its heading, never mid-scroll.
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }));
  }

  // entryTab is the caller's intent: "Edit Agent" (and a just-created
  // agent) land on the Agent tab even if the seller last left this
  // studio on Chatbot Builder / Connect. A chatbot-specific entry
  // would pass 'chatbot' here. Reload / nav-return never call this,
  // so they keep restoring the persisted sub-tab.
  function openStudio(agentId: string, entryTab: StudioTab = 'agent') {
    pendingScrollRef.current = -1;
    scrollPlaceRef.current = { owner: navOwnerKey, tab, studioId: agentId };
    setStudioEntryTab(entryTab);
    setStudioId(agentId);
    setNavOpen(false);
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }));
  }

  const studioAgent = studioId ? eff.state.agents.find((a) => a.id === studioId) : undefined;
  // Consume the entry intent once the studio has actually mounted
  // with it (agent found): a later remount in this same Dashboard
  // session (e.g. workspace reload flicker) is a nav-return and must
  // restore the seller's current sub-tab, not re-apply the entry tab.
  const studioAgentId = studioAgent?.id;
  useEffect(() => {
    if (studioEntryTab && studioAgentId) setStudioEntryTab(null);
  }, [studioEntryTab, studioAgentId]);
  const activeAgents = eff.state.agents.filter((a) => a.status === 'active').length;
  const chatTotal = eff.state.agents.reduce((n, a) => n + a.chatsCount, 0);
  const callTotal = eff.state.agents.reduce((n, a) => n + a.callsCount, 0);
  const monthlyRevenue = eff.state.clients.filter(isActiveClient).reduce((n, c) => n + c.monthlyPrice, 0);
  // Usage summary for AI Home (first screen): same real numbers as the
  // "Usage — all clients" card on Advanced Dashboard, so the seller sees
  // usage without hunting for the overview tab.
  const usageSummary = (() => {
    const u = computeUsage(eff.state);
    return `${u.totalCalls} calls · ${formatMinutes(u.totalCallMin * 60)} · ${u.totalChats} chats · ${u.totalLeads} leads across ${eff.state.clients.length} client${eff.state.clients.length === 1 ? '' : 's'}`;
  })();
  const dialerClient = dialerTarget ? eff.state.clients.find((c) => c.id === dialerTarget.clientId) : undefined;
  // Seller display name: real mode gets it from the signed-in seller row
  // (App resolves it via resolveSeller); demo mode uses the seeded seller.
  const sellerName = p.sellerName ?? eff.state.sellers[0]?.name ?? '';
  const sellerEmail = p.sellerEmail ?? eff.state.sellers[0]?.email ?? '';
  // Announcement dismissals are stored per seller (id once loaded, else
  // email, else the shared demo key).
  const announcementSellerKey = sellerIdForLink || sellerEmail || 'demo';
  useEffect(() => {
    setDismissedAnnouncements(loadDismissedAnnouncements(announcementSellerKey));
  }, [announcementSellerKey]);
  const bannerAnnouncements = visibleAnnouncements(announcements, dismissedAnnouncements);
  const unreadSupport = eff.state.support.filter((s) => s.from === 'client').length;
  // Notifications read-state: only leads/messages newer than the last
  // time the panel was opened count as unread (per seller, this browser).
  const notifSeenKey = `aw-notifications-seen-v1:${announcementSellerKey}`;
  const [notifSeenAt, setNotifSeenAt] = useState<string>(() => {
    try { return window.localStorage.getItem(notifSeenKey) ?? ''; } catch { return ''; }
  });
  useEffect(() => {
    try { setNotifSeenAt(window.localStorage.getItem(notifSeenKey) ?? ''); } catch { setNotifSeenAt(''); }
  }, [notifSeenKey]);
  const isNewerThanSeen = (at: string) => {
    if (!notifSeenAt) return true;
    // Date-only legacy stamps count their whole local day; future
    // stamps are capped at now so the badge can always clear.
    return isNotificationNewer(parseNotificationAt(at), Date.parse(notifSeenAt), /^\d{4}-\d{2}-\d{2}$/.test(at.trim()), Date.now());
  };
  const newLeads = eff.state.leads.filter((l) => isNewerThanSeen(l.at)).length;
  const newSupport = eff.state.support.filter((s) => s.from === 'client' && isNewerThanSeen(s.at)).length;
  const notificationCount = newLeads + newSupport;
  function markNotificationsSeen() {
    const now = new Date().toISOString();
    try { window.localStorage.setItem(notifSeenKey, now); } catch { /* private mode */ }
    setNotifSeenAt(now);
  }
  // Snapshot the counts the badge showed: marking seen on open used to
  // recompute them to 0, so the panel always said "0 new" on open.
  const [notifSnapshot, setNotifSnapshot] = useState<{ leads: number; support: number } | null>(null);
  function toggleNotifications() {
    setShowNotifications((v) => {
      if (!v) {
        setNotifSnapshot({ leads: newLeads, support: newSupport });
        markNotificationsSeen();
      }
      return !v;
    });
  }
  // Notifications panel + mobile nav: Escape and outside click close
  // them (they previously only closed via their own toggle/tab change,
  // trapping keyboard and touch users). Escape returns focus to the
  // toggle that opened the panel/menu.
  const notifWrapRef = useRef<HTMLDivElement | null>(null);
  const notifButtonRef = useRef<HTMLButtonElement | null>(null);
  const navButtonRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!showNotifications && !navOpen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      if (showNotifications) {
        setShowNotifications(false);
        notifButtonRef.current?.focus();
      } else if (navOpen) {
        setNavOpen(false);
        navButtonRef.current?.focus();
      }
    }
    function onPointerDown(e: PointerEvent) {
      if (showNotifications && notifWrapRef.current && !notifWrapRef.current.contains(e.target as Node)) {
        setShowNotifications(false);
      }
    }
    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('pointerdown', onPointerDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('pointerdown', onPointerDown);
    };
  }, [showNotifications, navOpen]);

  // AI Home has its own history sidebar — the global sidebar stays hidden
  // there so the chat-first layout has the full width.
  const showGlobalNav = !(tab === 'home' && !studioAgent);

  function countFor(t: Tab): string {
    if (t === 'leads') return ` (${eff.state.leads.length})`;
    if (t === 'prospects') return ` (${eff.state.prospects.length})`;
    if (t === 'support') return ` (${eff.state.support.filter((s) => s.from === 'client').length})`;
    return '';
  }

  function navButton(item: { tab: Tab; label: string }) {
    const isActive = studioAgent ? item.tab === 'agents' : tab === item.tab;
    return (
      <button
        key={item.tab}
        className={`side-item ${isActive ? 'active' : ''}`}
        aria-current={isActive ? 'page' : undefined}
        onClick={() => selectTab(item.tab)}
      >
        <NavIcon name={item.tab} /><span>{item.label}{countFor(item.tab)}</span>
      </button>
    );
  }

  return (
    <div className="dash">

      {!p.demoMode && expiryStatus(p.sellerExpiresAt) === 'expiring-soon' && (
        <div className="announcement-banner" role="status">
          <div className="announcement-banner-main">
            <strong>Your yearly plan is ending soon</strong>
            <div className="announcement-text">{expiryLabel(p.sellerExpiresAt)}. Renew with the same email before it ends so your dashboard, test links and client portals stay live.</div>
          </div>
          {p.onRenew && (
            <button type="button" className="btn small announcement-dismiss" onClick={p.onRenew}>
              Renew now
            </button>
          )}
        </div>
      )}

      {bannerAnnouncements.map((a) => (
        <div key={a.id} className="announcement-banner" role="status">
          <div className="announcement-banner-main">
            <strong>{a.title}</strong>
            <div className="announcement-text">{a.body}</div>
          </div>
          <button
            type="button"
            className="btn small announcement-dismiss"
            data-announcement-dismiss="true"
            aria-label={`Dismiss announcement: ${a.title}`}
            onClick={() => {
              setDismissedAnnouncements(dismissAnnouncement(announcementSellerKey, a.id));
              // The clicked button unmounts; keep keyboard focus in
              // place (next announcement, else the main region)
              // instead of dropping it to the top of the page.
              requestAnimationFrame(() => {
                const next = document.querySelector<HTMLButtonElement>('[data-announcement-dismiss="true"]');
                if (next) next.focus();
                else document.querySelector<HTMLElement>('.dash-main')?.focus();
              });
            }}
          >
            Dismiss
          </button>
        </div>
      ))}

      {dialerClient && (
        <Dialer
          businessName={dialerClient.businessName}
          defaultNumber={p.lastDialledByClient?.[dialerClient.id] || dialerClient.phone}
          onStartCall={(number) => { const t = dialerTarget; setDialerTarget(null); eff.onOpenCall(dialerClient.id, t?.agentId, number); }}
          onClose={() => setDialerTarget(null)}
        />
      )}

      <div className={`dash-layout ${showGlobalNav ? '' : 'ai-home-full'}`}>
        {showGlobalNav && (
          <aside className={`side-nav${navOpen ? ' nav-open' : ''}`} aria-label="Seller sections">
            <div className="side-top">
              <div className="side-brand">
                <img src={eff.state.brand.logoUrl || '/logo.svg'} alt="logo" className="logo" />
                <div className="side-brand-meta">
                  <strong>{eff.state.brand.name}</strong>
                  <span
                    className={`side-brand-dot${realMode ? ' on' : ''}`}
                    role="img"
                    aria-label={realMode ? 'Connected' : 'Demo mode'}
                    title={realMode ? 'Connected' : 'Demo mode'}
                  />
                </div>
              </div>
              <button
                type="button"
                ref={navButtonRef}
                className="side-hamburger"
                aria-label={navOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={navOpen}
                aria-controls="seller-nav-scroll seller-nav-bottom"
                onClick={() => setNavOpen((v) => !v)}
              >
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
              </button>
            </div>
            <div className="side-scroll" id="seller-nav-scroll">
            {NAV_SECTIONS.map((section) => (
              <div key={section.label ?? 'top'} className="side-group">
                {section.label && <div className="side-section">{section.label}</div>}
                {section.items.map(navButton)}
              </div>
            ))}
            </div>
            <div className="side-bottom" id="seller-nav-bottom">
              <button
                className={`side-item${tab === 'settings' && !studioAgent ? ' active' : ''}`}
                aria-current={tab === 'settings' && !studioAgent ? 'page' : undefined}
                onClick={() => selectTab('settings')}
              ><NavIcon name="settings" /><span>Settings</span></button>
              <div className="side-bell-wrap" ref={notifWrapRef}>
                <button
                  type="button"
                  ref={notifButtonRef}
                  className="side-item side-bell"
                  onClick={toggleNotifications}
                  aria-label={`Notifications (${notificationCount})`}
                  aria-expanded={showNotifications}
                  aria-haspopup="true"
                  aria-controls="seller-notifications-panel"
                >
                  <NavIcon name="notifications" /><span>Notifications</span> {notificationCount > 0 && <span className="tag side-count">{notificationCount}</span>}
                </button>
                {showNotifications && (
                  <div className="notifications-panel" id="seller-notifications-panel" role="group" aria-label="Notifications">
                    <h3>Notifications</h3>
                    <ul className="list">
                      <li>
                        <button className="side-item" onClick={() => { markNotificationsSeen(); setShowNotifications(false); selectTab('leads'); }}>
                          {notifSnapshot?.leads ?? newLeads} new lead{(notifSnapshot?.leads ?? newLeads) === 1 ? '' : 's'} ({eff.state.leads.length} total)
                        </button>
                      </li>
                      <li>
                        <button className="side-item" onClick={() => { markNotificationsSeen(); setShowNotifications(false); selectTab('support'); }}>
                          {notifSnapshot?.support ?? newSupport} new client message{(notifSnapshot?.support ?? newSupport) === 1 ? '' : 's'} ({unreadSupport} total)
                        </button>
                      </li>
                      <li>
                        <button className="side-item" onClick={() => { markNotificationsSeen(); setShowNotifications(false); selectTab('prospects'); }}>
                          {eff.state.prospects.length} prospect{eff.state.prospects.length === 1 ? '' : 's'} in your list
                        </button>
                      </li>
                    </ul>
                  </div>
                )}
              </div>
              <details className="side-account-menu">
                <summary className="side-item" aria-label="Account menu"><NavIcon name="settings" /><span>Account</span></summary>
                <div className="side-account-pop">
                  <button className={`side-item${tab === 'referrals' && !studioAgent ? ' active' : ''}`} onClick={() => selectTab('referrals')}><NavIcon name="referrals" /><span>Referrals</span></button>
                  <button className={`side-item${tab === 'videos' && !studioAgent ? ' active' : ''}`} onClick={() => selectTab('videos')}><NavIcon name="videos" /><span>Client Tutorials</span></button>
                  <button className="side-item side-logout" onClick={p.onLogout}><NavIcon name="logout" /><span>Logout</span></button>
                </div>
              </details>
            </div>
          </aside>
        )}

        <main className="dash-main" tabIndex={-1}>
          {realMode && realStatus === 'loading' && (
            <div className="card wide">
              <h2>Loading your workspace…</h2>
              <p className="muted">Fetching your clients, agents, and leads.</p>
            </div>
          )}
          {realMode && realStatus === 'error' && (
            <div className="card wide">
              <h2>Your workspace could not be loaded</h2>
              <p className="muted">{realError}</p>
              <button className="btn primary" onClick={() => void loadReal(true)}>Retry</button>
            </div>
          )}
          {(!realMode || realStatus === 'ready') && (
            <>
              {realMode && realError && (
                <div className="card wide save-error-banner" role="alert">
                  <p className="err">{realError}</p>
                  <button className="btn small" onClick={() => void loadReal(true)}>Reload workspace</button>
                </div>
              )}
              {studioAgent ? (
                <AgentStudio
                  key={studioAgent.id}
                  entryTab={studioEntryTab}
                  agent={studioAgent}
                  client={eff.state.clients.find((c) => c.id === studioAgent.clientId)}
                  sources={eff.state.knowledgeSources}
                  leads={eff.state.leads.filter((l) => l.agentId === studioAgent.id)}
                  chats={eff.state.chatsByAgent?.[studioAgent.id] ?? []}
                  calls={eff.state.calls.filter((c) => c.agentId === studioAgent.id)}
                  onSave={eff.onSaveAgentFull}
                  onSetStatus={eff.onSetAgentStatus}
                  onAddSource={eff.onAddSource}
                  onUpdateSource={eff.onUpdateSource}
                  onAddContact={(name, phone, note) => eff.onAddAgentLead?.(studioAgent.id, studioAgent.clientId, name, phone, note)}
                  onToggleSource={eff.onToggleSource}
                  onDeleteSource={eff.onDeleteSource}
                  onOpenWidget={eff.onOpenWidget}
                  onOpenCall={eff.onOpenCall}
                  onOpenPortal={eff.onOpenPortal}
                  onOpenDialer={(clientId, agentId) => setDialerTarget({ clientId, agentId })}
                  onOpenAdvanced={() => selectTab('overview')}
                  onOpenVideos={() => selectTab('videos')}
                  onUpdateClient={eff.onUpdateClient}
                  onConnectExistingNumber={async (agentId, number) => {
                    const agent = eff.state.agents.find((x) => x.id === agentId);
                    if (!agent) return false;
                    const setup: PhoneSetup = { id: newUuid(), clientId: agent.clientId, agentId, kind: 'forwarding', country: 'United States', existingNumber: number, status: 'setup_pending', createdAt: todayStr(), demo: !realMode };
                    if (eff.onAddPhoneSetup) { await eff.onAddPhoneSetup(setup); }
                    return true;
                  }}
                  onBack={() => { setStudioId(null); setStudioEntryTab(null); }}
                  realMode={realMode}
                  sellerName={sellerName}
                />
              ) : (
                <>
                  {tab === 'home' && (
                    <AIHome
                      agentCount={eff.state.agents.length}
                      leadCount={eff.state.leads.length}
                      clientCount={eff.state.clients.length}
                      usageSummary={usageSummary}
                      sellerName={sellerName}
                      sellerId={sellerIdForLink || sellerEmail || 'demo'}
                      brandName={eff.state.brand.name}
                      landingLink={landingLink}
                      prospects={eff.state.prospects}
                      demoMode={p.demoMode}
                      onCreate={createGuidedAgent}
                      onCreated={openStudio}
                      onOpenAdvanced={() => selectTab('overview')}
                      onLogout={p.onLogout}
                    />
                  )}
                  {tab === 'overview' && (
                    <>
                      <div className="cta-row">
                        <button className="btn small ghost" onClick={() => selectTab('home')}>← Back to AI Home</button>
                      </div>
                      <h1>Advanced Dashboard</h1>
                      <div className="grid4">
                        <div className="card kpi"><span className="kpi-num">{eff.state.clients.length}</span><span>Clients</span></div>
                        <div className="card kpi"><span className="kpi-num">{activeAgents}</span><span>Active agents</span></div>
                        <div className="card kpi"><span className="kpi-num">{chatTotal}</span><span>Chats</span></div>
                        <div className="card kpi"><span className="kpi-num">{callTotal}</span><span>Test calls</span></div>
                      </div>
                      {p.callSyncError && (
                        <p className="voice-error" role="alert">{p.callSyncError}</p>
                      )}
                      <div className="card wide">
                        <h2>Your Platform Plan</h2>
                        <p className="big-num">
                          {formatPkr(effectiveYearlyFee(eff.state.settings))}/year{(p.demoMode || yearlyFeeIsFallback(eff.state.settings)) ? ' (indicative)' : ''}
                        </p>
                        <p className="muted">
                          {sanePkrFee(eff.state.settings.foundingFeePkr) !== null && <>{eff.state.settings.foundingLabel} is active (standard fee {formatPkr(sanePkrFee(eff.state.settings.yearlyFeePkr) ?? effectiveYearlyFee(eff.state.settings))}). </>}
                          Unlimited agents and clients. Platform AI included; own Gemini key optional (Settings).
                        </p>
                      </div>
                      <div className="card wide">
                        <h2>Monthly Revenue (Based on Seller Prices)</h2>
                        <p className="big-num">{formatMoney(monthlyRevenue, sellerCurrency())}</p>
                        <p className="muted">Total of your active client prices (pending/suspended excluded). Demo clients are tagged "Demo".</p>
                      </div>
                      <div className="card wide">
                        <h2>Usage — all clients</h2>
                        {(() => {
                          const u = computeUsage(eff.state);
                          return (
                            <>
                              <p className="big-num">{formatMinutes(u.totalCallMin * 60)}</p>
                              <p className="muted">
                                {u.totalCalls} calls · {u.totalChats} chats · {u.totalLeads} leads across {eff.state.clients.length} client{eff.state.clients.length === 1 ? '' : 's'}.
                                Real records only.
                              </p>
                              {u.perClient.length > 0 && (
                                <ul className="list">
                                  {u.perClient.map((cu) => (
                                    <li key={cu.clientId}>
                                      <strong>{cu.businessName}</strong> · {cu.calls} calls · {formatMinutes(cu.callSec)} · {cu.chats} chats · {cu.leads} leads
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </>
                          );
                        })()}
                      </div>
                      <div className="card wide">
                        <h2>Leads &amp; Prospects</h2>
                        <div className="cta-row">
                          <button className="btn" onClick={() => selectTab('leads')}>Leads ({eff.state.leads.length})</button>
                          <button className="btn" onClick={() => selectTab('prospects')}>Prospects ({eff.state.prospects.length})</button>
                        </div>
                      </div>
                      <div className="card wide">
                        <h2>Quick demo steps</h2>
                        <ol className="steps-list">
                          <li>Create the agent on AI Home (Call Agent, Chatbot, or Both).</li>
                          <li>Send the prospect the test link.</li>
                          <li>Configure voice, fields and widget in Studio, then publish.</li>
                          <li>Check widget demo, test call and portal in Clients.</li>
                        </ol>
                      </div>
                    </>
                  )}

                  {tab === 'agents' && <AgentsTab {...eff} draftId={sellerIdForLink || sellerEmail || 'demo'} onOpenStudio={openStudio} onCreateGuided={createGuidedAgent} onOpenDialer={(clientId, agentId) => setDialerTarget({ clientId, agentId })} onOpenVideos={() => selectTab('videos')} />}
                  {tab === 'numbers' && <NumbersTab {...eff} realMode={realMode} />}
                  {tab === 'prospects' && <ProspectsTab {...eff} draftId={sellerIdForLink || sellerEmail || 'demo'} />}
                  {tab === 'clients' && <ClientsTab {...eff} draftId={sellerIdForLink || sellerEmail || 'demo'} signupLink={signupLink} landingLink={landingLink} onDeleteClient={eff.onDeleteClient} />}
                  {tab === 'landing' && <LandingTab {...eff} />}
                  {tab === 'calendar' && <CalendarTab {...eff} />}
                  {tab === 'leads' && <LeadsTab {...eff} draftId={sellerIdForLink || sellerEmail || 'demo'} />}
                  {tab === 'payments' && <PaymentsTab {...eff} draftId={sellerIdForLink || sellerEmail || 'demo'} />}
                  {tab === 'billing' && <BillingTab {...eff} subscriptions={realMode ? subscriptions : []} onOpenClients={() => selectTab('clients')} />}
                  {tab === 'referrals' && <ReferralsTab {...eff} sellerId={sellerIdForLink} />}
                  {tab === 'videos' && <VideosTab />}
                  {tab === 'support' && <SupportTab {...eff} draftId={sellerIdForLink || sellerEmail || 'demo'} />}
                  {tab === 'settings' && <SettingsTab {...eff} sellerName={sellerName} sellerEmail={sellerEmail} sellerId={sellerIdForLink || sellerEmail || 'demo'} />}
                </>
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}


function isValidEmail(v: string): boolean {
  return strictEmailUsable(v);
}

function isValidPhone(v: string): boolean {
  return contactPhoneValid(v);
}

interface ClientFormDraft {
  name: string; contactName: string; contactEmail: string; contactPhone: string;
  type: BusinessType; phone: string; city: string; price: string; reviewUrl: string;
}
const CLIENT_TYPES: BusinessType[] = ['salon', 'clinic', 'restaurant', 'gym', 'other'];
function readClientDraft(draftId: string, scope: 'client-new' | 'client-edit' = 'client-new'): (ClientFormDraft & { editingId?: string }) | null {
  const d = loadTabDraft<Record<string, unknown>>(scope, draftId);
  if (!d || typeof d.name !== 'string') return null;
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  return {
    name: d.name, contactName: str(d.contactName), contactEmail: str(d.contactEmail),
    contactPhone: str(d.contactPhone),
    type: CLIENT_TYPES.includes(d.type as BusinessType) ? (d.type as BusinessType) : 'other',
    phone: str(d.phone), city: str(d.city), price: str(d.price) || '499', reviewUrl: str(d.reviewUrl),
    editingId: typeof d.editingId === 'string' && d.editingId ? d.editingId : undefined,
  };
}

function ClientsTab(p: Props & { draftId?: string }) {
  const draftId = p.draftId ?? 'demo';
  // Half-typed Add Client form survives tab switches / reload (2026-12-21).
  // An edit in progress (fields + which client) also survives leaving
  // for the portal preview / widget demo and coming back (2026-12-22);
  // before, only the half-typed new-client form was kept.
  const [savedEdit] = useState(() => { const d = readClientDraft(draftId, 'client-edit'); return d?.editingId ? d : null; });
  const [savedClient] = useState<ClientFormDraft | null>(() => savedEdit ?? readClientDraft(draftId));
  const [name, setName] = useState(savedClient?.name ?? '');
  const [contactName, setContactName] = useState(savedClient?.contactName ?? '');
  const [contactEmail, setContactEmail] = useState(savedClient?.contactEmail ?? '');
  const [contactPhone, setContactPhone] = useState(savedClient?.contactPhone ?? '');
  const [type, setType] = useState<BusinessType>(savedClient?.type ?? 'other');
  const [phone, setPhone] = useState(savedClient?.phone ?? '');
  const [city, setCity] = useState(savedClient?.city ?? '');
  const [price, setPrice] = useState(savedClient?.price ?? '499');
  const [reviewUrl, setReviewUrl] = useState(savedClient?.reviewUrl ?? '');
  const [editingId, setEditingId] = useState<string | null>(savedEdit?.editingId ?? null);
  useEffect(() => {
    // While editing an existing client, the stored new-client draft is
    // left untouched so Cancel/Save brings the half-typed form back;
    // the edit itself is kept in its own draft instead.
    if (editingId) {
      saveTabDraft('client-edit', draftId, { editingId, name, contactName, contactEmail, contactPhone, type, phone, city, price, reviewUrl }, false);
      return;
    }
    const empty = !name && !contactName && !contactEmail && !contactPhone && !phone && !city && !reviewUrl && type === 'other' && price === '499';
    saveTabDraft('client-new', draftId, { name, contactName, contactEmail, contactPhone, type, phone, city, price, reviewUrl }, empty);
  }, [name, contactName, contactEmail, contactPhone, type, phone, city, price, reviewUrl, editingId, draftId]);
  function restoreClientDraft() {
    clearTabDraft('client-edit', draftId);
    const d = readClientDraft(draftId);
    if (!d) { clearForm(); return; }
    setName(d.name); setContactName(d.contactName); setContactEmail(d.contactEmail);
    setContactPhone(d.contactPhone); setType(d.type); setPhone(d.phone);
    setCity(d.city); setPrice(d.price); setReviewUrl(d.reviewUrl);
    setEditingId(null);
  }
  const [msg, setMsg] = useState('');
  const [pendingMsg, setPendingMsg] = useState('');
  const [pendingBusyId, setPendingBusyId] = useState('');
  // Reactivate a suspended client (same status-update path as Approve):
  // without it a suspended client was stuck — tag + filter existed, but
  // no button anywhere set the status back to active.
  const [reactivateMsg, setReactivateMsg] = useState('');
  const [reactivateBusyId, setReactivateBusyId] = useState('');
  const [linkMsg, setLinkMsg] = useState('');
  const [err, setErr] = useState('');
  const clientFormRef = useRef<HTMLFormElement>(null);
  // Double-submit latch: the form only clears after the async save
  // settles, so a fast double-click/Enter used to add the client twice.
  const [savingClient, setSavingClient] = useState(false);
  const savingClientRef = useRef(false);
  // Usage per client (Step 4): real call minutes/chats/leads, no estimates.
  const usageByClient = new Map(computeUsage(p.state).perClient.map((u) => [u.clientId, u]));
  // List search/filter/sort (2026-12-23): the client list had none, so
  // finding one client meant scrolling the whole list. Persisted per
  // seller (list-ui draft) so a tab switch / reload / return keeps
  // the seller's place instead of resetting to All.
  const [savedListUi] = useState(() => loadListUiState(draftId));
  const [clientSearch, setClientSearch] = useState(savedListUi.clientsSearch);
  const [clientStatus, setClientStatus] = useState(savedListUi.clientsStatus);
  const [clientSort, setClientSort] = useState(savedListUi.clientsSort);
  useEffect(() => {
    saveListUiState(draftId, { clientsSearch: clientSearch, clientsStatus: clientStatus, clientsSort: clientSort });
  }, [clientSearch, clientStatus, clientSort, draftId]);
  const visibleClients = sortClientsForList(
    p.state.clients.filter((c) => {
      if (clientStatus === 'active' && !isActiveClient(c)) return false;
      if (clientStatus !== 'all' && clientStatus !== 'active' && c.status !== clientStatus) return false;
      const agentName = p.state.agents.find((a) => a.clientId === c.id)?.name;
      return listSearchMatches(
        [c.businessName, c.contactName, c.contactEmail, c.city, c.type, agentName, c.status ?? 'active'],
        [c.contactPhone, c.phone],
        clientSearch,
      );
    }),
    clientSort,
  );
  const clientsFiltered = Boolean(clientSearch.trim()) || clientStatus !== 'all';

  function clearForm() {
    setName(''); setContactName(''); setContactEmail(''); setContactPhone('');
    setPhone(''); setCity(''); setPrice('499'); setType('other');
    setReviewUrl('');
    setEditingId(null);
  }

  function startEdit(c: Client) {
    setName(c.businessName);
    setContactName(c.contactName ?? '');
    setContactEmail(c.contactEmail ?? '');
    setContactPhone(c.contactPhone ?? '');
    setType(c.type);
    setPhone(c.phone === '—' ? '' : c.phone);
    setCity(c.city === '—' ? '' : c.city);
    setPrice(String(c.monthlyPrice));
    setReviewUrl(c.reviewUrl ?? '');
    setEditingId(c.id);
    setMsg('');
    setErr('');
    // The form sits above the client list: without scrolling, Edit on a
    // long list looks like a dead button.
    requestAnimationFrame(() => {
      clientFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      clientFormRef.current?.querySelector<HTMLInputElement>('input')?.focus({ preventScroll: true });
    });
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (savingClientRef.current) return;
    setMsg('');
    if (!name.trim()) {
      setErr('Business name is required.');
      return;
    }
    if (contactEmail.trim() && !isValidEmail(contactEmail)) {
      setErr('Please enter a valid contact email address.');
      return;
    }
    if (contactPhone.trim() && !isValidPhone(contactPhone)) {
      setErr('Please enter a valid contact phone / WhatsApp number (digits only, 7–15 digits).');
      return;
    }
    if (phone.trim() && !isValidPhone(phone)) {
      setErr('Please enter a valid business phone number (digits only, 7–15 digits).');
      return;
    }
    const duplicateIssue = duplicateClientEmailIssue(p.state.clients, contactEmail, editingId);
    if (duplicateIssue) {
      setErr(duplicateIssue);
      return;
    }
    const priceIssue = monthlyPriceIssue(price);
    if (priceIssue) {
      setErr(priceIssue);
      return;
    }
    const reviewCheck = normalizeWebsiteUrl(reviewUrl, 'Google review link');
    if (!reviewCheck.ok) {
      setErr(reviewCheck.error);
      return;
    }
    setErr('');
    const fields = {
      businessName: name.trim(),
      type,
      // Business phone falls back to the contact number so the row always
      // has a reachable number (clients.phone is NOT NULL in real mode).
      phone: phone.trim() || contactPhone.trim() || '—',
      city: city.trim() || '—',
      monthlyPrice: Number(price),
    };
    if (editingId && p.state.clients.length > 0 && !p.state.clients.some((c) => c.id === editingId)) {
      // Restored edit for a client that no longer exists (deleted
      // elsewhere): never save into a ghost row.
      clearTabDraft('client-edit', draftId);
      restoreClientDraft();
      setErr('That client no longer exists, so the edit was discarded.');
      return;
    }
    savingClientRef.current = true;
    setSavingClient(true);
    if (editingId) {
      // Empty strings clear stored contact values (data.ts maps them to null).
      const editId = editingId;
      void (async () => {
        try {
          const ok = await p.onUpdateClient?.(editId, {
            ...fields,
            contactName: contactName.trim(),
            contactEmail: contactEmail.trim(),
            contactPhone: contactPhone.trim(),
            reviewUrl: normalizeWebsiteUrl(reviewUrl, 'Google review link').ok ? (normalizeWebsiteUrl(reviewUrl, 'Google review link') as { value: string }).value : reviewUrl.trim(),
          });
          if (ok === false) { setErr('Client could not be saved — your edits are still here. Fix the error above and save again.'); return; }
          restoreClientDraft();
          setMsg('Client updated.');
        } catch {
          setErr('Client could not be saved — your edits are still here. Please try again.');
        } finally {
          savingClientRef.current = false;
          setSavingClient(false);
        }
      })();
      return;
    }
    let created: CreatedRecord;
    try {
      created = p.onAddClient({
        ...fields,
        contactName: contactName.trim() || undefined,
        contactEmail: contactEmail.trim() || undefined,
        contactPhone: contactPhone.trim() || undefined,
        reviewUrl: (normalizeWebsiteUrl(reviewUrl, 'Google review link') as { value?: string }).value || undefined,
      });
    } catch {
      savingClientRef.current = false;
      setSavingClient(false);
      setErr('Client could not be added — your entries are still here. Please try again.');
      return;
    }
    void (async () => {
      try {
        const ok = created.saveDone ? await created.saveDone : true;
        if (!ok) { setErr('Client could not be added — your entries are still here. Fix the error above and add again.'); return; }
        clearForm();
        setMsg('Client added. Now create their agent from AI Home or AI Agents.');
      } catch {
        setErr('Client could not be added — your entries are still here. Please try again.');
      } finally {
        savingClientRef.current = false;
        setSavingClient(false);
      }
    })();
  }

  return (
    <>
      <div className="page-head">
        <h1>Clients</h1>
      </div>
      {/* Client self-signup (Step 3): share this link and businesses sign
          themselves up. Requests land here as 'pending' — approve before
          the client can sign in to the portal. The link is shown once,
          in the copy field. */}
      <div className="card wide">
        <h2>Client signup link</h2>
        <p className="muted">Share with a business — they sign up, you approve. No sign-in before approval.</p>
        {p.signupLink ? (
          <>
            <div className="cta-row link-row">
              <textarea className="link-url-field" value={p.signupLink} readOnly rows={2} aria-label="Client signup link" />
              <button className="btn small" type="button" onClick={async () => setLinkMsg((await copyText(p.signupLink ?? '')) ? 'Signup link copied.' : 'Copy failed — select the link and copy it manually.')}>Copy signup link</button>
            </div>
          </>
        ) : (
          <p className="muted small">The signup link appears once your workspace has loaded.</p>
        )}
        {linkMsg && <p className="ok">{linkMsg}</p>}
        <h3 style={{ marginTop: 18 }}>Your landing page</h3>
        <p className="muted">Your branded page for businesses; it sends them to the signup link. Set brand name/logo in Settings.</p>
        {p.landingLink ? (
          <>
            <div className="cta-row link-row">
              <textarea className="link-url-field" value={p.landingLink} readOnly rows={2} aria-label="Your landing page link" />
              <button className="btn small" type="button" onClick={async () => setLinkMsg((await copyText(p.landingLink ?? '')) ? 'Landing page link copied.' : 'Copy failed — select the link and copy it manually.')}>Copy landing page link</button>
              <a className="btn small" href={p.landingLink} target="_blank" rel="noreferrer">Open</a>
            </div>
          </>
        ) : (
          <p className="muted small">The landing page link appears once your workspace has loaded.</p>
        )}
      </div>

      <form className="card wide" onSubmit={submit} ref={clientFormRef}>
        <h2>{editingId ? 'Edit Client' : 'Add New Client'}</h2>
        <p className="muted">Visible to you and the platform owner.</p>
        <div className="form-grid">
          <label>Business name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Bright Services" /></label>
          <label>Contact person name<input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="e.g. Ayesha Khan" /></label>
          <label>Contact email<input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="owner@business.com" /></label>
          <label>Contact phone / WhatsApp<input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="+1 555 000 0000 / +44 20 0000 0000" /></label>
          <label>Industry
            <select value={type} onChange={(e) => setType(e.target.value as BusinessType)}>
              <option value="salon">Salon</option>
              <option value="clinic">Clinic</option>
              <option value="restaurant">Restaurant</option>
              <option value="gym">Gym</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label>Business phone<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="+1 555 000 0000 / +44 20 0000 0000" /></label>
          <label>City<input value={city} onChange={(e) => setCity(e.target.value)} placeholder="London / New York / Dubai" /></label>
          <label>Monthly price (USD)<input type="number" min="0" value={price} onChange={(e) => setPrice(e.target.value)} />
            <span className="muted small">Default $499/month.</span>
          </label>
          <label>Google review link<input type="text" inputMode="url" value={reviewUrl} onChange={(e) => setReviewUrl(e.target.value)} placeholder="g.page/…/review" /></label>
        </div>
        <div className="cta-row">
          <button className="btn primary" type="submit" disabled={savingClient}>{savingClient ? 'Saving…' : editingId ? 'Save Changes' : 'Add Client'}</button>
          {editingId && (
            <button className="btn ghost" type="button" onClick={() => { restoreClientDraft(); setMsg(''); setErr(''); }}>Cancel</button>
          )}
        </div>
        {err && <p className="err">{err}</p>}
        {msg && <p className="ok">{msg}</p>}
      </form>

      {p.state.clients.some((c) => c.status === 'pending') && (
        <div className="card wide">
          <h2>Signup requests — waiting for approval ({p.state.clients.filter((c) => c.status === 'pending').length})</h2>
          <p className="muted">Approve to allow portal sign-in. Reject removes the request.</p>
          {pendingMsg && <p className="ok feedback-banner" role="status">{pendingMsg}</p>}
          <ul className="list">
            {p.state.clients.filter((c) => c.status === 'pending').map((c) => {
              const dupNote = pendingClientDuplicateNote(p.state.clients, c);
              return (
              <li key={c.id} className="client-row">
                <div className="client-main">
                  <strong>{c.businessName}</strong> <span className="tag">Pending approval</span>
                  {dupNote && <span className="tag">Possible duplicate</span>}
                  <div className="muted small">Contact: {[c.contactName, c.contactPhone, c.contactEmail].filter(Boolean).join(' · ') || '—'}</div>
                  <div className="muted">{c.type} · {c.city} · {c.phone}</div>
                  {dupNote && <div className="muted small">{dupNote}</div>}
                </div>
                <div className="row-actions">
                  <button className="btn small primary" disabled={pendingBusyId === c.id} onClick={async () => { if (pendingBusyId) return; setPendingBusyId(c.id); setPendingMsg(''); try { const ok = await p.onUpdateClient?.(c.id, { status: 'active' }); setPendingMsg(ok === false ? `${c.businessName} could not be approved — see the error above and try again.` : `${c.businessName} approved — they can now sign in to their portal.`); } catch { setPendingMsg(`${c.businessName} could not be approved — please try again.`); } finally { setPendingBusyId(''); } }}>{pendingBusyId === c.id ? 'Working…' : 'Approve'}</button>
                  <button
                    className="btn small"
                    disabled={pendingBusyId === c.id}
                    onClick={async () => {
                      if (pendingBusyId) return;
                      if (!window.confirm(`Reject ${c.businessName}'s signup request? This removes the request.`)) return;
                      setPendingBusyId(c.id);
                      setPendingMsg('');
                      try {
                        const ok = p.onDeleteClient ? await p.onDeleteClient(c.id) : await p.onUpdateClient?.(c.id, { status: 'suspended' });
                        setPendingMsg(ok === false ? 'Signup request could not be rejected — see the error above and try again.' : 'Signup request rejected.');
                      } catch {
                        setPendingMsg('Signup request could not be rejected — please try again.');
                      } finally {
                        setPendingBusyId('');
                      }
                    }}
                  >Reject</button>
                </div>
              </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="card wide">
        <h2>Clients ({clientsFiltered ? `${visibleClients.length} of ${p.state.clients.length}` : p.state.clients.length})</h2>
        {reactivateMsg && <p className="ok feedback-banner" role="status">{reactivateMsg}</p>}
        {p.state.clients.length === 0 && <p className="muted">No clients yet — add your first client with the form above, or share the signup link and approve their request here.</p>}
        {p.state.clients.length > 0 && (
          <>
            <input
              value={clientSearch}
              onChange={(e) => setClientSearch(e.target.value)}
              placeholder="Search clients by business, contact, city or phone..."
              aria-label="Search clients"
              style={{ marginTop: 12 }}
            />
            <div className="filter-row" role="group" aria-label="Filter clients by status">
              {([
                ['all', 'All'],
                ['active', 'Active'],
                ['pending', 'Pending approval'],
                ['suspended', 'Suspended'],
              ] as const).map(([v, label]) => (
                <button key={v} type="button" className={`filter-pill ${clientStatus === v ? 'active' : ''}`} onClick={() => setClientStatus(v)}>{label}</button>
              ))}
              <label className="muted small">Sort{' '}
                <select value={clientSort} onChange={(e) => setClientSort(e.target.value as typeof clientSort)} aria-label="Sort clients">
                  <option value="default">Default order</option>
                  <option value="name">Business name (A–Z)</option>
                  <option value="price-high">Monthly price (high to low)</option>
                  <option value="price-low">Monthly price (low to high)</option>
                </select>
              </label>
            </div>
          </>
        )}
        {visibleClients.length === 0 && p.state.clients.length > 0 && (
          <p className="muted">
            No clients match this search or filter.{' '}
            <button className="btn small" type="button" onClick={() => { setClientSearch(''); setClientStatus('all'); setClientSort('default'); }}>Clear search &amp; filters</button>
          </p>
        )}
        <ul className="list">
          {visibleClients.map((c) => {
            const agent = p.state.agents.find((a) => a.clientId === c.id);
            const contactLine = [c.contactName, c.contactPhone, c.contactEmail].filter(Boolean).join(' · ');
            return (
              <li key={c.id} className="client-row">
                <div className="client-main">
                  <strong>{c.businessName}</strong> {c.demo && <span className="tag">Demo</span>}
                  {c.status === 'pending' && <span className="tag">Pending approval</span>}
                  {c.status === 'suspended' && <span className="tag">Suspended</span>}
                  {contactLine && <div className="muted small">Contact: {contactLine}</div>}
                  <div className="muted">{c.type} · {c.city} · {c.phone} · Agent: {agent ? `${agent.name} (${statusBadge(agent)})` : 'not created yet'}</div>
                  {(() => {
                    const u = usageByClient.get(c.id);
                    if (!u || (u.calls === 0 && u.chats === 0 && u.leads === 0)) return null;
                    return (
                      <div className="muted small">Usage: {u.calls} calls · {formatMinutes(u.callSec)} · {u.chats} chats · {u.leads} leads</div>
                    );
                  })()}
                </div>
                <PriceEditor price={c.monthlyPrice} onSave={(v) => p.onSetPrice(c.id, v)} />
                <div className="row-actions">
                  {c.status === 'suspended' && p.onUpdateClient && (
                    <button className="btn small primary" disabled={reactivateBusyId === c.id} onClick={async () => { if (reactivateBusyId) return; setReactivateBusyId(c.id); setReactivateMsg(''); try { const ok = await p.onUpdateClient?.(c.id, { status: 'active' }); setReactivateMsg(ok === false ? `${c.businessName} could not be reactivated — see the error above and try again.` : `${c.businessName} reactivated — they can sign in to their portal again.`); } catch { setReactivateMsg(`${c.businessName} could not be reactivated — please try again.`); } finally { setReactivateBusyId(''); } }}>{reactivateBusyId === c.id ? 'Working…' : 'Reactivate'}</button>
                  )}
                  {p.onUpdateClient && (
                    <button className="btn small" onClick={() => startEdit(c)}>Edit</button>
                  )}
                  <button className="btn small" disabled={!agent} title={agent ? undefined : 'Create an agent for this client first (AI Agents tab)'} onClick={() => agent && p.onOpenWidget(c.id, agent.id)}>Widget demo</button>
                  <button className="btn small" disabled={!agent} title={agent ? undefined : 'Create an agent for this client first (AI Agents tab)'} onClick={() => agent && p.onOpenCall(c.id, agent.id)}>Test call</button>
                  <button className="btn small" onClick={() => p.onOpenPortal(c.id)}>Client portal</button>
                </div>
                <ClientAccessBox client={c} dataMode={p.dataMode} />
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

function PriceEditor({ price, onSave }: { price: number; onSave: (v: number) => Promise<boolean> | void }) {
  const [val, setVal] = useState(String(price));
  const [state, setState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle');
  // Follow the stored price when it changes elsewhere (or reverts after
  // a failed save reloads the workspace) — never show a price the
  // server does not hold.
  useEffect(() => { setVal(String(price)); }, [price]);
  return (
    <div className="price-editor">
      <label>Price / month
        <input type="number" min="0" value={val} disabled={state === 'saving'} onChange={(e) => { setVal(e.target.value); setState('idle'); }} />
      </label>
      <button
        className="btn small"
        disabled={state === 'saving'}
        onClick={async () => {
          if (monthlyPriceIssue(val)) { setState('failed'); return; }
          setState('saving');
          try {
            const ok = await onSave(Number(val));
            setState(ok === false ? 'failed' : 'saved');
          } catch {
            setState('failed');
          }
        }}
      >
        {state === 'saving' ? 'Saving…' : state === 'saved' ? 'Saved ✓' : state === 'failed' ? 'Not saved — check price' : 'Save Price'}
      </button>
    </div>
  );
}

function statusBadge(a: Agent): string {
  return a.status === 'active' ? 'Active' : a.status === 'paused' ? 'Paused' : 'Draft';
}

function ClientAccessBox({ client, dataMode }: { client: Client; dataMode: string }) {
  const [msg, setMsg] = useState('');
  const link = portalLinkFor(client.id);
  const realMode = dataMode === 'supabase';
  const linked = realMode && Boolean(client.userId);
  // LIVE-TEST FIX (2026-12-07): both buttons were gated on contactEmail,
  // so with an empty email NEITHER button showed — only "Copy Portal Link".
  // WhatsApp only needs a phone number; only Email needs the email. The
  // email is still required for the client to SIGN IN (the claim matches
  // on contact_email), and the text below says so when it is missing.
  const waTo = client.contactPhone || client.phone;
  const canWhatsApp = Boolean(waDigits(waTo));
  const canEmail = strictEmailUsable(client.contactEmail ?? '');
  const emailUnusable = Boolean(client.contactEmail?.trim()) && !canEmail;
  const whatsappUnusable = !canWhatsApp && Boolean(waTo?.trim()) && waTo.trim() !== '—';
  const invite = portalInviteText(client, link);
  return (
    <div className="client-access">
      <div className="muted small">
        <strong>Client access: </strong>
        {!realMode
          ? 'Demo mode — the portal opens in this browser.'
          : linked
            ? `Linked — ${client.contactEmail ?? 'client'} can sign in and see their portal.`
            : canEmail
              ? 'Not linked yet — send portal access below; client signs up with the contact email.'
              : canWhatsApp
                ? 'Not linked yet — send the portal link on WhatsApp, then add the client\u2019s contact email (Edit) so they can sign in.'
                : 'Add a contact email or WhatsApp number first (Edit) — email is needed to sign in.'}
      </div>
      <div className="row-actions">
        <button className="btn small" onClick={async () => setMsg((await copyText(link)) ? 'Portal link copied.' : 'Copy failed.')}>Copy Portal Link</button>
        {canWhatsApp && (
          <a className="btn small" href={`https://wa.me/${waDigits(waTo)}?text=${encodeURIComponent(invite)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
        )}
        {canEmail && (
          <a className="btn small" href={`mailto:${client.contactEmail}?subject=${encodeURIComponent('Your AI agent portal is ready')}&body=${encodeURIComponent(invite)}`}>Send by Email</a>
        )}
      </div>
      {emailUnusable && <p className="muted small">The saved contact email does not look valid, so no email invite can be sent — fix it with Edit above.</p>}
      {whatsappUnusable && <p className="muted small">WhatsApp needs the number with its country code (e.g. +92 300 …) — fix it with Edit above.</p>}
      {msg && <p className="ok">{msg}</p>}
    </div>
  );
}

function SettingsTab(p: Props & { sellerName: string; sellerEmail: string; sellerId: string }) {
  // Unsaved non-sensitive edits survive tab switches / reload (2026-12-21).
  // pickSettingsDraft is an allow-list: payment details and the own AI key
  // below are never persisted in the browser, on purpose.
  const [savedSettings] = useState(() => {
    const d = loadTabDraft<Record<string, unknown>>('settings', p.sellerId);
    return d ? pickSettingsDraft(d) : null;
  });
  const [brandName, setBrandName] = useState(savedSettings?.brandName ?? p.state.brand.name);
  // An oversized logo is dropped from the draft (see pickSettingsDraft);
  // never let that blank a saved data-URL logo on restore.
  const [logoUrl, setLogoUrl] = useState(savedSettings && (savedSettings.logoUrl || p.state.brand.logoUrl.length <= 700_000) ? savedSettings.logoUrl : p.state.brand.logoUrl);
  const savedAccent = MONO_SHADES.some((x) => x.value === p.state.brand.accent) ? p.state.brand.accent : '#111111';
  const [accent, setAccent] = useState(savedSettings && MONO_SHADES.some((x) => x.value === savedSettings.accent) ? savedSettings.accent : savedAccent);
  const [saved, setSaved] = useState('');
  const [savedFailed, setSavedFailed] = useState(false);
  // Logo preview load state: Settings had no preview at all, so a
  // logo URL that 404s saved happily and clients saw a broken image.
  const [logoBroken, setLogoBroken] = useState(false);
  const [currencyMsg, setCurrencyMsg] = useState('');
  const [settingsSaving, setSettingsSaving] = useState(false);
  const settingsSavingRef = useRef(false);
  // AI answers (Batch 9, secure): agents answer from the platform Gemini
  // key when it is configured, otherwise from keyword matching. A seller's
  // OWN key is NOT entered anywhere in this app — keys are never stored in
  // the browser (no localStorage, no Supabase table the frontend can read),
  // because anything in the browser can be stolen from devtools. Seller-key
  // storage arrives in Phase 2 as encrypted server-side storage behind a
  // server proxy; the browser will only ever see "key set / not set".
  const [, setAiKeyConfigured] = useState<boolean>(() => isGeminiConfigured());
  useEffect(() => {
    let active = true;
    void initGeminiStatus().then(() => {
      if (active) setAiKeyConfigured(isGeminiConfigured());
    });
    return () => {
      active = false;
    };
  }, []);
  const aiProxyStatus = getGeminiProxyStatus();
  // Payment details (Batch 5): shown on the seller's payment links so a
  // client knows where to pay by JazzCash, Easypaisa or bank.
  const [payJazzcash, setPayJazzcash] = useState(p.state.brand.payJazzcash ?? '');
  const [payEasypaisa, setPayEasypaisa] = useState(p.state.brand.payEasypaisa ?? '');
  const [payBankName, setPayBankName] = useState(p.state.brand.payBankName ?? '');
  const [payAccountTitle, setPayAccountTitle] = useState(p.state.brand.payAccountTitle ?? '');
  const [payAccountNumber, setPayAccountNumber] = useState(p.state.brand.payAccountNumber ?? '');
  // Batch 6: Google Calendar email (Step 6), custom domain (Step 7),
  // WhatsApp number (Step 8). Statuses stay honest: nothing here claims a
  // live connection — verification/sync are Phase 2.
  const [calEmail, setCalEmail] = useState(savedSettings?.calEmail ?? p.state.brand.googleCalendarEmail ?? '');
  const [domain, setDomain] = useState(savedSettings?.domain ?? p.state.brand.customDomain ?? '');
  const [waNumber, setWaNumber] = useState(savedSettings?.waNumber ?? p.state.brand.whatsappNumber ?? '');
  useEffect(() => {
    const b = p.state.brand;
    const unchanged = brandName === b.name && logoUrl === b.logoUrl && accent === savedAccent
      && calEmail === (b.googleCalendarEmail ?? '') && domain === (b.customDomain ?? '')
      && waNumber === (b.whatsappNumber ?? '');
    saveTabDraft('settings', p.sellerId,
      pickSettingsDraft({ brandName, logoUrl, accent, calEmail, domain, waNumber }) as unknown as Record<string, unknown>,
      unchanged);
  }, [brandName, logoUrl, accent, calEmail, domain, waNumber, p.sellerId, p.state.brand, savedAccent]);
  // Wave 5: seller's OWN Gemini key — typed here, sent once to the
  // seller-keys Edge Function, stored encrypted server-side only. The
  // input is cleared after every save attempt; status never shows a key.
  const [ownKey, setOwnKey] = useState('');
  const [ownKeyStatus, setOwnKeyStatus] = useState<SellerKeyStatus | null>(null);
  const [ownKeyMsg, setOwnKeyMsg] = useState('');
  const [ownKeyFailed, setOwnKeyFailed] = useState(false);
  const [ownKeyBusy, setOwnKeyBusy] = useState(false);
  useEffect(() => {
    if (!isSupabaseConfigured || p.demoMode) return;
    let active = true;
    // A failed status load must not silently read as "Using platform
    // AI, paste your key" — say the status could not be checked.
    void getSellerKeyStatus().then((r) => {
      if (!active) return;
      if (r.ok) setOwnKeyStatus(r.value);
      else { setOwnKeyFailed(true); setOwnKeyMsg(`Your saved-key status could not be checked. ${r.message}`); }
    });
    return () => { active = false; };
  }, []);
  // Custom-domain DNS TXT check: the server (domain-verify Edge
  // Function) verifies the SAVED domain and is the only path that can
  // save domain_status='verified'; the browser check is only a fallback
  // while that function is not deployed, and then the status honestly
  // stays Pending platform activation.
  const [domainCheck, setDomainCheck] = useState<DomainCheckResult | null>(null);
  const [domainCheckBusy, setDomainCheckBusy] = useState(false);
  const [domainVerifyMsg, setDomainVerifyMsg] = useState('');
  const [domainMsgFailed, setDomainMsgFailed] = useState(false);
  const domainCheckSeqRef = useRef(0);
  // Set when the server confirms verification in this session, so the
  // status line (and a later Settings save) does not fall back to the
  // stale loaded 'pending' and un-verify the domain.
  const [domainVerifiedNow, setDomainVerifiedNow] = useState(false);
  const savedDomainNorm = p.state.brand.customDomain ? normalizeDomain(p.state.brand.customDomain) : null;
  // The DNS record + Check button verify the SAVED domain. When the
  // typed domain differs, showing them would let a check of the old
  // domain read as a verdict on the new one — hide until saved.
  const typedDomainNorm = domain.trim() ? normalizeDomain(domain) : null;
  const savedDomainValue = savedDomainNorm?.ok ? savedDomainNorm.domain : null;
  const domainChanged = Boolean(p.state.brand.customDomain)
    && (!typedDomainNorm?.ok || typedDomainNorm.domain !== savedDomainValue);
  const dnsInstructions = !domainChanged && savedDomainNorm?.ok && p.sellerId && p.sellerId !== 'demo'
    ? domainDnsInstructions(savedDomainNorm.domain, p.sellerId)
    : null;
  // Unsaved-edit indicator: draft-restored fields otherwise look
  // exactly like saved ones, and payment details (never drafted, on
  // purpose) vanish on a tab switch without any warning.
  const settingsDirty = brandName.trim() !== p.state.brand.name
    || logoUrl.trim() !== (p.state.brand.logoUrl ?? '')
    || accent !== savedAccent
    || payJazzcash.trim() !== (p.state.brand.payJazzcash ?? '')
    || payEasypaisa.trim() !== (p.state.brand.payEasypaisa ?? '')
    || payBankName.trim() !== (p.state.brand.payBankName ?? '')
    || payAccountTitle.trim() !== (p.state.brand.payAccountTitle ?? '')
    || payAccountNumber.trim() !== (p.state.brand.payAccountNumber ?? '')
    || calEmail.trim() !== (p.state.brand.googleCalendarEmail ?? '')
    || domainChanged
    || (!p.state.brand.customDomain && domain.trim() !== '')
    || waNumber.trim() !== (p.state.brand.whatsappNumber ?? '');

  return (
    <>
    <div className="card wide">
      <h2>Settings</h2>
      <p className="muted">Your account and the brand clients see.</p>
      <div className="form-grid">
        <label>Your name
          <input value={p.sellerName} readOnly aria-label="Your name" />
        </label>
        <label className="span-2">Your email
          <input value={p.sellerEmail} readOnly aria-label="Your email" />
        </label>
        <label>Brand name
          <input value={brandName} onChange={(e) => setBrandName(e.target.value)} aria-label="Brand name" />
        </label>
        <label>Logo URL
          <input value={logoUrl} onChange={(e) => { setLogoUrl(e.target.value); setLogoBroken(false); }} placeholder="https://…" aria-label="Logo URL" />
        </label>
        {logoUrl.trim() && (
          <div className="brand-preview" style={{ background: accent }}>
            {!logoBroken && <img src={logoUrl.trim()} alt="Brand logo preview" onError={() => setLogoBroken(true)} />}
            <span>{logoBroken ? 'This logo could not be loaded — clients would see a broken image. Check the URL before saving.' : `${brandName.trim() || 'Brand'} — logo preview${logoUrl.trim() !== (p.state.brand.logoUrl ?? '') ? ' (unsaved)' : ''}`}</span>
          </div>
        )}
        <label>Accent shade (black/grey)
          <select value={accent} onChange={(e) => setAccent(e.target.value)} aria-label="Accent colour">
            {MONO_SHADES.map((x) => <option key={x.value} value={x.value}>{x.label}</option>)}
          </select>
        </label>
      </div>
      <h3>AI answers — Gemini</h3>
      <p className="muted">{
        aiProxyStatus === 'verified'
          ? 'Server proxy verified — AI answers are served server-side; the platform key stays on the server.'
          : aiProxyStatus === 'configured'
            ? 'Server proxy configured — the first AI answer this session verifies it. Keyword matching until then.'
            : aiProxyStatus === 'unavailable'
              ? 'Setup pending — platform AI is not responding right now. Keyword matching meanwhile; please try again later.'
              : 'Setup pending — platform AI is not switched on yet. Until then, keyword matching.'
      } Seller keys are stored encrypted server-side only, never in the browser.</p>
      <h3>Your own AI key (optional)</h3>
      <p className="muted">{
        !isSupabaseConfigured || p.demoMode
          ? 'Demo mode — own key needs the live server.'
          : ownKeyStatus?.set
            ? `Your key is saved encrypted on the server${ownKeyStatus.updatedAt ? ` (saved ${ownKeyStatus.updatedAt.slice(0, 10)})` : ''}, never shown again. Paste a new key to replace it.`
            : ownKeyStatus && !ownKeyStatus.configured
              ? 'Setup pending — saving your own key is not enabled on the server yet. Platform AI is used meanwhile.'
              : 'Using platform AI. Paste your own Gemini key to use your own quota — stored encrypted on the server, never in this browser.'
      }</p>
      {isSupabaseConfigured && !p.demoMode && (
        <div className="form-grid">
          <label>Gemini API key
            <input type="password" autoComplete="off" value={ownKey} disabled={ownKeyBusy || (ownKeyStatus !== null && !ownKeyStatus.configured)} onChange={(e) => setOwnKey(e.target.value)} placeholder="Paste key, then Save key" aria-label="Your Gemini API key" />
          </label>
        </div>
      )}
      {isSupabaseConfigured && !p.demoMode && (
        <div className="cta-row">
          <button className="btn" disabled={ownKeyBusy || !ownKey.trim() || (ownKeyStatus !== null && !ownKeyStatus.configured)} onClick={async () => {
            setOwnKeyBusy(true); setOwnKeyMsg(''); setOwnKeyFailed(false);
            const r = await setSellerKey(ownKey);
            setOwnKey(''); setOwnKeyBusy(false);
            if (r.ok) { setOwnKeyStatus(r.value); setOwnKeyMsg('Your AI key is saved on the server.'); }
            else { setOwnKeyFailed(true); setOwnKeyMsg(r.message); }
          }}>Save key</button>
          {ownKeyStatus?.set && (
            <button className="btn" disabled={ownKeyBusy} onClick={async () => {
              if (!window.confirm('Remove your saved AI key? The platform AI key will be used again.')) return;
              setOwnKeyBusy(true); setOwnKeyMsg(''); setOwnKeyFailed(false);
              const r = await deleteSellerKey();
              setOwnKeyBusy(false);
              if (r.ok) { setOwnKeyStatus(r.value); setOwnKeyMsg('Your AI key was removed. The platform AI key is used again.'); }
              else { setOwnKeyFailed(true); setOwnKeyMsg(r.message); }
            }}>Remove my key</button>
          )}
          {ownKeyMsg && <p className={ownKeyFailed ? 'err' : 'ok'} role={ownKeyFailed ? 'alert' : 'status'}>{ownKeyMsg}</p>}
        </div>
      )}
      <h3>Payment details — shown on your payment links</h3>
      <p className="muted">Shown on your payment links (USD). Bank transfer first; card (Stripe) and PayPal are Setup pending. Empty fields are hidden.</p>
      <div className="form-grid"><CurrencySelect value={sellerCurrency()} onChange={(c) => { setSellerCurrency(c); setCurrencyMsg(`Billing currency set to ${c}.`); }} label="Your billing currency" /></div>
      {currencyMsg && <p className="ok" role="status">{currencyMsg}</p>}
      <div className="form-grid">
        <label>Bank name
          <input value={payBankName} onChange={(e) => setPayBankName(e.target.value)} placeholder="e.g. Chase / Barclays / Emirates NBD" aria-label="Bank name" />
        </label>
        <label>Account title
          <input value={payAccountTitle} onChange={(e) => setPayAccountTitle(e.target.value)} placeholder="Account holder name" aria-label="Account title" />
        </label>
        <label>Account number / IBAN
          <input value={payAccountNumber} onChange={(e) => setPayAccountNumber(e.target.value)} placeholder="Account number / IBAN / sort code" aria-label="Account number" />
        </label>
        <label>JazzCash number (Pakistan, optional)
          <input value={payJazzcash} onChange={(e) => setPayJazzcash(e.target.value)} placeholder="+92 300 0000000" aria-label="JazzCash number" />
        </label>
        <label>Easypaisa number (Pakistan, optional)
          <input value={payEasypaisa} onChange={(e) => setPayEasypaisa(e.target.value)} placeholder="+92 345 0000000" aria-label="Easypaisa number" />
        </label>
      </div>
      <h3>Google Calendar — bookings</h3>
      <p className="muted">Bookings are saved in the app. Live Google Calendar sync needs Google sign-in — Setup pending.</p>
      <div className="form-grid">
        <label>Google Calendar email
          <input value={calEmail} onChange={(e) => setCalEmail(e.target.value)} placeholder="you@gmail.com" aria-label="Google Calendar email" />
        </label>
      </div>
      <h3>Custom domain</h3>
      <p className="muted">
        Status: <strong>{!p.state.brand.customDomain ? 'No domain set' : domainChanged ? 'Changed — save to record it as Pending verification' : p.state.brand.domainStatus === 'verified' || domainVerifiedNow ? 'Verified' : 'Pending verification'}</strong> — add the DNS record below to verify. Verified confirms DNS control only; the domain does not serve your pages yet.
      </p>
      <div className="form-grid">
        <label>Custom domain
          <input value={domain} onChange={(e) => { domainCheckSeqRef.current += 1; setDomain(e.target.value); setDomainCheck(null); setDomainVerifyMsg(''); setDomainMsgFailed(false); }} placeholder="e.g. agents.yourbusiness.com" aria-label="Custom domain" />
        </label>
      </div>
      {dnsInstructions ? (
        <div>
          <p className="muted small">
            Add this DNS record at your provider, then check:
            type <strong>{dnsInstructions.type}</strong>, host <strong>{dnsInstructions.hostField}</strong>, value <strong>{dnsInstructions.value}</strong>.
            Exact match marks it <strong>Verified</strong>. If server verification is off, the check is browser-only and it stays <strong>Pending platform activation</strong> — not serving pages yet.
          </p>
          <div className="cta-row">
            <button className="btn small" disabled={domainCheckBusy} onClick={async () => {
              const seq = domainCheckSeqRef.current + 1;
              domainCheckSeqRef.current = seq;
              setDomainCheckBusy(true); setDomainVerifyMsg(''); setDomainMsgFailed(false); setDomainCheck(null);
              const outcome = await verifyDomainOnServer();
              // Domain edited mid-check: this verdict is for the old
              // saved domain — never present it for the new one.
              if (seq !== domainCheckSeqRef.current) { setDomainCheckBusy(false); return; }
              if (outcome.kind === 'server') {
                if (outcome.result.domainStatus === 'verified') setDomainVerifiedNow(true);
                setDomainMsgFailed(outcome.result.domainStatus !== 'verified');
                setDomainVerifyMsg(`${serverDomainCheckLabel(outcome.result)} — ${outcome.result.detail}`);
              } else if (outcome.kind === 'error') {
                setDomainMsgFailed(true);
                setDomainVerifyMsg(outcome.message);
              } else {
                // Server function not deployed yet: browser-only check,
                // honest Pending platform activation copy.
                const r = await checkDomainTxt(dnsInstructions.domain, p.sellerId);
                if (seq !== domainCheckSeqRef.current) { setDomainCheckBusy(false); return; }
                setDomainCheck(r);
                setDomainMsgFailed(r.state !== 'found');
                setDomainVerifyMsg(outcome.message);
              }
              setDomainCheckBusy(false);
            }}>{domainCheckBusy ? 'Checking DNS…' : 'Check DNS record'}</button>
            {domainVerifyMsg && <p className={domainMsgFailed ? 'err' : 'ok'} role={domainMsgFailed ? 'alert' : 'status'}>{domainVerifyMsg}</p>}
            {domainCheck && <p className={domainCheck.state === 'found' ? 'ok' : 'err'}>{domainCheckLabel(domainCheck)} — {domainCheck.detail}</p>}
          </div>
        </div>
      ) : domain.trim() ? (
        <p className="muted small">Save Settings first — the DNS record and Check button appear here. Pending until the server verifies it.</p>
      ) : null}
      <h3>WhatsApp agent channel</h3>
      <p className="muted">
        Status: <strong>{p.state.brand.whatsappStatus === 'connected' && p.state.brand.whatsappNumber ? 'Connected' : p.state.brand.whatsappNumber ? 'Pending — not connected yet' : 'Not connected'}</strong> — saving the number does not connect WhatsApp. Live connection (Meta verification): Setup pending.
      </p>
      <div className="form-grid">
        <label>WhatsApp number
          <input value={waNumber} onChange={(e) => setWaNumber(e.target.value)} placeholder="+1 555 000 0000 / +44 20 0000 0000" aria-label="WhatsApp number" />
        </label>
      </div>
      {settingsDirty && <p className="muted small">You have unsaved Settings changes — press Save Settings to apply them. Payment details are not kept if you leave this tab before saving.</p>}
      <div className="cta-row">
        <button
          className="btn primary"
          disabled={settingsSaving}
          onClick={() => {
          if (settingsSavingRef.current) return;
          const brandIssue = brandNameIssue(brandName);
          if (brandIssue) { setSavedFailed(true); setSaved(brandIssue); return; }
          const logoIssue = logoUrlIssue(logoUrl);
          if (logoIssue) { setSavedFailed(true); setSaved(logoIssue); return; }
          const domainNorm = domain.trim() ? normalizeDomain(domain) : null;
          if (domainNorm && !domainNorm.ok) { setSavedFailed(true); setSaved(`Custom domain not saved: ${domainNorm.error}`); return; }
          // Junk payment/WhatsApp/calendar details must not save: the
          // pay page would look ready while clients cannot pay.
          const detailsIssue = settingsDetailsIssue({ payJazzcash, payEasypaisa, payBankName, payAccountTitle, payAccountNumber, whatsappNumber: waNumber, googleCalendarEmail: calEmail });
          if (detailsIssue) { setSavedFailed(true); setSaved(detailsIssue); return; }
          const cleanDomain = domainNorm?.ok ? domainNorm.domain : undefined;
          // Never silently downgrade a connected WhatsApp number on an
          // unrelated save, and never self-promote a new number.
          const waStatus = nextWhatsappStatus(p.state.brand.whatsappStatus, p.state.brand.whatsappNumber, waNumber);
          const waDowngrade = whatsappDowngradedByEdit(p.state.brand.whatsappStatus, p.state.brand.whatsappNumber, waNumber);
          settingsSavingRef.current = true;
          setSettingsSaving(true);
          void (async () => { try { const ok = await p.onSetBrand(brandName.trim(), accent, logoUrl.trim(), { payJazzcash: payJazzcash.trim() || undefined, payEasypaisa: payEasypaisa.trim() || undefined, payBankName: payBankName.trim() || undefined, payAccountTitle: payAccountTitle.trim() || undefined, payAccountNumber: payAccountNumber.trim() || undefined }, { googleCalendarEmail: calEmail.trim() || undefined, customDomain: cleanDomain, domainStatus: cleanDomain && cleanDomain === p.state.brand.customDomain ? (domainVerifiedNow ? 'verified' : (p.state.brand.domainStatus ?? 'pending')) : 'pending', whatsappNumber: waNumber.trim() || undefined, whatsappStatus: waStatus }); if (ok !== false) clearTabDraft('settings', p.sellerId); setSavedFailed(ok === false); setSaved(ok === false ? 'Settings could not be saved — your payment details were NOT updated. See the error above and save again.' : waDowngrade ? 'Settings saved. Note: the WhatsApp number changed, so it is back to Pending — not connected yet (Setup pending).' : 'Settings saved.'); } finally { settingsSavingRef.current = false; setSettingsSaving(false); } })(); }}
        >
          {settingsSaving ? 'Saving…' : 'Save Settings'}
        </button>
        {saved && <p className={savedFailed ? 'err' : 'ok'} role={savedFailed ? 'alert' : 'status'}>{saved}</p>}
      </div>
    </div>
    <Phase2ConnectionsCard {...p} />
    <WebhooksCard {...p} />
    </>
  );
}

// Phase 2 connections: one honest status line per integration, derived
// from real state/env wherever that exists (proxy session state, saved
// WhatsApp/calendar/payment details, recorded calls). Nothing reads
// "Connected" unless the underlying data says so — everything else is
// "Setup pending", never dressed up.
function Phase2ConnectionsCard(p: Props) {
  const brand = p.state.brand;
  const [, setServerReady] = useState<boolean>(() => isGeminiConfigured());
  useEffect(() => {
    let active = true;
    void initGeminiStatus().then(() => {
      if (active) setServerReady(isGeminiConfigured());
    });
    return () => {
      active = false;
    };
  }, []);
  const proxyStatus = getGeminiProxyStatus();
  const hasManualPayments = Boolean(
    brand.payBankName || brand.payAccountNumber || brand.payJazzcash || brand.payEasypaisa,
  );
  const hasRecordings = p.state.calls.some((c) => Boolean(c.recordingUrl));
  const rows: Array<{ name: string; status: string }> = [
    {
      name: 'AI proxy (Server & Supabase Edge Function)',
      status:
        proxyStatus === 'verified'
          ? 'Connected — AI answers are served server-side. Seller keys are never handled in the browser.'
          : proxyStatus === 'configured'
            ? 'Configured, not yet verified — first AI answer confirms it. Keyword matching until then.'
            : proxyStatus === 'unavailable'
              ? 'Setup pending — platform AI is not responding right now. Keyword matching meanwhile.'
              : 'Setup pending — platform AI is not switched on yet. Keyword matching for now.',
    },
    {
      name: 'Phone calls (Twilio)',
      status:
        'Setup pending — real calls are not live yet. Browser test calls work now.',
    },
    {
      name: 'WhatsApp Business',
      status:
        brand.whatsappStatus === 'connected' && brand.whatsappNumber
          ? 'Connected — your agent answers on WhatsApp.'
          : brand.whatsappNumber
            ? 'Number saved, not connected — Setup pending (Meta verification).'
            : 'Setup pending. Add your WhatsApp number above to get started.',
    },
    {
      name: 'Card payments (Stripe)',
      status: hasManualPayments
        ? 'Setup pending. Payment links take bank/JazzCash/Easypaisa transfers for now.'
        : 'Setup pending. Add bank details above for manual transfers meanwhile.',
    },
    {
      name: 'Call recordings',
      status: hasRecordings
        ? 'Available — recordings are attached to recorded calls.'
        : 'Setup pending with live phone calls. Test-call transcripts are saved; no audio yet.',
    },
    {
      name: 'Google Calendar',
      status: brand.googleCalendarEmail
        ? 'Email saved, live sync Setup pending. Bookings are saved in the app.'
        : 'Setup pending. Add your Google Calendar email above; bookings are saved in the app.',
    },
  ];
  return (
    <div className="card wide">
      <h2>Provider connections</h2>
      <p className="muted">
        Anything not verified shows as Setup pending.
      </p>
      {rows.map((row) => (
        <p className="muted" key={row.name}>
          <strong>{row.name}:</strong> {row.status}
        </p>
      ))}
    </div>
  );
}

const WEBHOOK_EVENT_LABELS: Array<{ event: Webhook['events'][number]; label: string }> = [
  { event: 'call_ended', label: 'Call ended' },
  { event: 'lead_captured', label: 'Lead captured' },
  { event: 'booking_created', label: 'Booking created' },
  { event: 'payment_paid', label: 'Payment paid' },
];

// Webhooks (Step 9): the seller's own n8n/HTTP endpoint. Live events are
// delivered server-side by the webhook-deliver Edge Function (destinations
// loaded from the database, never from the browser); the test ping below
// sends a real POST and reports the honest result.
function WebhooksCard(p: Props) {
  const [url, setUrl] = useState('');
  const [events, setEvents] = useState<Webhook['events']>(['call_ended', 'lead_captured']);
  const [msg, setMsg] = useState('');
  const [msgFailed, setMsgFailed] = useState(false);
  const [pingResult, setPingResult] = useState<Record<string, string>>({});
  const [pingBusy, setPingBusy] = useState<string | null>(null);
  const [addingWebhook, setAddingWebhook] = useState(false);
  const addingWebhookRef = useRef(false);
  // Row actions report beside their own row (the form message at the
  // top of the card is far offscreen on a long list / mobile), and a
  // busy row cannot be double-clicked into pause-then-resume.
  const [rowMsg, setRowMsg] = useState<Record<string, { text: string; failed: boolean }>>({});
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const rowBusyRef = useRef<string | null>(null);

  function toggleEvent(e: Webhook['events'][number]) {
    setEvents((prev) => (prev.includes(e) ? prev.filter((x) => x !== e) : [...prev, e]));
  }

  async function testPing(w: Webhook) {
    if (pingBusy) return;
    // A legacy/unsafe saved URL must not be fetched from the browser
    // either — live delivery refuses it server-side, say so honestly.
    if (!isSafeWebhookUrl(w.url)) {
      setPingResult((prev) => ({ ...prev, [w.id]: 'This saved URL is not a public https:// endpoint, so it cannot receive events. Delete it and add a public https:// URL.' }));
      return;
    }
    setPingBusy(w.id);
    setPingResult((prev) => ({ ...prev, [w.id]: 'Sending test ping…' }));
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(w.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'test', webhook_id: w.id, at: new Date().toISOString() }),
        signal: controller.signal,
      });
      setPingResult((prev) => ({
        ...prev,
        [w.id]: res.ok
          ? `Test ping delivered — the endpoint answered HTTP ${res.status}.`
          : `Test ping reached the endpoint but it answered HTTP ${res.status}. Check the endpoint's logs.`,
      }));
    } catch (e) {
      setPingResult((prev) => ({
        ...prev,
        [w.id]: controller.signal.aborted
          ? 'Test ping timed out after 15 seconds — the endpoint did not answer. Live delivery is server-side.'
          : `Test ping failed: ${e instanceof Error ? e.message : 'network error'}. Browser CORS may block this ping; live delivery is server-side.`,
      }));
    } finally {
      clearTimeout(timer);
      setPingBusy(null);
    }
  }

  async function rowAction(w: Webhook, action: 'toggle' | 'delete') {
    if (rowBusyRef.current) return;
    if (action === 'delete' && !window.confirm('Delete this webhook?')) return;
    rowBusyRef.current = w.id;
    setRowBusy(w.id);
    try {
      const ok = action === 'delete'
        ? await p.onDeleteWebhook?.(w.id)
        : await p.onUpdateWebhook?.(w.id, { active: !w.active });
      const verb = action === 'delete' ? 'deleted' : w.active ? 'paused' : 'resumed';
      // A deleted row unmounts, taking its row message with it —
      // report that one on the card message instead.
      if (action === 'delete' && ok !== false) { setMsgFailed(false); setMsg('Webhook deleted.'); return; }
      setRowMsg((prev) => ({
        ...prev,
        [w.id]: ok === false
          ? { text: `Webhook could not be ${verb} — see the error above and try again.`, failed: true }
          : { text: `Webhook ${verb}.`, failed: false },
      }));
    } finally {
      rowBusyRef.current = null;
      setRowBusy(null);
    }
  }

  return (
    <div className="card wide">
      <h2>Webhooks — send events to your own system (n8n / HTTP)</h2>
      <p className="muted">
        Add your endpoint and pick its events. Live events are delivered server-side.
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (addingWebhookRef.current) return;
          setMsg(''); setMsgFailed(false);
          if (!isSafeWebhookUrl(url.trim())) { setMsgFailed(true); setMsg('Enter a public https:// webhook URL (no localhost or private addresses).'); return; }
          if (events.length === 0) { setMsgFailed(true); setMsg('Pick at least one event.'); return; }
          if (!p.onAddWebhook) { setMsgFailed(true); setMsg('Webhooks are not available in this workspace yet.'); return; }
          const duplicate = p.state.webhooks.some((w) => w.url.trim().toLowerCase() === url.trim().toLowerCase()
            && w.events.length === events.length && events.every((ev) => w.events.includes(ev)));
          if (duplicate) { setMsgFailed(true); setMsg('That webhook already exists with the same events — adding it again would deliver every event twice. Nothing was saved.'); return; }
          addingWebhookRef.current = true;
          setAddingWebhook(true);
          void (async () => {
            try {
              const ok = await p.onAddWebhook?.({ url: url.trim(), events, active: true });
              if (ok === false) { setMsgFailed(true); setMsg('Webhook could not be saved — the URL is still here. See the error above and try again.'); return; }
              setUrl('');
              setMsg('Webhook saved.');
            } finally {
              addingWebhookRef.current = false;
              setAddingWebhook(false);
            }
          })();
        }}
      >
        <div className="form-grid">
          <label>Webhook URL
            <input value={url} disabled={addingWebhook} onChange={(e) => setUrl(e.target.value)} placeholder="https://your-n8n.app/webhook/…" aria-label="Webhook URL" />
          </label>
        </div>
        <div className="cta-row" role="group" aria-label="Webhook events">
          {WEBHOOK_EVENT_LABELS.map(({ event, label }) => (
            <label key={event} className="small">
              <input type="checkbox" checked={events.includes(event)} disabled={addingWebhook} onChange={() => toggleEvent(event)} /> {label}
            </label>
          ))}
        </div>
        <div className="cta-row">
          <button className="btn primary" type="submit" disabled={addingWebhook}>{addingWebhook ? 'Adding…' : 'Add webhook'}</button>
          {msg && <p className={msgFailed ? 'err' : 'ok'} role={msgFailed ? 'alert' : 'status'}>{msg}</p>}
        </div>
      </form>
      {p.state.webhooks.length === 0 ? (
        <p className="muted">No webhooks yet.</p>
      ) : (
        <ul className="list">
          {p.state.webhooks.map((w) => (
            <li key={w.id} className="client-row">
              <div className="client-main">
                <strong>{w.url}</strong>
                <div className="muted small">
                  {w.events.map((e) => WEBHOOK_EVENT_LABELS.find((x) => x.event === e)?.label ?? e).join(' · ')} · {w.active ? 'Active' : 'Paused'}
                </div>
                {pingResult[w.id] && <div className="muted small">{pingResult[w.id]}</div>}
                {rowMsg[w.id] && <div className={rowMsg[w.id].failed ? 'err small' : 'ok small'} role={rowMsg[w.id].failed ? 'alert' : 'status'}>{rowMsg[w.id].text}</div>}
              </div>
              <div className="row-actions">
                <button className="btn small" onClick={() => void testPing(w)} disabled={pingBusy !== null || rowBusy === w.id}>
                  {pingBusy === w.id ? 'Pinging…' : 'Send test ping'}
                </button>
                <button className="btn small" disabled={rowBusy !== null} onClick={() => void rowAction(w, 'toggle')}>
                  {rowBusy === w.id ? 'Working…' : w.active ? 'Pause' : 'Resume'}
                </button>
                <button className="btn small" disabled={rowBusy !== null} onClick={() => void rowAction(w, 'delete')}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AgentsTab(p: Props & { draftId?: string; onOpenStudio: (agentId: string, entryTab?: StudioTab) => void; onCreateGuided: (input: GuidedAgentInput) => CreatedRecord; onOpenDialer?: (clientId: string, agentId?: string) => void; onOpenVideos?: () => void }) {
  const [mode, setMode] = useState<'guided' | 'form'>('guided');
  const [createOpen, setCreateOpen] = useState(false);
  // Search/filters survive tab switches and returning from the widget
  // demo / test call (2026-12-22) instead of resetting to All.
  const [savedUi] = useState(() => loadDashboardUiState(p.draftId ?? 'demo'));
  const [typeFilter, setTypeFilter] = useState<'all' | AgentType>(savedUi.agentsType);
  const [statusFilter, setStatusFilter] = useState<'all' | AgentStatus>(savedUi.agentsStatus);
  const [search, setSearch] = useState(savedUi.agentsSearch);
  // Sort persists with the other lists' UI state (seller-scoped
  // list-ui draft, cleared on sign-out) so it survives tab switch /
  // reload like the search/filters above.
  const [agentSort, setAgentSort] = useState(() => loadListUiState(p.draftId ?? 'demo').agentsSort);
  useEffect(() => {
    saveDashboardUiState(p.draftId ?? 'demo', { agentsSearch: search, agentsType: typeFilter, agentsStatus: statusFilter });
    saveListUiState(p.draftId ?? 'demo', { agentsSort: agentSort });
  }, [search, typeFilter, statusFilter, agentSort, p.draftId]);
  const [copied, setCopied] = useState('');
  const [copiedFailed, setCopiedFailed] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [agentBusyId, setAgentBusyId] = useState('');
  function agentFeedback(text: string, failed = false) {
    setCopied(text);
    setCopiedFailed(failed);
  }
  // Publish / Pause / Delete: one at a time per agent, stale success
  // cleared up front, a thrown save reported instead of silent.
  async function agentAction(a: Agent, run: () => void | Promise<boolean>, done: string, failed: string) {
    if (agentBusyId) return;
    setMenuFor(null);
    setAgentBusyId(a.id);
    agentFeedback('');
    try {
      const ok = await run();
      agentFeedback(ok === false ? failed : done, ok === false);
    } catch {
      agentFeedback(failed, true);
    } finally {
      setAgentBusyId('');
    }
  }

  const filtered = p.state.agents.filter((a) => {
    if (typeFilter !== 'all' && a.agentType !== typeFilter) return false;
    if (statusFilter !== 'all' && a.status !== statusFilter) return false;
    const client = p.state.clients.find((c) => c.id === a.clientId);
    return agentMatchesSearch(
      { name: a.name, industry: a.industry, status: statusBadge(a), typeLabel: typeLabel(a.agentType) },
      client?.businessName ?? '',
      client?.contactPhone || client?.phone || '',
      search,
    );
  });
  const sortedAgents = sortAgentsForList(filtered, agentSort);

  return (
    <>
      <div className="agents-panel">
        <div className="agents-head">
          <div>
            <h1>AI Agents</h1>
          </div>
          <div className="row-actions">
            <button className="btn primary" onClick={() => { setCreateOpen(true); setMode('guided'); }}>+ New Agent</button>
          </div>
        </div>
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search agents..."
          aria-label="Search agents"
          style={{ marginTop: 12 }}
        />
        <div className="filter-row" role="group" aria-label="Filter by type">
          {([
            ['all', 'All'],
            ['both', 'Voice + Chatbot'],
            ['voice', 'Voice Only'],
            ['chat', 'Chatbot Only'],
          ] as const).map(([v, label]) => (
            <button key={v} className={`filter-pill ${typeFilter === v ? 'active' : ''}`} onClick={() => setTypeFilter(v)}>{label}</button>
          ))}
        </div>
        <div className="filter-row" role="group" aria-label="Filter by status">
          {([
            ['all', 'All statuses'],
            ['active', 'Active'],
            ['paused', 'Paused'],
            ['draft', 'Draft'],
          ] as const).map(([v, label]) => (
            <button key={v} className={`filter-pill ${statusFilter === v ? 'active' : ''}`} onClick={() => setStatusFilter(v as 'all' | AgentStatus)}>{label}</button>
          ))}
        </div>
        <div className="agent-grid">
          {sortedAgents.map((a) => {
            const client = p.state.clients.find((c) => c.id === a.clientId);
            const phone = client?.phone && client.phone !== '—' ? client.phone : '';
            const initials = agentInitials(a.name);
            return (
              <div key={a.id} className="card agent-card">
                <div className="agent-card-top">
                  <span className="talk-avatar" aria-hidden="true">{initials}</span>
                  <div className="client-main">
                    <span className="agent-name-row"><strong>{a.name}</strong></span>
                    <div className="muted small">{a.industry} · {typeLabel(a.agentType)}</div>
                  </div>
                  <span className="tag">{statusBadge(a)}</span>
                </div>
                {a.demo && <span className="tag">Demo</span>}
                <p className="muted">{client?.businessName ?? '—'}</p>
                {phone && <p className="muted small">{phone}</p>}
                <p className="muted small">{a.callsCount} calls · {a.chatsCount} chats</p>
                <div className="row-actions">
                  <button className="btn small primary" onClick={() => p.onOpenStudio(a.id, 'agent')}>Edit Agent</button>
                  <div className="menu-wrap">
                    <button className="btn small" onClick={() => setMenuFor(menuFor === a.id ? null : a.id)} aria-label={`More actions for ${a.name}`} aria-expanded={menuFor === a.id}>…</button>
                    {menuFor === a.id && (
                      <div className="menu-pop">
                        <button onClick={async () => { setMenuFor(null); agentFeedback(''); const okCopy = await copyText(a.demo ? demoTestLinkFor(a, client) : testLinkFor(a.id)).catch(() => false); agentFeedback(okCopy ? `${a.name} test link copied.${a.demo ? ' It opens a sample snapshot of this agent.' : a.status !== 'active' ? ' Note: this agent is ' + a.status + ' — the link only opens after you Publish it.' : ''}` : 'Copy failed — please copy it from Studio.', !okCopy); }}>Copy Test Link</button>
                        <button onClick={() => { p.onOpenWidget(a.clientId, a.id); setMenuFor(null); }}>Widget demo</button>
                        <button onClick={() => { p.onOpenCall(a.clientId, a.id); setMenuFor(null); }}>Test call</button>
                        {p.onOpenDialer && <button onClick={() => { p.onOpenDialer!(a.clientId, a.id); setMenuFor(null); }}>Dialer</button>}
                        {p.onDeleteAgent && (
                          <button disabled={agentBusyId === a.id} onClick={() => { if (window.confirm(`Delete agent "${a.name}"? Its test link will stop working. This cannot be undone.`)) void agentAction(a, () => p.onDeleteAgent!(a.id), `Agent "${a.name}" deleted.`, `Agent "${a.name}" could not be deleted — see the error above.`); }}>Delete agent</button>
                        )}
                        {a.status !== 'active' ? (
                          <button disabled={agentBusyId === a.id} onClick={() => { const problem = publishIssue({ firstMessage: a.firstMessage || a.greeting, knowledge: a.knowledge, sources: p.state.knowledgeSources.filter((src) => src.agentId === a.id) }); if (problem) { setMenuFor(null); agentFeedback(`"${a.name}" was not published. ${problem} Open Edit Agent to fix it, then publish.`, true); return; } void agentAction(a, () => p.onSetAgentStatus(a.id, 'active'), `"${a.name}" published — it is live now.`, `"${a.name}" could not be published — it is NOT live yet. See the error above.`); }}>Publish</button>
                        ) : (
                          <button disabled={agentBusyId === a.id} onClick={() => void agentAction(a, () => p.onSetAgentStatus(a.id, 'paused'), `"${a.name}" paused.`, `"${a.name}" could not be paused — it may still be answering. See the error above.`)}>Pause</button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && p.state.agents.length === 0 && (
            <p className="empty-state">No agents yet.</p>
          )}
          {filtered.length === 0 && p.state.agents.length > 0 && (
            <p className="muted">
              No agents match this search or filter.{' '}
              <button className="btn small" type="button" onClick={() => { setSearch(''); setTypeFilter('all'); setStatusFilter('all'); setAgentSort('default'); }}>Clear search &amp; filters</button>
            </p>
          )}
        </div>
        {copied && <p className={`${copiedFailed ? 'err' : 'ok'} feedback-banner`} role={copiedFailed ? 'alert' : 'status'}>{copied}</p>}
      </div>

      {createOpen && (
        <>
          <div className="mode-toggle">
            <button className={`btn small ${mode === 'guided' ? 'primary' : ''}`} onClick={() => setMode('guided')}>
              Build with Guided Chat (Easy)
            </button>
            <button className={`btn small ${mode === 'form' ? 'primary' : ''}`} onClick={() => setMode('form')}>
              Build with Form
            </button>
            <button className="btn small ghost" onClick={() => setCreateOpen(false)}>Close</button>
          </div>
          {mode === 'guided' && <GuidedBuilder draftId={guidedDashboardDraftId(p.draftId ?? 'demo')} legacyDraftId={p.draftId ?? 'demo'} onCreate={p.onCreateGuided} onCreated={p.onOpenStudio} />}
          {mode === 'form' && <FormBuilder {...p} draftId={p.draftId ?? 'demo'} onCreated={p.onOpenStudio} />}
        </>
      )}
    </>
  );
}


function FormBuilder(p: Props & { draftId?: string; onCreated: (agentId: string) => void }) {
  const formKey = p.draftId ?? 'demo';
  // Same draft autosave as the GuidedBuilder (Fix Batch 8): a half-filled
  // form survives a tab switch / reload instead of restarting blank.
  const [savedForm] = useState<FormDraft | null>(() => loadFormDraft(formKey));
  const [clientId, setClientId] = useState((savedForm?.clientId || p.state.clients[0]?.id) ?? '');
  const [name, setName] = useState(savedForm?.name ?? '');
  const [industry, setIndustry] = useState(savedForm?.industry ?? 'Other');
  const [agentType, setAgentType] = useState<AgentType>(savedForm?.agentType ?? 'both');
  const [voiceGoal, setVoiceGoal] = useState(savedForm?.voiceGoal ?? industryTemplate(savedForm?.industry ?? 'Other').voiceGoal);
  const [chatbotGoal, setChatbotGoal] = useState(savedForm?.chatbotGoal ?? industryTemplate(savedForm?.industry ?? 'Other').chatbotGoal);
  const [firstMessage, setFirstMessage] = useState(savedForm?.firstMessage ?? '');
  const [knowledge, setKnowledge] = useState(savedForm?.knowledge ?? industryTemplate(savedForm?.industry ?? 'Other').knowledge.join('\n'));
  const [msg, setMsg] = useState('');
  const [msgIsError, setMsgIsError] = useState(false);
  function showMsg(text: string, isError = false) { setMsg(text); setMsgIsError(isError); }

  const formRef = useRef<FormDraft>({ clientId, name, industry, agentType, voiceGoal, chatbotGoal, firstMessage, knowledge });
  formRef.current = { clientId, name, industry, agentType, voiceGoal, chatbotGoal, firstMessage, knowledge };
  useEffect(() => {
    const t = window.setTimeout(() => saveFormDraft(formKey, formRef.current), 300);
    return () => window.clearTimeout(t);
  }, [formKey, clientId, name, industry, agentType, voiceGoal, chatbotGoal, firstMessage, knowledge]);

  // A draft may name a client that no longer exists (deleted, or a
  // different workspace): never create an agent for a ghost client.
  const effectiveClientId = p.state.clients.some((c) => c.id === clientId)
    ? clientId
    : (p.state.clients[0]?.id ?? '');
  const client = p.state.clients.find((c) => c.id === effectiveClientId);

  function onIndustryChange(v: string) {
    const upd = industryChangeUpdate({ from: industry, to: v, businessName: client?.businessName ?? '', voiceGoal, chatbotGoal, knowledge });
    setIndustry(v);
    setVoiceGoal(upd.voiceGoal);
    setChatbotGoal(upd.chatbotGoal);
    if (upd.knowledge !== undefined) setKnowledge(upd.knowledge);
    showMsg(upd.kept.length
      ? `Industry changed to "${v}". Your edited ${upd.kept.join(', ')} was kept — only unedited templates were replaced.`
      : `Templates for the "${v}" industry have been applied — you can edit them.`);
  }

  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // Ref guard (same as GuidedBuilder): the creating state is stale
    // in a same-tick double submit, which created two agents.
    if (creatingRef.current) return;
    if (!effectiveClientId) {
      showMsg('Add a client first (Clients tab), then create their agent here.', true);
      return;
    }
    if (!name.trim() || !firstMessage.trim()) {
      showMsg('Agent name and first message are required.', true);
      return;
    }
    creatingRef.current = true;
    setCreating(true);
    let created: ReturnType<typeof p.onSaveAgent>;
    let ok: boolean;
    try {
      created = p.onSaveAgent(newAgentFields({
        clientId: effectiveClientId,
        name: name.trim(),
        businessName: client?.businessName ?? 'Business',
        industry,
        agentType,
        voiceGoal,
        chatbotGoal,
        firstMessage: firstMessage.trim(),
        knowledge: knowledge.trim(),
      }));
      ok = created.saveDone ? await created.saveDone : true;
    } catch {
      // A throw/rejection used to strand creating=true: the Create
      // button stayed disabled forever with no error shown.
      creatingRef.current = false;
      setCreating(false);
      showMsg('Agent could not be saved — your form is still here. Fix the error above and create again.', true);
      return;
    }
    creatingRef.current = false;
    setCreating(false);
    if (!ok) {
      showMsg('Agent could not be saved — your form is still here. Fix the error above and create again.', true);
      return;
    }
    clearFormDraft(formKey);
    showMsg('Agent created as a draft. Studio is opening — publish it from there.');
    p.onCreated(created.id);
  }

  return (
    <form className="card wide" onSubmit={submit}>
      <h2>Create New Agent (Form)</h2>
      <div className="form-grid">
        <label>Client
          <select value={effectiveClientId} onChange={(e) => setClientId(e.target.value)} disabled={creating || p.state.clients.length === 0}>
            {p.state.clients.length === 0 && <option value="">No clients yet — add one in Clients</option>}
            {p.state.clients.map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
          </select>
        </label>
        <label>Agent name<input disabled={creating} value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rose Assistant" /></label>
        <label>Industry
          <select disabled={creating} value={industry} onChange={(e) => onIndustryChange(e.target.value)} aria-label="Industry">
            {INDUSTRIES.map((i) => <option key={i.name}>{i.name}</option>)}
          </select>
        </label>
        <label>Agent type
          <select disabled={creating} value={agentType} onChange={(e) => setAgentType(e.target.value as AgentType)} aria-label="Agent type">
            <option value="both">Voice + Chatbot</option>
            <option value="voice">Voice Only</option>
            <option value="chat">Chatbot Only</option>
          </select>
        </label>
      </div>
      <label className="block">Voice Goal
        <textarea disabled={creating} rows={3} value={voiceGoal} onChange={(e) => setVoiceGoal(e.target.value)} aria-label="Voice Goal" />
      </label>
      <label className="block">Chatbot Goal
        <textarea disabled={creating} rows={3} value={chatbotGoal} onChange={(e) => setChatbotGoal(e.target.value)} aria-label="Chatbot Goal" />
      </label>
      <div className="cta-row">
        <button type="button" className="btn small" disabled={creating} onClick={() => { const v = suggestGoal(industry, client?.businessName ?? '', 'voice'); const c = suggestGoal(industry, client?.businessName ?? '', 'chat'); const edited = (voiceGoal.trim() && voiceGoal.trim() !== v) || (chatbotGoal.trim() && chatbotGoal.trim() !== c); if (edited && !window.confirm('Replace your edited goal text with the suggestion?')) return; setVoiceGoal(v); setChatbotGoal(c); showMsg('Suggestion applied (local template — no API call was made).'); }}>
          Let AI Suggest
        </button>
      </div>
      <label className="block">First Message
        <input disabled={creating} value={firstMessage} onChange={(e) => setFirstMessage(e.target.value)} placeholder="Hello! Welcome to …" aria-label="First Message" />
      </label>
      <label className="block">Business Knowledge — one fact per line, or "Q: question A: answer"
        <textarea disabled={creating} rows={5} value={knowledge} onChange={(e) => setKnowledge(e.target.value)} aria-label="Business knowledge" />
      </label>
      <button className="btn primary" type="submit" disabled={creating}>{creating ? 'Creating…' : 'Create Agent (Draft)'}</button>
      {msg && <p className={msgIsError ? 'err' : 'ok'} role={msgIsError ? 'alert' : 'status'}>{msg}</p>}
      <p className="muted small">Created as a draft — configure in Studio, then publish.</p>
    </form>
  );
}


function NumbersTab(p: Props & { realMode: boolean }) {
  // Phone connect — three honest paths. Real telephony is Phase 2, so
  // nothing here claims "connected": every request is recorded as
  // "Setup pending" (the DB default) until telephony is live and a
  // verified connection moves it. Real mode saves to
  // phone_setup_requests (seller-scoped by RLS); demo mode keeps the
  // same structured records in local app state. The old browser-only
  // string list (aw_phone_setups) is never written again and never
  // auto-imported: in demo it is shown once as an old-format deletable
  // list; in real mode its contents are not shown at all (they could
  // belong to a different account on this browser) and the key is
  // cleared so nothing leaks across accounts.
  const [path, setPath] = useState<'new' | 'existing' | 'sip'>('existing');
  const [country, setCountry] = useState(COUNTRIES[0].name);
  const [existingNumber, setExistingNumber] = useState('');
  const [agentId, setAgentId] = useState('');
  const [sipHost, setSipHost] = useState('');
  const [sipUser, setSipUser] = useState('');
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  // Local fallback only if no save callback was wired (preview embeds).
  const [localSetups, setLocalSetups] = useState<PhoneSetup[]>([]);
  const [legacy, setLegacy] = useState<string[]>([]);
  const [legacyCleared, setLegacyCleared] = useState(0);

  useEffect(() => {
    let items: string[] = [];
    try {
      const parsed = JSON.parse(window.localStorage.getItem('aw_phone_setups') ?? '[]') as unknown;
      if (Array.isArray(parsed)) items = parsed.filter((x): x is string => typeof x === 'string');
    } catch { items = []; }
    if (items.length === 0) return;
    if (p.realMode) {
      // Never display or import another account's browser-saved strings.
      try { window.localStorage.removeItem('aw_phone_setups'); } catch { /* private mode */ }
      setLegacyCleared(items.length);
    } else {
      setLegacy(items);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const setups = p.onAddPhoneSetup ? (p.state.phoneSetups ?? []) : localSetups;
  const unavailable = p.realMode && Boolean(p.state.phoneSetupsUnavailable);
  // Only voice-capable agents can answer a phone number; chat-only
  // agents are excluded from the picker and called out below.
  const eligibleAgents = p.state.agents.filter((a) => a.agentType !== 'chat');
  const chatOnlyAgents = p.state.agents.filter((a) => a.agentType === 'chat');
  const selectedAgent = eligibleAgents.find((a) => a.id === agentId) ?? eligibleAgents[0];
  const dial = COUNTRIES.find((c) => c.name === country)?.dial ?? '+1';
  const agentNumber = `${dial} ···· ···· (assigned only when telephony goes live)`;
  // Forwarding target is the AGENT number assigned in Phase 2 — never the
  // client's own number (dialling that would forward the number to itself).
  const forwardCode = country === 'United States' || country === 'Canada'
    ? '*72<agent-number>'
    : '**21*<agent-number>#';
  const cancelCode = country === 'United States' || country === 'Canada' ? '*73' : '##21#';
  const agentName = selectedAgent?.name ?? 'your agent';
  const canSave = Boolean(selectedAgent) && !busy && !unavailable;

  async function saveSetup(kind: PhoneSetup['kind']) {
    setMsg('');
    setErr('');
    const result = validatePhoneSetup(
      {
        kind,
        agentId: selectedAgent?.id ?? '',
        agentType: selectedAgent?.agentType,
        country,
        dialCode: dial,
        existingNumber,
        sipHost,
        sipUsername: sipUser,
      },
      setups,
    );
    if (!result.ok || !selectedAgent) {
      setErr(result.errors[0] ?? 'Choose an agent first.');
      return;
    }
    const setup: PhoneSetup = {
      id: newUuid(),
      clientId: selectedAgent.clientId,
      agentId: selectedAgent.id,
      kind,
      country,
      existingNumber: kind === 'new' ? undefined : result.normalized.existingNumber,
      sipHost: kind === 'sip' ? result.normalized.sipHost : undefined,
      sipUsername: kind === 'sip' ? result.normalized.sipUsername : undefined,
      status: 'setup_pending',
      createdAt: todayStr(),
      demo: !p.realMode,
    };
    setBusy(true);
    try {
      const saved = p.onAddPhoneSetup ? await p.onAddPhoneSetup(setup) : setup;
      if (!p.onAddPhoneSetup) setLocalSetups((prev) => [saved, ...prev]);
      if (kind === 'sip' && p.realMode && !saved.sipUsername) {
        setMsg('Request recorded — Setup pending. Note: the SIP username could not be stored yet (database update pending), so keep it ready for trunk setup. No SIP password was asked for or stored.');
      } else {
        setMsg('Request recorded — Setup pending. Nothing is connected yet; the number is set up only when telephony goes live and a test call passes.');
      }
      if (kind !== 'new') setExistingNumber('');
    } catch (e) {
      setErr(`Request could not be saved. ${e instanceof Error ? e.message : 'Please try again.'}`);
    } finally {
      setBusy(false);
    }
  }

  async function deleteSetup(id: string) {
    setMsg('');
    setErr('');
    try {
      if (p.onDeletePhoneSetup) await p.onDeletePhoneSetup(id);
      else setLocalSetups((prev) => prev.filter((x) => x.id !== id));
      setMsg('Number setup request deleted.');
    } catch (e) {
      setErr(`Delete failed. ${e instanceof Error ? e.message : 'Please try again.'}`);
    }
  }

  function deleteLegacy(index: number) {
    const next = legacy.filter((_, j) => j !== index);
    setLegacy(next);
    // Demo-only legacy cleanup; real mode never writes this key.
    if (!p.realMode) {
      try {
        if (next.length === 0) window.localStorage.removeItem('aw_phone_setups');
        else window.localStorage.setItem('aw_phone_setups', JSON.stringify(next));
      } catch { /* private mode */ }
    }
  }

  return (
    <>
      <div className="page-head">
        <h1>Phone Numbers</h1>
      </div>
      <details className="advanced-phone-billing">
        <summary>Advanced — phone billing, wallet and rates</summary>
        <TutorialVideo id="phone-numbers" compact />
        <PhoneBillingPanel realMode={p.realMode} demoSample={!!p.demoMode} agents={p.state.agents} clients={p.state.clients} />
      </details>
      <div className="card wide">
        <h2>Connect a number to your agent</h2>
        <p className="muted">Pick a path and record the request. The number connects once telephony is live and a test call passes.</p>
        {unavailable && (
          <p className="err">
            Number setup storage is unavailable (database update pending) — requests cannot be saved yet.
          </p>
        )}
        {legacyCleared > 0 && (
          <p className="muted small">
            {legacyCleared} old browser-saved setup{legacyCleared === 1 ? '' : 's'} cleared without
            importing. Re-record below if still needed.
          </p>
        )}
        <div className="cta-row" role="tablist" aria-label="Number setup path">
          <button type="button" className={path === 'new' ? 'btn primary' : 'btn'} onClick={() => setPath('new')}>1 · Get a new number</button>
          <button type="button" className={path === 'existing' ? 'btn primary' : 'btn'} onClick={() => setPath('existing')}>2 · Connect my existing number</button>
          <button type="button" className={path === 'sip' ? 'btn primary' : 'btn'} onClick={() => setPath('sip')}>3 · SIP / BYON</button>
        </div>
        <div className="form-grid">
          <label>Country
            <select value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Country">
              {COUNTRIES.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.dial})</option>)}
            </select>
          </label>
          <label>Agent
            <select value={selectedAgent?.id ?? ''} onChange={(e) => setAgentId(e.target.value)} aria-label="Agent" disabled={eligibleAgents.length === 0}>
              {eligibleAgents.length === 0 && <option value="">No voice agent yet</option>}
              {eligibleAgents.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
            </select>
          </label>
        </div>
        {p.state.agents.length === 0 && (
          <p className="err">Create an agent first (AI Home or AI Agents) — saving needs an agent.</p>
        )}
        {p.state.agents.length > 0 && eligibleAgents.length === 0 && (
          <p className="err">Your agent{chatOnlyAgents.length === 1 ? ' is' : 's are'} chatbot-only — create a voice agent to request a number.</p>
        )}
        {chatOnlyAgents.length > 0 && eligibleAgents.length > 0 && (
          <p className="muted small">Not listed (chatbot-only): {chatOnlyAgents.map((a) => a.name).join(', ')}.</p>
        )}

        {path === 'new' && (
          <>
            <h3>Get a new number</h3>
            <p className="muted">Record a request for {agentName}. Number assigned when telephony connects (Setup pending) — like <strong>{agentNumber}</strong>. Nothing is bought or charged today.</p>
            <button type="button" className="btn primary" disabled={!canSave} onClick={() => void saveSetup('new')}>
              Record new-number request — Setup pending
            </button>
          </>
        )}

        {path === 'existing' && (
          <>
            <h3>Connect your existing number (call forwarding)</h3>
            <p className="muted">Keep your current number — calls forward to the agent when telephony is live. No porting, no new SIM.</p>
            <div className="form-grid">
              <label>Your existing number (international format)
                <input value={existingNumber} onChange={(e) => setExistingNumber(e.target.value)} placeholder={`${dial} …`} aria-label="Existing number" />
              </label>
            </div>
            <ol className="muted">
              <li>Record this request — status stays <strong>Setup pending</strong> until telephony is live.</li>
              <li>Once assigned, dial the forwarding code from your existing number: <strong>{forwardCode}</strong> ({country}).</li>
              <li>Call your existing number from another phone — {agentName} should answer.</li>
              <li>To stop forwarding at any time, dial <strong>{cancelCode}</strong>.</li>
            </ol>
            <p className="muted small">Codes vary by carrier — ask yours for “unconditional call forwarding”, or use SIP/BYON.</p>
            <button type="button" className="btn primary" disabled={!canSave || !existingNumber.trim()}
              onClick={() => void saveSetup('forwarding')}>
              Record existing-number request — Setup pending
            </button>
          </>
        )}

        {path === 'sip' && (
          <>
            <h3>SIP / BYON — bring your own number</h3>
            <p className="muted">For PBX/VoIP businesses. Recording does not connect anything yet — verified when provider keys connect. Never enter a SIP password.</p>
            <div className="form-grid">
              <label>SIP host / domain<input value={sipHost} onChange={(e) => setSipHost(e.target.value)} placeholder="sip.yourprovider.com" aria-label="SIP host" /></label>
              <label>SIP username<input value={sipUser} onChange={(e) => setSipUser(e.target.value)} placeholder="username" aria-label="SIP username" /></label>
              <label>Number (international format)<input value={existingNumber} onChange={(e) => setExistingNumber(e.target.value)} placeholder={`${dial} …`} aria-label="BYON number" /></label>
            </div>
            <button type="button" className="btn primary" disabled={!canSave || !sipHost.trim() || !sipUser.trim() || !existingNumber.trim()}
              onClick={() => void saveSetup('sip')}>
              Record SIP request — Setup pending
            </button>
          </>
        )}

        {err && <p className="err">{err}</p>}
        {msg && <p className="ok">{msg}</p>}

        <h3>Saved number setup requests ({setups.length})</h3>
        {setups.length === 0 ? (
          <p className="muted">No number setup requests recorded yet.</p>
        ) : (
          <ul className="list">{setups.map((setup) => {
            const liveAgent = p.state.agents.find((a) => a.id === setup.agentId);
            return (
              <li key={setup.id} className="client-row">
                <div className="client-main">
                  <strong>{phoneSetupKindLabel(setup.kind)}</strong>{' '}
                  <span className="tag">{phoneSetupStatusLabel(setup.status)}</span>
                  <div className="muted small">
                    {phoneSetupSummary(setup, liveAgent?.name ?? '')}
                    {setup.createdAt ? ` · recorded ${setup.createdAt}` : ''}
                  </div>
                </div>
                <button type="button" className="btn small ghost" onClick={() => { if (window.confirm('Delete this number setup request?')) void deleteSetup(setup.id); }}>Delete</button>
              </li>
            );
          })}</ul>
        )}

        {!p.realMode && legacy.length > 0 && (
          <>
            <h3>Old browser-saved setups (old format)</h3>
            <p className="muted small">
              Saved in this browser before account storage; not imported. Re-record above if needed, then delete.
            </p>
            <ul className="list">{legacy.map((item, i) => (
              <li key={i} className="client-row"><span>{item}</span>
                <button type="button" className="btn small ghost" onClick={() => deleteLegacy(i)}>Delete</button>
              </li>))}</ul>
          </>
        )}
      </div>
      <div className="card wide">
        <h2>Agents</h2>
        <ul className="list">
          {p.state.agents.map((a) => {
            const client = p.state.clients.find((c) => c.id === a.clientId);
            const mine = setups.filter((x) => x.agentId === a.id && x.status !== 'cancelled' && x.status !== 'rejected');
            const connected = mine.find((x) => x.status === 'connected');
            const numberLine = connected
              ? `Number: Connected${connected.existingNumber ? ` · ${connected.existingNumber}` : ''}`
              : mine.length > 0
                ? `Number: ${phoneSetupStatusLabel(mine[0].status)} — ${phoneSetupKindLabel(mine[0].kind)} recorded`
                : 'Number: Setup pending — no request recorded yet';
            return (
              <li key={a.id} className="client-row">
                <div className="client-main">
                  <strong>{a.name}</strong> <span className="tag">{statusBadge(a)}</span>
                  <div className="muted">{client?.businessName ?? '—'} · {numberLine}</div>
                </div>
                <button className="btn small" onClick={() => p.onOpenCall(a.clientId, a.id)}>Test call</button>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

function ProspectsTab(p: Props & { draftId?: string }) {
  const draftId = p.draftId ?? 'demo';
  const [savedProspect] = useState(() => loadTabDraft<Record<string, unknown>>('prospect-new', draftId));
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const [businessName, setBusinessName] = useState(str(savedProspect?.businessName));
  const [email, setEmail] = useState(str(savedProspect?.email));
  const [whatsapp, setWhatsapp] = useState(str(savedProspect?.whatsapp));
  const [city, setCity] = useState(str(savedProspect?.city));
  const [industry, setIndustry] = useState(
    INDUSTRIES.some((i) => i.name === savedProspect?.industry) ? String(savedProspect?.industry) : 'Fitness & Wellness',
  );
  const [msg, setMsg] = useState('');
  // Feedback for list actions (status/convert/copy/send) renders in
  // the list card where the tap happened — the form card above can
  // be off-screen on mobile, so its message was never seen.
  const [listMsg, setListMsg] = useState('');
  const [addingProspect, setAddingProspect] = useState(false);
  const addingProspectRef = useRef(false);
  const [busyProspectId, setBusyProspectId] = useState('');
  // Synchronous latch beside the state: a fast double-click on
  // Convert/Create ran the handler twice before the disabled state
  // rendered, creating duplicate clients/agents from stale state.
  const busyProspectRef = useRef(false);
  // List search/status filter (2026-12-23): the prospect table had
  // none, so a long pipeline meant scrolling every row. Persisted
  // per seller (list-ui draft) across tab switch / reload / return.
  const [savedListUi] = useState(() => loadListUiState(draftId));
  const [prospectSearch, setProspectSearch] = useState(savedListUi.prospectsSearch);
  const [prospectStatus, setProspectStatus] = useState<'all' | ProspectStatus>(savedListUi.prospectsStatus);
  useEffect(() => {
    saveListUiState(draftId, { prospectsSearch: prospectSearch, prospectsStatus: prospectStatus });
  }, [prospectSearch, prospectStatus, draftId]);
  const visibleProspects = [...p.state.prospects].reverse().filter((pr) => {
    if (prospectStatus !== 'all' && pr.status !== prospectStatus) return false;
    return listSearchMatches(
      [pr.businessName, pr.email, pr.city, pr.industry, pr.status],
      [pr.whatsapp],
      prospectSearch,
    );
  });
  const prospectsFiltered = Boolean(prospectSearch.trim()) || prospectStatus !== 'all';
  useEffect(() => {
    const empty = !businessName && !email && !whatsapp && !city && industry === 'Fitness & Wellness';
    saveTabDraft('prospect-new', draftId, { businessName, email, whatsapp, city, industry }, empty);
  }, [businessName, email, whatsapp, city, industry, draftId]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (addingProspectRef.current) return;
    if (!businessName.trim() || !email.trim()) {
      setMsg('Business name and email are required.');
      return;
    }
    if (!isValidEmail(email)) {
      setMsg('That email does not look complete — check it (e.g. owner@business.com). Nothing was saved yet.');
      return;
    }
    if (whatsapp.trim() && !isValidPhone(whatsapp)) {
      setMsg('That WhatsApp number does not look complete — use the full number with country code (e.g. +92 300 1234567), or leave it blank. Nothing was saved yet.');
      return;
    }
    // A local-format number outside PK (e.g. UK 07123…) passes the
    // length check but can never become a wa.me link, and prospects
    // cannot be edited later — refuse it now while it can be fixed.
    if (whatsapp.trim() && waDigits(whatsapp).length < 7) {
      setMsg('That WhatsApp number needs its country code (e.g. +44 7123 456789, not 07123 456789), or leave it blank. Nothing was saved yet.');
      return;
    }
    const duplicateIssue = duplicateProspectEmailIssue(p.state.prospects, email);
    if (duplicateIssue) {
      setMsg(duplicateIssue);
      return;
    }
    addingProspectRef.current = true;
    setAddingProspect(true);
    void (async () => {
      try {
        const ok = await p.onAddProspect({ businessName: businessName.trim(), email: email.trim(), whatsapp: whatsapp.trim() || undefined, city: city.trim() || undefined, industry, status: 'New' });
        if (ok === false) { setMsg('Prospect could not be saved — your details are still here. See the error above and try again.'); return; }
        setBusinessName(''); setEmail(''); setWhatsapp(''); setCity('');
        setMsg('Prospect added. Click "Create demo agent" for a test link.');
      } finally {
        addingProspectRef.current = false;
        setAddingProspect(false);
      }
    })();
  }

  // Convert works with or without a demo agent: a prospect who
  // already agreed offline must not be forced through demo creation
  // (which itself creates a client row) just to become a client.
  async function convertProspect(pr: Prospect) {
    if (busyProspectRef.current) return;
    busyProspectRef.current = true;
    setBusyProspectId(pr.id);
    try {
      const existingClient = findReusableClient(p.state.clients, { businessName: pr.businessName, email: pr.email, phone: pr.whatsapp });
      if (existingClient) {
        const ok = await p.onUpdateProspect(pr.id, { status: 'Closed' });
        // The demo flow creates this client at price 0, so converting
        // after a demo must still point at the price step.
        setListMsg(ok === false ? `${pr.businessName} is already a client, but the prospect status could not be saved — see the error above.` : `${pr.businessName} is already a client (matched by email/phone). Check their monthly price in Clients.`);
        return;
      }
      const typeMap: Record<string, BusinessType> = { 'Healthcare & Medical': 'clinic', 'Food & Beverage': 'restaurant', 'Fitness & Wellness': 'gym', 'Salon & Beauty': 'salon' };
      const created = p.onAddClient({ businessName: pr.businessName, type: typeMap[pr.industry] ?? 'other', phone: pr.whatsapp || '—', city: pr.city || '—', monthlyPrice: 0, contactEmail: pr.email, contactPhone: pr.whatsapp });
      const clientOk = created.saveDone ? await created.saveDone : true;
      if (!clientOk) { setListMsg(`${pr.businessName} could not be converted — the client was NOT saved. See the error above and try again.`); return; }
      const ok = await p.onUpdateProspect(pr.id, { status: 'Closed' });
      setListMsg(ok === false ? `${pr.businessName} is now a client, but the prospect status could not be saved — see the error above.` : `${pr.businessName} converted to a client. Set their monthly price in Clients.`);
    } finally { busyProspectRef.current = false; setBusyProspectId(''); }
  }

  return (
    <>
      <form className="card wide" onSubmit={submit}>
        <h2>Prospects — Demo First, Pitch Later</h2>
        <p className="muted">Create a demo agent per prospect and send the test link.</p>
        <div className="form-grid">
          <label>Business name<input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. Bright Services" /></label>
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@business.com" /></label>
          <label>WhatsApp (optional)<input type="tel" value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="+44 20 7946 0958" /></label>
          <label>City (optional)<input value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. London" /></label>
          <label>Industry
            <select value={industry} onChange={(e) => setIndustry(e.target.value)} aria-label="Prospect industry">
              {INDUSTRIES.map((i) => <option key={i.name}>{i.name}</option>)}
            </select>
          </label>
        </div>
        <button className="btn primary" type="submit" disabled={addingProspect}>{addingProspect ? 'Adding…' : 'Add Prospect'}</button>
        {msg && <p className="ok">{msg}</p>}
      </form>

      <div className="card wide">
        <h2>Prospect list ({prospectsFiltered ? `${visibleProspects.length} of ${p.state.prospects.length}` : p.state.prospects.length})</h2>
        {listMsg && <p className="ok feedback-banner" role="status">{listMsg}</p>}
        {p.state.prospects.length > 0 && (
          <>
            <input
              value={prospectSearch}
              onChange={(e) => setProspectSearch(e.target.value)}
              placeholder="Search prospects by business, email, city or phone..."
              aria-label="Search prospects"
              style={{ marginTop: 12 }}
            />
            <div className="filter-row" role="group" aria-label="Filter prospects by status">
              {(['all', 'New', 'Demo Sent', 'Replied', 'Closed', 'Lost'] as const).map((v) => (
                <button key={v} type="button" className={`filter-pill ${prospectStatus === v ? 'active' : ''}`} onClick={() => setProspectStatus(v)}>{v === 'all' ? 'All statuses' : v}</button>
              ))}
            </div>
          </>
        )}
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Business</th><th>Email</th><th>Industry</th><th>Test Link</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              {/* Newest first (like Leads): a just-added prospect used
                  to land at the very bottom, off-screen on mobile.
                  Search/status filtering keeps that order. */}
              {visibleProspects.map((pr) => (
                <tr key={pr.id}>
                  <td><strong>{pr.businessName}</strong> {pr.demo && <span className="tag">Demo</span>}{pr.city ? <div className="muted small">{pr.city}</div> : null}</td>
                  <td>{pr.email}{pr.whatsapp ? <div className="muted small">{pr.whatsapp}</div> : null}</td>
                  <td>{pr.industry}</td>
                  <td>
                    {pr.testAgentId && p.state.agents.some((a) => a.id === pr.testAgentId) ? (
                      <span className="row-actions">
                        <a href={(() => { const demoAgent = p.state.agents.find((x) => x.id === pr.testAgentId); return demoAgent?.demo ? demoTestLinkFor(demoAgent, p.state.clients.find((c) => c.id === demoAgent.clientId)) : testLinkFor(pr.testAgentId); })()} target="_blank" rel="noreferrer">Test link</a>
                        <button className="btn small" onClick={async () => setListMsg((await copyText((() => { const demoAgent = p.state.agents.find((x) => x.id === pr.testAgentId); return demoAgent?.demo ? demoTestLinkFor(demoAgent, p.state.clients.find((c) => c.id === demoAgent.clientId)) : testLinkFor(pr.testAgentId); })())) ? `${pr.businessName} test link copied — paste it into your email.` : 'Copy failed.')}>Copy</button>
                        {isValidEmail(pr.email) && !/[?&=#]/.test(pr.email) ? (
                        <a className="btn small" onClick={() => setListMsg(`Email app opened for ${pr.businessName} — after you actually send it, set the status to "Demo Sent" yourself.`)} href={`mailto:${pr.email}?subject=${encodeURIComponent(`Your AI agent demo is ready — ${pr.businessName}`)}&body=${encodeURIComponent(`Hello,\n\nI built a demo AI agent for ${pr.businessName}. You can test it yourself here:\n${(() => { const demoAgent = p.state.agents.find((x) => x.id === pr.testAgentId); return demoAgent?.demo ? demoTestLinkFor(demoAgent, p.state.clients.find((c) => c.id === demoAgent.clientId)) : testLinkFor(pr.testAgentId); })()}\n\nOpen the link and test the agent — it answers questions and takes bookings, just like a real receptionist.\n\nWant me to set this up for your business? Reply to this email and I will walk you through it.`)}`}>Email demo</a>
                        ) : (
                          <span className="muted small">Email looks invalid — demo cannot be emailed</span>
                        )}
                        {pr.whatsapp && waDigits(pr.whatsapp).length < 7 && (
                          <span className="muted small">WhatsApp number needs the country code (e.g. +44 …) — demo cannot be sent on WhatsApp yet</span>
                        )}
                        {pr.whatsapp && waDigits(pr.whatsapp).length >= 7 && (
                          <a className="btn small" target="_blank" rel="noreferrer" onClick={() => setListMsg(`WhatsApp opened for ${pr.businessName} — after you actually send it, set the status to "Demo Sent" yourself.`)} href={`https://wa.me/${waDigits(pr.whatsapp)}?text=${encodeURIComponent(`Hello, I built a demo AI agent for ${pr.businessName}. Test it here: ${(() => { const demoAgent = p.state.agents.find((x) => x.id === pr.testAgentId); return demoAgent?.demo ? demoTestLinkFor(demoAgent, p.state.clients.find((c) => c.id === demoAgent.clientId)) : testLinkFor(pr.testAgentId); })()}`)}`}>WhatsApp demo</a>
                        )}
                      </span>
                    ) : pr.testAgentId ? (
                      <span className="muted">Demo agent missing — create it again</span>
                    ) : (
                      <span className="muted">Not created yet</span>
                    )}
                  </td>
                  <td>
                    <select
                      value={pr.status}
                      disabled={!!busyProspectId}
                      onChange={async (e) => { if (busyProspectRef.current) return; busyProspectRef.current = true; const next = e.target.value as ProspectStatus; setBusyProspectId(pr.id); try { const ok = await p.onUpdateProspect(pr.id, { status: next }); setListMsg(ok === false ? `Status for ${pr.businessName} was NOT saved — it is back to "${pr.status}". See the error above and try again.` : `${pr.businessName} status saved as "${next}".`); } finally { busyProspectRef.current = false; setBusyProspectId(''); } }}
                      aria-label={`Status for ${pr.businessName}`}
                    >
                      {(['New', 'Demo Sent', 'Replied', 'Closed', 'Lost'] as ProspectStatus[]).map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </td>
                  <td>
                    {!pr.testAgentId || !p.state.agents.some((a) => a.id === pr.testAgentId) ? (
                      <span className="row-actions">
                        <button className="btn small primary" disabled={!!busyProspectId} onClick={async () => { if (busyProspectRef.current) return; busyProspectRef.current = true; setBusyProspectId(pr.id); try { if (pr.testAgentId) { const cleared = await p.onUpdateProspect(pr.id, { testAgentId: '' }); if (cleared === false) { setListMsg(`Demo agent for ${pr.businessName} could not be recreated — see the error above and try again.`); return; } } const ok = await p.onCreateProspectDemo(pr.id); const canEmail = isValidEmail(pr.email); const canWhatsApp = Boolean(pr.whatsapp && waDigits(pr.whatsapp).length >= 7); setListMsg(ok === false ? `Demo agent for ${pr.businessName} could not be saved — do not send a test link yet. See the error above and try again.` : `Demo agent created for ${pr.businessName}. ${canEmail && canWhatsApp ? 'Send the test link by email or WhatsApp.' : canEmail ? 'Send the test link by email (no usable WhatsApp number on this prospect).' : canWhatsApp ? 'Send the test link on WhatsApp (the email on this prospect looks invalid).' : 'Copy the test link from this row — this prospect has no usable email or WhatsApp number.'}`); } finally { busyProspectRef.current = false; setBusyProspectId(''); } }}>
                          {busyProspectId === pr.id ? 'Creating…' : 'Create demo agent'}
                        </button>
                        <button className="btn small" disabled={!!busyProspectId} onClick={() => void convertProspect(pr)}>
                          {busyProspectId === pr.id ? 'Converting…' : 'Convert to client'}
                        </button>
                      </span>
                    ) : (
                      <span className="row-actions">
                        <span className="muted small">Demo ready</span>
                        <button className="btn small" disabled={!!busyProspectId} onClick={() => void convertProspect(pr)}>
                          {busyProspectId === pr.id ? 'Converting…' : 'Convert to client'}
                        </button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {p.state.prospects.length === 0 && (
                <tr><td colSpan={6} className="muted">No prospects yet. Add your first prospect above.</td></tr>
              )}
              {visibleProspects.length === 0 && p.state.prospects.length > 0 && (
                <tr><td colSpan={6} className="muted">
                  No prospects match this search or filter.{' '}
                  <button className="btn small" type="button" onClick={() => { setProspectSearch(''); setProspectStatus('all'); }}>Clear search &amp; filters</button>
                </td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

const MONO_SHADES = [
  { label: 'Black', value: '#111111' },
  { label: 'Dark grey', value: '#3f3f46' },
  { label: 'Grey', value: '#6b7280' },
];

function LandingTab(p: Props) {
  // Draft key from the seller id inside the landing link (#/s/<id>).
  const draftId = (() => {
    const m = (p.landingLink ?? '').match(/#\/s\/([^/?#]+)/);
    return m ? decodeURIComponent(m[1]) : 'demo';
  })();
  const [brandDraft] = useState(() => loadBrandDraft(draftId));
  const [name, setName] = useState(brandDraft?.name ?? p.state.brand.name);
  const [shade, setShade] = useState(
    brandDraft?.shade && MONO_SHADES.some((s) => s.value === brandDraft.shade)
      ? brandDraft.shade
      : MONO_SHADES.some((s) => s.value === p.state.brand.accent) ? p.state.brand.accent : '#111111',
  );
  const [logoUrl, setLogoUrl] = useState(brandDraft?.logoUrl ?? p.state.brand.logoUrl);
  const [msg, setMsg] = useState('');
  // Errors used to render in the green "ok" style, so a failed save
  // looked like a success at a glance.
  const [msgFailed, setMsgFailed] = useState(false);
  function showMsg(text: string, failed = false) { setMsg(text); setMsgFailed(failed); }
  // Autosave unsaved branding edits so reload/return restores them.
  useEffect(() => {
    if (name === p.state.brand.name && shade === p.state.brand.accent && logoUrl === p.state.brand.logoUrl) {
      clearBrandDraft(draftId);
    } else {
      saveBrandDraft(draftId, { name, shade, logoUrl });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, shade, logoUrl, draftId]);

  const [savingBrand, setSavingBrand] = useState(false);
  function onLogoFile(file: File | undefined) {
    if (!file) return;
    if (!/^image\/(png|jpe?g|gif|webp)$/i.test(file.type)) {
      showMsg('Logo must be a PNG, JPG, GIF or WebP image — that file was not applied.', true);
      return;
    }
    if (file.size > 500 * 1024) {
      showMsg('Logo must be under 500KB — that file was not applied.', true);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setLogoUrl(String(reader.result));
      showMsg('Logo applied — click Save Branding to keep it.');
    };
    // A failed read used to do nothing at all — no logo, no message.
    reader.onerror = () => showMsg('That logo file could not be read — it was not applied. Try another file.', true);
    reader.readAsDataURL(file);
  }

  // The seller's own public page (#/s/<sellerId>) — never the bare
  // platform origin, which opened the platform landing instead.
  const landingUrl = p.landingLink ?? '';

  return (
    <>
      <div className="card wide">
        <h2>Seller landing page</h2>
        <TutorialVideo id="landing-page" compact />
        <p className="muted">
          Shows the platform fee <strong>{formatPkr(effectiveYearlyFee(p.state.settings))}/year{(p.demoMode || yearlyFeeIsFallback(p.state.settings)) ? ' (indicative)' : ''}</strong> with a live demo agent.
          Custom domain: Setup pending (${effectiveDomainPriceUsd(p.state.settings)}/month).
        </p>
        <div className="cta-row">
          {landingUrl ? (
            <a className="btn primary" href={landingUrl} target="_blank" rel="noreferrer">Open Landing Preview</a>
          ) : (
            <button className="btn primary" disabled>Open Landing Preview</button>
          )}
          <button className="btn" disabled={!landingUrl} onClick={async () => { const copied = await copyText(landingUrl); showMsg(copied ? 'Landing link copied.' : 'Copy failed — select the link above and copy it manually.', !copied); }}>Copy Landing Link</button>
        </div>
        <p className="muted small">{landingUrl || 'Your landing link is loading…'}</p>
        {(name !== p.state.brand.name || shade !== p.state.brand.accent || logoUrl !== p.state.brand.logoUrl) && (
          <p className="muted small">You have unsaved branding edits below — the preview link still shows the saved branding until you press Save Branding.</p>
        )}
      </div>

      <div className="card wide">
        <h2>Seller branding</h2>
        <p className="muted">
          Black/white design only. Set your brand name, logo and black/grey shade.
        </p>
        <div className="form-grid">
          <label>Brand name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Header shade (black/grey)
            <select value={shade} onChange={(e) => setShade(e.target.value)}>
              {MONO_SHADES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <label>Seller logo (image file)
            {/* Reset the input value so picking the same file again
                (e.g. after Remove Logo) still fires onChange. */}
            <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e) => { onLogoFile(e.target.files?.[0]); e.target.value = ''; }} />
          </label>
        </div>
        <div className="brand-preview" style={{ background: shade }}>
          <img src={logoUrl || '/logo.svg'} alt="Brand logo preview" />
          <span>{name || 'Brand'} — header preview</span>
        </div>
        <div className="cta-row">
          <button
            className="btn primary"
            disabled={savingBrand}
            onClick={async () => { const brandIssue = brandNameIssue(name); if (brandIssue) { showMsg(brandIssue.replace('settings were not saved', 'branding was not saved'), true); return; } setSavingBrand(true); try { const ok = await p.onSetBrand(name.trim(), shade, logoUrl); if (ok === false) { showMsg('Branding could not be saved — your draft is kept. See the error above and save again.', true); return; } clearBrandDraft(draftId); showMsg('Branding saved.'); } finally { setSavingBrand(false); } }}
          >
            {savingBrand ? 'Saving…' : 'Save Branding'}
          </button>
          {logoUrl && (
            <button className="btn ghost" onClick={() => { setLogoUrl(''); showMsg('Logo removed in the preview — click Save Branding to keep this change.'); }}>Remove Logo (use default)</button>
          )}
        </div>
        {msg && <p className={msgFailed ? 'err' : 'ok'} role={msgFailed ? 'alert' : 'status'}>{msg}</p>}
      </div>
    </>
  );
}

function CalendarTab(p: Props) {
  const [msg, setMsg] = useState('');
  const [filingId, setFilingId] = useState('');
  const [bookingBusyId, setBookingBusyId] = useState('');
  // Upcoming first (soonest first), then free-text bookings with no
  // exact date/time, then past bookings (most recent first), then
  // cancelled last — a cancelled future booking is not "Upcoming".
  const bookingGroups = groupBookings(
    p.state.bookings,
    (b) => (b.agentId ? p.state.agents.find((a) => a.id === b.agentId)?.timezone : undefined),
  );
  const bookings = [...bookingGroups.upcoming, ...bookingGroups.undated, ...bookingGroups.past, ...bookingGroups.cancelled];
  // Chat requests that never became a booking row (e.g. a public test-link
  // booking before the bookings table existed) — shown separately, honestly.
  const bookedLeadIds = new Set(bookings.map((b) => b.leadId).filter(Boolean));
  const unfiled = p.state.leads.filter((l) => {
    const d = l.collectedData ?? {};
    // A lost/closed lead's old request is dead — offering "File as
    // booking" for it would resurrect a booking nobody wants.
    if (l.status === 'lost' || l.status === 'closed') return false;
    return Boolean(d.appointment || d.reservation) && !bookedLeadIds.has(l.id);
  });
  const calEmail = p.state.brand.googleCalendarEmail;
  return (
    <div className="card wide">
      <h2>Calendar — bookings</h2>
      <p className="muted">
        Agent bookings. Confirm or cancel here.
        {calEmail
          ? ` Google Calendar: ${calEmail} — live sync Setup pending; use export buttons meanwhile.`
          : ' Add your Google Calendar email in Settings (live sync: Setup pending).'}
      </p>
      {bookings.length === 0 ? (
        <p className="muted">No bookings yet — they appear after a widget/test-call booking.</p>
      ) : (
        <>
          {([
            ['Upcoming', bookingGroups.upcoming],
            ['No exact date/time', bookingGroups.undated],
            ['Past', bookingGroups.past],
            ['Cancelled', bookingGroups.cancelled],
          ] as const).filter(([, rows]) => rows.length > 0).map(([label, rows]) => (
          <div key={label}>
            <h3>{label}</h3>
            <ul className="list">
          {rows.map((b) => {
            const client = p.state.clients.find((c) => c.id === b.clientId);
            const agent = b.agentId ? p.state.agents.find((a) => a.id === b.agentId) : undefined;
            const exactWhen = formatBookingAppointment(b, agent?.timezone);
            return (
              <li key={b.id} className="client-row">
                <div className="client-main">
                  <strong>{exactWhen ?? b.appointment}</strong> — {b.name} · {b.phone} {b.demo && <span className="tag">Demo</span>}
                  {exactWhen
                    ? <div className="muted small">Visitor said: &ldquo;{b.appointment}&rdquo;</div>
                    : <div className="muted small">No exact date/time captured — confirm with the customer. No calendar export for this one.</div>}
                  <div className="muted">{client?.businessName ?? '—'}{b.service ? ` · ${b.service}` : ''} · {b.source === 'test_call' ? 'Test call' : 'Chat widget'}</div>
                  <div className="muted small">Status: {b.status === 'booked' ? 'Booked' : b.status === 'confirmed' ? 'Confirmed' : 'Cancelled'} · received {formatAtDisplay(b.at)}</div>
                </div>
                <div className="row-actions">
                  {b.status === 'cancelled' ? (<>
                    <span className="tag">Cancelled</span>
                    <button className="btn small" disabled={!!bookingBusyId} onClick={async () => { if (bookingBusyId) return; setBookingBusyId(b.id); try { const ok = await p.onUpdateBookingStatus?.(b.id, 'booked'); setMsg(ok === false ? 'Booking could not be reopened — see the error above and try again.' : 'Booking reopened (Booked). Confirm it when the customer agrees.'); } finally { setBookingBusyId(''); } }}>Reopen</button>
                    {/* Cancelling is exactly when the customer must be
                        told — the WhatsApp button used to vanish with
                        the cancelled state. */}
                    {waDigits(b.phone).length >= 7 && (
                      <a className="btn small" href={`https://wa.me/${waDigits(b.phone)}`} target="_blank" rel="noreferrer">Message on WhatsApp</a>
                    )}
                  </>) : (<>
                  {b.status !== 'confirmed' && (
                    <button className="btn small primary" disabled={!!bookingBusyId} onClick={async () => { if (bookingBusyId) return; setBookingBusyId(b.id); try { const ok = await p.onUpdateBookingStatus?.(b.id, 'confirmed'); setMsg(ok === false ? 'Booking could not be confirmed — see the error above and try again.' : 'Booking confirmed.'); } finally { setBookingBusyId(''); } }}>Confirm</button>
                  )}
                  <button className="btn small" disabled={!!bookingBusyId} onClick={async () => { if (bookingBusyId) return; setBookingBusyId(b.id); try { const ok = await p.onUpdateBookingStatus?.(b.id, 'cancelled'); setMsg(ok === false ? 'Booking could not be cancelled — see the error above and try again.' : 'Booking cancelled. Use Reopen on it to undo.'); } finally { setBookingBusyId(''); } }}>Cancel</button>
                  {(() => {
                    const cal = bookingCalendarInput(b, client?.businessName, agent?.timezone);
                    if (!cal) return null;
                    const gUrl = googleCalendarUrl(cal);
                    return (<>
                      <button className="btn small" onClick={() => {
                        const ics = buildBookingIcs(cal);
                        if (!ics) { setMsg('No exact date/time — no calendar file for this booking.'); return; }
                        const url = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
                        const a = document.createElement('a');
                        a.href = url; a.download = `booking-${b.id}.ics`; a.click();
                        URL.revokeObjectURL(url);
                        setMsg('Calendar file downloaded (export, not live sync).');
                      }}>Add to calendar (.ics)</button>
                      {gUrl && <a className="btn small" href={gUrl} target="_blank" rel="noreferrer">Add to Google Calendar</a>}
                    </>);
                  })()}
                  {waDigits(b.phone).length >= 7 && (
                    <a className="btn small" href={`https://wa.me/${waDigits(b.phone)}`} target="_blank" rel="noreferrer">Message on WhatsApp</a>
                  )}
                  </>)}
                </div>
              </li>
            );
          })}
            </ul>
          </div>
          ))}
        </>
      )}
      {msg && <p className="ok feedback-banner" role="status">{msg}</p>}
      {unfiled.length > 0 && (
        <>
          <h3>Requests from chat — not yet filed as bookings</h3>
          <ul className="list">
            {[...unfiled].reverse().map((l) => {
              const client = p.state.clients.find((c) => c.id === l.clientId);
              const d = l.collectedData ?? {};
              return (
                <li key={l.id} className="client-row">
                  <div className="client-main">
                    <strong>{d.appointment || d.reservation}</strong> — {l.name} · {l.phone} {l.demo && <span className="tag">Demo</span>}
                    <div className="muted">{client?.businessName ?? '—'}{d.service ? ` · ${d.service}` : ''}{d.order ? ` · ${d.order}` : ''}{d.partySize ? ` · Party: ${d.partySize}` : ''}</div>
                    <div className="muted small">Lead received: {formatAtDisplay(l.at)}</div>
                  </div>
                  <button
                    className="btn small"
                    disabled={!!filingId || !!bookingBusyId}
                    onClick={async () => {
                      if (filingId) return;
                      setFilingId(l.id);
                      // Read the visitor's words against when the lead
                      // arrived (not today — "tomorrow" meant tomorrow
                      // then), in the agent's timezone.
                      const leadAgent = l.agentId
                        ? p.state.agents.find((a) => a.id === l.agentId)
                        : undefined;
                      const leadAt = new Date(l.at);
                      const parsed = parseAppointmentDateTime(
                        d.appointment || d.reservation || '',
                        {
                          timezone: leadAgent?.timezone,
                          now: Number.isNaN(leadAt.getTime()) ? undefined : leadAt,
                        },
                      );
                      // Await the save: success is claimed only when
                      // the booking row actually saved.
                      const ok = await p.onAddBooking?.({
                        leadId: l.id,
                        clientId: l.clientId,
                        agentId: l.agentId ?? '',
                        name: l.name,
                        phone: l.phone,
                        service: d.service ?? '',
                        appointment: d.appointment || d.reservation || '',
                        appointmentAt: parsed?.appointmentAt ?? null,
                        appointmentTimezone: parsed?.timezone ?? null,
                        status: 'booked',
                        source: 'chat_widget',
                      });
                      setFilingId('');
                      setMsg(ok === false
                        ? 'Request could NOT be filed as a booking — it is still in this list. See the error above and try again.'
                        : 'Request filed as a booking.');
                    }}
                  >{filingId === l.id ? 'Filing…' : 'File as booking'}</button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function LeadsTab(p: Props & { draftId?: string }) {
  const [msg, setMsg] = useState('');
  // msg was always rendered as an error, so successes (status saved,
  // CSV exported) either stayed silent or would have looked failed.
  const [msgOk, setMsgOk] = useState(false);
  const [savedUi] = useState(() => loadDashboardUiState(p.draftId ?? 'demo'));
  const [query, setQuery] = useState(savedUi.leadsQuery);
  const [statusFilter, setStatusFilter] = useState<'all' | NonNullable<import('../lib/types').Lead['status']>>(savedUi.leadsStatus);
  useEffect(() => {
    saveDashboardUiState(p.draftId ?? 'demo', { leadsQuery: query, leadsStatus: statusFilter });
  }, [query, statusFilter, p.draftId]);
  const [statusBusyId, setStatusBusyId] = useState('');
  const q = query.trim().toLowerCase();
  const qDigits = q.replace(/\D/g, '');
  const visible = [...p.state.leads].reverse().filter((l) => {
    if (statusFilter !== 'all' && (l.status ?? 'new') !== statusFilter) return false;
    if (!q) return true;
    const client = p.state.clients.find((c) => c.id === l.clientId);
    const collected = Object.values(l.collectedData ?? {}).join(' ');
    if (`${l.name} ${l.phone} ${l.note} ${collected} ${client?.businessName ?? ''}`.toLowerCase().includes(q)) return true;
    // Phone search ignores formatting and the PK trunk/country code,
    // including partial prefixes as typed ("0300", "92300", "+92 300"
    // all find "+92 300 1234567") — see phoneSearchMatches.
    return phoneSearchMatches(l.phone, qDigits);
  });
  function exportCsv() {
    const csv = contactsToCsv(visible.map((l) => {
      // Collected booking/order details are the reason to export —
      // they used to be left out of the file entirely.
      const collected = Object.entries(l.collectedData ?? {})
        .filter(([, v]) => v.trim())
        .map(([k, v]) => `${k}: ${v}`)
        .join(' · ');
      return {
        name: l.name,
        phone: l.phone,
        note: `${p.state.clients.find((c) => c.id === l.clientId)?.businessName ?? ''} · ${l.status ?? 'new'} · ${l.at} · ${l.note}${collected ? ` · ${collected}` : ''}`,
      };
    }));
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aw-leads.csv';
    a.click();
    URL.revokeObjectURL(url);
    setMsgOk(true);
    setMsg(`Leads CSV downloaded — ${visible.length} lead${visible.length === 1 ? '' : 's'} (current search/filter).`);
  }
  return (
    <div className="card wide">
      <h2>Leads ({p.state.leads.length})</h2>
      <p className="muted">From chatbot widgets and test calls. Demo leads are tagged "Demo".</p>
      <div className="form-grid">
        <label>Search leads
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name, phone, business…" aria-label="Search leads" />
        </label>
        <label>Status
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)} aria-label="Filter leads by status">
            <option value="all">All statuses</option>
            <option value="new">New</option>
            <option value="contacted">Contacted</option>
            <option value="booked">Booked</option>
            <option value="closed">Closed</option>
            <option value="lost">Lost</option>
          </select>
        </label>
      </div>
      <div className="cta-row">
        <button type="button" className="btn small" onClick={exportCsv} disabled={visible.length === 0}>Export leads CSV ({visible.length})</button>
      </div>
      {msg && <p className={msgOk ? 'ok feedback-banner' : 'err'} role={msgOk ? 'status' : 'alert'}>{msg}</p>}
      {visible.length === 0 ? (
        <p className="muted">{p.state.leads.length === 0
          ? (p.state.clients.length === 0
            ? 'No leads yet. Add a client and create their agent first — leads from its chatbot and test calls land here.'
            : "No leads yet. Open a client's widget demo and test a booking — the lead lands here.")
          : 'No leads match this search/filter. Clear the search or pick "All statuses".'}</p>
      ) : (
        <ul className="list">
          {visible.map((l) => {
            const client = p.state.clients.find((c) => c.id === l.clientId);
            // Blank collected values rendered as empty "key:" tags.
            const entries = Object.entries(l.collectedData ?? {}).filter(([, v]) => v.trim());
            return (
              <li key={l.id} className="client-row">
                <div className="client-main">
                  <strong>{l.name}</strong> · {l.phone} {l.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'} · {formatAtDisplay(l.at)}</div>
                  <div className="muted">{l.note}</div>
                  {entries.length > 0 && (
                    <div className="collected">
                      {entries.map(([k, v]) => <span key={k} className="tag">{k}: {v}</span>)}
                    </div>
                  )}
                </div>
                <div className="row-actions">
                  <select
                    value={l.status ?? 'new'}
                    disabled={!!statusBusyId}
                    onChange={async (e) => {
                      if (statusBusyId) return;
                      const next = e.target.value as NonNullable<import('../lib/types').Lead['status']>;
                      setStatusBusyId(l.id);
                      try {
                        const ok = await p.onUpdateLeadStatus?.(l.id, next);
                        setMsgOk(ok !== false);
                        setMsg(ok === false ? `Status for ${l.name} was NOT saved — it is back to "${l.status ?? 'new'}". See the error above and try again.` : `Status for ${l.name} saved as "${next[0].toUpperCase()}${next.slice(1)}".`);
                      } finally { setStatusBusyId(''); }
                    }}
                    aria-label={`Status for lead ${l.name}`}
                  >
                    <option value="new">New</option>
                    <option value="contacted">Contacted</option>
                    <option value="booked">Booked</option>
                    <option value="closed">Closed</option>
                    <option value="lost">Lost</option>
                  </select>
                  {waDigits(l.phone).length >= 7 ? (
                    <a className="btn small" href={`https://wa.me/${waDigits(l.phone)}`} target="_blank" rel="noreferrer">Message on WhatsApp</a>
                  ) : l.phone.trim() ? (
                    // Silent missing button left the seller guessing;
                    // prospects already explain this, leads did not.
                    <span className="muted small">No WhatsApp link — this number needs its full country code</span>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

const PAY_METHODS: PaymentRecord['method'][] = ['Card', 'Safepay', 'PayPal', 'Bank', 'Cash', 'JazzCash', 'Easypaisa', 'Other'];

function PaymentsTab(p: Props & { draftId?: string }) {
  const draftId = p.draftId ?? 'demo';
  // Half-typed manual-record + payment-link forms survive tab switches /
  // reload (2026-12-21). Only form choices are kept — never bank details.
  const [savedPay] = useState<Record<string, unknown> | null>(() => loadTabDraft('payments-forms', draftId));
  const payStr = (k: string, fallback: string) => (typeof savedPay?.[k] === 'string' && savedPay[k] ? (savedPay[k] as string) : fallback);
  const payClient = (k: string) => {
    const v = payStr(k, '');
    return p.state.clients.some((c) => c.id === v) ? v : (p.state.clients[0]?.id ?? '');
  };
  const payMethod = (k: string): PaymentRecord['method'] =>
    PAY_METHODS.includes(savedPay?.[k] as PaymentRecord['method']) ? (savedPay?.[k] as PaymentRecord['method']) : 'Bank';
  // Manual records cannot be Card/PayPal/Safepay (Setup pending / wallet
  // links only): a restored draft with one of those falls back to Bank
  // instead of rendering a blank select.
  const manualMethod = (k: string): PaymentRecord['method'] => {
    const m = payMethod(k);
    return m === 'Card' || m === 'PayPal' || m === 'Safepay' ? 'Bank' : m;
  };
  const [clientId, setClientId] = useState(() => payClient('clientId'));
  const [label, setLabel] = useState(() => payStr('label', ''));
  const [amount, setAmount] = useState(() => payStr('amount', '499'));
  const [method, setMethod] = useState<PaymentRecord['method']>(() => manualMethod('method'));
  const [currency, setCurrency] = useState(() => payStr('currency', sellerCurrency()));
  const [status, setStatus] = useState<PaymentRecord['status']>(savedPay?.status === 'Pending' ? 'Pending' : 'Paid');
  const [msg, setMsg] = useState('');
  // Payment-link creator state (Batch 5).
  const [linkClientId, setLinkClientId] = useState(() => payClient('linkClientId'));
  const [linkLabel, setLinkLabel] = useState(() => payStr('linkLabel', ''));
  const [linkAmount, setLinkAmount] = useState(() => payStr('linkAmount', '499'));
  const [linkMethod, setLinkMethod] = useState<PaymentLink['method']>(() => payMethod('linkMethod'));
  const [linkCurrency, setLinkCurrency] = useState(() => payStr('linkCurrency', sellerCurrency()));
  const [linkMsg, setLinkMsg] = useState('');
  useEffect(() => {
    const firstClient = p.state.clients[0]?.id ?? '';
    const empty = !label && !linkLabel && amount === '499' && linkAmount === '499'
      && method === 'Bank' && linkMethod === 'Bank' && status === 'Paid'
      && clientId === firstClient && linkClientId === firstClient;
    saveTabDraft('payments-forms', draftId, {
      clientId, label, amount, method, currency, status,
      linkClientId, linkLabel, linkAmount, linkMethod, linkCurrency,
    }, empty);
  }, [clientId, label, amount, method, currency, status, linkClientId, linkLabel, linkAmount, linkMethod, linkCurrency, draftId, p.state.clients]);
  // Batch 9 (double-verify guard): link ids whose Verify was already
  // tapped — the button disables immediately, before state settles, so a
  // fast double-click cannot record the same payment twice.
  const [verifyingLinkIds, setVerifyingLinkIds] = useState<string[]>([]);
  // Double-submit latches: labels only clear after the async save
  // settles, so a fast double-click/Enter used to record the payment /
  // create the link twice (two live links for one charge).
  const [recordingPayment, setRecordingPayment] = useState(false);
  const recordingPaymentRef = useRef(false);
  const [creatingLink, setCreatingLink] = useState(false);
  const creatingLinkRef = useRef(false);
  const [cancellingLinkIds, setCancellingLinkIds] = useState<string[]>([]);
  const [verifyingRecordIds, setVerifyingRecordIds] = useState<string[]>([]);

  const totalPaid = p.state.payments.filter((x) => x.status === 'Paid').reduce((n, x) => n + x.amount, 0);
  // Retest 2026-12-07 (Batch 5): a payment link worked, but the pay page
  // showed "seller has not added payment details yet" and "I Have Paid" was
  // disabled — because the seller had never filled Settings. That is the
  // correct behaviour (a client cannot confirm a payment to nowhere), but
  // the seller was never warned. Warn here, before they send the link.
  const b = p.state.brand;
  // Gap-hunt 2026-12-21: warn for the SELECTED method's detail, not
  // just any detail — a link the client cannot pay must never be sent.
  const linkMethodIssue = paymentLinkMethodIssue(linkMethod, b);

  return (
    <>
      <div className="page-head">
        <h1>Payments</h1>
      </div>
      <SellerEarningsWallet sampleMode={Boolean(p.demoMode) || p.dataMode === 'demo'} />
      <form
        className="card wide"
        onSubmit={(e) => {
          e.preventDefault();
          if (recordingPaymentRef.current) return;
          if (!label.trim()) { setMsg('A payment label is required, e.g. "Monthly plan".'); return; }
          const manualIssue = manualPaymentIssue(clientId, amount);
          if (manualIssue) { setMsg(manualIssue); return; }
          recordingPaymentRef.current = true;
          setRecordingPayment(true);
          void (async () => {
            try {
              const ok = await p.onAddPayment({ clientId, label: label.trim(), amount: Number(amount), method, status });
              if (ok === false) { setMsg('Payment record could not be saved — the label is still here. See the error above and try again.'); return; }
              setLabel('');
              setMsg('Payment record saved.');
            } finally {
              recordingPaymentRef.current = false;
              setRecordingPayment(false);
            }
          })();
        }}
      >
        <h2>Payments — manual records</h2>
        <p className="muted">Manual records in USD — bank transfer first; card (Stripe) and PayPal are Setup pending.</p>
        <div className="form-grid">
          <label>Client
            <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
              {p.state.clients.map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
            </select>
          </label>
          <label>Label<input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Monthly plan" /></label>
          <label>Amount<input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <CurrencySelect value={currency} onChange={(c) => { setCurrency(c); setSellerCurrency(c); }} />
          <label>Method
            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentRecord['method'])}>
              <option value="Card" disabled>Card (Stripe) — Setup pending, not available yet</option><option value="PayPal" disabled>PayPal — Setup pending, not available yet</option><option value="Bank">Bank transfer</option><option>Cash</option><option>JazzCash</option><option>Easypaisa</option><option>Other</option>
            </select>
          </label>
          <label>Status
            <select value={status} onChange={(e) => setStatus(e.target.value as PaymentRecord['status'])}>
              <option>Paid</option><option>Pending</option>
            </select>
          </label>
        </div>
        <button className="btn primary" type="submit" disabled={recordingPayment}>{recordingPayment ? 'Recording…' : 'Record Payment'}</button>
        {msg && <p className="ok">{msg}</p>}
      </form>

      <form
        className="card wide"
        onSubmit={(e) => {
          e.preventDefault();
          if (creatingLinkRef.current) return;
          if (!linkLabel.trim()) { setLinkMsg('A label is required, e.g. "Monthly plan".'); return; }
          if (!linkClientId) { setLinkMsg('Add a client first.'); return; }
          const amountValue = Number(linkAmount);
          if (!Number.isFinite(amountValue) || amountValue < 1) {
            // Never silently turn a blank/0 amount into a $1 link.
            setLinkMsg('Enter an amount of at least $1 — the link was not created.');
            return;
          }
          const methodIssue = paymentLinkMethodIssue(linkMethod, p.state.brand);
          if (methodIssue) { setLinkMsg(methodIssue); return; }
          if (linkMethod !== 'Safepay' && !Number.isInteger(amountValue)) {
            // Manual links store whole units; never silently round cents.
            setLinkMsg('Manual payment links use whole amounts (no cents) — enter a whole amount, e.g. 499. The link was not created.');
            return;
          }
          if (linkMethod === 'Safepay') {
            const rate = saneUsdPkrRate(p.state.settings.usdPkrRate);
            if (rate === null) {
              setLinkMsg('Safepay USD links are Setup pending — the owner has not set the USD/PKR rate yet. The link was not created; use a manual bank / JazzCash / Easypaisa link instead.');
              return;
            }
            const amountUsdMinor = Math.round(amountValue * 100);
            const amountPkrMinor = pkrChargeMinor(amountUsdMinor, rate);
            creatingLinkRef.current = true;
            setCreatingLink(true);
            const link = p.onCreatePaymentLink({
              clientId: linkClientId, label: linkLabel.trim(),
              amountPkr: Math.ceil(amountPkrMinor / 100), currency: 'USD', method: linkMethod,
              amountUsdMinor, fxRatePkrPerUsd: rate, amountPkrMinor,
            });
            setLinkMsg('Creating Safepay payment link…');
            void (async () => {
              try {
              const ok = link.saveDone ? await link.saveDone : true;
              if (!ok) { setLinkMsg('Payment link could not be saved — do not send any link to the client. See the error above and create it again.'); return; }
              setLinkLabel('');
              setLinkMsg(`${link.demo ? 'Sample Safepay USD payment link created (demo only, no real charge; sample rate' : 'Safepay USD payment link created'} (${formatUsdMinor(amountUsdMinor)} → client is charged ${formatPkrMinor(amountPkrMinor)} at Rs ${rate.toLocaleString('en-US')}/$1${link.demo ? ')' : ''}): ${link.demo ? demoPayLinkFor(link, p.state.clients.find((c) => c.id === link.clientId)?.businessName ?? 'Sample business') : paymentLinkFor(link.token)}`);
              } finally {
                creatingLinkRef.current = false;
                setCreatingLink(false);
              }
            })();
            return;
          }
          creatingLinkRef.current = true;
          setCreatingLink(true);
          const link = p.onCreatePaymentLink({ clientId: linkClientId, label: linkLabel.trim(), amountPkr: Math.round(amountValue), currency: linkCurrency, method: linkMethod });
          setLinkMsg('Creating payment link…');
          void (async () => {
            try {
              const ok = link.saveDone ? await link.saveDone : true;
              if (!ok) { setLinkMsg('Payment link could not be saved — do not send any link to the client. See the error above and create it again.'); return; }
              setLinkLabel('');
              setLinkMsg(`${link.demo ? 'Sample payment link created (demo only, no real payment)' : 'Payment link created'}: ${link.demo ? demoPayLinkFor(link, p.state.clients.find((c) => c.id === link.clientId)?.businessName ?? 'Sample business') : paymentLinkFor(link.token)}`);
            } finally {
              creatingLinkRef.current = false;
              setCreatingLink(false);
            }
          })();
        }}
      >
        <h2>Payment links — send a pay link to a client</h2>
        <TutorialVideo id="payments" compact />
        <p className="muted">Manual links: client pays by bank transfer / JazzCash / Easypaisa (your Settings details), then taps “I Have Paid” and you verify. Safepay card links are priced in USD for US/UK clients — Safepay charges the PKR equivalent at the {p.demoMode ? 'sample USD/PKR rate in this demo (the owner sets the real rate)' : 'owner USD/PKR rate'} locked on the link, money settles to AW first and shows in your USD Wallet above. Safepay is Setup pending until the owner rate, production approval and keys are connected{p.demoMode ? '; demo links are samples and charge no real money' : ''}.</p>
        {linkMethod === 'Safepay' && saneUsdPkrRate(p.state.settings.usdPkrRate) === null && (
          <p className="err">
            Safepay USD links are Setup pending — the owner has not set the USD/PKR rate yet, so no Safepay link can be created.
          </p>
        )}
        {linkMethod === 'Safepay' && saneUsdPkrRate(p.state.settings.usdPkrRate) !== null && Number(linkAmount) >= 1 && (
          <p className="muted">
            Client sees <strong>{formatUsdMinor(Math.round(Number(linkAmount) * 100))}</strong> and is charged{' '}
            <strong>{formatPkrMinor(pkrChargeMinor(Math.round(Number(linkAmount) * 100), saneUsdPkrRate(p.state.settings.usdPkrRate) ?? 0))}</strong>
            {' '}at the {p.demoMode ? 'sample demo rate' : 'owner rate'} Rs {(saneUsdPkrRate(p.state.settings.usdPkrRate) ?? 0).toLocaleString('en-US')}/$1 (locked on the link{p.demoMode ? '; sample only, no real charge' : ''}).
          </p>
        )}
        {linkMethod !== 'Safepay' && linkMethodIssue && (
          <p className="err">{linkMethodIssue}</p>
        )}
        <div className="form-grid">
          <label>Client
            <select value={linkClientId} onChange={(e) => setLinkClientId(e.target.value)}>
              {p.state.clients.map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
            </select>
          </label>
          <label>Label<input value={linkLabel} onChange={(e) => setLinkLabel(e.target.value)} placeholder="e.g. Monthly plan" /></label>
          <label>Amount (USD $)<input type="number" min="1" step="0.01" value={linkAmount} onChange={(e) => setLinkAmount(e.target.value)} /></label>
          {linkMethod !== 'Safepay' && <CurrencySelect value={linkCurrency} onChange={(c) => { setLinkCurrency(c); setSellerCurrency(c); }} />}
          <label>Method
            <select value={linkMethod} onChange={(e) => setLinkMethod(e.target.value as PaymentLink['method'])}>
              <option value="Safepay">Card via Safepay (USD price, PKR charge) — Setup pending until configured</option><option value="Card" disabled>Card (Stripe) — Setup pending, not available yet</option><option value="PayPal" disabled>PayPal — Setup pending, not available yet</option><option value="Bank">Bank transfer</option><option value="Cash">Cash</option><option value="JazzCash">JazzCash</option><option value="Easypaisa">Easypaisa</option><option value="Other">Other</option>
            </select>
          </label>
        </div>
        <button className="btn primary" type="submit" disabled={creatingLink}>{creatingLink ? 'Creating…' : 'Create Payment Link'}</button>
        {linkMsg && <p className="ok">{linkMsg}</p>}
      </form>

      <div className="card wide">
        <h2>Payment links ({p.state.paymentLinks.length})</h2>
        {p.state.paymentLinks.length === 0 && <p className="muted">No payment links yet.</p>}
        <ul className="list">
          {[...p.state.paymentLinks].reverse().map((link) => {
            const client = p.state.clients.find((c) => c.id === link.clientId);
            const url = link.demo ? demoPayLinkFor(link, client?.businessName ?? 'Sample business') : paymentLinkFor(link.token);
            // Safepay: USD price + PKR charged. A Safepay link with no
            // USD snapshot shows only its PKR charge — never $PKR.
            const amountLabel = link.method === 'Safepay'
              ? (link.amountUsdMinor
                ? `${formatUsdMinor(link.amountUsdMinor)} (charged ${formatPkrMinor(link.amountPkrMinor ?? link.amountPkr * 100)})`
                : `${formatPkrMinor(link.amountPkrMinor ?? link.amountPkr * 100)} charged (USD price not recorded)`)
              : formatMoney(link.amountPkr, link.currency ?? sellerCurrency());
            const alreadyVerified = p.state.payments.some((x) =>
              x.status === 'Paid' &&
              // Batch 9: match by link id when present; old records (no
              // linkId) fall back to label + client + amount, so two links
              // with the same label can no longer hide each other's button.
              // USD value via linkUsdAmount; the Safepay amountPkr arm
              // only recognises a pre-fix record that stored the PKR
              // charge, so it is never verified (and counted) twice.
              (x.linkId ? x.linkId === link.id : x.label === `${link.label} (payment link)` && x.clientId === link.clientId && (x.amount === linkUsdAmount(link) || (link.method === 'Safepay' && x.amount === link.amountPkr))),
            );
            return (
              <li key={link.id} className="client-row">
                <div className="client-main">
                  <strong>{amountLabel}</strong> — {link.label} <span className="tag">{paymentLinkStatusLabel(link.status)}</span> {link.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'} · {link.method} · {link.createdAt}{link.reference ? ` · Ref: ${link.reference}` : ''}</div>
                  <div className="pay-link-url"><a href={url} target="_blank" rel="noreferrer">{url}</a></div>
                </div>
                <div className="row-actions">
                  <a className="btn small" href={url} target="_blank" rel="noreferrer">Open</a>
                  <button className="btn small" onClick={async () => setLinkMsg((await copyText(url)) ? 'Payment link copied.' : 'Copy failed.')}>Copy Link</button>
                  {paymentLinkSendable(link.status) && client && waDigits(client.contactPhone || client.phone || '').length >= 7 && (
                    <a className="btn small" href={`https://wa.me/${waDigits(client.contactPhone || client.phone)}?text=${encodeURIComponent(`Hello, here is your payment link for ${link.label} — ${amountLabel}: ${url}`)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
                  )}
                  {paymentLinkSendable(link.status) && client && waDigits(client.contactPhone || client.phone || '').length < 7 && (
                    <span className="muted small">Add a WhatsApp number in Clients to send this link on WhatsApp.</span>
                  )}
                  {paymentLinkSendable(link.status) && client?.contactEmail && (
                    <a className="btn small" href={`mailto:${client.contactEmail}?subject=${encodeURIComponent(`Payment link — ${link.label}`)}&body=${encodeURIComponent(`Hello, here is your payment link for ${link.label} — ${amountLabel}: ${url}`)}`}>Send by Email</a>
                  )}
                  {!paymentLinkSendable(link.status) && (
                    <span className="muted small">Not sendable — this link is {paymentLinkStatusLabel(link.status).toLowerCase()}.</span>
                  )}
                  {(link.status === 'claimed' || link.status === 'paid') && !alreadyVerified && (
                    <button className="btn small" disabled={verifyingLinkIds.includes(link.id)} onClick={async () => { setVerifyingLinkIds((prev) => (prev.includes(link.id) ? prev : [...prev, link.id])); const ok = await p.onVerifyPaymentLink(link); if (ok === false) { setVerifyingLinkIds((prev) => prev.filter((x) => x !== link.id)); setLinkMsg('Payment could not be verified — it is NOT recorded as Paid. See the error above and try again.'); return; } setLinkMsg('Payment verified — recorded as Paid.'); }}>Verify Payment</button>
                  )}
                  {link.status === 'active' && (
                    <button className="btn small" disabled={cancellingLinkIds.includes(link.id)} onClick={async () => { if (!window.confirm(`Cancel this payment link (${link.label} — ${amountLabel})? The client will no longer be able to pay on it.`)) return; setCancellingLinkIds((prev) => (prev.includes(link.id) ? prev : [...prev, link.id])); const ok = await p.onCancelPaymentLink(link.id); if (ok === false) setCancellingLinkIds((prev) => prev.filter((x) => x !== link.id)); setLinkMsg(ok === false ? 'Payment link could not be cancelled — it may still be payable. See the error above and try again.' : 'Payment link cancelled.'); }}>{cancellingLinkIds.includes(link.id) ? 'Cancelling…' : 'Cancel'}</button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      <div className="card wide">
        <h2>Payment records ({p.state.payments.length}) — Paid total: {formatMoney(totalPaid, sellerCurrency())}</h2>
        <ul className="list">
          {[...p.state.payments].reverse().map((pay) => {
            const client = p.state.clients.find((c) => c.id === pay.clientId);
            return (
              <li key={pay.id} className="client-row">
                <div className="client-main">
                  <strong>{formatMoney(pay.amount, sellerCurrency())}</strong> — {pay.label} <span className="tag">{pay.status}</span> {pay.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'} · {pay.method} · {pay.at}</div>
                </div>
                {pay.status === 'Pending' && (
                  <div className="row-actions">
                    <button className="btn small" disabled={verifyingRecordIds.includes(pay.id)} onClick={async () => { setVerifyingRecordIds((prev) => (prev.includes(pay.id) ? prev : [...prev, pay.id])); const ok = await p.onVerifyPayment(pay.id); if (ok === false) setVerifyingRecordIds((prev) => prev.filter((x) => x !== pay.id)); setMsg(ok === false ? 'Payment could not be marked Paid — see the error above and try again.' : 'Payment marked Paid.'); }}>{verifyingRecordIds.includes(pay.id) ? 'Verifying…' : 'Verify — mark Paid'}</button>
                  </div>
                )}
              </li>
            );
          })}
          {p.state.payments.length === 0 && <li className="muted">No payment records yet.</li>}
        </ul>
      </div>
    </>
  );
}

function BillingTab(p: Props & { subscriptions?: SubscriptionRecord[]; onOpenClients?: () => void }) {
  const [currency, setCurrency] = useState(sellerCurrency());
  const total = p.state.clients.filter(isActiveClient).reduce((n, c) => n + c.monthlyPrice, 0);
  return (
    <div className="card wide">
      <h2>Client Billing — monthly total {formatMoney(total, currency)}</h2>
      <div className="form-grid"><CurrencySelect value={currency} onChange={(c) => { setCurrency(c); setSellerCurrency(c); }} label="Billing currency" /></div>
      <p className="muted">Active clients only — pending/suspended clients are listed but excluded from the total. Totals update as you change prices.</p>
      {p.state.clients.length === 0 && (
        <>
          <p className="muted">No clients yet — billing appears here once you add a client and set their monthly price.</p>
          {p.onOpenClients && <button className="btn small" type="button" onClick={p.onOpenClients}>Add your first client</button>}
        </>
      )}
      <ul className="list">
        {p.state.clients.map((c) => {
          const clientAgents = p.state.agents.filter((a) => a.clientId === c.id);
          const agent = clientAgents[0];
          const lastPay = [...p.state.payments].reverse().find((x) => x.clientId === c.id);
          // Furthest period end wins (matching Owner/portal): the last
          // row created is not always the subscription still in force.
          const sub = (p.subscriptions ?? [])
            .filter((s) => s.clientId === c.id && s.kind === 'client_agent')
            .sort((a, b) => a.periodEnd.localeCompare(b.periodEnd))
            .slice(-1)[0];
          return (
            <li key={c.id} className="client-row">
              <div className="client-main">
                <strong>{c.businessName}</strong> {c.demo && <span className="tag">Demo</span>}
                <div className="muted">
                  {clientAgents.length > 1 ? `Agents: ${clientAgents.length} (${clientAgents.map((a) => a.name).join(', ')})` : `Agent: ${agent ? `${agent.name} (${statusBadge(agent)})` : 'not created yet'}`} · Last payment record: {lastPay ? `${formatMoney(lastPay.amount, currency)} (${lastPay.status}, ${lastPay.at})` : 'none'}
                </div>
                {sub && <div className="muted">Subscription: {formatMoney(sub.amountPkr, currency)} · {subscriptionStatusLabel(sub.status, sub.periodEnd)} · {sub.periodStart} to {sub.periodEnd}</div>}
              </div>
              <PriceEditor price={c.monthlyPrice} onSave={(v) => p.onSetPrice(c.id, v)} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ReferralsTab(p: Props & { sellerId: string }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const copyTimerRef = useRef(0);
  // Waitlist join survives reload — otherwise every visit offers the
  // button again and duplicate waitlist leads pile up.
  const joinedKey = `aw-community-waitlist-v1:${p.sellerId || 'demo'}`;
  const [joined, setJoined] = useState(() => {
    try { return window.localStorage.getItem(joinedKey) === '1'; } catch { return false; }
  });
  useEffect(() => {
    try { setJoined(window.localStorage.getItem(joinedKey) === '1'); } catch { /* private mode */ }
  }, [joinedKey]);
  const [joining, setJoining] = useState(false);
  const joiningRef = useRef(false);
  // Server saved but this browser could not remember it: never claim
  // "joined" (a reload would re-offer the button), and latch the
  // button for this session so a retry cannot duplicate the lead.
  const [joinUnremembered, setJoinUnremembered] = useState(false);
  const [joinMsg, setJoinMsg] = useState('');
  const link = p.sellerId ? checkoutLink(p.sellerId) : '';
  const referrals = p.state.referrals;
  const totalCommission = referralCommissionTotal(referrals);
  const unpaidCommission = referrals.some((r) => r.status !== 'paid' && (r.commissionPkr || 0) > 0);
  return (
    <>
      <div className="card wide">
        <h2>Referrals — invite other sellers</h2>
        <p className="muted">
          Share your link. Verified signups are recorded here. Commission is Rs 0 until the owner sets a rate.
        </p>
        {link ? (
          <div className="cta-row">
            <input value={link} readOnly aria-label="Your referral link" style={{ flex: 1 }} />
            <button className="btn small" type="button" onClick={async () => { const ok = await copyText(link).catch(() => false); window.clearTimeout(copyTimerRef.current); setCopied(ok); setCopyFailed(!ok); if (ok) copyTimerRef.current = window.setTimeout(() => setCopied(false), 2000); }}>{copied ? 'Copied ✓' : copyFailed ? 'Copy failed — select the link' : 'Copy link'}</button>
          </div>
        ) : (
          <p className="muted small">Your referral link appears once your workspace has loaded.</p>
        )}
      </div>

      <div className="card wide">
        <h2>Your referrals ({referrals.length})</h2>
        {referrals.length === 0 ? (
          <p className="muted">No referrals yet — share your referral link above; verified signups appear here.</p>
        ) : (
          <ul className="list">
            {referrals.map((r) => (
              <li key={r.id}>
                <strong>{r.referredEmail}</strong> · {r.status === 'paid' ? 'Paid' : 'Signed up'} · Commission: {formatPkr(r.commissionPkr)} · {formatAtDisplay(r.at)}
              </li>
            ))}
          </ul>
        )}
        {referrals.length > 0 && (
          <p className="muted">Total commission recorded: {formatPkr(totalCommission)}.{unpaidCommission ? ' Commission on signed-up referrals counts only after they pay.' : ''}</p>
        )}
      </div>

      <div className="card wide">
        <h2>Seller community</h2>
        <p className="muted">
          Training, playbook and meetups — Setup pending. Join the waitlist.
        </p>
        {joined ? (
          <p className="ok">You are on the waitlist.</p>
        ) : p.onJoinCommunity ? (
          <button className="btn primary" type="button" disabled={joining || joinUnremembered} onClick={async () => {
            if (joiningRef.current || joinUnremembered) return;
            joiningRef.current = true;
            setJoining(true);
            setJoinMsg('');
            try {
              const ok = await p.onJoinCommunity?.();
              // Only an explicit true means the signup was saved. A
              // void/undefined outcome (fire-and-forget caller) must
              // never be reported as joined.
              if (ok !== true) {
                setJoinMsg('Waitlist signup could not be confirmed as saved — please try again.');
                return;
              }
              try {
                window.localStorage.setItem(joinedKey, '1');
              } catch {
                setJoinUnremembered(true);
                setJoinMsg('Your waitlist signup was saved, but this browser could not remember it (private mode or storage blocked). Please do not join again from this browser.');
                return;
              }
              setJoined(true);
            } catch {
              setJoinMsg('Waitlist signup could not be saved — please try again.');
            } finally {
              joiningRef.current = false;
              setJoining(false);
            }
          }}>
            {joining ? 'Joining…' : 'Join the community waitlist'}
          </button>
        ) : (
          <p className="muted small">Waitlist signup is unavailable in this preview — nothing was joined.</p>
        )}
        {joinMsg && <p className="err" role="alert">{joinMsg}</p>}
      </div>
    </>
  );
}

function VideosTab() {
  // Playbook: written step-by-step guides for the same flows, so a seller
  // is never blocked waiting for the videos (Phase 2).
  const guides: Array<{ title: string; steps: string[] }> = [
    {
      title: 'Your first agent in 5 minutes',
      steps: [
        'Open AI Home and pick the client\u2019s industry.',
        'Type the business name and website — the builder reads the site and suggests the agent\u2019s goal.',
        'Answer the 3 questions (what the agent should do, what to collect, how it should sound).',
        'Press Create Agent & Chatbot, then Publish in the Studio.',
        'Press Test call, speak to the agent, and check the lead it saved.',
      ],
    },
    {
      title: 'Send a demo and close',
      steps: [
        'In Prospects, add the business (name, industry, contact).',
        'Press Create demo — a test link is built for that business.',
        'Send the link on WhatsApp or email from the Prospects row.',
        'When the prospect replies, open the call and walk through the demo live.',
        'Add them as a Client, set the monthly price, and send the payment link.',
      ],
    },
    {
      title: 'Connect the agent to a client website',
      steps: [
        'Open the agent in the Studio → Connect tab.',
        'Copy the embed snippet and paste it before </body> on the client\u2019s website.',
        'The chat widget appears on the site and answers from the business knowledge.',
        'The snippet carries your saved colour, size, icon and position — after changing appearance in Bot Builder, Save and paste the snippet again.',
      ],
    },
    {
      title: 'Seller playbook — find your first 10 clients',
      steps: [
        'Pick one niche you understand (salons, clinics, restaurants or gyms) and list 20 small, owner-run businesses near you.',
        'For each one, find a real daily loss: missed calls after hours, no-shows, no online booking, orders lost in chat.',
        'Message the owner directly (not the page inbox): one line about their loss, one line about the fix, then ask “Shall I build your demo?”',
        'Build the demo from their website link (AI Home → Read website) and send the test link — never send a price before they try it.',
        'Follow up once, only after they reply. No reply means move to the next business, not a second message.',
      ],
    },
    {
      title: 'Seller playbook — price it and close',
      steps: [
        'Set the monthly price per client in the Clients tab before you send the payment link.',
        'Show the demo live on a call: let the owner speak to the agent and book an appointment themselves.',
        'If they hesitate, offer a short trial you run yourself — keep the agent active for an agreed few days, then send the payment link. There is no automatic trial switch in the app yet, so note the end date yourself.',
        'Create the payment link (Payments tab), send it on WhatsApp, and verify it in the Payments tab when they tap “I Have Paid”.',
        'After the first payment, add their Google Calendar email in Settings so bookings know which calendar they belong to — live Google Calendar sync is Setup pending, so until then bookings are saved in the app Calendar tab.',
      ],
    },
    {
      title: 'Seller playbook — onboard a client in one day',
      steps: [
        'Approve their signup (Clients tab) or add them yourself, then build their agent from their website link.',
        'Publish the agent, run a test call, and confirm the booking lands in the Calendar tab.',
        'Paste the widget snippet on their website (Studio → Connect) and test it from their homepage.',
        'Send the portal link (Clients tab → WhatsApp/Email) and walk them through Calls, Leads and Billing once.',
        'Set their monthly price and send the first payment link. Check their Usage after a week and share the numbers with them.',
      ],
    },
  ];
  return (
    <div className="card wide">
      <h2>Help Videos</h2>
      <div className="tutorial-grid">
        {TUTORIAL_VIDEOS.map((v) => <TutorialVideo key={v.id} id={v.id} />)}
      </div>
      <h3>Playbook</h3>
      {guides.map((g) => (
        <div key={g.title}>
          <h4>{g.title}</h4>
          <ol className="list">
            {g.steps.map((s) => <li key={s}>{s}</li>)}
          </ol>
        </div>
      ))}
    </div>
  );
}

function SupportTab(p: Props & { draftId?: string }) {
  const draftId = p.draftId ?? 'demo';
  const [drafts, setDrafts] = useState<Record<string, string>>(() => {
    const saved = loadTabDraft<Record<string, unknown>>('support-replies', draftId);
    if (!saved) return {};
    return Object.fromEntries(Object.entries(saved).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]));
  });
  useEffect(() => {
    const kept = Object.fromEntries(Object.entries(drafts).filter(([, v]) => v));
    saveTabDraft('support-replies', draftId, kept, Object.keys(kept).length === 0);
  }, [drafts, draftId]);
  const [replyMsg, setReplyMsg] = useState<Record<string, string>>({});
  const [replyingId, setReplyingId] = useState('');
  const byClient = sortByLatestMessage(
    p.state.clients
      .map((c) => ({ client: c, msgs: p.state.support.filter((s) => s.clientId === c.id) }))
      .filter((x) => x.msgs.length > 0),
    (x) => Math.max(...x.msgs.map((m) => parseNotificationAt(m.at))),
  );
  // Messages whose client was removed still count in notifications —
  // show them (read-only) instead of an empty inbox that denies them.
  const orphanMsgs = p.state.support.filter(
    (s) => !p.state.clients.some((c) => c.id === s.clientId),
  );
  // Inbox search (2026-12-23): threads had no search, so finding one
  // client's message meant scrolling every conversation. Persisted
  // per seller (list-ui draft) across tab switch / reload / return.
  const [supportSearch, setSupportSearch] = useState(() => loadListUiState(draftId).supportSearch);
  useEffect(() => {
    saveListUiState(draftId, { supportSearch });
  }, [supportSearch, draftId]);
  const visibleThreads = byClient.filter(({ client, msgs }) =>
    listSearchMatches([client.businessName, ...msgs.map((m) => m.text)], [client.contactPhone, client.phone], supportSearch));
  const orphanVisible = orphanMsgs.length > 0
    && listSearchMatches(['Former client (removed)', ...orphanMsgs.map((m) => m.text)], [], supportSearch);
  const totalThreads = byClient.length + (orphanMsgs.length > 0 ? 1 : 0);
  const shownThreads = visibleThreads.length + (orphanVisible ? 1 : 0);

  return (
    <div className="card wide support-card">
      <h2>Support inbox</h2>
      <div className="cta-row">
        {strictEmailUsable(p.state.settings.supportEmail ?? '') ? (
          <a className="btn small primary" href={`mailto:${(p.state.settings.supportEmail ?? '').trim()}?subject=${encodeURIComponent('Seller support — AW White Label Hub')}`}>Contact platform support (email)</a>
        ) : null}
        <a className="btn small" href={`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent('Hello, I need seller support with AW White Label Hub.')}`} target="_blank" rel="noreferrer">Contact platform support (WhatsApp)</a>
      </div>
      {totalThreads > 0 && (
        <>
          <input
            value={supportSearch}
            onChange={(e) => setSupportSearch(e.target.value)}
            placeholder="Search support threads by client or message..."
            aria-label="Search support threads"
            style={{ marginTop: 12 }}
          />
          {supportSearch.trim() && <p className="muted small">Showing {shownThreads} of {totalThreads} thread{totalThreads === 1 ? '' : 's'}</p>}
        </>
      )}
      {byClient.length === 0 && orphanMsgs.length === 0 && <p className="muted">No support messages yet — when a client messages you from their portal, the thread appears here and you can reply in place.</p>}
      {totalThreads > 0 && shownThreads === 0 && (
        <p className="muted">
          No support threads match this search.{' '}
          <button className="btn small" type="button" onClick={() => setSupportSearch('')}>Clear search</button>
        </p>
      )}
      {orphanVisible && (
        <div className="support-thread">
          <h3>Former client (removed)</h3>
          <div className="transcript">
            {orphanMsgs.map((s) => (
              <div key={s.id} className={`bubble ${s.from === 'client' ? 'user' : 'agent'}`}>
                <strong>{s.from === 'client' ? 'Client' : 'You (Seller)'}:</strong> {s.text}
                <div className="muted small">{formatAtDisplay(s.at)}</div>
              </div>
            ))}
          </div>
          <p className="muted small">This client is no longer in your list, so replies cannot be sent here.</p>
        </div>
      )}
      {visibleThreads.map(({ client, msgs }) => (
        <div key={client.id} className="support-thread">
          <h3>{client.businessName}</h3>
          <div className="transcript">
            {msgs.map((s) => (
              <div key={s.id} className={`bubble ${s.from === 'client' ? 'user' : 'agent'}`}>
                <strong>{s.from === 'client' ? 'Client' : 'You (Seller)'}:</strong> {s.text}
                <div className="muted small">{formatAtDisplay(s.at)}</div>
              </div>
            ))}
          </div>
          <form
            className="widget-input inline"
            onSubmit={async (e) => {
              e.preventDefault();
              const text = (drafts[client.id] ?? '').trim();
              if (!text || replyingId) return;
              setReplyingId(client.id);
              setReplyMsg((m) => ({ ...m, [client.id]: '' }));
              try {
                const ok = await p.onSupportReply(client.id, text);
                if (ok === false) {
                  // Keep the typed reply — the client did not receive it.
                  setReplyMsg((m) => ({ ...m, [client.id]: 'Reply was NOT sent — your text is still here. See the error above and send again.' }));
                  return;
                }
                setReplyMsg((m) => ({ ...m, [client.id]: '' }));
                // Clear only the text that was sent — anything typed
                // while it was sending stays.
                setDrafts((d) => ((d[client.id] ?? '').trim() === text ? { ...d, [client.id]: '' } : d));
              } catch {
                setReplyMsg((m) => ({ ...m, [client.id]: 'Reply was NOT sent — your text is still here. Please send again.' }));
              } finally {
                setReplyingId('');
              }
            }}
          >
            <input
              value={drafts[client.id] ?? ''}
              disabled={replyingId === client.id}
              maxLength={2000}
              onChange={(e) => setDrafts((d) => ({ ...d, [client.id]: e.target.value }))}
              placeholder="Write a reply to the client…"
              aria-label={`Reply to ${client.businessName}`}
            />
            <button type="submit" disabled={!!replyingId || !(drafts[client.id] ?? '').trim()}>{replyingId === client.id ? 'Sending…' : 'Send Reply'}</button>
          </form>
          {replyMsg[client.id] && <p className="err">{replyMsg[client.id]}</p>}
        </div>
      ))}
    </div>
  );
}
