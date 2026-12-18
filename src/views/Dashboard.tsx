import { useEffect, useRef, useState } from 'react';
import type { Agent, AgentStatus, AgentType, AppState, Booking, Brand, BusinessType, Client, KnowledgeSource, PaymentLink, PaymentRecord, PhoneSetup, Prospect, ProspectStatus, Webhook } from '../lib/types';
import { DEFAULT_DATA_FIELDS, DEFAULT_WIDGET } from '../lib/types';
import { INDUSTRIES, generateSystemPrompt, industryTemplate, suggestGoal } from '../lib/industries';
import { COUNTRIES, PLATFORM_NAME, SUPPORT_WHATSAPP, defaultTimezone, effectiveYearlyFee, formatMoney, formatPkr, sanePkrFee, sellerCurrency, setSellerCurrency } from '../lib/config';
import { contactsToCsv } from '../lib/contactsCsv';
import { formatPkrMinor, formatUsdMinor, pkrChargeMinor, saneUsdPkrRate } from '../lib/sellerWallet';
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
import AgentStudio, { copyText, paymentLinkFor, portalLinkFor, testLinkFor } from '../components/AgentStudio';
import { demoPayLinkFor, demoTestLinkFor } from '../lib/demoLinks';
import { portalInviteText, waDigits, clientSignupLink, checkoutLink } from '../lib/clientShare';
import { sellerLandingLink } from '../lib/sellerLanding';
import { computeUsage, formatMinutes } from '../lib/usage';
import {
  clearBrandDraft,
  clearFormDraft,
  loadBrandDraft,
  loadFormDraft,
  saveBrandDraft,
  saveFormDraft,
  type FormDraft,
} from '../lib/drafts';
import Dialer from '../components/Dialer';
import SellerEarningsWallet from '../components/SellerEarningsWallet';
import { loadDashboardNav, saveDashboardNav } from '../lib/navState';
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
import { bookingCalendarInput, buildBookingIcs, formatBookingAppointment, googleCalendarUrl, parseAppointmentDateTime, sortBookings } from '../lib/bookings';

interface Props {
  state: AppState;
  onAddClient: (c: Omit<Client, 'id' | 'createdAt' | 'demo'>) => string;
  // Optional so App can wire demo-mode editing without a breaking change;
  // real mode always supplies it via the wrappers below.
  onUpdateClient?: (clientId: string, patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>>) => void;
  // Delete a client (used to reject a self-signup request). Optional in
  // demo mode — ClientsTab falls back to suspending when absent.
  onDeleteClient?: (clientId: string) => void;
  // Public self-signup link for this seller (#/join/<sellerId>). Set by
  // Dashboard (real seller id, or 'demo' in demo mode).
  signupLink?: string;
  // Public white-label landing page for this seller (#/s/<sellerId>).
  landingLink?: string;
  onSaveAgent: (a: Omit<Agent, 'id' | 'demo'>, existingId?: string) => string;
  onSaveAgentFull: (a: Agent) => Promise<boolean> | void;
  onSetAgentStatus: (agentId: string, status: AgentStatus) => Promise<boolean> | void;
  onDeleteAgent?: (agentId: string) => void;
  onSetPrice: (clientId: string, price: number) => void;
  onSetBrand: (name: string, accent: string, logoUrl: string, pay?: Partial<Pick<Brand, 'payJazzcash' | 'payEasypaisa' | 'payBankName' | 'payAccountTitle' | 'payAccountNumber'>>, extra?: Partial<Pick<Brand, 'customDomain' | 'domainStatus' | 'whatsappNumber' | 'whatsappStatus' | 'googleCalendarEmail'>>) => void;
  onSupportReply: (clientId: string, text: string) => void;
  onAddProspect: (p: Omit<Prospect, 'id' | 'demo' | 'createdAt' | 'testAgentId'>) => void;
  onUpdateProspect: (id: string, patch: Partial<Prospect>) => void;
  onAddBooking?: (b: Omit<Booking, 'id' | 'demo' | 'at'>) => void;
  onUpdateBookingStatus?: (id: string, status: Booking['status']) => void;
  onAddWebhook?: (w: Omit<Webhook, 'id' | 'demo' | 'createdAt'>) => void;
  onUpdateWebhook?: (id: string, patch: Partial<Webhook>) => void;
  onDeleteWebhook?: (id: string) => void;
  onCreateProspectDemo: (prospectId: string) => void;
  onAddSource: (s: Omit<KnowledgeSource, 'id' | 'demo'>) => void;
  onUpdateSource?: (s: KnowledgeSource) => void;
  onAddAgentLead?: (agentId: string, clientId: string, name: string, phone: string, note: string) => void;
  onUpdateLeadStatus?: (leadId: string, status: NonNullable<import('../lib/types').Lead['status']>) => void;
  onToggleSource: (id: string) => void;
  onDeleteSource: (id: string) => void;
  onAddPayment: (pay: Omit<PaymentRecord, 'id' | 'demo' | 'at'>) => void;
  onCreatePaymentLink: (input: { clientId: string; label: string; amountPkr: number; currency: string; method: PaymentLink['method']; amountUsdMinor?: number | null; fxRatePkrPerUsd?: number | null; amountPkrMinor?: number | null }) => PaymentLink;
  onCancelPaymentLink: (id: string) => void;
  onVerifyPayment: (id: string) => void;
  onVerifyPaymentLink: (link: PaymentLink) => void;
  // Phone number setup requests. Real mode saves to
  // phone_setup_requests; demo mode keeps them in local app state.
  // The returned promise resolves with the saved setup (real mode: the
  // DB row) and rejects with an honest error — never a fake save.
  onAddPhoneSetup?: (setup: PhoneSetup) => Promise<PhoneSetup>;
  onDeletePhoneSetup?: (id: string) => Promise<void>;
  onOpenWidget: (clientId: string, agentId?: string) => void;
  onOpenCall: (clientId: string, agentId?: string) => void;
  onOpenPortal: (clientId: string) => void;
  onOpenLanding: () => void;
  onLogout: () => void;
  // Real mode: report the Supabase workspace up to App so App-rendered
  // screens (test call, widget demo) resolve the same clients/agents.
  onRealState?: (s: AppState) => void;
  // Seller community waitlist (Step 7): App records a platform lead with
  // interest 'Community waitlist'. The community itself opens in Phase 2.
  onJoinCommunity?: () => void;
  // Last test-call database sync failure, if any (App sets this when the
  // call-count save fails) — shown under the KPI cards, never silent.
  callSyncError?: string;
  dataMode: string;
  // Public demo dashboard sandbox (#/demo): sample data only, no server
  // reads/writes beyond the rate-limited Gemini proxy for AI answers.
  demoMode?: boolean;
  sellerName?: string;
  sellerEmail?: string;
}

type Tab =
  | 'home' | 'overview' | 'agents' | 'numbers' | 'prospects'
  | 'clients' | 'landing' | 'calendar' | 'leads'
  | 'payments' | 'billing' | 'referrals' | 'videos' | 'support' | 'settings';

// Grouped sidebar: Dashboard; BUILD / MANAGE / FINANCE / HELP.
// Leads and Prospects are not left-nav items — they stay
// reachable from the Advanced Dashboard overview cards and from Studio.
const NAV_SECTIONS: { label: string | null; items: { tab: Tab; label: string }[] }[] = [
  { label: null, items: [{ tab: 'home', label: 'Dashboard' }] },
  { label: 'BUILD', items: [{ tab: 'agents', label: 'AI Agents' }, { tab: 'numbers', label: 'Phone Numbers' }] },
  { label: 'MANAGE', items: [{ tab: 'clients', label: 'Clients' }, { tab: 'landing', label: 'Landing Page' }, { tab: 'calendar', label: 'Calendar' }] },
  { label: 'FINANCE', items: [{ tab: 'payments', label: 'Payments' }, { tab: 'billing', label: 'Client Billing' }, { tab: 'referrals', label: 'Referrals' }] },
  { label: 'HELP', items: [{ tab: 'videos', label: 'Help Videos' }, { tab: 'support', label: 'Support' }] },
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
  const t = parseNotificationAt(at);
  return Number.isNaN(t) ? at : new Date(t).toLocaleString('en-GB');
}

export function parseNotificationAt(at: string): number {
  const direct = Date.parse(at);
  if (!Number.isNaN(direct)) return direct;
  // Legacy en-GB display dates: 16/12/2026, 10:30:00
  const m = at.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:,?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) {
    return new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]),
      Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0)).getTime();
  }
  return Number.NaN;
}

