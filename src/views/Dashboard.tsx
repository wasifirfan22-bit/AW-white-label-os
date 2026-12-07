import { useEffect, useRef, useState } from 'react';
import type { Agent, AgentStatus, AgentType, AppState, Brand, BusinessType, Client, KnowledgeSource, PaymentLink, PaymentRecord, Prospect, ProspectStatus } from '../lib/types';
import { DEFAULT_DATA_FIELDS, DEFAULT_WIDGET } from '../lib/types';
import { INDUSTRIES, generateSystemPrompt, industryTemplate, suggestGoal } from '../lib/industries';
import { PLATFORM_NAME } from '../lib/config';
import { isSupabaseConfigured } from '../lib/supabase';
import {
  createAgent as createAgentRow,
  createClient as createClientRow,
  createInvoice,
  createPaymentLink as createPaymentLinkRow,
  createProspect as createProspectRow,
  deleteSource as deleteSourceRow,
  loadSellerData,
  newUuid,
  replySupport as replySupportRow,
  saveBranding,
  updateAgent as updateAgentRow,
  updateAgentStatus,
  updateClient as updateClientRow,
  updateClientPrice,
  updatePaymentLink as updatePaymentLinkRow,
  updateProspect as updateProspectRow,
  upsertSource,
  type SubscriptionRecord,
} from '../lib/data';
import AgentStudio, { copyText, paymentLinkFor, portalLinkFor, testLinkFor } from '../components/AgentStudio';
import { portalInviteText, waDigits } from '../lib/clientShare';
import Dialer from '../components/Dialer';
import AIHome, { GuidedBuilder, typeLabel, type GuidedAgentInput } from './AIHome';

interface Props {
  state: AppState;
  onAddClient: (c: Omit<Client, 'id' | 'createdAt' | 'demo'>) => string;
  // Optional so App can wire demo-mode editing without a breaking change;
  // real mode always supplies it via the wrappers below.
  onUpdateClient?: (clientId: string, patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>>) => void;
  onSaveAgent: (a: Omit<Agent, 'id' | 'demo'>, existingId?: string) => string;
  onSaveAgentFull: (a: Agent) => void;
  onSetAgentStatus: (agentId: string, status: AgentStatus) => void;
  onSetPrice: (clientId: string, price: number) => void;
  onSetBrand: (name: string, accent: string, logoUrl: string, pay?: Partial<Pick<Brand, 'payJazzcash' | 'payEasypaisa' | 'payBankName' | 'payAccountTitle' | 'payAccountNumber'>>) => void;
  onSupportReply: (clientId: string, text: string) => void;
  onAddProspect: (p: Omit<Prospect, 'id' | 'demo' | 'createdAt' | 'testAgentId'>) => void;
  onUpdateProspect: (id: string, patch: Partial<Prospect>) => void;
  onCreateProspectDemo: (prospectId: string) => void;
  onAddSource: (s: Omit<KnowledgeSource, 'id' | 'demo'>) => void;
  onToggleSource: (id: string) => void;
  onDeleteSource: (id: string) => void;
  onAddPayment: (pay: Omit<PaymentRecord, 'id' | 'demo' | 'at'>) => void;
  onCreatePaymentLink: (input: { clientId: string; label: string; amountPkr: number; method: PaymentLink['method'] }) => PaymentLink;
  onCancelPaymentLink: (id: string) => void;
  onVerifyPayment: (id: string) => void;
  onVerifyPaymentLink: (link: PaymentLink) => void;
  onOpenWidget: (clientId: string) => void;
  onOpenCall: (clientId: string) => void;
  onOpenPortal: (clientId: string) => void;
  onOpenLanding: () => void;
  onLogout: () => void;
  // Real mode: report the Supabase workspace up to App so App-rendered
  // screens (test call, widget demo) resolve the same clients/agents.
  onRealState?: (s: AppState) => void;
  // Last test-call database sync failure, if any (App sets this when the
  // call-count save fails) — shown under the KPI cards, never silent.
  callSyncError?: string;
  dataMode: string;
  sellerName?: string;
  sellerEmail?: string;
}

type Tab =
  | 'home' | 'overview' | 'agents' | 'numbers' | 'prospects'
  | 'clients' | 'landing' | 'calendar' | 'leads'
  | 'payments' | 'billing' | 'videos' | 'support' | 'settings';

// Grouped sidebar: Dashboard; BUILD / MANAGE / FINANCE / HELP.
// Leads and Prospects are not left-nav items — they stay
// reachable from the Advanced Dashboard overview cards and from Studio.
const NAV_SECTIONS: { label: string | null; items: { tab: Tab; label: string }[] }[] = [
  { label: null, items: [{ tab: 'home', label: 'Dashboard' }] },
  { label: 'BUILD', items: [{ tab: 'agents', label: 'AI Agents' }, { tab: 'numbers', label: 'Phone Numbers' }] },
  { label: 'MANAGE', items: [{ tab: 'clients', label: 'Clients' }, { tab: 'landing', label: 'Landing Page' }, { tab: 'calendar', label: 'Calendar' }] },
  { label: 'FINANCE', items: [{ tab: 'payments', label: 'Payments' }, { tab: 'billing', label: 'Client Billing' }] },
  { label: 'HELP', items: [{ tab: 'videos', label: 'Help Videos' }, { tab: 'support', label: 'Support' }] },
];

