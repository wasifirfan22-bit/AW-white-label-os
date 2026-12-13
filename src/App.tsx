import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Landing from './views/Landing';
import Dashboard, { newAgentFields } from './views/Dashboard';
import WidgetDemo from './views/WidgetDemo';
import TestCall from './views/TestCall';
import TestLinkPage from './views/TestLinkPage';
import ClientPortal from './views/ClientPortal';
import ClientSignup from './views/ClientSignup';
import PayPage from './views/PayPage';
import OwnerDashboard from './views/OwnerDashboard';
import { addYear, expiryLabel, isSellerExpired } from './lib/expiry';
import Pricing from './views/Pricing';
import Checkout from './views/Checkout';
import { emptyState, loadState, saveState, uid } from './lib/store';
import { clearCachedSellerId, createCallRow, createPaymentLink as createPaymentLinkDb, listClientPaymentLinks, updatePaymentLink as updatePaymentLinkDb } from './lib/data';
import ChatWidget from './components/ChatWidget';
import { confirmPaymentLink as confirmPaymentLinkDb } from './lib/realData';
import { dataMode, isRealMode, type ClientRow, type SellerRow } from './lib/supabase';
import {
  getSession,
  isPlatformAdmin,
  onAuthChange,
  resolveClient,
  resolveSeller,
  signIn,
  signOut,
  signUp,
  type Session,
} from './lib/auth';
import {
  incrementAgentCalls,
  incrementAgentChats,
  insertPlatformLead,
  insertPublicBooking,
  insertPublicLead,
  loadClientPortal,
  loadPlatformSettings,
  loadPublicAgent,
  loadSellerClientPortal,
  sendClientSupport,
  setAgentActive,
  type PortalBundle,
} from './lib/realData';
import { PLATFORM_NAME } from './lib/config';
import { buildBookingFromCollected } from './lib/bookings';
import { industryTemplate, suggestGoal } from './lib/industries';
import type { Agent, AgentStatus, AppState, Booking, Brand, BusinessType, CallDoneResult, ChatMessage, CheckoutMethod, Client, KnowledgeSource, Lead, PaymentLink, PaymentRecord, PaymentRequest, PhoneSetup, PlatformSettings, PromoCode, Prospect, SupportMessage, Webhook } from './lib/types';

type Screen =
  | { kind: 'landing' }
  | { kind: 'pricing' }
  | { kind: 'checkout' }
  | { kind: 'owner' }
  | { kind: 'login' }
  | { kind: 'dashboard' }
  | { kind: 'widget'; clientId: string }
  | { kind: 'call'; clientId: string }
  | { kind: 'portal'; clientId: string }
  | { kind: 'join'; sellerId: string }
  | { kind: 'pay'; token: string }
  | { kind: 'test'; agentId: string }
  | { kind: 'embed'; agentId: string }
  | { kind: 'notfound' };