export function isActiveClient(c: Client): boolean {
  return c.status === undefined || c.status === 'active';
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
  useEffect(() => {
    saveDashboardNav(navOwnerKey, { tab, studioId });
    // Demo copy only in demo mode — in real mode it leaked the last
    // seller's tab/studio to the next account on this browser.
    if (!isRealMode) saveDashboardNav('demo', { tab, studioId });
  }, [navOwnerKey, tab, studioId]);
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
  function realAddClient(c: Omit<Client, 'id' | 'createdAt' | 'demo'>): string {
    const client: Client = { ...c, id: newUuid(), demo: false, createdAt: todayStr() };
    setRealState((s) => ({ ...s, clients: [...s.clients, client] }));
    enqueue('Client', async () => { await createClientRow(client); });
    return client.id;
  }

  function realSaveAgent(a: Omit<Agent, 'id' | 'demo'>, existingId?: string): string {
    const agent: Agent = { ...a, id: existingId ?? newUuid(), demo: false };
    setRealState((s) => ({
      ...s,
      agents: s.agents.some((x) => x.id === agent.id) ? s.agents.map((x) => (x.id === agent.id ? agent : x)) : [...s.agents, agent],
    }));
    enqueue('Agent', async () => {
      if (existingId) await updateAgentRow(agent);
      else await createAgentRow(agent);
    });
    return agent.id;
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
    enqueue('Agent delete', async () => { await deleteAgentRow(agentId); });
  }

  function realSetPrice(clientId: string, price: number) {
    setRealState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, monthlyPrice: price } : c)) }));
    enqueue('Price', async () => { await updateClientPrice(clientId, price); });
  }

  function realUpdateClient(clientId: string, patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>>) {
    setRealState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, ...patch } : c)) }));
    enqueue('Client update', async () => { await updateClientRow(clientId, patch); });
  }

  function realDeleteClient(clientId: string) {
    setRealState((s) => ({ ...s, clients: s.clients.filter((c) => c.id !== clientId) }));
    enqueue('Client delete', async () => { await deleteClientRow(clientId); });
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
    enqueue('Booking', async () => { await createBookingRow(booking); void fireWebhookEvent('booking_created', { bookingId: booking.id, clientId: booking.clientId, agentId: booking.agentId, name: booking.name, phone: booking.phone, service: booking.service, appointment: booking.appointment, appointmentAt: booking.appointmentAt ?? null, appointmentTimezone: booking.appointmentTimezone ?? null, status: booking.status }); });
    return booking.id;
  }

  function realUpdateBookingStatus(id: string, status: Booking['status']) {
    setRealState((s) => ({ ...s, bookings: s.bookings.map((x) => (x.id === id ? { ...x, status } : x)) }));
    enqueue('Booking update', async () => { await updateBookingStatusRow(id, status); });
  }

  function realAddWebhook(w: Omit<Webhook, 'id' | 'demo' | 'createdAt'>) {
    const webhook: Webhook = { ...w, id: newUuid(), createdAt: todayStr(), demo: false };
    setRealState((s) => ({ ...s, webhooks: [...s.webhooks, webhook] }));
    enqueue('Webhook', async () => { await createWebhookRow(webhook); });
    return webhook.id;
  }

  function realUpdateWebhook(id: string, patch: Partial<Webhook>) {
    setRealState((s) => ({ ...s, webhooks: s.webhooks.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
    enqueue('Webhook update', async () => { await updateWebhookRow(id, patch); });
  }

  function realDeleteWebhook(id: string) {
    setRealState((s) => ({ ...s, webhooks: s.webhooks.filter((x) => x.id !== id) }));
    enqueue('Webhook delete', async () => { await deleteWebhookRow(id); });
  }

  function realSetBrand(name: string, accent: string, logoUrl: string, pay?: Partial<Pick<Brand, 'payJazzcash' | 'payEasypaisa' | 'payBankName' | 'payAccountTitle' | 'payAccountNumber'>>, extra?: Partial<Pick<Brand, 'customDomain' | 'domainStatus' | 'whatsappNumber' | 'whatsappStatus' | 'googleCalendarEmail'>>) {
    // Merge over the current brand and save the WHOLE brand: saveBranding
    // upserts every column, so saving a partial object would wipe the
    // domain/WhatsApp/calendar fields that were not in this edit.
    const merged: Brand = { ...realState.brand, name, accent, logoUrl, ...pay, ...extra };
    setRealState((s) => ({ ...s, brand: merged }));
    enqueue('Branding', async () => { await saveBranding(merged); });
  }

  function realSupportReply(clientId: string, text: string) {
    setRealState((s) => ({ ...s, support: [...s.support, { id: newUuid(), clientId, from: 'seller' as const, text, at: nowStr() }] }));
    enqueue('Support reply', async () => { await replySupportRow(clientId, text); });
  }

  function realAddProspect(pr: Omit<Prospect, 'id' | 'demo' | 'createdAt' | 'testAgentId'>) {
    const prospect: Prospect = { ...pr, id: newUuid(), testAgentId: '', demo: false, createdAt: todayStr() };
    setRealState((s) => ({ ...s, prospects: [...s.prospects, prospect] }));
    enqueue('Prospect', async () => { await createProspectRow(prospect); });
  }

  function realUpdateProspect(id: string, patch: Partial<Prospect>) {
    setRealState((s) => ({ ...s, prospects: s.prospects.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
    enqueue('Prospect update', async () => { await updateProspectRow(id, patch); });
  }

  function realCreateProspectDemo(prospectId: string) {
    const prospect = realState.prospects.find((x) => x.id === prospectId);
    if (!prospect || prospect.testAgentId) return;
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
    const t = industryTemplate(prospect.industry);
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
        knowledge: t.knowledge.join('\n'),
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
    enqueue('Prospect demo', async () => {
      if (!existing) await createClientRow(client);
      await createAgentRow(agent);
      await updateProspectRow(prospectId, { testAgentId: agent.id });
    });
  }

  function realAddSource(src: Omit<KnowledgeSource, 'id' | 'demo'>) {
    const source: KnowledgeSource = { ...src, id: newUuid(), demo: false };
    setRealState((s) => ({ ...s, knowledgeSources: [...s.knowledgeSources, source] }));
    enqueue('Knowledge source', async () => { await upsertSource(source); });
  }

  function realToggleSource(id: string) {
    const current = realState.knowledgeSources.find((s) => s.id === id);
    setRealState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x)) }));
    if (current) enqueue('Knowledge source', async () => { await upsertSource({ ...current, enabled: !current.enabled }); });
  }

  function realUpdateSource(source: KnowledgeSource) {
    setRealState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.map((x) => (x.id === source.id ? source : x)) }));
    enqueue('Knowledge source', async () => { await upsertSource(source); });
  }

  function realAddAgentLead(agentId: string, clientId: string, name: string, phone: string, note: string) {
    const lead = {
      id: newUuid(), clientId, agentId, name, phone, note,
      status: 'new' as const, at: nowStr(), demo: false,
    };
    setRealState((s) => ({ ...s, leads: [...s.leads, lead] }));
    enqueue('Contact', async () => {
      await createLeadRow(lead);
      void fireWebhookEvent('lead_captured', { leadId: lead.id, clientId, agentId, name, phone, note });
    });
  }

  function realUpdateLeadStatus(leadId: string, status: NonNullable<import('../lib/types').Lead['status']>) {
    setRealState((s) => ({ ...s, leads: s.leads.map((l) => (l.id === leadId ? { ...l, status } : l)) }));
    enqueue('Lead status', async () => {
      const { updateLeadStatus } = await import('../lib/data');
      await updateLeadStatus(leadId, status);
    });
  }

  function realDeleteSource(id: string) {
    setRealState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.filter((x) => x.id !== id) }));
    enqueue('Knowledge source', async () => { await deleteSourceRow(id); });
  }

  function realAddPayment(pay: Omit<PaymentRecord, 'id' | 'demo' | 'at'>) {
    const record: PaymentRecord = { ...pay, id: newUuid(), demo: false, at: todayStr() };
    setRealState((s) => ({ ...s, payments: [...s.payments, record] }));
    enqueue('Payment record', async () => {
      await createInvoice(record);
      if (record.status === 'Paid') {
        void fireWebhookEvent('payment_paid', { paymentId: record.id, clientId: record.clientId, label: record.label, amountUsd: record.amount, method: record.method });
      }
    });
  }

  // ---- Real-mode payment links (Batch 5) ----
  function realCreatePaymentLink(input: { clientId: string; label: string; amountPkr: number; currency: string; method: PaymentLink['method']; amountUsdMinor?: number | null; fxRatePkrPerUsd?: number | null; amountPkrMinor?: number | null }): PaymentLink {
    const link: PaymentLink = { ...input, currency: 'USD', provider: input.method === 'Safepay' ? 'safepay' : null, id: newUuid(), token: `${newUuid()}-${newUuid()}`, sellerId: '', status: 'active', createdAt: todayStr(), demo: false };
    setRealState((s) => ({ ...s, paymentLinks: [link, ...s.paymentLinks] }));
    enqueue('Payment link', async () => { await createPaymentLinkRow(link); });
    return link;
  }

  function realCancelPaymentLink(id: string) {
    const link = realState.paymentLinks.find((l) => l.id === id);
    if (!link) return;
    const updated: PaymentLink = { ...link, status: 'cancelled' };
    setRealState((s) => ({ ...s, paymentLinks: s.paymentLinks.map((l) => (l.id === id ? updated : l)) }));
    enqueue('Payment link', async () => { await updatePaymentLinkRow(updated); });
  }

  function realVerifyPayment(id: string) {
    const record = realState.payments.find((x) => x.id === id);
    setRealState((s) => ({ ...s, payments: s.payments.map((x) => (x.id === id ? { ...x, status: 'Paid' } : x)) }));
    if (record && record.status !== 'Paid') enqueue('Payment record', async () => {
      await createInvoice({ ...record, status: 'Paid' });
      void fireWebhookEvent('payment_paid', { paymentId: record.id, clientId: record.clientId, label: record.label, amountUsd: record.amount, method: record.method });
    });
  }

  function realVerifyPaymentLink(link: PaymentLink) {
    // Batch 9: linkId ties the record to this link (double-verify guard —
    // the Payments tab hides Verify once a record with this linkId exists).
    // createInvoice upserts by record id, so even a retried write cannot
    // duplicate the invoice.
    const record: PaymentRecord = { id: newUuid(), clientId: link.clientId, label: `${link.label} (payment link)`, amount: link.amountPkr, method: link.method, status: 'Paid', at: todayStr(), linkId: link.id, demo: false };
    const paidLink: PaymentLink = { ...link, status: 'paid', paidAt: todayStr() };
    setRealState((s) => ({
      ...s,
      payments: [...s.payments, record],
      paymentLinks: s.paymentLinks.map((l) => (l.id === link.id ? paidLink : l)),
    }));
    enqueue('Payment record', async () => {
      await updatePaymentLinkRow(paidLink);
      await createInvoice(record);
      void fireWebhookEvent('payment_paid', { paymentId: record.id, paymentLinkId: link.id, clientId: link.clientId, label: link.label, amount: link.amountPkr, currency: link.currency ?? 'USD', method: link.method });
      // Subscription record: only when this link is clearly the client's
      // monthly agent fee (label says monthly, or amount equals the
      // client's monthly price). Generic one-off links stay payment
      // records only — no invented subscription period. A failed insert
      // never undoes the verified payment; it is shown honestly and the
      // workspace reloads so Billing/portal reflect what actually saved.
      const client = realState.clients.find((c) => c.id === link.clientId);
      if (client && clientLinkIsMonthlyFee(link.label, link.amountPkr, client.monthlyPrice)) {
        const paidAt = link.paidAt ? new Date(link.paidAt) : new Date();
        let subError: string | null = null;
        try {
          const sub = await recordClientAgentSubscription({
            sellerId: await getSellerId(),
            clientId: link.clientId,
            amount: link.amountPkr,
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
  function createGuidedAgent(input: GuidedAgentInput): string {
    const existing = findReusableClient(eff.state.clients, {
      businessName: input.businessName, website: input.website,
    });
    if (existing && input.website && !existing.website) {
      eff.onUpdateClient?.(existing.id, { website: input.website });
    }
    const typeMap: Record<string, BusinessType> = {
      'Healthcare & Medical': 'clinic',
      'Food & Beverage': 'restaurant',
      'Fitness & Wellness': 'gym',
      'Salon & Beauty': 'salon',
    };
    const clientId = existing
      ? existing.id
      : eff.onAddClient({
          businessName: input.businessName,
          type: typeMap[input.industry] ?? 'other',
          phone: '—',
          city: '—',
          monthlyPrice: GUIDED_CLIENT_MONTHLY_PRICE_USD,
          website: input.website || undefined,
        });
    const t = industryTemplate(input.industry);
    const knowledge = [
      // Website facts first — the business's own words, read from its site.
      // The goal is an instruction to the agent, NOT a business fact: it
      // must never sit in knowledge, where the offline keyword fallback
      // would echo it verbatim to a visitor (self-test fail 2026-12-16).
      ...(input.knowledge ?? []),
      ...t.knowledge,
    ].join('\n');
    const agentId = eff.onSaveAgent(newAgentFields({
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
    // Keep the website as a visible knowledge source in Studio, so the
    // seller can see (and remove) where the facts came from.
    if (input.knowledge && input.knowledge.length > 0 && input.website) {
      eff.onAddSource({
        agentId,
        kind: input.knowledgeSource === 'pasted' ? 'text' : 'url',
        title: `Website — ${input.businessName}`,
        content: input.knowledge.join('\n'),
        url: input.website,
        enabled: true,
      });
    }
    return agentId;
  }

  function selectTab(t: Tab) {
    setStudioId(null);
    setTab(t);
    setNavOpen(false);
    // New section starts at its heading, never mid-scroll.
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }));
  }

  function openStudio(agentId: string) {
    setStudioId(agentId);
    setNavOpen(false);
    requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }));
  }

  const studioAgent = studioId ? eff.state.agents.find((a) => a.id === studioId) : undefined;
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
    const t = parseNotificationAt(at);
    const seen = Date.parse(notifSeenAt);
    if (Number.isNaN(t) || Number.isNaN(seen)) return false;
    // Date-only legacy stamps: count the whole day as new until the
    // next day starts (the exact time was never stored).
    const effective = /^\d{4}-\d{2}-\d{2}$/.test(at.trim()) ? t + 24 * 60 * 60 * 1000 - 1 : t;
    return effective > seen;
  };
  const newLeads = eff.state.leads.filter((l) => isNewerThanSeen(l.at)).length;
  const newSupport = eff.state.support.filter((s) => s.from === 'client' && isNewerThanSeen(s.at)).length;
  const notificationCount = newLeads + newSupport;
  function markNotificationsSeen() {
    const now = new Date().toISOString();
    try { window.localStorage.setItem(notifSeenKey, now); } catch { /* private mode */ }
    setNotifSeenAt(now);
  }
  function toggleNotifications() {
    setShowNotifications((v) => {
      if (!v) markNotificationsSeen();
      return !v;
    });
  }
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

      {bannerAnnouncements.map((a) => (
        <div key={a.id} className="announcement-banner" role="status">
          <div className="announcement-banner-main">
            <strong>{a.title}</strong>
            <div className="announcement-text">{a.body}</div>
          </div>
          <button
            type="button"
            className="btn small announcement-dismiss"
            aria-label={`Dismiss announcement: ${a.title}`}
            onClick={() => setDismissedAnnouncements(dismissAnnouncement(announcementSellerKey, a.id))}
          >
            Dismiss
          </button>
        </div>
      ))}

      {dialerClient && (
        <Dialer
          businessName={dialerClient.businessName}
          defaultNumber={dialerClient.phone}
          onStartCall={() => { const t = dialerTarget; setDialerTarget(null); eff.onOpenCall(dialerClient.id, t?.agentId); }}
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
                className="side-hamburger"
                aria-label={navOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={navOpen}
                onClick={() => setNavOpen((v) => !v)}
              >
                <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
              </button>
            </div>
            <div className="side-scroll">
            {NAV_SECTIONS.map((section) => (
              <div key={section.label ?? 'top'} className="side-group">
                {section.label && <div className="side-section">{section.label}</div>}
                {section.items.map(navButton)}
              </div>
            ))}
            </div>
            <div className="side-bottom">
            <button
              className={`side-item side-advanced${tab === 'overview' && !studioAgent ? ' active' : ''}`}
              aria-current={tab === 'overview' && !studioAgent ? 'page' : undefined}
              onClick={() => selectTab('overview')}
            >
              <NavIcon name="overview" /><span>Advanced Dashboard</span>
            </button>
              <button
                className={`side-item${tab === 'settings' && !studioAgent ? ' active' : ''}`}
                aria-current={tab === 'settings' && !studioAgent ? 'page' : undefined}
                onClick={() => selectTab('settings')}
              ><NavIcon name="settings" /><span>Settings</span></button>
              <div className="side-bell-wrap">
                <button
                  className="side-item side-bell"
                  onClick={toggleNotifications}
                  aria-label={`Notifications (${notificationCount})`}
                  aria-expanded={showNotifications}
                >
                  <NavIcon name="notifications" /><span>Notifications</span> {notificationCount > 0 && <span className="tag side-count">{notificationCount}</span>}
                </button>
                {showNotifications && (
                  <div className="notifications-panel">
                    <h3>Notifications</h3>
                    <ul className="list">
                      <li>
                        <button className="side-item" onClick={() => { markNotificationsSeen(); setShowNotifications(false); selectTab('leads'); }}>
                          {newLeads} new lead{newLeads === 1 ? '' : 's'} ({eff.state.leads.length} total)
                        </button>
                      </li>
                      <li>
                        <button className="side-item" onClick={() => { markNotificationsSeen(); setShowNotifications(false); selectTab('support'); }}>
                          {newSupport} new client message{newSupport === 1 ? '' : 's'} ({unreadSupport} total)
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
              <button className="side-item side-logout" onClick={p.onLogout}>
                <NavIcon name="logout" /><span>Logout</span>
              </button>
            </div>
          </aside>
        )}

        <main className="dash-main">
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
                <div className="card wide">
                  <p className="err">{realError}</p>
                  <button className="btn small" onClick={() => void loadReal(true)}>Reload workspace</button>
                </div>
              )}
              {studioAgent ? (
                <AgentStudio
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
                  onBack={() => setStudioId(null)}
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
                          {formatPkr(effectiveYearlyFee(eff.state.settings))}/year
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
                  {tab === 'prospects' && <ProspectsTab {...eff} />}
                  {tab === 'clients' && <ClientsTab {...eff} signupLink={signupLink} landingLink={landingLink} onDeleteClient={eff.onDeleteClient} />}
                  {tab === 'landing' && <LandingTab {...eff} />}
                  {tab === 'calendar' && <CalendarTab {...eff} />}
                  {tab === 'leads' && <LeadsTab {...eff} />}
                  {tab === 'payments' && <PaymentsTab {...eff} />}
                  {tab === 'billing' && <BillingTab {...eff} subscriptions={realMode ? subscriptions : []} />}
                  {tab === 'referrals' && <ReferralsTab {...eff} sellerId={sellerIdForLink} />}
                  {tab === 'videos' && <VideosTab />}
                  {tab === 'support' && <SupportTab {...eff} />}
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
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.trim());
}

function isValidPhone(v: string): boolean {
  if (/[A-Za-z]/.test(v)) return false;
  const digits = v.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

function ClientsTab(p: Props) {
  const [name, setName] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [type, setType] = useState<BusinessType>('other');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [price, setPrice] = useState('499');
  const [reviewUrl, setReviewUrl] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  // Usage per client (Step 4): real call minutes/chats/leads, no estimates.
  const usageByClient = new Map(computeUsage(p.state).perClient.map((u) => [u.clientId, u]));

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
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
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
    setErr('');
    const fields = {
      businessName: name.trim(),
      type,
      // Business phone falls back to the contact number so the row always
      // has a reachable number (clients.phone is NOT NULL in real mode).
      phone: phone.trim() || contactPhone.trim() || '—',
      city: city.trim() || '—',
      monthlyPrice: Math.max(0, Number(price) || 0),
    };
    if (editingId) {
      // Empty strings clear stored contact values (data.ts maps them to null).
      p.onUpdateClient?.(editingId, {
        ...fields,
        contactName: contactName.trim(),
        contactEmail: contactEmail.trim(),
        contactPhone: contactPhone.trim(),
        reviewUrl: reviewUrl.trim(),
      });
      clearForm();
      setMsg('Client updated.');
      return;
    }
    p.onAddClient({
      ...fields,
      contactName: contactName.trim() || undefined,
      contactEmail: contactEmail.trim() || undefined,
      contactPhone: contactPhone.trim() || undefined,
      reviewUrl: reviewUrl.trim() || undefined,
    });
    clearForm();
    setMsg('Client added. Now create their agent from AI Home or AI Agents.');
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
              <button className="btn small" type="button" onClick={() => { void copyText(p.signupLink ?? ''); setMsg('Signup link copied.'); }}>Copy signup link</button>
            </div>
          </>
        ) : (
          <p className="muted small">The signup link appears once your workspace has loaded.</p>
        )}
        {msg && <p className="ok">{msg}</p>}
        <h3 style={{ marginTop: 18 }}>Your landing page</h3>
        <p className="muted">Your branded page for businesses; it sends them to the signup link. Set brand name/logo in Settings.</p>
        {p.landingLink ? (
          <>
            <div className="cta-row link-row">
              <textarea className="link-url-field" value={p.landingLink} readOnly rows={2} aria-label="Your landing page link" />
              <button className="btn small" type="button" onClick={() => { void copyText(p.landingLink ?? ''); setMsg('Landing page link copied.'); }}>Copy landing page link</button>
              <a className="btn small" href={p.landingLink} target="_blank" rel="noreferrer">Open</a>
            </div>
          </>
        ) : (
          <p className="muted small">The landing page link appears once your workspace has loaded.</p>
        )}
      </div>

      <form className="card wide" onSubmit={submit}>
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
          <label>Google review link<input type="url" value={reviewUrl} onChange={(e) => setReviewUrl(e.target.value)} placeholder="https://g.page/…/review" /></label>
        </div>
        <div className="cta-row">
          <button className="btn primary" type="submit">{editingId ? 'Save Changes' : 'Add Client'}</button>
          {editingId && (
            <button className="btn ghost" type="button" onClick={() => { clearForm(); setMsg(''); setErr(''); }}>Cancel</button>
          )}
        </div>
        {err && <p className="err">{err}</p>}
        {msg && <p className="ok">{msg}</p>}
      </form>

      {p.state.clients.some((c) => c.status === 'pending') && (
        <div className="card wide">
          <h2>Signup requests — waiting for approval ({p.state.clients.filter((c) => c.status === 'pending').length})</h2>
          <p className="muted">Approve to allow portal sign-in. Reject removes the request.</p>
          <ul className="list">
            {p.state.clients.filter((c) => c.status === 'pending').map((c) => (
              <li key={c.id} className="client-row">
                <div className="client-main">
                  <strong>{c.businessName}</strong> <span className="tag">Pending approval</span>
                  <div className="muted small">Contact: {[c.contactName, c.contactPhone, c.contactEmail].filter(Boolean).join(' · ') || '—'}</div>
                  <div className="muted">{c.type} · {c.city} · {c.phone}</div>
                </div>
                <div className="row-actions">
                  <button className="btn small primary" onClick={() => { p.onUpdateClient?.(c.id, { status: 'active' }); setMsg(`${c.businessName} approved — they can now sign in to their portal.`); }}>Approve</button>
                  <button
                    className="btn small"
                    onClick={() => {
                      if (!window.confirm(`Reject ${c.businessName}'s signup request? This removes the request.`)) return;
                      if (p.onDeleteClient) p.onDeleteClient(c.id);
                      else p.onUpdateClient?.(c.id, { status: 'suspended' });
                      setMsg('Signup request rejected.');
                    }}
                  >Reject</button>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="card wide">
        <h2>Clients ({p.state.clients.length})</h2>
        <ul className="list">
          {p.state.clients.map((c) => {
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
                  {p.onUpdateClient && (
                    <button className="btn small" onClick={() => startEdit(c)}>Edit</button>
                  )}
                  <button className="btn small" disabled={!agent} onClick={() => agent && p.onOpenWidget(c.id, agent.id)}>Widget demo</button>
                  <button className="btn small" disabled={!agent} onClick={() => agent && p.onOpenCall(c.id, agent.id)}>Test call</button>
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

function PriceEditor({ price, onSave }: { price: number; onSave: (v: number) => void }) {
  const [val, setVal] = useState(String(price));
  const [saved, setSaved] = useState(false);
  return (
    <div className="price-editor">
      <label>Price / month
        <input type="number" min="0" value={val} onChange={(e) => { setVal(e.target.value); setSaved(false); }} />
      </label>
      <button className="btn small" onClick={() => { onSave(Math.max(0, Number(val) || 0)); setSaved(true); }}>
        {saved ? 'Saved ✓' : 'Save Price'}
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
  const canEmail = Boolean(client.contactEmail);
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
      {msg && <p className="ok">{msg}</p>}
    </div>
  );
}

function SettingsTab(p: Props & { sellerName: string; sellerEmail: string; sellerId: string }) {
  const [brandName, setBrandName] = useState(p.state.brand.name);
  const [logoUrl, setLogoUrl] = useState(p.state.brand.logoUrl);
  const [accent, setAccent] = useState(MONO_SHADES.some((x) => x.value === p.state.brand.accent) ? p.state.brand.accent : '#111111');
  const [saved, setSaved] = useState('');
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
  const [calEmail, setCalEmail] = useState(p.state.brand.googleCalendarEmail ?? '');
  const [domain, setDomain] = useState(p.state.brand.customDomain ?? '');
  const [waNumber, setWaNumber] = useState(p.state.brand.whatsappNumber ?? '');
  // Wave 5: seller's OWN Gemini key — typed here, sent once to the
  // seller-keys Edge Function, stored encrypted server-side only. The
  // input is cleared after every save attempt; status never shows a key.
  const [ownKey, setOwnKey] = useState('');
  const [ownKeyStatus, setOwnKeyStatus] = useState<SellerKeyStatus | null>(null);
  const [ownKeyMsg, setOwnKeyMsg] = useState('');
  const [ownKeyBusy, setOwnKeyBusy] = useState(false);
  useEffect(() => {
    if (!isSupabaseConfigured || p.demoMode) return;
    let active = true;
    void getSellerKeyStatus().then((r) => { if (active && r.ok) setOwnKeyStatus(r.value); });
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
  // Set when the server confirms verification in this session, so the
  // status line (and a later Settings save) does not fall back to the
  // stale loaded 'pending' and un-verify the domain.
  const [domainVerifiedNow, setDomainVerifiedNow] = useState(false);
  const savedDomainNorm = p.state.brand.customDomain ? normalizeDomain(p.state.brand.customDomain) : null;
  const dnsInstructions = savedDomainNorm?.ok && p.sellerId && p.sellerId !== 'demo'
    ? domainDnsInstructions(savedDomainNorm.domain, p.sellerId)
    : null;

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
          <input value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://…" aria-label="Logo URL" />
        </label>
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
              ? 'Server proxy not responding — check the GEMINI_API_KEY server secret / gemini-proxy deployment, then reload. Keyword matching meanwhile.'
              : 'Setup pending — add GEMINI_API_KEY in server secrets (gemini-proxy). Until then, keyword matching.'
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
            <input type="password" autoComplete="off" value={ownKey} onChange={(e) => setOwnKey(e.target.value)} placeholder="Paste key, then Save key" aria-label="Your Gemini API key" />
          </label>
        </div>
      )}
      {isSupabaseConfigured && !p.demoMode && (
        <div className="cta-row">
          <button className="btn" disabled={ownKeyBusy || !ownKey.trim()} onClick={async () => {
            setOwnKeyBusy(true); setOwnKeyMsg('');
            const r = await setSellerKey(ownKey);
            setOwnKey(''); setOwnKeyBusy(false);
            if (r.ok) { setOwnKeyStatus(r.value); setOwnKeyMsg('Your AI key is saved on the server.'); }
            else setOwnKeyMsg(r.message);
          }}>Save key</button>
          {ownKeyStatus?.set && (
            <button className="btn" disabled={ownKeyBusy} onClick={async () => {
              setOwnKeyBusy(true); setOwnKeyMsg('');
              const r = await deleteSellerKey();
              setOwnKeyBusy(false);
              if (r.ok) { setOwnKeyStatus(r.value); setOwnKeyMsg('Your AI key was removed. The platform AI key is used again.'); }
              else setOwnKeyMsg(r.message);
            }}>Remove my key</button>
          )}
          {ownKeyMsg && <p className="ok">{ownKeyMsg}</p>}
        </div>
      )}
      <h3>Payment details — shown on your payment links</h3>
      <p className="muted">Shown on your payment links (USD). Bank transfer first; card (Stripe) and PayPal are Setup pending. Empty fields are hidden.</p>
      <div className="form-grid"><CurrencySelect value={sellerCurrency()} onChange={(c) => { setSellerCurrency(c); setSaved(`Billing currency set to ${c}.`); }} label="Your billing currency" /></div>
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
        Status: <strong>{!p.state.brand.customDomain ? 'No domain set' : domain.trim() !== p.state.brand.customDomain ? 'Changed — save to record it as Pending verification' : p.state.brand.domainStatus === 'verified' || domainVerifiedNow ? 'Verified' : 'Pending verification'}</strong> — add the DNS record below to verify. Verified confirms DNS control only; the domain does not serve your pages yet.
      </p>
      <div className="form-grid">
        <label>Custom domain
          <input value={domain} onChange={(e) => { setDomain(e.target.value); setDomainCheck(null); setDomainVerifyMsg(''); }} placeholder="e.g. agents.yourbusiness.com" aria-label="Custom domain" />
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
              setDomainCheckBusy(true); setDomainVerifyMsg(''); setDomainCheck(null);
              const outcome = await verifyDomainOnServer();
              if (outcome.kind === 'server') {
                if (outcome.result.domainStatus === 'verified') setDomainVerifiedNow(true);
                setDomainVerifyMsg(`${serverDomainCheckLabel(outcome.result)} — ${outcome.result.detail}`);
              } else if (outcome.kind === 'error') {
                setDomainVerifyMsg(outcome.message);
              } else {
                // Server function not deployed yet: browser-only check,
                // honest Pending platform activation copy.
                const r = await checkDomainTxt(dnsInstructions.domain, p.sellerId);
                setDomainCheck(r);
                setDomainVerifyMsg(outcome.message);
              }
              setDomainCheckBusy(false);
            }}>{domainCheckBusy ? 'Checking DNS…' : 'Check DNS record'}</button>
            {domainVerifyMsg && <p className="ok">{domainVerifyMsg}</p>}
            {domainCheck && <p className="ok">{domainCheckLabel(domainCheck)} — {domainCheck.detail}</p>}
          </div>
        </div>
      ) : domain.trim() ? (
        <p className="muted small">Save Settings first — the DNS record and Check button appear here. Pending until the server verifies it.</p>
      ) : null}
      <h3>WhatsApp agent channel</h3>
      <p className="muted">
        Status: <strong>{p.state.brand.whatsappStatus === 'connected' ? 'Connected' : p.state.brand.whatsappNumber ? 'Pending — not connected yet' : 'Not connected'}</strong> — saving the number does not connect WhatsApp. Live connection (Meta verification): Setup pending.
      </p>
      <div className="form-grid">
        <label>WhatsApp number
          <input value={waNumber} onChange={(e) => setWaNumber(e.target.value)} placeholder="+1 555 000 0000 / +44 20 0000 0000" aria-label="WhatsApp number" />
        </label>
      </div>
      <div className="cta-row">
        <button
          className="btn primary"
          onClick={() => {
          const domainNorm = domain.trim() ? normalizeDomain(domain) : null;
          if (domainNorm && !domainNorm.ok) { setSaved(`Custom domain not saved: ${domainNorm.error}`); return; }
          const cleanDomain = domainNorm?.ok ? domainNorm.domain : undefined;
          p.onSetBrand(brandName.trim() || p.state.brand.name, accent, logoUrl.trim(), { payJazzcash: payJazzcash.trim() || undefined, payEasypaisa: payEasypaisa.trim() || undefined, payBankName: payBankName.trim() || undefined, payAccountTitle: payAccountTitle.trim() || undefined, payAccountNumber: payAccountNumber.trim() || undefined }, { googleCalendarEmail: calEmail.trim() || undefined, customDomain: cleanDomain, domainStatus: cleanDomain && cleanDomain === p.state.brand.customDomain ? (domainVerifiedNow ? 'verified' : (p.state.brand.domainStatus ?? 'pending')) : 'pending', whatsappNumber: waNumber.trim() || undefined, whatsappStatus: waNumber.trim() ? 'pending' : 'not_connected' }); setSaved('Settings saved.'); }}
        >
          Save Settings
        </button>
        {saved && <p className="ok">{saved}</p>}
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
              ? 'Proxy not responding — keyword matching. Set GEMINI_API_KEY in server secrets (gemini-proxy), then reload.'
              : 'Setup pending — set GEMINI_API_KEY in server secrets (gemini-proxy). Keyword matching for now.',
    },
    {
      name: 'Phone calls (Twilio)',
      status:
        'Setup pending — real calls are not live yet. Browser test calls work now.',
    },
    {
      name: 'WhatsApp Business',
      status:
        brand.whatsappStatus === 'connected'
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
  const [pingResult, setPingResult] = useState<Record<string, string>>({});
  const [pingBusy, setPingBusy] = useState<string | null>(null);

  function toggleEvent(e: Webhook['events'][number]) {
    setEvents((prev) => (prev.includes(e) ? prev.filter((x) => x !== e) : [...prev, e]));
  }

  async function testPing(w: Webhook) {
    setPingBusy(w.id);
    setPingResult((prev) => ({ ...prev, [w.id]: 'Sending test ping…' }));
    try {
      const res = await fetch(w.url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ event: 'test', webhook_id: w.id, at: new Date().toISOString() }),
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
        [w.id]: `Test ping failed: ${e instanceof Error ? e.message : 'network error'}. Browser CORS may block this ping; live delivery is server-side.`,
      }));
    } finally {
      setPingBusy(null);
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
          setMsg('');
          if (!isSafeWebhookUrl(url.trim())) { setMsg('Enter a public https:// webhook URL (no localhost or private addresses).'); return; }
          if (events.length === 0) { setMsg('Pick at least one event.'); return; }
          p.onAddWebhook?.({ url: url.trim(), events, active: true });
          setUrl('');
          setMsg('Webhook saved.');
        }}
      >
        <div className="form-grid">
          <label>Webhook URL
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://your-n8n.app/webhook/…" aria-label="Webhook URL" />
          </label>
        </div>
        <div className="cta-row" role="group" aria-label="Webhook events">
          {WEBHOOK_EVENT_LABELS.map(({ event, label }) => (
            <label key={event} className="small">
              <input type="checkbox" checked={events.includes(event)} onChange={() => toggleEvent(event)} /> {label}
            </label>
          ))}
        </div>
        <div className="cta-row">
          <button className="btn primary" type="submit">Add webhook</button>
          {msg && <p className="ok">{msg}</p>}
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
              </div>
              <div className="row-actions">
                <button className="btn small" onClick={() => void testPing(w)} disabled={pingBusy === w.id}>
                  {pingBusy === w.id ? 'Pinging…' : 'Send test ping'}
                </button>
                <button className="btn small" onClick={() => p.onUpdateWebhook?.(w.id, { active: !w.active })}>
                  {w.active ? 'Pause' : 'Resume'}
                </button>
                <button className="btn small" onClick={() => { if (window.confirm('Delete this webhook?')) p.onDeleteWebhook?.(w.id); }}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AgentsTab(p: Props & { draftId?: string; onOpenStudio: (agentId: string) => void; onCreateGuided: (input: GuidedAgentInput) => string; onOpenDialer?: (clientId: string, agentId?: string) => void; onOpenVideos?: () => void }) {
  const [mode, setMode] = useState<'guided' | 'form'>('guided');
  const [createOpen, setCreateOpen] = useState(false);
  const [typeFilter, setTypeFilter] = useState<'all' | AgentType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AgentStatus>('all');
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState('');
  const [menuFor, setMenuFor] = useState<string | null>(null);

  const filtered = p.state.agents.filter((a) => {
    if (typeFilter !== 'all' && a.agentType !== typeFilter) return false;
    if (statusFilter !== 'all' && a.status !== statusFilter) return false;
    const q = search.toLowerCase();
    if (!q) return true;
    const client = p.state.clients.find((c) => c.id === a.clientId);
    return a.name.toLowerCase().includes(q) || a.industry.toLowerCase().includes(q) || (client?.businessName.toLowerCase().includes(q) ?? false);
  });

  return (
    <>
      <div className="agents-panel">
        <div className="agents-head">
          <div>
            <h1>AI Agents</h1>
          </div>
          <div className="row-actions">
            <button className="btn" onClick={() => p.onOpenVideos?.()}>Watch the video guide</button>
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
          {filtered.map((a) => {
            const client = p.state.clients.find((c) => c.id === a.clientId);
            const phone = client?.phone && client.phone !== '—' ? client.phone : '';
            const initials = a.name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
            return (
              <div key={a.id} className="card agent-card">
                <div className="agent-card-top">
                  <span className="talk-avatar" aria-hidden="true">{initials}</span>
                  <div className="client-main">
                    <span className="agent-name-row"><strong>{a.name}</strong><span className="tag">ADMIN</span></span>
                    <div className="muted small">{a.industry} · {typeLabel(a.agentType)}</div>
                  </div>
                  <span className="tag">{statusBadge(a)}</span>
                </div>
                {a.demo && <span className="tag">Demo</span>}
                <p className="muted">{client?.businessName ?? '—'}</p>
                {phone && <p className="muted small">{phone}</p>}
                <p className="muted small">Calls: {a.callsCount} · Chats: {a.chatsCount} · {a.voiceProvider} — {a.voiceName}</p>
                <p className="muted small">Last updated {a.createdAt ?? '—'}</p>
                <div className="row-actions">
                  <button className="btn small primary" onClick={() => p.onOpenStudio(a.id)}>Edit Agent</button>
                  <div className="menu-wrap">
                    <button className="btn small" onClick={() => setMenuFor(menuFor === a.id ? null : a.id)} aria-label={`More actions for ${a.name}`} aria-expanded={menuFor === a.id}>…</button>
                    {menuFor === a.id && (
                      <div className="menu-pop">
                        <button onClick={async () => { setCopied((await copyText(a.demo ? demoTestLinkFor(a, client) : testLinkFor(a.id))) ? `${a.name} test link copied.${a.status !== 'active' ? ' Note: this agent is ' + a.status + ' — the link only opens after you Publish it.' : ''}` : 'Copy failed — please copy it from Studio.'); setMenuFor(null); }}>Copy Test Link</button>
                        <button onClick={() => { p.onOpenWidget(a.clientId, a.id); setMenuFor(null); }}>Widget demo</button>
                        <button onClick={() => { p.onOpenCall(a.clientId, a.id); setMenuFor(null); }}>Test call</button>
                        {p.onOpenDialer && <button onClick={() => { p.onOpenDialer!(a.clientId, a.id); setMenuFor(null); }}>Dialer</button>}
                        {p.onDeleteAgent && (
                          <button onClick={() => { if (window.confirm(`Delete agent "${a.name}"? Its test link will stop working. This cannot be undone.`)) { p.onDeleteAgent!(a.id); setCopied(`Agent "${a.name}" deleted.`); } setMenuFor(null); }}>Delete agent</button>
                        )}
                        {a.status !== 'active' ? (
                          <button onClick={() => { p.onSetAgentStatus(a.id, 'active'); setMenuFor(null); }}>Publish</button>
                        ) : (
                          <button onClick={() => { p.onSetAgentStatus(a.id, 'paused'); setMenuFor(null); }}>Pause</button>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && <p className="muted">No agents match this filter.</p>}
        </div>
        {copied && <p className="ok">{copied}</p>}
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
          {mode === 'guided' && <GuidedBuilder draftId={p.draftId ?? 'demo'} onCreate={p.onCreateGuided} onCreated={p.onOpenStudio} />}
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

  const formRef = useRef<FormDraft>({ clientId, name, industry, agentType, voiceGoal, chatbotGoal, firstMessage, knowledge });
  formRef.current = { clientId, name, industry, agentType, voiceGoal, chatbotGoal, firstMessage, knowledge };
  useEffect(() => {
    const t = window.setTimeout(() => saveFormDraft(formKey, formRef.current), 300);
    return () => window.clearTimeout(t);
  }, [formKey, clientId, name, industry, agentType, voiceGoal, chatbotGoal, firstMessage, knowledge]);

  const client = p.state.clients.find((c) => c.id === clientId);

  function onIndustryChange(v: string) {
    setIndustry(v);
    const t = industryTemplate(v);
    setVoiceGoal(t.voiceGoal);
    setChatbotGoal(t.chatbotGoal);
    setKnowledge(t.knowledge.join('\n'));
    setMsg(`Templates for the "${v}" industry have been applied — you can edit them.`);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId || !name.trim() || !firstMessage.trim()) {
      setMsg('Client, agent name, and first message are required.');
      return;
    }
    const id = p.onSaveAgent(newAgentFields({
      clientId,
      name: name.trim(),
      businessName: client?.businessName ?? 'Business',
      industry,
      agentType,
      voiceGoal,
      chatbotGoal,
      firstMessage: firstMessage.trim(),
      knowledge: knowledge.trim(),
    }));
    clearFormDraft(formKey);
    setMsg('Agent created as a draft. Studio is opening — publish it from there.');
    p.onCreated(id);
  }

  return (
    <form className="card wide" onSubmit={submit}>
      <h2>Create New Agent (Form)</h2>
      <div className="form-grid">
        <label>Client
          <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
            {p.state.clients.map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
          </select>
        </label>
        <label>Agent name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rose Assistant" /></label>
        <label>Industry
          <select value={industry} onChange={(e) => onIndustryChange(e.target.value)} aria-label="Industry">
            {INDUSTRIES.map((i) => <option key={i.name}>{i.name}</option>)}
          </select>
        </label>
        <label>Agent type
          <select value={agentType} onChange={(e) => setAgentType(e.target.value as AgentType)} aria-label="Agent type">
            <option value="both">Voice + Chatbot</option>
            <option value="voice">Voice Only</option>
            <option value="chat">Chatbot Only</option>
          </select>
        </label>
      </div>
      <label className="block">Voice Goal
        <textarea rows={3} value={voiceGoal} onChange={(e) => setVoiceGoal(e.target.value)} aria-label="Voice Goal" />
      </label>
      <label className="block">Chatbot Goal
        <textarea rows={3} value={chatbotGoal} onChange={(e) => setChatbotGoal(e.target.value)} aria-label="Chatbot Goal" />
      </label>
      <div className="cta-row">
        <button type="button" className="btn small" onClick={() => { setVoiceGoal(suggestGoal(industry, client?.businessName ?? '', 'voice')); setChatbotGoal(suggestGoal(industry, client?.businessName ?? '', 'chat')); setMsg('Suggestion applied (local template — no API call was made).'); }}>
          Let AI Suggest
        </button>
      </div>
      <label className="block">First Message
        <input value={firstMessage} onChange={(e) => setFirstMessage(e.target.value)} placeholder="Hello! Welcome to …" aria-label="First Message" />
      </label>
      <label className="block">Business Knowledge — one fact per line, or "Q: question A: answer"
        <textarea rows={5} value={knowledge} onChange={(e) => setKnowledge(e.target.value)} aria-label="Business knowledge" />
      </label>
      <button className="btn primary" type="submit">Create Agent (Draft)</button>
      {msg && <p className="ok">{msg}</p>}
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
      <TutorialVideo id="phone-numbers" compact />
      <PhoneBillingPanel realMode={p.realMode} demoSample={!!p.demoMode} agents={p.state.agents} clients={p.state.clients} />
      <div className="card wide">
        <h2>Phone Numbers — connect a number to your agent</h2>
        <p className="muted">
          Real telephony is Setup pending until provider keys are connected
          (<strong>${p.state.settings.phonePriceUsd}/number/month</strong>). Requests below are
          recorded as <strong>Setup pending</strong> — nothing is connected until telephony is live and a test call passes.
        </p>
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
                <button type="button" className="btn small ghost" onClick={() => void deleteSetup(setup.id)}>Delete</button>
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

function ProspectsTab(p: Props) {
  const [businessName, setBusinessName] = useState('');
  const [email, setEmail] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [city, setCity] = useState('');
  const [industry, setIndustry] = useState('Fitness & Wellness');
  const [msg, setMsg] = useState('');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!businessName.trim() || !email.trim()) {
      setMsg('Business name and email are required.');
      return;
    }
    p.onAddProspect({ businessName: businessName.trim(), email: email.trim(), whatsapp: whatsapp.trim() || undefined, city: city.trim() || undefined, industry, status: 'New' });
    setBusinessName(''); setEmail(''); setWhatsapp(''); setCity('');
    setMsg('Prospect added. Click "Create demo agent" for a test link.');
  }

  return (
    <>
      <form className="card wide" onSubmit={submit}>
        <h2>Prospects — Demo First, Pitch Later</h2>
        <p className="muted">Create a demo agent per prospect and send the test link.</p>
        <div className="form-grid">
          <label>Business name<input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. Bright Services" /></label>
          <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@business.com" /></label>
          <label>WhatsApp (optional)<input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="+44 20 7946 0958" /></label>
          <label>City (optional)<input value={city} onChange={(e) => setCity(e.target.value)} placeholder="e.g. London" /></label>
          <label>Industry
            <select value={industry} onChange={(e) => setIndustry(e.target.value)} aria-label="Prospect industry">
              {INDUSTRIES.map((i) => <option key={i.name}>{i.name}</option>)}
            </select>
          </label>
        </div>
        <button className="btn primary" type="submit">Add Prospect</button>
        {msg && <p className="ok">{msg}</p>}
      </form>

      <div className="card wide">
        <h2>Prospect list ({p.state.prospects.length})</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Business</th><th>Email</th><th>Industry</th><th>Test Link</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              {p.state.prospects.map((pr) => (
                <tr key={pr.id}>
                  <td><strong>{pr.businessName}</strong> {pr.demo && <span className="tag">Demo</span>}{pr.city ? <div className="muted small">{pr.city}</div> : null}</td>
                  <td>{pr.email}{pr.whatsapp ? <div className="muted small">{pr.whatsapp}</div> : null}</td>
                  <td>{pr.industry}</td>
                  <td>
                    {pr.testAgentId ? (
                      <span className="row-actions">
                        <a href={(() => { const demoAgent = p.state.agents.find((x) => x.id === pr.testAgentId); return demoAgent?.demo ? demoTestLinkFor(demoAgent, p.state.clients.find((c) => c.id === demoAgent.clientId)) : testLinkFor(pr.testAgentId); })()} target="_blank" rel="noreferrer">Test link</a>
                        <button className="btn small" onClick={async () => setMsg((await copyText((() => { const demoAgent = p.state.agents.find((x) => x.id === pr.testAgentId); return demoAgent?.demo ? demoTestLinkFor(demoAgent, p.state.clients.find((c) => c.id === demoAgent.clientId)) : testLinkFor(pr.testAgentId); })())) ? `${pr.businessName} test link copied — paste it into your email.` : 'Copy failed.')}>Copy</button>
                        <a className="btn small" onClick={() => p.onUpdateProspect(pr.id, { status: 'Demo Sent' })} href={`mailto:${pr.email}?subject=${encodeURIComponent(`Your AI agent demo is ready — ${pr.businessName}`)}&body=${encodeURIComponent(`Hello,\n\nI built a demo AI agent for ${pr.businessName}. You can test it yourself here:\n${(() => { const demoAgent = p.state.agents.find((x) => x.id === pr.testAgentId); return demoAgent?.demo ? demoTestLinkFor(demoAgent, p.state.clients.find((c) => c.id === demoAgent.clientId)) : testLinkFor(pr.testAgentId); })()}\n\nPress Call and talk to the agent — it answers questions and takes bookings, just like a real receptionist.\n\nWant me to set this up for your business? Reply to this email and I will walk you through it.`)}`}>Email demo</a>
                        {pr.whatsapp && waDigits(pr.whatsapp).length >= 7 && (
                          <a className="btn small" target="_blank" rel="noreferrer" onClick={() => p.onUpdateProspect(pr.id, { status: 'Demo Sent' })} href={`https://wa.me/${waDigits(pr.whatsapp)}?text=${encodeURIComponent(`Hello, I built a demo AI agent for ${pr.businessName}. Test it here: ${(() => { const demoAgent = p.state.agents.find((x) => x.id === pr.testAgentId); return demoAgent?.demo ? demoTestLinkFor(demoAgent, p.state.clients.find((c) => c.id === demoAgent.clientId)) : testLinkFor(pr.testAgentId); })()}`)}`}>WhatsApp demo</a>
                        )}
                      </span>
                    ) : (
                      <span className="muted">Not created yet</span>
                    )}
                  </td>
                  <td>
                    <select
                      value={pr.status}
                      onChange={(e) => p.onUpdateProspect(pr.id, { status: e.target.value as ProspectStatus })}
                      aria-label={`Status for ${pr.businessName}`}
                    >
                      {(['New', 'Demo Sent', 'Replied', 'Closed', 'Lost'] as ProspectStatus[]).map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </td>
                  <td>
                    {!pr.testAgentId ? (
                      <button className="btn small primary" onClick={() => { p.onCreateProspectDemo(pr.id); setMsg(`Demo agent created for ${pr.businessName}. Send the test link by email or WhatsApp.`); }}>
                        Create demo agent
                      </button>
                    ) : (
                      <span className="row-actions">
                        <span className="muted small">Demo ready</span>
                        <button className="btn small" onClick={() => {
                          const existingClient = findReusableClient(p.state.clients, { businessName: pr.businessName, email: pr.email, phone: pr.whatsapp });
                          if (existingClient) {
                            p.onUpdateProspect(pr.id, { status: 'Closed' });
                            setMsg(`${pr.businessName} is already a client (matched by email/phone).`);
                            return;
                          }
                          const typeMap: Record<string, BusinessType> = { 'Healthcare & Medical': 'clinic', 'Food & Beverage': 'restaurant', 'Fitness & Wellness': 'gym', 'Salon & Beauty': 'salon' };
                          p.onAddClient({ businessName: pr.businessName, type: typeMap[pr.industry] ?? 'other', phone: pr.whatsapp || '—', city: pr.city || '—', monthlyPrice: 0, contactEmail: pr.email, contactPhone: pr.whatsapp });
                          p.onUpdateProspect(pr.id, { status: 'Closed' });
                          setMsg(`${pr.businessName} converted to a client. Set their monthly price in Clients.`);
                        }}>Convert to client</button>
                      </span>
                    )}
                  </td>
                </tr>
              ))}
              {p.state.prospects.length === 0 && (
                <tr><td colSpan={6} className="muted">No prospects yet. Add your first prospect above.</td></tr>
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
  // Autosave unsaved branding edits so reload/return restores them.
  useEffect(() => {
    if (name === p.state.brand.name && shade === p.state.brand.accent && logoUrl === p.state.brand.logoUrl) {
      clearBrandDraft(draftId);
    } else {
      saveBrandDraft(draftId, { name, shade, logoUrl });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [name, shade, logoUrl, draftId]);

  function onLogoFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 500 * 1024) {
      setMsg('Logo must be under 500KB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setLogoUrl(String(reader.result));
      setMsg('Logo applied — click Save.');
    };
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
          Shows the platform fee <strong>{formatPkr(effectiveYearlyFee(p.state.settings))}/year</strong> with a live demo agent.
          Custom domain: Setup pending (${p.state.settings.domainPriceUsd}/month).
        </p>
        <div className="cta-row">
          {landingUrl ? (
            <a className="btn primary" href={landingUrl} target="_blank" rel="noreferrer">Open Landing Preview</a>
          ) : (
            <button className="btn primary" disabled>Open Landing Preview</button>
          )}
          <button className="btn" disabled={!landingUrl} onClick={async () => setMsg((await copyText(landingUrl)) ? 'Landing link copied.' : 'Copy failed.')}>Copy Landing Link</button>
        </div>
        <p className="muted small">{landingUrl || 'Your landing link is loading…'}</p>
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
            <input type="file" accept="image/*" onChange={(e) => onLogoFile(e.target.files?.[0])} />
          </label>
        </div>
        <div className="brand-preview" style={{ background: shade }}>
          <img src={logoUrl || '/logo.svg'} alt="Brand logo preview" />
          <span>{name || 'Brand'} — header preview</span>
        </div>
        <div className="cta-row">
          <button
            className="btn primary"
            onClick={() => { p.onSetBrand(name.trim() || p.state.brand.name, shade, logoUrl); clearBrandDraft(draftId); setMsg('Branding saved.'); }}
          >
            Save Branding
          </button>
          {logoUrl && (
            <button className="btn ghost" onClick={() => setLogoUrl('')}>Remove Logo (use default)</button>
          )}
        </div>
        {msg && <p className="ok">{msg}</p>}
      </div>
    </>
  );
}

function CalendarTab(p: Props) {
  const [msg, setMsg] = useState('');
  // Soonest real appointment first; bookings with no exact date/time
  // (free text only) after them in received order.
  const bookings = sortBookings(
    p.state.bookings,
    (b) => (b.agentId ? p.state.agents.find((a) => a.id === b.agentId)?.timezone : undefined),
  );
  // Chat requests that never became a booking row (e.g. a public test-link
  // booking before the bookings table existed) — shown separately, honestly.
  const bookedLeadIds = new Set(bookings.map((b) => b.leadId).filter(Boolean));
  const unfiled = p.state.leads.filter((l) => {
    const d = l.collectedData ?? {};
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
        <ul className="list">
          {bookings.map((b) => {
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
                  {b.status !== 'confirmed' && (
                    <button className="btn small primary" onClick={() => { p.onUpdateBookingStatus?.(b.id, 'confirmed'); setMsg('Booking confirmed.'); }}>Confirm</button>
                  )}
                  {b.status !== 'cancelled' && (
                    <button className="btn small" onClick={() => { p.onUpdateBookingStatus?.(b.id, 'cancelled'); setMsg('Booking cancelled.'); }}>Cancel</button>
                  )}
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
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {msg && <p className="ok">{msg}</p>}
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
                    onClick={() => {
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
                      p.onAddBooking?.({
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
                      setMsg('Request filed as a booking.');
                    }}
                  >File as booking</button>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </div>
  );
}

function LeadsTab(p: Props) {
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | NonNullable<import('../lib/types').Lead['status']>>('all');
  const q = query.trim().toLowerCase();
  const visible = [...p.state.leads].reverse().filter((l) => {
    if (statusFilter !== 'all' && (l.status ?? 'new') !== statusFilter) return false;
    if (!q) return true;
    const client = p.state.clients.find((c) => c.id === l.clientId);
    return `${l.name} ${l.phone} ${l.note} ${client?.businessName ?? ''}`.toLowerCase().includes(q);
  });
  function exportCsv() {
    const csv = contactsToCsv(visible.map((l) => ({
      name: l.name,
      phone: l.phone,
      note: `${p.state.clients.find((c) => c.id === l.clientId)?.businessName ?? ''} · ${l.status ?? 'new'} · ${l.at} · ${l.note}`,
    })));
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'aw-leads.csv';
    a.click();
    URL.revokeObjectURL(url);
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
      {visible.length === 0 ? (
        <p className="muted">{p.state.leads.length === 0 ? "No leads yet. Open a client's widget demo and test a booking." : 'No leads match this search/filter.'}</p>
      ) : (
        <ul className="list">
          {visible.map((l) => {
            const client = p.state.clients.find((c) => c.id === l.clientId);
            const entries = Object.entries(l.collectedData ?? {});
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
                    onChange={(e) => p.onUpdateLeadStatus?.(l.id, e.target.value as NonNullable<import('../lib/types').Lead['status']>)}
                    aria-label={`Status for lead ${l.name}`}
                  >
                    <option value="new">New</option>
                    <option value="contacted">Contacted</option>
                    <option value="booked">Booked</option>
                    <option value="closed">Closed</option>
                    <option value="lost">Lost</option>
                  </select>
                  {waDigits(l.phone).length >= 7 && (
                    <a className="btn small" href={`https://wa.me/${waDigits(l.phone)}`} target="_blank" rel="noreferrer">Message on WhatsApp</a>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PaymentsTab(p: Props) {
  const [clientId, setClientId] = useState(p.state.clients[0]?.id ?? '');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('499');
  const [method, setMethod] = useState<PaymentRecord['method']>('Bank');
  const [currency, setCurrency] = useState(sellerCurrency());
  const [status, setStatus] = useState<PaymentRecord['status']>('Paid');
  const [msg, setMsg] = useState('');
  // Payment-link creator state (Batch 5).
  const [linkClientId, setLinkClientId] = useState(p.state.clients[0]?.id ?? '');
  const [linkLabel, setLinkLabel] = useState('');
  const [linkAmount, setLinkAmount] = useState('499');
  const [linkMethod, setLinkMethod] = useState<PaymentLink['method']>('Bank');
  const [linkCurrency, setLinkCurrency] = useState(sellerCurrency());
  const [linkMsg, setLinkMsg] = useState('');
  // Batch 9 (double-verify guard): link ids whose Verify was already
  // tapped — the button disables immediately, before state settles, so a
  // fast double-click cannot record the same payment twice.
  const [verifyingLinkIds, setVerifyingLinkIds] = useState<string[]>([]);

  const totalPaid = p.state.payments.filter((x) => x.status === 'Paid').reduce((n, x) => n + x.amount, 0);
  // Retest 2026-12-07 (Batch 5): a payment link worked, but the pay page
  // showed "seller has not added payment details yet" and "I Have Paid" was
  // disabled — because the seller had never filled Settings. That is the
  // correct behaviour (a client cannot confirm a payment to nowhere), but
  // the seller was never warned. Warn here, before they send the link.
  const b = p.state.brand;
  const hasSellerPayDetails = Boolean(b.payJazzcash || b.payEasypaisa || b.payAccountNumber || b.payBankName);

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
          if (!label.trim()) { setMsg('A payment label is required, e.g. "December monthly".'); return; }
          p.onAddPayment({ clientId, label: label.trim(), amount: Math.max(0, Number(amount) || 0), method, status });
          setLabel('');
          setMsg('Payment record saved.');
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
          <label>Label<input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. December monthly" /></label>
          <label>Amount<input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <CurrencySelect value={currency} onChange={(c) => { setCurrency(c); setSellerCurrency(c); }} />
          <label>Method
            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentRecord['method'])}>
              <option value="Card">Card (Stripe) — Setup pending</option><option value="PayPal">PayPal — Setup pending</option><option value="Bank">Bank transfer</option><option>Cash</option><option>JazzCash</option><option>Easypaisa</option><option>Other</option>
            </select>
          </label>
          <label>Status
            <select value={status} onChange={(e) => setStatus(e.target.value as PaymentRecord['status'])}>
              <option>Paid</option><option>Pending</option>
            </select>
          </label>
        </div>
        <button className="btn primary" type="submit">Record Payment</button>
        {msg && <p className="ok">{msg}</p>}
      </form>

      <form
        className="card wide"
        onSubmit={(e) => {
          e.preventDefault();
          if (!linkLabel.trim()) { setLinkMsg('A label is required, e.g. "December monthly".'); return; }
          if (!linkClientId) { setLinkMsg('Add a client first.'); return; }
          const amountValue = Number(linkAmount);
          if (!Number.isFinite(amountValue) || amountValue < 1) {
            // Never silently turn a blank/0 amount into a $1 link.
            setLinkMsg('Enter an amount of at least $1 — the link was not created.');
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
            const link = p.onCreatePaymentLink({
              clientId: linkClientId, label: linkLabel.trim(),
              amountPkr: Math.ceil(amountPkrMinor / 100), currency: 'USD', method: linkMethod,
              amountUsdMinor, fxRatePkrPerUsd: rate, amountPkrMinor,
            });
            setLinkLabel('');
            setLinkMsg(`Safepay USD payment link created (${formatUsdMinor(amountUsdMinor)} → client is charged ${formatPkrMinor(amountPkrMinor)} at Rs ${rate.toLocaleString('en-US')}/$1): ${link.demo ? demoPayLinkFor(link, p.state.clients.find((c) => c.id === link.clientId)?.businessName ?? 'Sample business') : paymentLinkFor(link.token)}`);
            return;
          }
          const link = p.onCreatePaymentLink({ clientId: linkClientId, label: linkLabel.trim(), amountPkr: Math.round(amountValue), currency: linkCurrency, method: linkMethod });
          setLinkLabel('');
          setLinkMsg(`Payment link created: ${link.demo ? demoPayLinkFor(link, p.state.clients.find((c) => c.id === link.clientId)?.businessName ?? 'Sample business') : paymentLinkFor(link.token)}`);
        }}
      >
        <h2>Payment links — send a pay link to a client</h2>
        <TutorialVideo id="payments" compact />
        <p className="muted">Manual links: client pays by bank transfer / JazzCash / Easypaisa (your Settings details), then taps “I Have Paid” and you verify. Safepay card links are priced in USD for US/UK clients — Safepay charges the PKR equivalent at the owner USD/PKR rate locked on the link, money settles to AW first and shows in your USD Wallet above. Safepay is Setup pending until the owner rate, production approval and keys are connected.</p>
        {linkMethod === 'Safepay' && saneUsdPkrRate(p.state.settings.usdPkrRate) === null && (
          <p className="err">
            Safepay USD links are Setup pending — the owner has not set the USD/PKR rate yet, so no Safepay link can be created.
          </p>
        )}
        {linkMethod === 'Safepay' && saneUsdPkrRate(p.state.settings.usdPkrRate) !== null && Number(linkAmount) >= 1 && (
          <p className="muted">
            Client sees <strong>{formatUsdMinor(Math.round(Number(linkAmount) * 100))}</strong> and is charged{' '}
            <strong>{formatPkrMinor(pkrChargeMinor(Math.round(Number(linkAmount) * 100), saneUsdPkrRate(p.state.settings.usdPkrRate) ?? 0))}</strong>
            {' '}at the owner rate Rs {(saneUsdPkrRate(p.state.settings.usdPkrRate) ?? 0).toLocaleString('en-US')}/$1 (locked on the link).
          </p>
        )}
        {linkMethod !== 'Safepay' && !hasSellerPayDetails && (
          <p className="err">
            Add your bank details in Settings first — clients cannot pay until then.
          </p>
        )}
        <div className="form-grid">
          <label>Client
            <select value={linkClientId} onChange={(e) => setLinkClientId(e.target.value)}>
              {p.state.clients.map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
            </select>
          </label>
          <label>Label<input value={linkLabel} onChange={(e) => setLinkLabel(e.target.value)} placeholder="e.g. December monthly" /></label>
          <label>Amount (USD $)<input type="number" min="1" step="0.01" value={linkAmount} onChange={(e) => setLinkAmount(e.target.value)} /></label>
          {linkMethod !== 'Safepay' && <CurrencySelect value={linkCurrency} onChange={(c) => { setLinkCurrency(c); setSellerCurrency(c); }} />}
          <label>Method
            <select value={linkMethod} onChange={(e) => setLinkMethod(e.target.value as PaymentLink['method'])}>
              <option value="Safepay">Card via Safepay (USD price, PKR charge) — Setup pending until configured</option><option value="Card" disabled>Card (Stripe) — Setup pending, not available yet</option><option value="PayPal" disabled>PayPal — Setup pending, not available yet</option><option value="Bank">Bank transfer</option><option value="Cash">Cash</option><option value="JazzCash">JazzCash</option><option value="Easypaisa">Easypaisa</option><option value="Other">Other</option>
            </select>
          </label>
        </div>
        <button className="btn primary" type="submit">Create Payment Link</button>
        {linkMsg && <p className="ok">{linkMsg}</p>}
      </form>

      <div className="card wide">
        <h2>Payment links ({p.state.paymentLinks.length})</h2>
        {p.state.paymentLinks.length === 0 && <p className="muted">No payment links yet.</p>}
        <ul className="list">
          {[...p.state.paymentLinks].reverse().map((link) => {
            const client = p.state.clients.find((c) => c.id === link.clientId);
            const url = link.demo ? demoPayLinkFor(link, client?.businessName ?? 'Sample business') : paymentLinkFor(link.token);
            const alreadyVerified = p.state.payments.some((x) =>
              x.status === 'Paid' &&
              // Batch 9: match by link id when present; old records (no
              // linkId) fall back to label + client + amount, so two links
              // with the same label can no longer hide each other's button.
              (x.linkId ? x.linkId === link.id : x.label === `${link.label} (payment link)` && x.clientId === link.clientId && x.amount === link.amountPkr),
            );
            return (
              <li key={link.id} className="client-row">
                <div className="client-main">
                  <strong>{(link.method === 'Safepay' && link.amountUsdMinor ? `${formatUsdMinor(link.amountUsdMinor)} (charged ${formatPkrMinor(link.amountPkrMinor ?? link.amountPkr * 100)})` : formatMoney(link.amountPkr, link.currency ?? sellerCurrency()))}</strong> — {link.label} <span className="tag">{link.status}</span> {link.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'} · {link.method} · {link.createdAt}{link.reference ? ` · Ref: ${link.reference}` : ''}</div>
                  <div className="pay-link-url"><a href={url} target="_blank" rel="noreferrer">{url}</a></div>
                </div>
                <div className="row-actions">
                  <a className="btn small" href={url} target="_blank" rel="noreferrer">Open</a>
                  <button className="btn small" onClick={async () => setLinkMsg((await copyText(url)) ? 'Payment link copied.' : 'Copy failed.')}>Copy Link</button>
                  {client && (client.contactPhone || client.phone) && (
                    <a className="btn small" href={`https://wa.me/${waDigits(client.contactPhone || client.phone)}?text=${encodeURIComponent(`Hello, here is your payment link for ${link.label} — ${(link.method === 'Safepay' && link.amountUsdMinor ? `${formatUsdMinor(link.amountUsdMinor)} (charged ${formatPkrMinor(link.amountPkrMinor ?? link.amountPkr * 100)})` : formatMoney(link.amountPkr, link.currency ?? sellerCurrency()))}: ${url}`)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
                  )}
                  {client?.contactEmail && (
                    <a className="btn small" href={`mailto:${client.contactEmail}?subject=${encodeURIComponent(`Payment link — ${link.label}`)}&body=${encodeURIComponent(`Hello, here is your payment link for ${link.label} — ${(link.method === 'Safepay' && link.amountUsdMinor ? `${formatUsdMinor(link.amountUsdMinor)} (charged ${formatPkrMinor(link.amountPkrMinor ?? link.amountPkr * 100)})` : formatMoney(link.amountPkr, link.currency ?? sellerCurrency()))}: ${url}`)}`}>Send by Email</a>
                  )}
                  {(link.status === 'claimed' || link.status === 'paid') && !alreadyVerified && (
                    <button className="btn small" disabled={verifyingLinkIds.includes(link.id)} onClick={() => { setVerifyingLinkIds((prev) => (prev.includes(link.id) ? prev : [...prev, link.id])); p.onVerifyPaymentLink(link); setLinkMsg('Payment verified — recorded as Paid.'); }}>Verify Payment</button>
                  )}
                  {link.status === 'active' && (
                    <button className="btn small" onClick={() => p.onCancelPaymentLink(link.id)}>Cancel</button>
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
                    <button className="btn small" onClick={() => p.onVerifyPayment(pay.id)}>Verify — mark Paid</button>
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

function BillingTab(p: Props & { subscriptions?: SubscriptionRecord[] }) {
  const [currency, setCurrency] = useState(sellerCurrency());
  const total = p.state.clients.filter(isActiveClient).reduce((n, c) => n + c.monthlyPrice, 0);
  return (
    <div className="card wide">
      <h2>Client Billing — monthly total {formatMoney(total, currency)}</h2>
      <div className="form-grid"><CurrencySelect value={currency} onChange={(c) => { setCurrency(c); setSellerCurrency(c); }} label="Billing currency" /></div>
      <p className="muted">Active clients only — pending/suspended clients are listed but excluded from the total. Totals update as you change prices.</p>
      <ul className="list">
        {p.state.clients.map((c) => {
          const agent = p.state.agents.find((a) => a.clientId === c.id);
          const lastPay = [...p.state.payments].reverse().find((x) => x.clientId === c.id);
          const sub = (p.subscriptions ?? []).filter((s) => s.clientId === c.id && s.kind === 'client_agent').slice(-1)[0];
          return (
            <li key={c.id} className="client-row">
              <div className="client-main">
                <strong>{c.businessName}</strong> {c.demo && <span className="tag">Demo</span>}
                <div className="muted">
                  Agent: {agent ? `${agent.name} (${statusBadge(agent)})` : 'not created yet'} · Last payment: {lastPay ? `${formatMoney(lastPay.amount, currency)} (${lastPay.status}, ${lastPay.at})` : 'none'}
                </div>
                {sub && <div className="muted">Subscription: {formatMoney(sub.amountPkr, currency)} · {sub.status} · {sub.periodStart} to {sub.periodEnd}</div>}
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
  const [joined, setJoined] = useState(false);
  const link = p.sellerId ? checkoutLink(p.sellerId) : '';
  const referrals = p.state.referrals;
  const totalCommission = referrals.reduce((n, r) => n + (r.commissionPkr || 0), 0);
  return (
    <>
      <div className="card wide">
        <h2>Referrals — invite other sellers</h2>
        <p className="muted">
          Share your link. Verified signups are recorded here. Commission is $0 (USD) until the owner sets a rate.
        </p>
        {link ? (
          <div className="cta-row">
            <input value={link} readOnly aria-label="Your referral link" style={{ flex: 1 }} />
            <button className="btn small" type="button" onClick={() => { void copyText(link); setCopied(true); }}>{copied ? 'Copied ✓' : 'Copy link'}</button>
          </div>
        ) : (
          <p className="muted small">Your referral link appears once your workspace has loaded.</p>
        )}
      </div>

      <div className="card wide">
        <h2>Your referrals ({referrals.length})</h2>
        {referrals.length === 0 ? (
          <p className="muted">No referrals yet.</p>
        ) : (
          <ul className="list">
            {referrals.map((r) => (
              <li key={r.id}>
                <strong>{r.referredEmail}</strong> · {r.status === 'paid' ? 'Paid' : 'Signed up'} · Commission: {formatMoney(r.commissionPkr, sellerCurrency())} · {r.at}
              </li>
            ))}
          </ul>
        )}
        {referrals.length > 0 && (
          <p className="muted">Total commission recorded: {formatMoney(totalCommission, sellerCurrency())}.</p>
        )}
      </div>

      <div className="card wide">
        <h2>Seller community</h2>
        <p className="muted">
          Training, playbook and meetups — Setup pending. Join the waitlist.
        </p>
        {joined ? (
          <p className="ok">You are on the waitlist.</p>
        ) : (
          <button className="btn primary" type="button" onClick={() => { p.onJoinCommunity?.(); setJoined(true); }}>
            Join the community waitlist
          </button>
        )}
        {!p.onJoinCommunity && <p className="muted small">Waitlist signup is unavailable in this preview.</p>}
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
        'Full embedded chat widget is Setup pending — for now the embed snippet (Connect tab) opens the working demo in a chat panel, and the test link is the working demo.',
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

function SupportTab(p: Props) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const byClient = p.state.clients
    .map((c) => ({ client: c, msgs: p.state.support.filter((s) => s.clientId === c.id) }))
    .filter((x) => x.msgs.length > 0);

  return (
    <div className="card wide support-card">
      <h2>Support inbox</h2>
      <div className="cta-row">
        {p.state.settings.supportEmail?.trim() ? (
          <a className="btn small primary" href={`mailto:${p.state.settings.supportEmail.trim()}?subject=${encodeURIComponent('Seller support — AW White Label Hub')}`}>Contact platform support (email)</a>
        ) : null}
        <a className="btn small" href={`https://wa.me/${SUPPORT_WHATSAPP}?text=${encodeURIComponent('Hello, I need seller support with AW White Label Hub.')}`} target="_blank" rel="noreferrer">Contact platform support (WhatsApp)</a>
      </div>
      {byClient.length === 0 && <p className="muted">No support messages yet.</p>}
      {byClient.map(({ client, msgs }) => (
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
            onSubmit={(e) => {
              e.preventDefault();
              const text = (drafts[client.id] ?? '').trim();
              if (!text) return;
              p.onSupportReply(client.id, text);
              setDrafts((d) => ({ ...d, [client.id]: '' }));
            }}
          >
            <input
              value={drafts[client.id] ?? ''}
              onChange={(e) => setDrafts((d) => ({ ...d, [client.id]: e.target.value }))}
              placeholder="Write a reply to the client…"
              aria-label={`Reply to ${client.businessName}`}
            />
            <button type="submit">Send Reply</button>
          </form>
        </div>
      ))}
    </div>
  );
}