function emptyRealState(): AppState {
  return {
    brand: { name: PLATFORM_NAME, accent: '#111111', logoUrl: '' },
    settings: { yearlyFeePkr: 69900, foundingFeePkr: null, foundingLabel: 'Founding seller offer', phonePriceUsd: 5, domainPriceUsd: 1, bankName: null, accountTitle: null, iban: null, jazzcash: null, easypaisa: null, supportEmail: null },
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
  return new Date().toLocaleString('en-GB');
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
    timezone: 'Asia/Karachi',
    language: 'English',
    llmModel: 'GPT-4.1',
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
  const [tab, setTab] = useState<Tab>('home');
  const [studioId, setStudioId] = useState<string | null>(null);
  const [dialerClientId, setDialerClientId] = useState<string | null>(null);
  const [showNotifications, setShowNotifications] = useState(false);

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
  const writeChain = useRef<Promise<void>>(Promise.resolve());

  async function loadReal(showLoading: boolean) {
    if (showLoading) setRealStatus('loading');
    try {
      const data = await loadSellerData();
      setRealState(data.state);
      setSubscriptions(data.subscriptions);
      setRealStatus('ready');
      setRealError('');
    } catch (e) {
      setRealStatus('error');
      setRealError(e instanceof Error ? e.message : 'Your workspace could not be loaded. Please try again.');
    }
  }

  useEffect(() => {
    if (realMode) void loadReal(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realMode]);

  function enqueue(label: string, fn: () => Promise<void>) {
    writeChain.current = writeChain.current.then(fn).catch(async (e) => {
      const msg = `${label} could not be saved. ${e instanceof Error ? e.message : 'Please try again.'} Your workspace was reloaded from the server.`;
      await loadReal(false);
      setRealError(msg);
    });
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

  function realSaveAgentFull(a: Agent) {
    setRealState((s) => ({ ...s, agents: s.agents.map((x) => (x.id === a.id ? { ...a, active: a.status === 'active' } : x)) }));
    enqueue('Agent settings', async () => { await updateAgentRow(a); });
  }

  function realSetAgentStatus(agentId: string, status: AgentStatus) {
    setRealState((s) => ({ ...s, agents: s.agents.map((a) => (a.id === agentId ? { ...a, status, active: status === 'active' } : a)) }));
    enqueue('Agent status', async () => { await updateAgentStatus(agentId, status); });
  }

  function realSetPrice(clientId: string, price: number) {
    setRealState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, monthlyPrice: price } : c)) }));
    enqueue('Price', async () => { await updateClientPrice(clientId, price); });
  }

  function realUpdateClient(clientId: string, patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>>) {
    setRealState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, ...patch } : c)) }));
    enqueue('Client update', async () => { await updateClientRow(clientId, patch); });
  }

  function realSetBrand(name: string, accent: string, logoUrl: string, pay?: Partial<Pick<Brand, 'payJazzcash' | 'payEasypaisa' | 'payBankName' | 'payAccountTitle' | 'payAccountNumber'>>) {
    setRealState((s) => ({ ...s, brand: { ...s.brand, name, accent, logoUrl, ...pay } }));
    enqueue('Branding', async () => { await saveBranding({ name, accent, logoUrl, ...pay }); });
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
    };
    const existing = realState.clients.find((c) => c.businessName.toLowerCase() === prospect.businessName.toLowerCase());
    const client: Client = existing ?? {
      id: newUuid(),
      businessName: prospect.businessName,
      type: typeMap[prospect.industry] ?? 'other',
      phone: '—',
      city: '—',
      monthlyPrice: 0,
      // Keep the prospect's email on the client row: it is the address
      // portal access is sent to, and the claim matches on it.
      contactEmail: prospect.email,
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
      prospects: s.prospects.map((x) => (x.id === prospectId ? { ...x, testAgentId: agent.id, status: 'Demo Sent' as const } : x)),
    }));
    enqueue('Prospect demo', async () => {
      if (!existing) await createClientRow(client);
      await createAgentRow(agent);
      await updateProspectRow(prospectId, { testAgentId: agent.id, status: 'Demo Sent' });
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

  function realDeleteSource(id: string) {
    setRealState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.filter((x) => x.id !== id) }));
    enqueue('Knowledge source', async () => { await deleteSourceRow(id); });
  }

  function realAddPayment(pay: Omit<PaymentRecord, 'id' | 'demo' | 'at'>) {
    const record: PaymentRecord = { ...pay, id: newUuid(), demo: false, at: todayStr() };
    setRealState((s) => ({ ...s, payments: [...s.payments, record] }));
    enqueue('Payment record', async () => { await createInvoice(record); });
  }

  // ---- Real-mode payment links (Batch 5) ----
  function realCreatePaymentLink(input: { clientId: string; label: string; amountPkr: number; method: PaymentLink['method'] }): PaymentLink {
    const link: PaymentLink = { ...input, id: newUuid(), token: `${newUuid()}-${newUuid()}`, sellerId: '', status: 'active', createdAt: todayStr(), demo: false };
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
    if (record) enqueue('Payment record', async () => { await createInvoice({ ...record, status: 'Paid' }); });
  }

  function realVerifyPaymentLink(link: PaymentLink) {
    const record: PaymentRecord = { id: newUuid(), clientId: link.clientId, label: `${link.label} (payment link)`, amount: link.amountPkr, method: link.method, status: 'Paid', at: todayStr(), demo: false };
    setRealState((s) => ({ ...s, payments: [...s.payments, record] }));
    enqueue('Payment record', async () => { await createInvoice(record); });
  }

  const eff: Props = realMode
    ? {
        ...p,
        state: realState,
        onAddClient: realAddClient,
        onUpdateClient: realUpdateClient,
        onSaveAgent: realSaveAgent,
        onSaveAgentFull: realSaveAgentFull,
        onSetAgentStatus: realSetAgentStatus,
        onSetPrice: realSetPrice,
        onSetBrand: realSetBrand,
        onSupportReply: realSupportReply,
        onAddProspect: realAddProspect,
        onUpdateProspect: realUpdateProspect,
        onCreateProspectDemo: realCreateProspectDemo,
        onAddSource: realAddSource,
        onToggleSource: realToggleSource,
        onDeleteSource: realDeleteSource,
        onAddPayment: realAddPayment,
        onCreatePaymentLink: realCreatePaymentLink,
        onCancelPaymentLink: realCancelPaymentLink,
        onVerifyPayment: realVerifyPayment,
        onVerifyPaymentLink: realVerifyPaymentLink,
      }
    : p;

  // Shared guided-builder creation: finds or creates the client, builds the
  // knowledge lines, and saves a draft agent. Works in demo and real mode
  // because it goes through the effective callbacks above.
  function createGuidedAgent(input: GuidedAgentInput): string {
    const existing = eff.state.clients.find(
      (c) => c.businessName.toLowerCase() === input.businessName.toLowerCase(),
    );
    const typeMap: Record<string, BusinessType> = {
      'Healthcare & Medical': 'clinic',
      'Food & Beverage': 'restaurant',
      'Fitness & Wellness': 'gym',
    };
    const clientId = existing
      ? existing.id
      : eff.onAddClient({
          businessName: input.businessName,
          type: typeMap[input.industry] ?? 'other',
          phone: '—',
          city: '—',
          monthlyPrice: 15000,
          website: input.website || undefined,
        });
    const t = industryTemplate(input.industry);
    const knowledge = [
      `Q: What does ${input.businessName} do? A: ${input.goal}`,
      ...t.knowledge,
    ].join('\n');
    return eff.onSaveAgent(newAgentFields({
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
  }

  function selectTab(t: Tab) {
    setStudioId(null);
    setTab(t);
  }

  function openStudio(agentId: string) {
    setStudioId(agentId);
  }

  const studioAgent = studioId ? eff.state.agents.find((a) => a.id === studioId) : undefined;
  const activeAgents = eff.state.agents.filter((a) => a.status === 'active').length;
  const chatTotal = eff.state.agents.reduce((n, a) => n + a.chatsCount, 0);
  const callTotal = eff.state.agents.reduce((n, a) => n + a.callsCount, 0);
  const monthlyRevenue = eff.state.clients.reduce((n, c) => n + c.monthlyPrice, 0);
  const dialerClient = dialerClientId ? eff.state.clients.find((c) => c.id === dialerClientId) : undefined;
  // Seller display name: real mode gets it from the signed-in seller row
  // (App resolves it via resolveSeller); demo mode uses the seeded seller.
  const sellerName = p.sellerName ?? eff.state.sellers[0]?.name ?? '';
  const sellerEmail = p.sellerEmail ?? eff.state.sellers[0]?.email ?? '';
  const unreadSupport = eff.state.support.filter((s) => s.from === 'client').length;
  const notificationCount = eff.state.leads.length + unreadSupport;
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
    return (
      <button
        key={item.tab}
        className={`side-item ${tab === item.tab && !studioAgent ? 'active' : ''}`}
        onClick={() => selectTab(item.tab)}
      >
        {item.label}{countFor(item.tab)}
      </button>
    );
  }

  return (
    <div className="dash">
      <header className="dash-head">
        <div className="brand-row">
          <img src={eff.state.brand.logoUrl || '/logo.svg'} alt="logo" className="logo" />
          <div>
            <strong>{eff.state.brand.name}</strong>
            <div className="small light">Seller Dashboard · {realMode ? 'Supabase connected' : 'Demo mode (local data)'}</div>
          </div>
        </div>
        <button className="btn light-btn" onClick={p.onLogout}>Logout</button>
      </header>

      {dialerClient && (
        <Dialer
          businessName={dialerClient.businessName}
          defaultNumber={dialerClient.phone}
          onStartCall={() => { setDialerClientId(null); eff.onOpenCall(dialerClient.id); }}
          onClose={() => setDialerClientId(null)}
        />
      )}

      <div className={`dash-layout ${showGlobalNav ? '' : 'ai-home-full'}`}>
        {showGlobalNav && (
          <aside className="side-nav" aria-label="Seller sections">
            {NAV_SECTIONS.map((section) => (
              <div key={section.label ?? 'top'} className="side-group">
                {section.label && <div className="side-section">{section.label}</div>}
                {section.items.map(navButton)}
              </div>
            ))}
            <button className="side-item side-advanced" onClick={() => selectTab('overview')}>
              Advanced Dashboard
            </button>
            <div className="side-bottom">
              <button className="side-item" onClick={() => selectTab('settings')}>⚙ Settings</button>
              <div className="side-bell-wrap">
                <button
                  className="side-item side-bell"
                  onClick={() => setShowNotifications((v) => !v)}
                  aria-label={`Notifications (${notificationCount})`}
                  aria-expanded={showNotifications}
                >
                  🔔 Notifications {notificationCount > 0 && <span className="tag">{notificationCount}</span>}
                </button>
                {showNotifications && (
                  <div className="notifications-panel">
                    <h3>Notifications</h3>
                    <ul className="list">
                      <li>
                        <button className="side-item" onClick={() => { setShowNotifications(false); selectTab('leads'); }}>
                          {eff.state.leads.length} lead{eff.state.leads.length === 1 ? '' : 's'} captured
                        </button>
                      </li>
                      <li>
                        <button className="side-item" onClick={() => { setShowNotifications(false); selectTab('support'); }}>
                          {unreadSupport} client message{unreadSupport === 1 ? '' : 's'} waiting
                        </button>
                      </li>
                      <li>
                        <button className="side-item" onClick={() => { setShowNotifications(false); selectTab('prospects'); }}>
                          {eff.state.prospects.length} prospect{eff.state.prospects.length === 1 ? '' : 's'} in your list
                        </button>
                      </li>
                    </ul>
                  </div>
                )}
              </div>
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
                  leads={eff.state.leads.filter((l) => l.clientId === studioAgent.clientId)}
                  chats={eff.state.chats[studioAgent.clientId] ?? []}
                  calls={eff.state.calls.filter((c) => c.clientId === studioAgent.clientId)}
                  onSave={eff.onSaveAgentFull}
                  onSetStatus={eff.onSetAgentStatus}
                  onAddSource={eff.onAddSource}
                  onToggleSource={eff.onToggleSource}
                  onDeleteSource={eff.onDeleteSource}
                  onOpenWidget={eff.onOpenWidget}
                  onOpenCall={eff.onOpenCall}
                  onOpenPortal={eff.onOpenPortal}
                  onOpenDialer={(clientId) => setDialerClientId(clientId)}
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
                      sellerName={sellerName}
                      brandName={eff.state.brand.name}
                      prospects={eff.state.prospects}
                      onCreate={createGuidedAgent}
                      onCreated={openStudio}
                      onOpenAdvanced={() => selectTab('overview')}
                    />
                  )}
                  {tab === 'overview' && (
                    <>
                      <div className="cta-row">
                        <button className="btn small ghost" onClick={() => selectTab('home')}>← Back to AI Home</button>
                      </div>
                      <h2>Advanced Dashboard</h2>
                      <p className="muted">Platform plan, revenue, and quick demo steps.</p>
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
                          PKR {(eff.state.settings.foundingFeePkr ?? eff.state.settings.yearlyFeePkr).toLocaleString()}/year
                        </p>
                        <p className="muted">
                          {eff.state.settings.foundingFeePkr !== null && <>{eff.state.settings.foundingLabel} is active (standard fee PKR {eff.state.settings.yearlyFeePkr.toLocaleString()}). </>}
                          Unlimited agents and clients for the full year. Usage is billed through your own API keys.
                        </p>
                      </div>
                      <div className="card wide">
                        <h2>Monthly Revenue (Based on Seller Prices)</h2>
                        <p className="big-num">Rs. {monthlyRevenue.toLocaleString()}</p>
                        <p className="muted">This is the total of the prices you have set for each client. Demo clients are tagged "Demo" — you will add your real clients yourself.</p>
                      </div>
                      <div className="card wide">
                        <h2>Leads &amp; Prospects</h2>
                        <div className="cta-row">
                          <button className="btn" onClick={() => selectTab('leads')}>Leads ({eff.state.leads.length})</button>
                          <button className="btn" onClick={() => selectTab('prospects')}>Prospects ({eff.state.prospects.length})</button>
                        </div>
                        <p className="muted small">Leads captured by your agents, and the prospects you are working on.</p>
                      </div>
                      <div className="card wide">
                        <h2>Quick demo steps</h2>
                        <ol className="steps-list">
                          <li>On AI Home, describe the agent you need or choose Call Agent, Chatbot, or Both — the guided chat creates it for you.</li>
                          <li>Send the test link to the prospect; they can call and test the agent themselves.</li>
                          <li>Open the agent under AI Agents, configure the voice, data fields, and widget in Studio, then publish it.</li>
                          <li>Use the Clients tab to check the widget demo, test call, and client portal.</li>
                        </ol>
                      </div>
                    </>
                  )}

                  {tab === 'agents' && <AgentsTab {...eff} onOpenStudio={openStudio} onCreateGuided={createGuidedAgent} onOpenDialer={(clientId) => setDialerClientId(clientId)} onOpenVideos={() => selectTab('videos')} />}
                  {tab === 'numbers' && <NumbersTab {...eff} />}
                  {tab === 'prospects' && <ProspectsTab {...eff} />}
                  {tab === 'clients' && <ClientsTab {...eff} />}
                  {tab === 'landing' && <LandingTab {...eff} />}
                  {tab === 'calendar' && <CalendarTab {...eff} />}
                  {tab === 'leads' && <LeadsTab {...eff} />}
                  {tab === 'payments' && <PaymentsTab {...eff} />}
                  {tab === 'billing' && <BillingTab {...eff} subscriptions={realMode ? subscriptions : []} />}
                  {tab === 'videos' && <VideosTab />}
                  {tab === 'support' && <SupportTab {...eff} />}
                  {tab === 'settings' && <SettingsTab {...eff} sellerName={sellerName} sellerEmail={sellerEmail} />}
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
  const [type, setType] = useState<BusinessType>('salon');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [price, setPrice] = useState('15000');
  const [reviewUrl, setReviewUrl] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  function clearForm() {
    setName(''); setContactName(''); setContactEmail(''); setContactPhone('');
    setPhone(''); setCity(''); setPrice('15000'); setType('salon');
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
      <form className="card wide" onSubmit={submit}>
        <h2>{editingId ? 'Edit Client' : 'Add New Client'}</h2>
        <p className="muted">Contact details help you reach the client later — they are visible to you and the platform owner.</p>
        <div className="form-grid">
          <label>Business name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Rose Salon" /></label>
          <label>Contact person name<input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="e.g. Ayesha Khan" /></label>
          <label>Contact email<input type="email" value={contactEmail} onChange={(e) => setContactEmail(e.target.value)} placeholder="owner@business.pk" /></label>
          <label>Contact phone / WhatsApp<input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="03xx-xxxxxxx" /></label>
          <label>Industry
            <select value={type} onChange={(e) => setType(e.target.value as BusinessType)}>
              <option value="salon">Salon</option>
              <option value="clinic">Clinic</option>
              <option value="restaurant">Restaurant</option>
              <option value="gym">Gym</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label>Business phone<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="03xx-xxxxxxx" /></label>
          <label>City<input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Karachi" /></label>
          <label>Monthly price (Rs.)<input type="number" min="0" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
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
                  {contactLine && <div className="muted small">Contact: {contactLine}</div>}
                  <div className="muted">{c.type} · {c.city} · {c.phone} · Agent: {agent ? `${agent.name} (${statusBadge(agent)})` : 'not created yet'}</div>
                </div>
                <PriceEditor price={c.monthlyPrice} onSave={(v) => p.onSetPrice(c.id, v)} />
                <div className="row-actions">
                  {p.onUpdateClient && (
                    <button className="btn small" onClick={() => startEdit(c)}>Edit</button>
                  )}
                  <button className="btn small" disabled={!agent} onClick={() => p.onOpenWidget(c.id)}>Widget demo</button>
                  <button className="btn small" disabled={!agent} onClick={() => p.onOpenCall(c.id)}>Test call</button>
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
      <label>Rs./month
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
              ? 'Not linked yet — send portal access below. The client creates an account with the contact email, then signs in.'
              : canWhatsApp
                ? 'Not linked yet — send the portal link on WhatsApp below, then add the client\u2019s contact email (Edit above) so they can sign in. The portal claim matches their email.'
                : 'Add a contact email or WhatsApp number first (Edit above) — the client needs one to receive portal access, and an email to sign in.'}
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

function SettingsTab(p: Props & { sellerName: string; sellerEmail: string }) {
  const [brandName, setBrandName] = useState(p.state.brand.name);
  const [logoUrl, setLogoUrl] = useState(p.state.brand.logoUrl);
  const [accent, setAccent] = useState(p.state.brand.accent);
  const [saved, setSaved] = useState('');
  // Payment details (Batch 5): shown on the seller's payment links so a
  // client knows where to pay by JazzCash, Easypaisa or bank.
  const [payJazzcash, setPayJazzcash] = useState(p.state.brand.payJazzcash ?? '');
  const [payEasypaisa, setPayEasypaisa] = useState(p.state.brand.payEasypaisa ?? '');
  const [payBankName, setPayBankName] = useState(p.state.brand.payBankName ?? '');
  const [payAccountTitle, setPayAccountTitle] = useState(p.state.brand.payAccountTitle ?? '');
  const [payAccountNumber, setPayAccountNumber] = useState(p.state.brand.payAccountNumber ?? '');

  return (
    <div className="card wide">
      <h2>Settings</h2>
      <p className="muted">Your seller account and the brand shown on your landing page and client portals.</p>
      <div className="form-grid">
        <label>Your name
          <input value={p.sellerName} readOnly aria-label="Your name" />
        </label>
        <label>Your email
          <input value={p.sellerEmail} readOnly aria-label="Your email" />
        </label>
        <label>Brand name
          <input value={brandName} onChange={(e) => setBrandName(e.target.value)} aria-label="Brand name" />
        </label>
        <label>Logo URL
          <input value={logoUrl} onChange={(e) => setLogoUrl(e.target.value)} placeholder="https://…" aria-label="Logo URL" />
        </label>
        <label>Accent colour
          <input type="color" value={accent} onChange={(e) => setAccent(e.target.value)} aria-label="Accent colour" />
        </label>
      </div>
      <h3>Payment details — shown on your payment links</h3>
      <p className="muted">Clients pay to these details when they open your payment link. Leave a field empty to hide it.</p>
      <div className="form-grid">
        <label>JazzCash number
          <input value={payJazzcash} onChange={(e) => setPayJazzcash(e.target.value)} placeholder="03xx-xxxxxxx" aria-label="JazzCash number" />
        </label>
        <label>Easypaisa number
          <input value={payEasypaisa} onChange={(e) => setPayEasypaisa(e.target.value)} placeholder="03xx-xxxxxxx" aria-label="Easypaisa number" />
        </label>
        <label>Bank name
          <input value={payBankName} onChange={(e) => setPayBankName(e.target.value)} placeholder="e.g. Meezan Bank" aria-label="Bank name" />
        </label>
        <label>Account title
          <input value={payAccountTitle} onChange={(e) => setPayAccountTitle(e.target.value)} placeholder="Account holder name" aria-label="Account title" />
        </label>
        <label>Account number / IBAN
          <input value={payAccountNumber} onChange={(e) => setPayAccountNumber(e.target.value)} placeholder="PKxx…" aria-label="Account number" />
        </label>
      </div>
      <div className="cta-row">
        <button
          className="btn primary"
          onClick={() => { p.onSetBrand(brandName.trim() || p.state.brand.name, accent, logoUrl.trim(), { payJazzcash: payJazzcash.trim() || undefined, payEasypaisa: payEasypaisa.trim() || undefined, payBankName: payBankName.trim() || undefined, payAccountTitle: payAccountTitle.trim() || undefined, payAccountNumber: payAccountNumber.trim() || undefined }); setSaved('Settings saved.'); }}
        >
          Save Settings
        </button>
        {saved && <p className="ok">{saved}</p>}
      </div>
    </div>
  );
}

function AgentsTab(p: Props & { onOpenStudio: (agentId: string) => void; onCreateGuided: (input: GuidedAgentInput) => string; onOpenDialer?: (clientId: string) => void; onOpenVideos?: () => void }) {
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
      <div className="card wide">
        <div className="agents-head">
          <div>
            <h2>Agents</h2>
            <p className="muted">Manage your AI workforce.</p>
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
                    <strong>{a.name}</strong> <span className="tag">ADMIN</span>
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
                        <button onClick={async () => { setCopied((await copyText(testLinkFor(a.id))) ? `${a.name} test link copied.${a.status !== 'active' ? ' Note: this agent is ' + a.status + ' — the link only opens after you Publish it.' : ''}` : 'Copy failed — please copy it from Studio.'); setMenuFor(null); }}>Copy Test Link</button>
                        <button onClick={() => { p.onOpenWidget(a.clientId); setMenuFor(null); }}>Widget demo</button>
                        <button onClick={() => { p.onOpenCall(a.clientId); setMenuFor(null); }}>Test call</button>
                        {p.onOpenDialer && <button onClick={() => { p.onOpenDialer!(a.clientId); setMenuFor(null); }}>Dialer</button>}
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
          {mode === 'guided' && <GuidedBuilder onCreate={p.onCreateGuided} onCreated={p.onOpenStudio} />}
          {mode === 'form' && <FormBuilder {...p} onCreated={p.onOpenStudio} />}
        </>
      )}
    </>
  );
}