function screenFromHash(): Screen | null {
  // Normalise trailing slashes so '#/owner/', '#/pay/<token>/' etc.
  // resolve to the same screen as without the slash.
  const hash = window.location.hash.replace(/\/+((?:\?.*)?)$/, '$1');
  // Owner access is only via this unlisted route — it is not linked anywhere in the UI.
  if (hash === '#/owner') return { kind: 'owner' };
  if (hash === '#/pricing') return { kind: 'pricing' };
  if (hash === '#/checkout' || hash.startsWith('#/checkout?')) return { kind: 'checkout' };
  const join = hash.match(/^#\/join\/(.+)$/);
  if (join) return { kind: 'join', sellerId: decodeURIComponent(join[1]) };
  const pay = hash.match(/^#\/pay\/(.+)$/);
  if (pay) return { kind: 'pay', token: decodeURIComponent(pay[1]) };
  const embed = hash.match(/^#\/embed\/(.+)$/);
  if (embed) return { kind: 'embed', agentId: decodeURIComponent(embed[1]) };
  const m = hash.match(/^#\/(test|portal)\/(.+)$/);
  if (m) return m[1] === 'test' ? { kind: 'test', agentId: decodeURIComponent(m[2]) } : { kind: 'portal', clientId: decodeURIComponent(m[2]) };
  // Batch 9 (no-404 rule): an empty hash is the landing page, but any other
  // unknown hash is an in-app "not found" page with a working back button —
  // never a bare browser 404 and never a silent stay on the old screen.
  if (hash && hash !== '#') return { kind: 'notfound' };
  return null;
}

function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials')) return 'Incorrect email or password.';
  if (m.includes('email not confirmed')) return 'Please confirm your email first — check your inbox for the confirmation link, then sign in.';
  if (m.includes('already registered') || m.includes('already exists')) return 'An account with this email already exists. Please sign in instead.';
  if (m.includes('password should be')) return 'Password is too short. Please use at least 6 characters.';
  return message;
}

interface AuthFormProps {
  title: string;
  subtitle: string;
  submitLabel: string;
  busy: boolean;
  error: string;
  notice: string;
  email: string;
  password: string;
  onEmail: (v: string) => void;
  onPassword: (v: string) => void;
  onSubmit: () => void;
  children?: ReactNode;
}

function AuthForm(p: AuthFormProps) {
  function submit(e: FormEvent) {
    e.preventDefault();
    p.onSubmit();
  }
  return (
    <div className="login-wrap">
      <form className="card login" onSubmit={submit}>
        <img src="/logo.svg" alt="AW Tech logo" className="logo big" />
        <h1>{PLATFORM_NAME}</h1>
        <p className="muted" style={{ textAlign: 'center', margin: 0 }}>{p.title}</p>
        <p className="muted">{p.subtitle}</p>
        <label>Email<input value={p.email} onChange={(e) => p.onEmail(e.target.value)} type="email" required autoComplete="email" /></label>
        <label>Password<input value={p.password} onChange={(e) => p.onPassword(e.target.value)} type="password" required autoComplete="current-password" /></label>
        {p.error && <p className="err">{p.error}</p>}
        {p.notice && <p className="ok">{p.notice}</p>}
        <button className="btn primary" type="submit" disabled={p.busy}>{p.busy ? 'Please wait…' : p.submitLabel}</button>
        {p.children}
      </form>
    </div>
  );
}

function LoadingCard({ text }: { text: string }) {
  return (
    <div className="card wide">
      <p className="muted">{text}</p>
    </div>
  );
}

// Public embed page (#/embed/<agentId>): the chat widget full-panel for
// one public agent — the page a client website iframe / link opens.
// Real mode loads the agent through the same public path as test links
// (loadPublicAgent); leads/bookings go through the public inserts and
// onLead reports honest success. Loading, unavailable and paused are
// plain cards — never a fake chat.
function EmbedPage({ agentId, demoAgent, demoClient, demoSources, accent, onDemoLead }: {
  agentId: string;
  demoAgent: Agent | undefined;
  demoClient: Client | undefined;
  demoSources: KnowledgeSource[];
  accent: string;
  onDemoLead: (clientId: string, agentId: string, name: string, phone: string, note: string, collectedData: Record<string, string>) => Promise<boolean>;
}) {
  const [bundle, setBundle] = useState<Awaited<ReturnType<typeof loadPublicAgent>>>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'missing'>(isRealMode ? 'loading' : 'ready');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  // Chat counter (DELTA #13): count this session once, on the visitor's
  // first message. ChatWidget reports every message list through
  // onMessages, so the first list containing a user message is the
  // session start. The ref stores the agent id already counted, so
  // later messages — and a re-render — never count twice; opening a
  // different agent's embed page counts that agent's session afresh.
  // Best-effort: a failed increment (e.g. DELTA #13 not run yet) is
  // only logged — it must never break or block the chat, and nothing
  // on screen claims the chat was counted.
  const countedChatAgentRef = useRef<string | null>(null);

  function handleMessages(msgs: ChatMessage[]) {
    setMessages(msgs);
    if (!isRealMode || !bundle) return;
    if (countedChatAgentRef.current === bundle.agent.id) return;
    if (!msgs.some((m) => m.role === 'user')) return;
    countedChatAgentRef.current = bundle.agent.id;
    incrementAgentChats(bundle.agent.id).then(({ error }) => {
      if (error) console.error('Chat count update failed:', error);
    });
  }

  useEffect(() => {
    if (!isRealMode) return;
    let cancelled = false;
    setLoadState('loading');
    loadPublicAgent(agentId)
      .then((b) => {
        if (cancelled) return;
        setBundle(b);
        setLoadState(b ? 'ready' : 'missing');
      })
      .catch(() => {
        if (!cancelled) setLoadState('missing');
      });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

  if (isRealMode && loadState === 'loading') {
    return (
      <div className="card wide">
        <p className="muted">Loading chat…</p>
      </div>
    );
  }

  const agent = isRealMode ? bundle?.agent : demoAgent;
  const client = isRealMode ? bundle?.client : demoClient;
  const sources = isRealMode ? bundle?.sources ?? [] : demoSources;

  if (!agent || !client) {
    return (
      <div className="card wide">
        <h2>Chat unavailable</h2>
        <p className="muted">
          This chat link is not available. The agent may have been removed, or the link may be
          incorrect. Please contact the business directly.
        </p>
      </div>
    );
  }

  if ((isRealMode && bundle?.sellerPaused) || agent.status !== 'active') {
    return (
      <div className="card wide">
        <h2>Chat paused</h2>
        <p className="muted">
          {client.businessName.replace(/ \(Demo\)$/, '')}&apos;s chat assistant is paused right now.
          Please contact the business directly.
        </p>
      </div>
    );
  }

  async function handleLead(name: string, phone: string, note: string, collectedData: Record<string, string>): Promise<boolean> {
    if (!isRealMode || !bundle) {
      return onDemoLead(client!.id, agent!.id, name, phone, note, collectedData);
    }
    const { error } = await insertPublicLead({
      sellerId: bundle.sellerId,
      clientId: bundle.client.id,
      agentId: bundle.agent.id,
      name,
      phone,
      note,
      source: 'chat_widget',
      collectedData,
    });
    if (error) {
      console.error('Embed lead insert failed:', error);
      return false;
    }
    const booking = buildBookingFromCollected({
      leadId: '',
      clientId: bundle.client.id,
      agentId: bundle.agent.id,
      name,
      phone,
      collected: collectedData,
      source: 'chat_widget',
    });
    if (booking) {
      const res = await insertPublicBooking({
        sellerId: bundle.sellerId,
        clientId: bundle.client.id,
        agentId: bundle.agent.id,
        name: booking.name,
        phone: booking.phone,
        service: booking.service ?? '',
        appointment: booking.appointment,
        source: 'chat_widget',
      });
      if (res.error) console.error('Embed booking insert failed:', res.error);
    }
    return true;
  }

  return (
    <div className="card wide">
      <h2>{client.businessName.replace(/ \(Demo\)$/, '')}</h2>
      <p className="muted">Chat with {agent.name} — ask a question or book an appointment.</p>
      <ChatWidget
        agent={agent}
        businessName={client.businessName}
        sources={sources}
        messages={messages}
        onMessages={handleMessages}
        onLead={handleLead}
        accent={accent}
        preview
      />
    </div>
  );
}

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  // Real mode: the seller Dashboard owns the Supabase workspace (its own
  // realState, reported up via onRealState). App-level state is EMPTY in
  // real mode (loadState returns emptyState), so the call/widget screens
  // must resolve clients/agents from the dashboard-reported state —
  // otherwise every test call reports "No agent has been created for
  // this client yet."
  const [sellerState, setSellerState] = useState<AppState | null>(null);
  // Agents whose widget-demo chat session has already been counted in
  // real mode (DELTA #13) — once per agent per page session; the chat
  // history itself is kept in state, so reopening the widget and
  // continuing the same conversation is the same session, not a new one.
  const countedChatAgentsRef = useRef<Set<string>>(new Set());
  const effState = isRealMode && sellerState ? sellerState : state;
  const [screen, setScreen] = useState<Screen>(() => screenFromHash() ?? { kind: 'landing' });
  const [email, setEmail] = useState(isRealMode ? '' : 'seller@example.com');
  const [password, setPassword] = useState('');

  // Real-mode auth state. session === undefined means "still checking".
  const [session, setSession] = useState<Session | null | undefined>(isRealMode ? undefined : null);
  const [loginMode, setLoginMode] = useState<'signin' | 'signup'>('signin');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');
  const [authNotice, setAuthNotice] = useState('');
  const [adminGate, setAdminGate] = useState<'unknown' | 'admin' | 'denied'>('unknown');
  const [sellerGate, setSellerGate] = useState<'unknown' | 'active' | 'suspended' | 'expired' | 'pending'>('unknown');
  const [sellerRow, setSellerRow] = useState<SellerRow | null>(null);
  const [clientGate, setClientGate] = useState<'unknown' | 'client' | 'none'>('unknown');
  const [clientRow, setClientRow] = useState<ClientRow | null>(null);
  const [portalGate, setPortalGate] = useState<'unknown' | 'ready' | 'none'>('unknown');
  const [portalBundle, setPortalBundle] = useState<PortalBundle | null>(null);
  // Seller preview of a client's portal (Batch 4): a seller opening
  // #/portal/<clientId> from their dashboard sees the client's portal
  // read-only, instead of the old "Ask your provider" dead end.
  const [previewBundle, setPreviewBundle] = useState<PortalBundle | null>(null);
  const [previewGate, setPreviewGate] = useState<'unknown' | 'ready' | 'none'>('unknown');
  const [toggleError, setToggleError] = useState('');
  // Payment links for the open portal (client or seller preview), loaded
  // via data.ts listClientPaymentLinks — RLS scopes the read to the
  // linked client / owning seller. Keyed by client id so a stale load
  // can never show another client's links.
  const [portalLinks, setPortalLinks] = useState<Record<string, PaymentLink[]>>({});
  // Last test-call database sync failure, if any — shown on the dashboard
  // so a failed count save is visible instead of silently lost.
  const [callSyncError, setCallSyncError] = useState('');

  useEffect(() => saveState(state), [state]);
  useEffect(() => {
    document.documentElement.style.setProperty('--accent', state.brand.accent);
  }, [state.brand.accent]);

  useEffect(() => {
    function onHash() {
      const s = screenFromHash();
      if (s) setScreen(s);
    }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Real mode: track the Supabase session and load the public platform fee.
  useEffect(() => {
    if (!isRealMode) return;
    getSession().then(setSession);
    const unsub = onAuthChange(setSession);
    loadPlatformSettings().then((s) => {
      if (s) setState((prev) => ({ ...prev, settings: s }));
    });
    return unsub;
  }, []);

  // Real mode: resolve admin + seller + client gates whenever the session changes.
  // Role order: platform admin → seller (claim first) → client → no role.
  useEffect(() => {
    if (!isRealMode) return;
    if (!session) {
      setAdminGate('unknown');
      setSellerGate('unknown');
      setClientGate('unknown');
      setClientRow(null);
      setSellerRow(null);
      setPortalGate('unknown');
      setPortalBundle(null);
      return;
    }
    let cancelled = false;
    setAdminGate('unknown');
    setSellerGate('unknown');
    setClientGate('unknown');
    setClientRow(null);
    setSellerRow(null);
    isPlatformAdmin().then((ok) => {
      if (!cancelled) setAdminGate(ok ? 'admin' : 'denied');
    });
    resolveSeller().then((row) => {
      // Batch 9: expiry is computed, not a DB status — an 'active' seller
      // whose yearly access ended is 'expired' and blocked until renewed.
      if (!cancelled) { setSellerGate(row ? (isSellerExpired(row.expires_at) ? 'expired' : row.status) : 'pending'); setSellerRow(row); }
    });
    resolveClient().then((row) => {
      if (cancelled) return;
      setClientRow(row);
      setClientGate(row ? 'client' : 'none');
    });
    return () => {
      cancelled = true;
    };
  }, [session]);

  // Unified role: resolved only when every gate is known (avoids wrong-route flicker).
  type Role = 'unknown' | 'admin' | 'seller' | 'suspended' | 'expired' | 'client' | 'none';
  const role: Role =
    !isRealMode || !session
      ? 'unknown'
      : adminGate === 'unknown' || sellerGate === 'unknown' || clientGate === 'unknown'
        ? 'unknown'
        : adminGate === 'admin'
          ? 'admin'
          : sellerGate === 'active'
            ? 'seller'
            : sellerGate === 'expired'
              ? 'expired'
              : sellerGate === 'suspended'
                ? 'suspended'
                : clientGate === 'client'
                  ? 'client'
                  : 'none';

  // Real mode: after sign-in on the login screen, route by role.
  useEffect(() => {
    if (!isRealMode || screen.kind !== 'login' || !session || role === 'unknown') return;
    if (role === 'admin') {
      window.location.hash = '#/owner';
      setScreen({ kind: 'owner' });
    } else if (role === 'seller') {
      setScreen({ kind: 'dashboard' });
    } else if (role === 'client' && clientRow) {
      window.location.hash = `#/portal/${clientRow.id}`;
      setScreen({ kind: 'portal', clientId: clientRow.id });
    }
    // suspended / none stay on the login screen (blocked / pending-approval views).
  }, [screen.kind, session, role, clientRow]);

  // Real mode: load the signed-in client's portal data.
  useEffect(() => {
    if (!isRealMode || screen.kind !== 'portal' || !session) return;
    if (clientGate === 'unknown') {
      setPortalGate('unknown');
      return;
    }
    if (!clientRow) {
      setPortalGate('none');
      return;
    }
    let cancelled = false;
    setPortalGate('unknown');
    loadClientPortal(clientRow).then((bundle) => {
      if (cancelled) return;
      setPortalBundle(bundle);
      setPortalGate('ready');
    });
    return () => {
      cancelled = true;
    };
  }, [screen.kind, session, clientGate, clientRow]);

  // Real mode: seller/admin preview of a client's portal. Only when the
  // signed-in user is a seller or admin AND the URL names a client — the
  // client branch below still uses the client's own linked row.
  useEffect(() => {
    if (!isRealMode || screen.kind !== 'portal' || !session) return;
    if (role !== 'seller' && role !== 'admin') return;
    let cancelled = false;
    setPreviewGate('unknown');
    setPreviewBundle(null);
    loadSellerClientPortal(screen.clientId).then((bundle) => {
      if (cancelled) return;
      setPreviewBundle(bundle);
      setPreviewGate(bundle ? 'ready' : 'none');
    });
    return () => {
      cancelled = true;
    };
  }, [screen.kind, session, role]);

  const portalClientIds = [portalBundle?.client.id, previewBundle?.client.id]
    .filter((x, i, arr): x is string => Boolean(x) && arr.indexOf(x) === i)
    .join(',');
  useEffect(() => {
    if (!isRealMode || !portalClientIds) return;
    let cancelled = false;
    for (const clientId of portalClientIds.split(',')) {
      listClientPaymentLinks(clientId).then((links) => {
        if (!cancelled) setPortalLinks((prev) => ({ ...prev, [clientId]: links }));
      });
    }
    return () => {
      cancelled = true;
    };
  }, [portalClientIds]);

  const accent = state.brand.accent;

  function goHome() {
    if (window.location.hash) window.history.pushState(null, '', window.location.pathname);
    setScreen({ kind: 'landing' });
  }

  function goPricing() {
    window.location.hash = '#/pricing';
    setScreen({ kind: 'pricing' });
  }

  function goCheckout() {
    window.location.hash = '#/checkout';
    setScreen({ kind: 'checkout' });
  }

  function goLogin(mode: 'signin' | 'signup' = 'signin', prefillEmail?: string) {
    if (window.location.hash) window.history.pushState(null, '', window.location.pathname);
    if (prefillEmail) setEmail(prefillEmail);
    setLoginMode(mode);
    setAuthError('');
    setScreen({ kind: 'login' });
  }

  function goOwner() {
    window.location.hash = '#/owner';
    setScreen({ kind: 'owner' });
  }

  function goPortal() {
    if (!clientRow) return;
    window.location.hash = `#/portal/${clientRow.id}`;
    setScreen({ kind: 'portal', clientId: clientRow.id });
  }

  // "Dashboard" entry point (landing/pricing header when signed in): route by role.
  function goDashboardByRole() {
    if (!isRealMode) {
      setScreen({ kind: 'dashboard' });
      return;
    }
    if (!session || role === 'unknown') {
      goLogin('signin');
      return;
    }
    if (role === 'admin') goOwner();
    else if (role === 'seller') setScreen({ kind: 'dashboard' });
    else if (role === 'client') goPortal();
    else goLogin('signin'); // suspended / none: blocked or pending-approval view
  }

  async function handleSignOut() {
    clearCachedSellerId();
    setPortalLinks({});
    setSellerState(null);
    await signOut();
    setSession(null);
    setAuthError('');
    setAuthNotice('');
    goHome();
  }

  async function handleSignIn() {
    setAuthBusy(true);
    setAuthError('');
    setAuthNotice('');
    const { error } = await signIn(email, password);
    setAuthBusy(false);
    if (error) {
      setAuthError(friendlyAuthError(error));
      return;
    }
    const s = await getSession();
    setSession(s);
  }

  async function handleSignUp() {
    setAuthBusy(true);
    setAuthError('');
    setAuthNotice('');
    const { error, needsConfirmation } = await signUp(email, password);
    setAuthBusy(false);
    if (error) {
      setAuthError(friendlyAuthError(error));
      return;
    }
    if (needsConfirmation) {
      setLoginMode('signin');
      setAuthNotice('Account created. Please confirm your email, then sign in with the same email. Once your payment is verified, your seller dashboard opens automatically.');
      return;
    }
    const s = await getSession();
    setSession(s);
  }

  function addClient(c: Omit<Client, 'id' | 'createdAt' | 'demo'>): string {
    const client: Client = { ...c, id: uid(), demo: false, createdAt: new Date().toISOString().slice(0, 10) };
    setState((s) => ({ ...s, clients: [...s.clients, client] }));
    return client.id;
  }

  function updateClient(clientId: string, patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>>) {
    setState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, ...patch } : c)) }));
  }

  function deleteClient(clientId: string) {
    setState((s) => ({ ...s, clients: s.clients.filter((c) => c.id !== clientId) }));
  }

  function updateBookingStatus(id: string, status: Booking['status']) {
    setState((s) => ({ ...s, bookings: s.bookings.map((b) => (b.id === id ? { ...b, status } : b)) }));
  }

  function addWebhook(w: Omit<Webhook, 'id' | 'demo' | 'createdAt'>) {
    const webhook: Webhook = { ...w, id: uid(), createdAt: new Date().toISOString().slice(0, 10), demo: false };
    setState((s) => ({ ...s, webhooks: [...s.webhooks, webhook] }));
    return webhook.id;
  }

  function updateWebhook(id: string, patch: Partial<Webhook>) {
    setState((s) => ({ ...s, webhooks: s.webhooks.map((w) => (w.id === id ? { ...w, ...patch } : w)) }));
  }

  function deleteWebhook(id: string) {
    setState((s) => ({ ...s, webhooks: s.webhooks.filter((w) => w.id !== id) }));
  }

  async function addLead(clientId: string, agentId: string | undefined, name: string, phone: string, note: string, collectedData?: Record<string, string>): Promise<boolean> {
    const lead: Lead = {
      id: uid(),
      clientId,
      agentId,
      name,
      phone,
      note,
      collectedData,
      at: new Date().toLocaleString('en-GB'),
      demo: false,
    };
    setState((s) => ({ ...s, leads: [...s.leads, lead] }));
    maybeBookFromCollected(clientId, agentId, lead.id, name, phone, collectedData, 'chat_widget');
    // Real mode: persist the lead when the agent came from the database.
    // (Look the agent up in the effective state — App state is empty in
    // real mode, so the dashboard-reported state carries the seller id.)
    if (isRealMode) {
      const agent = agentId ? effState.agents.find((a) => a.id === agentId) : undefined;
      if (!agent?.sellerId || !agentId) return false;
      const { error } = await insertPublicLead({
        sellerId: agent.sellerId,
        clientId,
        agentId,
        name,
        phone,
        note,
        source: 'chat_widget',
        collectedData: collectedData ?? {},
      });
      if (error) {
        console.error('Lead insert failed:', error);
        return false;
      }
    }
    return true;
  }

  // Demo-mode phone setup requests: structured records in local app
  // state (persisted with the demo store). Real mode never uses these —
  // Dashboard writes to phone_setup_requests instead.
  async function addPhoneSetup(setup: PhoneSetup): Promise<PhoneSetup> {
    setState((s) => ({ ...s, phoneSetups: [setup, ...(s.phoneSetups ?? [])] }));
    return setup;
  }

  async function deletePhoneSetup(id: string): Promise<void> {
    setState((s) => ({ ...s, phoneSetups: (s.phoneSetups ?? []).filter((x) => x.id !== id) }));
  }

  function supportSend(clientId: string, text: string) {
    const msg: SupportMessage = { id: uid(), clientId, from: 'client', text, at: new Date().toLocaleString('en-GB') };
    setState((s) => ({ ...s, support: [...s.support, msg] }));
  }

  function supportReply(clientId: string, text: string) {
    const msg: SupportMessage = { id: uid(), clientId, from: 'seller', text, at: new Date().toLocaleString('en-GB') };
    setState((s) => ({ ...s, support: [...s.support, msg] }));
  }

  function saveSettings(settings: PlatformSettings) {
    setState((s) => ({ ...s, settings }));
  }

  function addPlatformLead(name: string, phone: string, interest: string) {    if (isRealMode) {
      insertPlatformLead(name, phone, interest).then(({ error }) => {
        if (error) console.error('Platform lead insert failed:', error);
      });
    }
    setState((s) => ({
      ...s,
      platformLeads: [
        {
          id: uid(),
          name,
          phone,
          interest,
          at: new Date().toISOString().slice(0, 16).replace('T', ' '),
          demo: false,
        },
        ...s.platformLeads,
      ],
    }));
  }

  // Seller community waitlist (Step 7): the seller joins via a platform
  // lead with interest 'Community waitlist'. The community opens in Phase 2.
  function joinCommunity() {
    addPlatformLead(sellerRow?.name ?? 'Seller', sellerRow?.phone ?? '', 'Community waitlist');
  }

  function toggleSeller(sellerId: string) {
    setState((s) => ({
      ...s,
      sellers: s.sellers.map((x) =>
        x.id === sellerId ? { ...x, status: x.status === 'active' ? 'suspended' : 'active' } : x,
      ),
    }));
  }

  // Batch 9 (demo): renew a seller's yearly access by 1 year from the
  // later of now / current expiry, so a renewal never shortens a valid year.
  function renewDemoSeller(sellerId: string) {
    setState((s) => ({
      ...s,
      sellers: s.sellers.map((x) => {
        if (x.id !== sellerId) return x;
        const now = new Date();
        const base = x.expiresAt && new Date(x.expiresAt) > now ? new Date(x.expiresAt) : now;
        const next = addYear(base);
        return { ...x, paidAt: now.toISOString().slice(0, 10), expiresAt: next.toISOString().slice(0, 10) };
      }),
    }));
  }

  // ---- Demo-mode checkout equivalents (real mode uses Supabase tables) ----

  function savePromoCodes(codes: PromoCode[]) {
    setState((s) => ({ ...s, promoCodes: codes }));
  }

  function addPaymentRequest(input: {
    name: string;
    email: string;
    phone: string;
    promoCode: string | null;
    discountPercent: number | null;
    amountPkr: number;
    method: CheckoutMethod;
    receiptName: string;
    referrerSellerId?: string | null;
  }) {
    const request: PaymentRequest = {
      id: uid(),
      name: input.name,
      email: input.email,
      phone: input.phone,
      promoCode: input.promoCode,
      discountPercent: input.discountPercent,
      amountPkr: input.amountPkr,
      method: input.method,
      receiptPath: input.receiptName,
      status: 'pending',
      note: null,
      whatsappNotifiedAt: null,
      referrerSellerId: input.referrerSellerId ?? null,
      at: new Date().toISOString().slice(0, 16).replace('T', ' '),
      demo: false,
    };
    setState((s) => ({ ...s, paymentRequests: [request, ...s.paymentRequests] }));
  }

  function verifyDemoPaymentRequest(id: string) {
    setState((s) => {
      const req = s.paymentRequests.find((r) => r.id === id);
      if (!req) return s;
      // Batch 9 (demo): verifying a payment (re)starts the yearly access —
      // 1 year from the later of now / current expiry.
      const now = new Date();
      const extend = (current?: string | null) => {
        const base = current && new Date(current) > now ? new Date(current) : now;
        return { paidAt: now.toISOString().slice(0, 10), expiresAt: addYear(base).toISOString().slice(0, 10) };
      };
      const exists = s.sellers.some((x) => x.email.trim().toLowerCase() === req.email.trim().toLowerCase());
      return {
        ...s,
        paymentRequests: s.paymentRequests.map((r) => (r.id === id ? { ...r, status: 'verified' as const } : r)),
        sellers: exists
          ? s.sellers.map((x) =>
              x.email.trim().toLowerCase() === req.email.trim().toLowerCase()
                ? { ...x, phone: x.phone ?? req.phone, ...extend(x.expiresAt) }
                : x,
            )
          : [
              {
                id: uid(),
                name: req.name,
                email: req.email,
                phone: req.phone,
                status: 'active' as const,
                clientCountDemo: 0,
                joinedAt: new Date().toISOString().slice(0, 10),
                ...extend(null),
                demo: false,
              },
              ...s.sellers,
            ],
      };
    });
  }

  function markDemoWhatsAppNotified(id: string) {
    setState((s) => ({
      ...s,
      paymentRequests: s.paymentRequests.map((r) =>
        r.id === id ? { ...r, whatsappNotifiedAt: new Date().toISOString().slice(0, 16).replace('T', ' ') } : r,
      ),
    }));
  }

  function rejectDemoPaymentRequest(id: string, note: string) {
    setState((s) => ({
      ...s,
      paymentRequests: s.paymentRequests.map((r) =>
        r.id === id ? { ...r, status: 'rejected' as const, note: note.trim() || null } : r,
      ),
    }));
  }

  function saveAgent(a: Omit<Agent, 'id' | 'demo'>, existingId?: string): string {
    if (existingId) {
      setState((s) => ({ ...s, agents: s.agents.map((x) => (x.id === existingId ? { ...x, ...a } : x)) }));
      return existingId;
    }
    const agent: Agent = { ...a, id: uid(), demo: false };
    setState((s) => ({ ...s, agents: [...s.agents, agent] }));
    return agent.id;
  }

  function saveAgentFull(a: Agent) {
    setState((s) => ({ ...s, agents: s.agents.map((x) => (x.id === a.id ? { ...a, active: a.status === 'active' } : x)) }));
  }

  function deleteAgent(agentId: string) {
    setState((s) => ({ ...s, agents: s.agents.filter((a) => a.id !== agentId) }));
  }

  function setAgentStatus(agentId: string, status: AgentStatus) {
    setState((s) => ({
      ...s,
      agents: s.agents.map((a) => (a.id === agentId ? { ...a, status, active: status === 'active' } : a)),
    }));
  }

  function setPrice(clientId: string, price: number) {
    setState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, monthlyPrice: price } : c)) }));
  }

  // Pay details are part of the brand: they are shown on the seller's
  // payment links. Merge, never replace — the old 3-arg call wiped them.
  function setBrand(name: string, color: string, logoUrl: string, pay?: Partial<Pick<Brand, 'payJazzcash' | 'payEasypaisa' | 'payBankName' | 'payAccountTitle' | 'payAccountNumber'>>, extra?: Partial<Pick<Brand, 'customDomain' | 'domainStatus' | 'whatsappNumber' | 'whatsappStatus' | 'googleCalendarEmail'>>) {
    setState((s) => ({ ...s, brand: { ...s.brand, name, accent: color, logoUrl, ...pay, ...extra } }));
  }

  // Booking from a chat booking or a test call (Step 6): the appointment
  // the agent collected becomes a real booking row. Demo state always;
  // real mode also persists via the public insert (ownership checked
  // server-side) and mirrors into the dashboard-reported state.
  function addBooking(b: Omit<Booking, 'id' | 'demo' | 'at'>) {    const booking: Booking = { ...b, id: uid(), at: new Date().toLocaleString('en-GB'), demo: false };
    setState((s) => ({ ...s, bookings: [...s.bookings, booking] }));
    if (isRealMode) {
      const agent = b.agentId ? effState.agents.find((a) => a.id === b.agentId) : undefined;
      if (agent?.sellerId && b.agentId) {
        insertPublicBooking({
          sellerId: agent.sellerId,
          clientId: b.clientId,
          agentId: b.agentId,
          leadId: b.leadId,
          name: b.name,
          phone: b.phone,
          service: b.service ?? '',
          appointment: b.appointment,
          source: b.source,
        }).then(({ error }) => {
          if (error) console.error('Booking insert failed:', error);
        });
      }
      setSellerState((prev) => (prev ? { ...prev, bookings: [...prev.bookings, booking] } : prev));
    }
    return booking.id;
  }

  function maybeBookFromCollected(
    clientId: string,
    agentId: string | undefined,
    leadId: string,
    name: string,
    phone: string,
    collected: Record<string, string> | undefined,
    source: 'chat_widget' | 'test_call',
  ) {
    if (!agentId) return;
    const booking = buildBookingFromCollected({ leadId, clientId, agentId, name, phone, collected, source });
    if (!booking) return;
    addBooking(booking);
  }

  function setChats(clientId: string, msgs: ChatMessage[]) {
    // Real mode chat counter (DELTA #13): the demo branch below bumps
    // App-level state per user message, but App state is empty in real
    // mode, so chats_count never moved. Count once per chat session —
    // the first visitor message for this client's agent — through the
    // increment_agent_chats RPC (active agents only; a draft/paused
    // agent the seller is previewing is not counted). Best-effort: on
    // failure only log it, never break the chat; on success sync the
    // dashboard state to the database's authoritative count. Nothing
    // is bumped optimistically, so the screen never claims a count
    // the database did not record.
    if (isRealMode) {
      const prevUser = (state.chats[clientId] ?? []).filter((m) => m.role === 'user').length;
      const nextUser = msgs.filter((m) => m.role === 'user').length;
      const agent = effState.agents.find((a) => a.clientId === clientId);
      if (agent && prevUser === 0 && nextUser > 0 && !countedChatAgentsRef.current.has(agent.id)) {
        countedChatAgentsRef.current.add(agent.id);
        const agentId = agent.id;
        incrementAgentChats(agentId).then(({ error, newCount }) => {
          if (error) {
            console.error('Chat count update failed:', error);
            return;
          }
          if (typeof newCount === 'number') {
            setSellerState((prev) =>
              prev
                ? {
                    ...prev,
                    agents: prev.agents.map((a) =>
                      a.id === agentId ? { ...a, chatsCount: newCount } : a,
                    ),
                  }
                : prev,
            );
          }
        });
      }
    }
    setState((s) => {
      const prev = s.chats[clientId] ?? [];
      const prevUser = prev.filter((m) => m.role === 'user').length;
      const nextUser = msgs.filter((m) => m.role === 'user').length;
      const diff = Math.max(0, nextUser - prevUser);
      return {
        ...s,
        chats: { ...s.chats, [clientId]: msgs },
        agents: diff
          ? s.agents.map((a) => (a.clientId === clientId ? { ...a, chatsCount: a.chatsCount + diff } : a))
          : s.agents,
      };
    });
  }

  function toggleAgent(agentId: string) {
    setState((s) => ({
      ...s,
      agents: s.agents.map((a) =>
        a.id === agentId
          ? { ...a, status: a.status === 'active' ? 'paused' : 'active', active: a.status !== 'active' }
          : a,
      ),
    }));
  }

  // Real-mode portal: toggle persists to the database when RLS allows it
  // (a seller viewing the portal can; a client cannot — show an honest note).
  async function portalToggleAgent(agentId: string) {
    if (!isRealMode) {
      toggleAgent(agentId);
      return;
    }
    // Toggle the CLICKED agent (not the bundle's first agent), in
    // whichever bundle is open — the client's own portal or the
    // seller/admin preview.
    const inPortal = portalBundle?.agents.some((a) => a.id === agentId);
    const bundle = inPortal ? portalBundle : previewBundle;
    const agent = bundle?.agents.find((a) => a.id === agentId);
    if (!bundle || !agent) {
      setToggleError('That agent could not be found in this portal. Reload the page and try again.');
      return;
    }
    const nextActive = !agent.active;
    const { error } = await setAgentActive(agentId, nextActive);
    if (error) {
      setToggleError('Your seller manages the agent status. Please message them in Support below to change it.');
      return;
    }
    setToggleError('');
    const agents = bundle.agents.map((a) =>
      a.id === agentId ? { ...a, active: nextActive, status: nextActive ? ('active' as const) : ('paused' as const) } : a,
    );
    const updated = { ...bundle, agents, agent: agents.find((a) => a.id === bundle.agent?.id) ?? agents[0] };
    if (inPortal) setPortalBundle(updated);
    else setPreviewBundle(updated);
  }

  async function portalSupportSend(clientId: string, text: string): Promise<boolean> {
    if (!isRealMode || !portalBundle) {
      supportSend(clientId, text);
      return true;
    }
    const { error } = await sendClientSupport(portalBundle.clientRow, text);
    if (error) return false;
    const msg: SupportMessage = {
      id: uid(),
      clientId,
      from: 'client',
      text,
      at: new Date().toISOString().slice(0, 16).replace('T', ' '),
    };
    setPortalBundle({ ...portalBundle, support: [...portalBundle.support, msg] });
    return true;
  }

  function callDone(clientId: string, agentId: string, result: CallDoneResult) {
    const collectedData = result.collected;
    const name = collectedData.name || 'Test Call Visitor';
    const phone = collectedData.phone || '—';
    const summary = Object.entries(collectedData).map(([k, v]) => `${k}: ${v}`).join(' · ');
    const callRecord = {
      id: uid(),
      clientId,
      caller: `${phone} (Test call)`,
      summary: `Test call simulation: booking details collected — ${summary}`,
      durationSec: result.durationSec,
      at: new Date().toLocaleString('en-GB'),
      demo: false,
      transcript: result.transcript,
    };
    const leadRecord = {
      id: uid(),
      clientId,
      agentId,
      name,
      phone,
      note: `Lead from test call: ${summary}`,
      collectedData,
      at: new Date().toLocaleString('en-GB'),
      demo: false,
    };
    setState((s) => ({
      ...s,
      agents: s.agents.map((a) => (a.id === agentId ? { ...a, callsCount: a.callsCount + 1 } : a)),
      calls: [...s.calls, callRecord],
      leads: [...s.leads, leadRecord],
    }));
    maybeBookFromCollected(clientId, agentId, leadRecord.id, name, phone, collectedData, 'test_call');
    // Batch 3 fix: in real mode the dashboard reads sellerState (the
    // Supabase snapshot reported up by Dashboard), NOT App-level state.
    // The old code only bumped App-level state, so the on-screen count
    // could never move in real mode even when the database write worked.
    // Bump the real-mode state too, immediately, so the count moves on
    // screen the moment a test call ends.
    if (isRealMode) {
      setSellerState((prev) =>
        prev
          ? {
              ...prev,
              agents: prev.agents.map((a) =>
                a.id === agentId ? { ...a, callsCount: a.callsCount + 1 } : a,
              ),
              calls: [...prev.calls, callRecord],
              leads: [...prev.leads, leadRecord],
            }
          : prev,
      );
      setCallSyncError('');
      const agent = effState.agents.find((a) => a.id === agentId);
      // CALL-COUNT FIX (2026-12-07, live test): the increment must NEVER be
      // gated on agent.sellerId. Batch 3 put the whole block behind
      // `if (agent?.sellerId)`, but agentFromRow never set sellerId, so the
      // RPC was never called — count stayed 0 on screen AND after reload,
      // with no error anywhere. The RPC checks ownership server-side, so
      // call it unconditionally. (agentFromRow now sets sellerId too.)
      incrementAgentCalls(agentId, agent?.callsCount ?? 0).then(({ error, newCount }) => {
        if (error) {
          // Say so plainly instead of failing silently (the old code only
          // console.errored). The dashboard shows the database value on
          // reload, so a failed save means the count really is 0.
          console.error('Call count update failed:', error);
          setCallSyncError(
            `Call count could not be saved to the database (${error}). Reload the dashboard — if the count is still 0, the call was not saved.`,
          );
          return;
        }
        // Sync the on-screen count to the database's authoritative value.
        if (typeof newCount === 'number') {
          setSellerState((prev) =>
            prev
              ? {
                  ...prev,
                  agents: prev.agents.map((a) =>
                    a.id === agentId ? { ...a, callsCount: newCount } : a,
                  ),
                }
              : prev,
          );
        }
      });
      // Persist the call itself (transcript + real duration) so the
      // Conversations tab shows it after reload. Before this, real-mode
      // calls were never written to the calls table at all.
      createCallRow(callRecord, agentId).catch((e) => {
        console.error('Call record save failed:', e);
      });
      if (agent?.sellerId) {
        insertPublicLead({
          sellerId: agent.sellerId,
          clientId,
          agentId,
          name,
          phone,
          note: `Lead from test call: ${summary}`,
          source: 'test_call',
          collectedData,
        }).then(({ error }) => {
          if (error) console.error('Lead insert failed:', error);
        });
      }
    }
  }

  function addProspect(p: Omit<Prospect, 'id' | 'demo' | 'createdAt' | 'testAgentId'>) {
    setState((s) => ({
      ...s,
      prospects: [...s.prospects, { ...p, id: uid(), testAgentId: '', demo: false, createdAt: new Date().toISOString().slice(0, 10) }],
    }));
  }

  function updateProspect(id: string, patch: Partial<Prospect>) {
    setState((s) => ({ ...s, prospects: s.prospects.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
  }

  function createProspectDemo(prospectId: string) {
    setState((s) => {
      const prospect = s.prospects.find((x) => x.id === prospectId);
      if (!prospect || prospect.testAgentId) return s;
      const typeMap: Record<string, BusinessType> = {
        'Healthcare & Medical': 'clinic',
        'Food & Beverage': 'restaurant',
        'Fitness & Wellness': 'gym',
      };
      const existing = s.clients.find((c) => c.businessName.toLowerCase() === prospect.businessName.toLowerCase());
      const client: Client = existing ?? {
        id: uid(),
        businessName: prospect.businessName,
        type: typeMap[prospect.industry] ?? 'other',
        phone: '—',
        city: '—',
        monthlyPrice: 0,
        // Keep the prospect's email on the client row: portal access is
        // sent to it, and the client claim matches on it.
        contactEmail: prospect.email,
        demo: false,
        createdAt: new Date().toISOString().slice(0, 10),
      };
      const t = industryTemplate(prospect.industry);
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
        id: uid(),
        demo: false,
      };
      return {
        ...s,
        clients: existing ? s.clients : [...s.clients, client],
        agents: [...s.agents, agent],
        prospects: s.prospects.map((x) => (x.id === prospectId ? { ...x, testAgentId: agent.id, status: 'Demo Sent' as const } : x)),
      };
    });
  }

  function addSource(src: Omit<KnowledgeSource, 'id' | 'demo'>) {
    setState((s) => ({ ...s, knowledgeSources: [...s.knowledgeSources, { ...src, id: uid(), demo: false }] }));
  }

  function toggleSource(id: string) {
    setState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x)) }));
  }

  function deleteSource(id: string) {
    setState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.filter((x) => x.id !== id) }));
  }

  function addPayment(pay: Omit<PaymentRecord, 'id' | 'demo' | 'at'>) {
    setState((s) => ({
      ...s,
      payments: [...s.payments, { ...pay, id: uid(), demo: false, at: new Date().toISOString().slice(0, 10) }],
    }));
  }

  // ---- Payment links (Batch 5: the reference system's direct pay link) ----
  // Seller creates a link for one client → client opens #/pay/<token>, pays
  // by JazzCash / Easypaisa / bank, taps "I Have Paid" → the link shows as
  // paid in the seller's Payments tab → seller verifies it. In real mode
  // Dashboard overrides these with Supabase-backed versions.
  function createPaymentLink(input: { clientId: string; label: string; amountPkr: number; currency: string; method: PaymentLink['method'] }): PaymentLink {
    const link: PaymentLink = {
      ...input,
      currency: 'USD',
      id: uid(),
      // Unguessable public token — the token IS the link's only protection,
      // like a test link. No secret is ever in the URL.
      token: `${uid()}-${uid()}`,
      sellerId: sellerRow?.id ?? '',
      status: 'active',
      createdAt: new Date().toISOString().slice(0, 10),
      demo: false,
    };
    setState((s) => ({ ...s, paymentLinks: [link, ...s.paymentLinks] }));
    return link;
  }

  function cancelPaymentLink(id: string) {
    setState((s) => ({ ...s, paymentLinks: s.paymentLinks.map((l) => (l.id === id ? { ...l, status: 'cancelled' } : l)) }));
  }

  // A pending manual record is marked paid after the seller checks the
  // bank / JazzCash reference.
  function verifyPayment(id: string) {
    setState((s) => ({ ...s, payments: s.payments.map((p) => (p.id === id ? { ...p, status: 'Paid' } : p)) }));
  }

  // The seller verifies a payment that arrived through a link: it becomes
  // a normal Paid payment record; the link stays 'paid' as its receipt.
  function verifyPaymentLink(link: PaymentLink) {
    // Batch 9: linkId ties the record to this link — the Payments tab
    // hides Verify once a record with this linkId exists, so a link can
    // never be verified (and counted) twice.
    addPayment({ clientId: link.clientId, label: `${link.label} (payment link)`, amount: link.amountPkr, method: link.method, status: 'Paid', linkId: link.id });
  }

  // Public pay page: the client tapped "I Have Paid". In demo mode this
  // adds a Pending record for the seller to verify; in real mode the RPC
  // confirms the link in Supabase and the seller verifies it in Payments.
  async function confirmPaymentLinkPaid(token: string, reference: string): Promise<boolean> {
    if (isRealMode) {
      // Await the RPC: the pay page may only claim success when the
      // database actually recorded the confirmation.
      const { error } = await confirmPaymentLinkDb(token, reference);
      if (error) {
        console.error('Payment link confirm failed:', error);
        return false;
      }
      return true;
    }
    const link = effState.paymentLinks.find((l) => l.token === token);
    if (!link) return false;
    if (link.status === 'paid') return true;
    setState((s) => ({
      ...s,
      paymentLinks: s.paymentLinks.map((l) =>
        l.token === token ? { ...l, status: 'paid', reference: reference || undefined, paidAt: new Date().toISOString().slice(0, 10) } : l,
      ),
    }));
    addPayment({ clientId: link.clientId, label: `${link.label} (payment link)`, amount: link.amountPkr, method: link.method, status: 'Pending' });
    return true;
  }

  function findClientAgent(clientId: string) {
    const client = effState.clients.find((c) => c.id === clientId);
    const agent = effState.agents.find((a) => a.clientId === clientId);
    return { client, agent };
  }

  // ---- Real-mode gate screens ----

  // ONE sign-in form for everyone (seller, owner, client). After auth,
  // role resolution routes each account to its own dashboard.
  function renderAuthForm() {
    if (loginMode === 'signup') {
      return (
        <AuthForm
          title="Create account"
          subtitle="Create your account with the same email you used at checkout. Once your payment is verified, sign in with this email and your dashboard opens automatically."
          submitLabel="Create account"
          busy={authBusy}
          error={authError}
          notice={authNotice}
          email={email}
          password={password}
          onEmail={setEmail}
          onPassword={setPassword}
          onSubmit={handleSignUp}
        >
          <button className="btn ghost" type="button" onClick={() => { setLoginMode('signin'); setAuthError(''); }}>Already have an account? Sign in</button>
          <button className="btn ghost" type="button" onClick={goHome}>← Back to home</button>
        </AuthForm>
      );
    }
    return (
      <AuthForm
        title="Sign in"
        subtitle="Sign in with your account. We will take you to the right dashboard."
        submitLabel="Sign in"
        busy={authBusy}
        error={authError}
        notice={authNotice}
        email={email}
        password={password}
        onEmail={setEmail}
        onPassword={setPassword}
        onSubmit={handleSignIn}
      >
        <button className="btn ghost" type="button" onClick={() => { setLoginMode('signup'); setAuthError(''); setAuthNotice(''); }}>New here? Create an account</button>
        <button className="btn ghost" type="button" onClick={goHome}>← Back to home</button>
      </AuthForm>
    );
  }

  function renderAccountGate() {
    if (session === undefined) return <LoadingCard text="Loading…" />;
    if (session) {
      if (role === 'unknown') return <LoadingCard text="Checking your account…" />;
      if (role === 'admin') {
        return (
          <div className="card wide">
            <h2>Signed in as platform owner</h2>
            <p className="muted">You are signed in with the platform owner account.</p>
            <div className="cta-row">
              <button className="btn primary" onClick={goOwner}>Open owner dashboard</button>
              <button className="btn" onClick={handleSignOut}>Sign out</button>
              <button className="btn ghost" onClick={goHome}>Back to home</button>
            </div>
          </div>
        );
      }
      if (role === 'seller') {
        return (
          <div className="card wide">
            <h2>Welcome back</h2>
            <p className="muted">Opening your seller dashboard…</p>
            <div className="cta-row">
              <button className="btn primary" onClick={() => setScreen({ kind: 'dashboard' })}>Open dashboard</button>
              <button className="btn" onClick={handleSignOut}>Sign out</button>
            </div>
          </div>
        );
      }
      if (role === 'client') {
        return (
          <div className="card wide">
            <h2>Welcome back</h2>
            <p className="muted">Opening your client portal…</p>
            <div className="cta-row">
              <button className="btn primary" onClick={goPortal}>Open client portal</button>
              <button className="btn" onClick={handleSignOut}>Sign out</button>
            </div>
          </div>
        );
      }
      if (role === 'suspended') {
        return (
          <div className="card wide">
            <h2>Account suspended</h2>
            <p>Your account is suspended. Contact AW Tech Solutions.</p>
            <div className="cta-row">
              <button className="btn" onClick={handleSignOut}>Sign out</button>
              <button className="btn ghost" onClick={goHome}>Back to home</button>
            </div>
          </div>
        );
      }
      // Batch 9: yearly access ended. Blocked with a clear message and a
      // way back in — renew at checkout, the owner verifies, access resumes.
      if (role === 'expired') {
        return (
          <div className="card wide">
            <h2>Your yearly access has ended</h2>
            <p className="muted">
              {expiryLabel(sellerRow?.expires_at ?? null)}. Your dashboard, test links and client portals are paused until you renew.
              Renew at checkout with the same email — once the owner verifies your payment, your access runs for another year.
            </p>
            <div className="cta-row">
              <button className="btn primary" onClick={goCheckout}>Renew — go to checkout</button>
              <button className="btn" onClick={handleSignOut}>Sign out</button>
              <button className="btn ghost" onClick={goHome}>Back to home</button>
            </div>
          </div>
        );
      }
      return (
        <div className="card wide">
          <h2>Account pending approval</h2>
          <p className="muted">
            Your account is created, but it is not approved as a seller or client yet.
            If you have already paid at checkout, we verify your payment and activate your
            account — then sign in again with the same email and your dashboard will open.
            New sellers can get started below.
          </p>
          <div className="cta-row">
            <button className="btn primary" onClick={goCheckout}>Get Started</button>
            <button className="btn" onClick={handleSignOut}>Sign out</button>
            <button className="btn ghost" onClick={goHome}>Back to home</button>
          </div>
        </div>
      );
    }
    return renderAuthForm();
  }

  function renderOwnerGate() {
    if (session === undefined) return <LoadingCard text="Loading…" />;
    if (!session) return renderAuthForm();
    if (role === 'unknown') return <LoadingCard text="Checking your account…" />;
    if (role !== 'admin') {
      return (
        <div className="card wide">
          <h2>Owner access</h2>
          <p className="muted">This account does not have owner access.</p>
          <div className="cta-row">
            {(role === 'seller' || role === 'client') && (
              <button className="btn primary" onClick={goDashboardByRole}>Go to my dashboard</button>
            )}
            <button className="btn" onClick={handleSignOut}>Sign out / switch account</button>
            <button className="btn ghost" onClick={goHome}>Back to home</button>
          </div>
        </div>
      );
    }
    return (
      <OwnerDashboard
        state={state}
        realMode
        onSaveSettings={saveSettings}
        onToggleSeller={toggleSeller}
        onSavePromoCodes={savePromoCodes}
        onVerifyPaymentRequest={verifyDemoPaymentRequest}
        onRejectPaymentRequest={rejectDemoPaymentRequest}
        onMarkWhatsAppNotified={markDemoWhatsAppNotified}
        onRenewSeller={renewDemoSeller}
        onBack={goHome}
        onSignOut={handleSignOut}
      />
    );
  }

  function renderPortalGate() {
    if (session === undefined) return <LoadingCard text="Loading…" />;
    if (!session) return renderAuthForm();
    // Seller/admin preview: show the named client's portal read-only.
    // (Before Batch 4 this fell through to "Ask your provider for access"
    // for every seller — the portal was unreachable in real mode.)
    if (role === 'seller' || role === 'admin') {
      if (previewGate === 'unknown') return <LoadingCard text="Loading client portal…" />;
      if (previewGate === 'none' || !previewBundle) {
        return (
          <div className="card wide">
            <h2>Client portal not found</h2>
            <p className="muted">No client with this link exists under your account.</p>
            <div className="cta-row">
              <button className="btn primary" onClick={goDashboardByRole}>Go to my dashboard</button>
              <button className="btn" onClick={handleSignOut}>Sign out</button>
            </div>
          </div>
        );
      }
      // Batch 9: this client's seller is suspended or expired — the preview
      // shows the same paused card the client sees, not the portal data.
      if (previewBundle.sellerPaused) {
        return (
          <div className="card wide">
            <h2>This portal is paused</h2>
            <p className="muted">This seller's account is paused, so the client portal is temporarily unavailable. Renew or reactivate the seller in the owner dashboard to restore it.</p>
            <div className="cta-row">
              <button className="btn primary" onClick={goDashboardByRole}>Go to my dashboard</button>
              <button className="btn" onClick={handleSignOut}>Sign out</button>
            </div>
          </div>
        );
      }
      const portalState: AppState = {
        ...emptyState(),
        clients: [previewBundle.client],
        agents: previewBundle.agents,
        leads: previewBundle.leads,
        support: previewBundle.support,
        paymentLinks: portalLinks[previewBundle.client.id] ?? [],
      };
      return (
        <ClientPortal
          client={previewBundle.client}
          agent={previewBundle.agent}
          agents={previewBundle.agents}
          calls={previewBundle.calls}
          subscription={previewBundle.subscription}
          preview
          state={portalState}
          accent={accent}
          onBack={() => setScreen({ kind: 'dashboard' })}
          onToggleAgent={portalToggleAgent}
          onSupportSend={portalSupportSend}
          toggleError={toggleError}
          backLabel="← Seller dashboard"
          onSignOut={handleSignOut}
        />
      );
    }
    if (portalGate === 'unknown') return <LoadingCard text="Loading your portal…" />;
    if (portalGate === 'none' || !portalBundle) {
      return (
        <div className="card wide">
          <h2>Ask your provider for access</h2>
          <p className="muted">
            This account is not linked to a business portal yet. Please ask your provider — the agency
            that set up your AI agent — to send you portal access. They send it to the contact email
            they have for your business; create your account with that same email, then sign in here.
          </p>
          <div className="cta-row">
            <button className="btn" onClick={handleSignOut}>Sign out</button>
            <button className="btn ghost" onClick={goHome}>Back to home</button>
          </div>
        </div>
      );
    }
    // Batch 9: the seller behind this portal is suspended or expired — the
    // portal is paused instead of showing the client's data.
    if (portalBundle.sellerPaused) {
      return (
        <div className="card wide">
          <h2>This portal is paused</h2>
          <p className="muted">Your provider's account is paused, so this portal is temporarily unavailable. Please contact your provider — they can renew or reactivate their account to restore access.</p>
          <div className="cta-row">
            <button className="btn" onClick={handleSignOut}>Sign out</button>
            <button className="btn ghost" onClick={goHome}>Back to home</button>
          </div>
        </div>
      );
    }
    const portalState: AppState = {
      ...emptyState(),
      clients: [portalBundle.client],
      agents: portalBundle.agents,
      leads: portalBundle.leads,
      support: portalBundle.support,
      paymentLinks: portalLinks[portalBundle.client.id] ?? [],
    };
    return (
      <ClientPortal
        client={portalBundle.client}
        agent={portalBundle.agent}
        agents={portalBundle.agents}
        calls={portalBundle.calls}
        subscription={portalBundle.subscription}
        state={portalState}
        accent={accent}
        onBack={goHome}
        onToggleAgent={portalToggleAgent}
        onSupportSend={portalSupportSend}
        toggleError={toggleError}
        backLabel="← Home"
        onSignOut={handleSignOut}
      />
    );
  }

  // ---- Screen rendering ----

  // Batch 9 (no-404 rule): unknown hash routes land here — a proper in-app
  // page with working buttons, never a bare browser 404.
  if (screen.kind === 'notfound') {
    return (
      <div className="card wide">
        <h2>Page not found</h2>
        <p className="muted">This link does not exist in {PLATFORM_NAME}. It may have been typed wrong, or the page was removed.</p>
        <div className="cta-row">
          <button className="btn primary" onClick={goHome}>Back to home</button>
          {session && <button className="btn" onClick={goDashboardByRole}>Go to my dashboard</button>}
        </div>
      </div>
    );
  }

  if (screen.kind === 'join') {
    return <ClientSignup sellerId={screen.sellerId} />;
  }

  if (screen.kind === 'pay') {
    return (
      <PayPage
        token={screen.token}
        state={effState}
        onConfirmPaid={confirmPaymentLinkPaid}
        onHome={goHome}
      />
    );
  }

  if (screen.kind === 'embed') {
    const agent = state.agents.find((a) => a.id === screen.agentId);
    const client = agent ? state.clients.find((c) => c.id === agent.clientId) : undefined;
    return (
      <EmbedPage
        agentId={screen.agentId}
        demoAgent={agent}
        demoClient={client}
        demoSources={state.knowledgeSources}
        accent={accent}
        onDemoLead={(clientId, agentId, name, phone, note, collectedData) =>
          addLead(clientId, agentId, name, phone, note, collectedData)}
      />
    );
  }

  if (screen.kind === 'test') {
    const agent = state.agents.find((a) => a.id === screen.agentId);
    const client = agent ? state.clients.find((c) => c.id === agent.clientId) : undefined;
    return (
      <TestLinkPage
        agentId={screen.agentId}
        agent={agent}
        client={client}
        sources={state.knowledgeSources}
        accent={accent}
        onCallDone={(data) => agent && client && callDone(client.id, agent.id, data)}
        onHome={goHome}
      />
    );
  }

  if (screen.kind === 'landing') {
    return (
      <Landing
        accent={accent}
        brandName={state.brand.name}
        settings={state.settings}
        onSellerLogin={() => goLogin('signin')}
        onPlatformLead={addPlatformLead}
        onGetStarted={goCheckout}
        onPricing={goPricing}
        signedIn={isRealMode ? Boolean(session) : false}
        onDashboard={goDashboardByRole}
      />
    );
  }

  if (screen.kind === 'pricing') {
    return (
      <Pricing
        settings={state.settings}
        onSignIn={() => goLogin('signin')}
        onGetStarted={goCheckout}
        onHome={goHome}
        signedIn={isRealMode ? Boolean(session) : false}
        onDashboard={goDashboardByRole}
      />
    );
  }

  if (screen.kind === 'checkout') {
    return (
      <Checkout
        settings={state.settings}
        promoCodes={state.promoCodes}
        onSellerSignUp={(checkoutEmail) => goLogin('signup', checkoutEmail)}
        onHome={goHome}
        onDemoSubmit={addPaymentRequest}
      />
    );
  }

  if (screen.kind === 'owner') {
    if (isRealMode) return renderOwnerGate();
    return (
      <OwnerDashboard
        state={state}
        onSaveSettings={saveSettings}
        onToggleSeller={toggleSeller}
        onSavePromoCodes={savePromoCodes}
        onVerifyPaymentRequest={verifyDemoPaymentRequest}
        onRejectPaymentRequest={rejectDemoPaymentRequest}
        onMarkWhatsAppNotified={markDemoWhatsAppNotified}
        onRenewSeller={renewDemoSeller}
        onBack={goHome}
      />
    );
  }

  if (screen.kind === 'login') {
    if (isRealMode) return renderAccountGate();
    return (
      <div className="login-wrap">
        <form
          className="card login"
          onSubmit={(e) => {
            e.preventDefault();
            setScreen({ kind: 'dashboard' });
          }}
        >
          <img src="/logo.svg" alt="AW Tech logo" className="logo big" />
          <h1>{PLATFORM_NAME}</h1>
          <p className="muted" style={{ textAlign: 'center', margin: 0 }}>Seller Login</p>
          <p className="muted">This is a demo login — no real account is created, and your data stays in this browser. Real sign-in with Supabase Auth arrives in Phase 2.</p>
          <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required /></label>
          <label>Password<input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="Any password works in the demo" /></label>
          <button className="btn primary" type="submit">Open dashboard</button>
          <button className="btn ghost" type="button" onClick={() => setScreen({ kind: 'landing' })}>← Back to landing page</button>
        </form>
      </div>
    );
  }

  if (screen.kind === 'portal') {
    if (isRealMode) return renderPortalGate();
    const { client, agent } = findClientAgent(screen.clientId);
    if (!client) {
      return (
        <div className="card wide">
          <p>Client portal not found. In demo mode the portal lives in the seller's browser — please open the link in that same browser.</p>
          <button className="btn" onClick={goHome}>Go to home</button>
        </div>
      );
    }
    return (
      <ClientPortal
        client={client}
        agent={agent}
        agents={state.agents.filter((a) => a.clientId === client.id)}
        state={state}
        accent={accent}
        onBack={() => setScreen({ kind: 'dashboard' })}
        onToggleAgent={toggleAgent}
        onSupportSend={async (clientId, text) => {
          supportSend(clientId, text);
          return true;
        }}
        onSignOut={goHome}
      />
    );
  }

  // Seller-only screens: dashboard, widget demo, test call.
  if (isRealMode) {
    if (session === undefined) return <LoadingCard text="Loading…" />;
    if (!session || role !== 'seller') return renderAccountGate();
  }

  if (screen.kind === 'widget' || screen.kind === 'call') {
    const { client, agent } = findClientAgent(screen.clientId);
    if (!client || !agent) {
      return (
        <div className="card wide">
          <p>No agent has been created for this client yet. Create one under AI Agents first.</p>
          <button className="btn" onClick={() => setScreen({ kind: 'dashboard' })}>Back to dashboard</button>
        </div>
      );
    }
    if (screen.kind === 'widget') {
      return (
        <WidgetDemo
          client={client}
          agent={agent}
          sources={effState.knowledgeSources}
          accent={accent}
          messages={state.chats[client.id] ?? []}
          onMessages={(msgs) => setChats(client.id, msgs)}
          onLead={(name, phone, note, collectedData) => addLead(client.id, agent.id, name, phone, note, collectedData)}
          onBack={() => setScreen({ kind: 'dashboard' })}
        />
      );
    }
    return (
      <TestCall
        client={client}
        agent={agent}
        sources={effState.knowledgeSources}
        accent={accent}
        onClose={() => setScreen({ kind: 'dashboard' })}
        onCallDone={(data) => callDone(client.id, agent.id, data)}
      />
    );
  }

  return (
    <Dashboard
      state={state}
      dataMode={dataMode}
      sellerName={sellerRow?.name ?? ''}
      sellerEmail={sellerRow?.email ?? ''}
      onAddClient={addClient}
      onUpdateClient={updateClient}
      onDeleteClient={deleteClient}
      onAddBooking={addBooking}
      onUpdateBookingStatus={updateBookingStatus}
      onAddWebhook={addWebhook}
      onUpdateWebhook={updateWebhook}
      onDeleteWebhook={deleteWebhook}
      onSaveAgent={saveAgent}
      onSaveAgentFull={saveAgentFull}
      onSetAgentStatus={setAgentStatus}
      onDeleteAgent={deleteAgent}
      onSetPrice={setPrice}
      onSetBrand={setBrand}
      onSupportReply={supportReply}
      onAddProspect={addProspect}
      onUpdateProspect={updateProspect}
      onCreateProspectDemo={createProspectDemo}
      onAddSource={addSource}
      onToggleSource={toggleSource}
      onDeleteSource={deleteSource}
      onAddPayment={addPayment}
      onCreatePaymentLink={createPaymentLink}
      onCancelPaymentLink={cancelPaymentLink}
      onVerifyPayment={verifyPayment}
      onVerifyPaymentLink={verifyPaymentLink}
      onAddPhoneSetup={addPhoneSetup}
      onDeletePhoneSetup={deletePhoneSetup}
      onOpenWidget={(clientId) => setScreen({ kind: 'widget', clientId })}
      onOpenCall={(clientId) => setScreen({ kind: 'call', clientId })}
      onOpenPortal={(clientId) => setScreen({ kind: 'portal', clientId })}
      onOpenLanding={() => setScreen({ kind: 'landing' })}
      onRealState={setSellerState}
      callSyncError={callSyncError || undefined}
      onJoinCommunity={joinCommunity}
      onLogout={isRealMode ? handleSignOut : () => setScreen({ kind: 'landing' })}
    />
  );
}