function FormBuilder(p: Props & { onCreated: (agentId: string) => void }) {
  const [clientId, setClientId] = useState(p.state.clients[0]?.id ?? '');
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('Other');
  const [agentType, setAgentType] = useState<AgentType>('both');
  const [voiceGoal, setVoiceGoal] = useState(industryTemplate('Other').voiceGoal);
  const [chatbotGoal, setChatbotGoal] = useState(industryTemplate('Other').chatbotGoal);
  const [firstMessage, setFirstMessage] = useState('');
  const [knowledge, setKnowledge] = useState(industryTemplate('Other').knowledge.join('\n'));
  const [msg, setMsg] = useState('');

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
      <p className="muted small">The agent is created as a draft — configure it in Studio, then publish.</p>
    </form>
  );
}


function NumbersTab(p: Props) {
  return (
    <div className="card wide">
      <h2>Phone Numbers</h2>
      <p className="muted">
        Real phone numbers will be available in Phase 2 once telephony is connected — the number price
        comes from platform settings: <strong>${p.state.settings.phonePriceUsd}/number/month</strong>.
        For now, test each agent using the test call simulation.
      </p>
      <ul className="list">
        {p.state.agents.map((a) => {
          const client = p.state.clients.find((c) => c.id === a.clientId);
          return (
            <li key={a.id} className="client-row">
              <div className="client-main">
                <strong>{a.name}</strong> <span className="tag">{statusBadge(a)}</span>
                <div className="muted">{client?.businessName ?? '—'} · Number: To be connected in Phase 2</div>
              </div>
              <button className="btn small" onClick={() => p.onOpenCall(a.clientId)}>Test call</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ProspectsTab(p: Props) {
  const [businessName, setBusinessName] = useState('');
  const [email, setEmail] = useState('');
  const [industry, setIndustry] = useState('Fitness & Wellness');
  const [msg, setMsg] = useState('');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!businessName.trim() || !email.trim()) {
      setMsg('Business name and email are required.');
      return;
    }
    p.onAddProspect({ businessName: businessName.trim(), email: email.trim(), industry, status: 'New' });
    setBusinessName(''); setEmail('');
    setMsg('Prospect added. Now click "Create demo agent" — a test link will be generated.');
  }

  return (
    <>
      <form className="card wide" onSubmit={submit}>
        <h2>Prospects — Demo First, Pitch Later</h2>
        <p className="muted">Create a free demo agent for each prospect, email them the test link, and let the prospect test the agent themselves. Everything is tracked here.</p>
        <div className="form-grid">
          <label>Business name<input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. Rose Salon" /></label>
          <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@business.pk" /></label>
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
                  <td><strong>{pr.businessName}</strong> {pr.demo && <span className="tag">Demo</span>}</td>
                  <td>{pr.email}</td>
                  <td>{pr.industry}</td>
                  <td>
                    {pr.testAgentId ? (
                      <span className="row-actions">
                        <a href={testLinkFor(pr.testAgentId)} target="_blank" rel="noreferrer">Test link</a>
                        <button className="btn small" onClick={async () => setMsg((await copyText(testLinkFor(pr.testAgentId))) ? `${pr.businessName} test link copied — paste it into your email.` : 'Copy failed.')}>Copy</button>
                        <a className="btn small" href={`mailto:${pr.email}?subject=${encodeURIComponent(`Your AI agent demo is ready — ${pr.businessName}`)}&body=${encodeURIComponent(`Hello,\n\nI built a demo AI agent for ${pr.businessName}. You can test it yourself here:\n${testLinkFor(pr.testAgentId)}\n\nPress Call and talk to the agent — it answers questions and takes bookings, just like a real receptionist.\n\nWant me to set this up for your business? Reply to this email and I will walk you through it.`)}`}>Email demo</a>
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
                      <button className="btn small primary" onClick={() => { p.onCreateProspectDemo(pr.id); setMsg(`Demo agent created for ${pr.businessName} and status set to "Demo Sent". Copy the test link and email it to the prospect.`); }}>
                        Create demo agent
                      </button>
                    ) : (
                      <span className="muted small">Demo ready</span>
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
  const [name, setName] = useState(p.state.brand.name);
  const [shade, setShade] = useState(
    MONO_SHADES.some((s) => s.value === p.state.brand.accent) ? p.state.brand.accent : '#111111',
  );
  const [logoUrl, setLogoUrl] = useState(p.state.brand.logoUrl);
  const [msg, setMsg] = useState('');

  function onLogoFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 500 * 1024) {
      setMsg('Please keep the logo under 500KB (in the demo, the logo is saved in your browser).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setLogoUrl(String(reader.result));
      setMsg('Logo applied. Click Save to display it in the header.');
    };
    reader.readAsDataURL(file);
  }

  const landingUrl = `${window.location.origin}${window.location.pathname}`;

  return (
    <>
      <div className="card wide">
        <h2>Seller landing page</h2>
        <p className="muted">
          Your landing page displays the platform fee of <strong>PKR {(p.state.settings.foundingFeePkr ?? p.state.settings.yearlyFeePkr).toLocaleString()}/year</strong> (set by the platform owner), and a live demo agent explains the platform to visitors.
          A custom domain will be connected in Phase 2 (${p.state.settings.domainPriceUsd}/month, from settings).
        </p>
        <div className="cta-row">
          <button className="btn primary" onClick={p.onOpenLanding}>Open Landing Preview</button>
          <button className="btn" onClick={async () => setMsg((await copyText(landingUrl)) ? 'Landing link copied.' : 'Copy failed.')}>Copy Landing Link</button>
        </div>
        <p className="muted small">{landingUrl}</p>
      </div>

      <div className="card wide">
        <h2>Seller branding</h2>
        <p className="muted">
          The dashboard always uses a clean, professional black and white design — there is no colorful theme.
          Sellers can set their own brand name and logo; the shade can only be chosen from black/grey options.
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
            onClick={() => { p.onSetBrand(name.trim() || p.state.brand.name, shade, logoUrl); setMsg('Branding saved. Check the new name and logo in the header above.'); }}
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
  const bookings = p.state.leads.filter((l) => {
    const d = l.collectedData ?? {};
    return Boolean(d.appointment || d.reservation);
  });
  return (
    <div className="card wide">
      <h2>Calendar — bookings</h2>
      <p className="muted">Bookings come from the chatbot and test calls. A full calendar will be available in Phase 2.</p>
      {bookings.length === 0 ? (
        <p className="muted">No bookings yet. Make a booking in the widget demo to test it — the appointment will appear here.</p>
      ) : (
        <ul className="list">
          {[...bookings].reverse().map((l) => {
            const client = p.state.clients.find((c) => c.id === l.clientId);
            const d = l.collectedData ?? {};
            return (
              <li key={l.id} className="client-row">
                <div className="client-main">
                  <strong>{d.appointment || d.reservation}</strong> — {l.name} · {l.phone} {l.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'}{d.service ? ` · ${d.service}` : ''}{d.order ? ` · ${d.order}` : ''}{d.partySize ? ` · Party: ${d.partySize}` : ''}</div>
                  <div className="muted small">Lead received: {l.at}</div>
                </div>
                <a className="btn small" href={`https://wa.me/${l.phone.replace(/\D/g, '').replace(/^0/, '92')}`} target="_blank" rel="noreferrer">Message on WhatsApp</a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function LeadsTab(p: Props) {
  return (
    <div className="card wide">
      <h2>Leads ({p.state.leads.length})</h2>
      <p className="muted">These leads come from clients' chatbot widgets and test calls. The data fields collected by the agent are shown here. Demo leads are tagged "Demo".</p>
      {p.state.leads.length === 0 ? (
        <p className="muted">No leads yet. Open a client's widget demo and test a booking.</p>
      ) : (
        <ul className="list">
          {[...p.state.leads].reverse().map((l) => {
            const client = p.state.clients.find((c) => c.id === l.clientId);
            const entries = Object.entries(l.collectedData ?? {});
            return (
              <li key={l.id} className="client-row">
                <div className="client-main">
                  <strong>{l.name}</strong> · {l.phone} {l.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'} · {l.at}</div>
                  <div className="muted">{l.note}</div>
                  {entries.length > 0 && (
                    <div className="collected">
                      {entries.map(([k, v]) => <span key={k} className="tag">{k}: {v}</span>)}
                    </div>
                  )}
                </div>
                <a className="btn small" href={`https://wa.me/${l.phone.replace(/\D/g, '').replace(/^0/, '92')}`} target="_blank" rel="noreferrer">Message on WhatsApp</a>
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
  const [amount, setAmount] = useState('15000');
  const [method, setMethod] = useState<PaymentRecord['method']>('JazzCash');
  const [status, setStatus] = useState<PaymentRecord['status']>('Paid');
  const [msg, setMsg] = useState('');
  // Payment-link creator state (Batch 5).
  const [linkClientId, setLinkClientId] = useState(p.state.clients[0]?.id ?? '');
  const [linkLabel, setLinkLabel] = useState('');
  const [linkAmount, setLinkAmount] = useState('15000');
  const [linkMethod, setLinkMethod] = useState<PaymentLink['method']>('JazzCash');
  const [linkMsg, setLinkMsg] = useState('');

  const totalPaid = p.state.payments.filter((x) => x.status === 'Paid').reduce((n, x) => n + x.amount, 0);

  return (
    <>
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
        <p className="muted">Payments are recorded manually via JazzCash, bank, or cash. A card gateway will be added in Phase 2.</p>
        <div className="form-grid">
          <label>Client
            <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
              {p.state.clients.map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
            </select>
          </label>
          <label>Label<input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. December monthly" /></label>
          <label>Amount (Rs.)<input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label>Method
            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentRecord['method'])}>
              <option>JazzCash</option><option>Bank</option><option>Cash</option><option>Other</option>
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
          const link = p.onCreatePaymentLink({ clientId: linkClientId, label: linkLabel.trim(), amountPkr: Math.max(1, Number(linkAmount) || 0), method: linkMethod });
          setLinkLabel('');
          setLinkMsg(`Payment link created — copy it below and send it to the client. Link: ${paymentLinkFor(link.token)}`);
        }}
      >
        <h2>Payment links — send a pay link to a client</h2>
        <p className="muted">The client opens the link, pays by JazzCash, Easypaisa or bank using your payment details (Settings tab), and taps “I Have Paid”. You verify the payment below before it counts as received. Card payments arrive with a gateway in Phase 2.</p>
        <div className="form-grid">
          <label>Client
            <select value={linkClientId} onChange={(e) => setLinkClientId(e.target.value)}>
              {p.state.clients.map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
            </select>
          </label>
          <label>Label<input value={linkLabel} onChange={(e) => setLinkLabel(e.target.value)} placeholder="e.g. December monthly" /></label>
          <label>Amount (Rs.)<input type="number" min="1" value={linkAmount} onChange={(e) => setLinkAmount(e.target.value)} /></label>
          <label>Method
            <select value={linkMethod} onChange={(e) => setLinkMethod(e.target.value as PaymentLink['method'])}>
              <option value="JazzCash">JazzCash</option><option value="Bank">Bank transfer</option><option value="Cash">Cash</option><option value="Other">Other</option>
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
            const url = paymentLinkFor(link.token);
            const alreadyVerified = p.state.payments.some((x) => x.label === `${link.label} (payment link)` && x.status === 'Paid');
            return (
              <li key={link.id} className="client-row">
                <div className="client-main">
                  <strong>Rs. {link.amountPkr.toLocaleString()}</strong> — {link.label} <span className="tag">{link.status}</span> {link.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'} · {link.method} · {link.createdAt}{link.reference ? ` · Ref: ${link.reference}` : ''}</div>
                </div>
                <div className="row-actions">
                  <button className="btn small" onClick={async () => setLinkMsg((await copyText(url)) ? 'Payment link copied.' : 'Copy failed.')}>Copy Link</button>
                  {client && (client.contactPhone || client.phone) && (
                    <a className="btn small" href={`https://wa.me/${waDigits(client.contactPhone || client.phone)}?text=${encodeURIComponent(`Hello, here is your payment link for ${link.label} — Rs. ${link.amountPkr.toLocaleString()}: ${url}`)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
                  )}
                  {client?.contactEmail && (
                    <a className="btn small" href={`mailto:${client.contactEmail}?subject=${encodeURIComponent(`Payment link — ${link.label}`)}&body=${encodeURIComponent(`Hello, here is your payment link for ${link.label} — Rs. ${link.amountPkr.toLocaleString()}: ${url}`)}`}>Send by Email</a>
                  )}
                  {link.status === 'paid' && !alreadyVerified && (
                    <button className="btn small" onClick={() => { p.onVerifyPaymentLink(link); setLinkMsg('Payment verified — recorded as Paid.'); }}>Verify Payment</button>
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
        <h2>Payment records ({p.state.payments.length}) — Paid total: Rs. {totalPaid.toLocaleString()}</h2>
        <ul className="list">
          {[...p.state.payments].reverse().map((pay) => {
            const client = p.state.clients.find((c) => c.id === pay.clientId);
            return (
              <li key={pay.id} className="client-row">
                <div className="client-main">
                  <strong>Rs. {pay.amount.toLocaleString()}</strong> — {pay.label} <span className="tag">{pay.status}</span> {pay.demo && <span className="tag">Demo</span>}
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
  const total = p.state.clients.reduce((n, c) => n + c.monthlyPrice, 0);
  return (
    <div className="card wide">
      <h2>Client Billing — monthly total Rs. {total.toLocaleString()}</h2>
      <p className="muted">Change a price and the total updates automatically. Client subscriptions from your billing records are shown when available.</p>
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
                  Agent: {agent ? `${agent.name} (${statusBadge(agent)})` : 'not created yet'} · Last payment: {lastPay ? `Rs. ${lastPay.amount.toLocaleString()} (${lastPay.status}, ${lastPay.at})` : 'none'}
                </div>
                {sub && <div className="muted">Subscription: Rs. {sub.amountPkr.toLocaleString()} · {sub.status} · {sub.periodStart} to {sub.periodEnd}</div>}
              </div>
              <PriceEditor price={c.monthlyPrice} onSave={(v) => p.onSetPrice(c.id, v)} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function VideosTab() {
  const videos = [
    'Creating an Agent — Your First Agent with the Guided Builder',
    'Sending the Test Link to a Prospect and Closing the Demo',
    'Setting Up Voice and Data Fields',
    'Adding the Widget to a Client Website',
  ];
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
        'Full widget script arrives in Phase 2 — for now the test link is the working demo.',
      ],
    },
  ];
  return (
    <div className="card wide">
      <h2>Help Videos</h2>
      <p className="muted">Videos are coming in Phase 2.</p>
      <ul className="list">
        {videos.map((v) => (
          <li key={v} className="client-row">
            <div className="client-main"><strong>{v}</strong></div>
            <span className="tag">Coming Soon</span>
          </li>
        ))}
      </ul>
      <h3>Playbook — step-by-step guides</h3>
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
    <div className="card wide">
      <h2>Support inbox</h2>
      <p className="muted">Messages from client portals appear here.</p>
      {byClient.length === 0 && <p className="muted">No support messages yet. Send a message from a client portal to test it.</p>}
      {byClient.map(({ client, msgs }) => (
        <div key={client.id} className="support-thread">
          <h3>{client.businessName}</h3>
          <div className="transcript">
            {msgs.map((s) => (
              <div key={s.id} className={`bubble ${s.from === 'client' ? 'user' : 'agent'}`}>
                <strong>{s.from === 'client' ? 'Client' : 'You (Seller)'}:</strong> {s.text}
                <div className="muted small">{s.at}</div>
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
