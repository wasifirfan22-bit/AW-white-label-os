import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import Landing from './views/Landing';
import Dashboard, { findReusableClient, newAgentFields } from './views/Dashboard';
import WidgetDemo from './views/WidgetDemo';
import TestCall from './views/TestCall';
import TestLinkPage from './views/TestLinkPage';
import ClientPortal from './views/ClientPortal';
import ClientSignup from './views/ClientSignup';
import SellerLanding from './views/SellerLanding';
import DemoDashboard from './views/DemoDashboard';
import { decodeDemoPaySnapshot, decodeDemoTestSnapshot } from './lib/demoLinks';
import PayPage from './views/PayPage';
import OwnerDashboard from './views/OwnerDashboard';
import { addYear, expiryLabel, isSellerExpired } from './lib/expiry';
import Pricing from './views/Pricing';
import Marketing from './views/Marketing';
import type { MarketingSlug } from './lib/marketing';
import Checkout from './views/Checkout';
import { emptyState, loadState, saveState, uid } from './lib/store';
import { clearCachedSellerId, createCallRow, createPaymentLink as createPaymentLinkDb, listClientPaymentLinks, newUuid, updatePaymentLink as updatePaymentLinkDb } from './lib/data';
import ChatWidget from './components/ChatWidget';
import { listClientChats, mergeChatMessages, newChatSessionId, persistChatSession, shouldPersistChat } from './lib/chatPersist';
import { fireWebhookEvent } from './lib/webhooks';
import { linkUsdAmount } from './lib/paymentGuard';
import { clearLastRoute, loadLastRoute, makeOverlayHistoryState, parseOverlayHistoryState, saveLastRoute } from './lib/navState';
import { authEmailCooldownLeft, friendlyAuthMessage } from './lib/authGuard';
import { shouldIgnoreResurrectedSession, signOutServerFailureNotice } from './lib/signOutGuard';
import { confirmPaymentLink as confirmPaymentLinkDb } from './lib/realData';
import { dataMode, isRealMode, type ClientRow, type SellerRow } from './lib/supabase';
import {
  clearSellerScopedLocalStorage,
  getSession,
  isPlatformAdmin,
  onAuthChange,
  parseAuthCallbackHash,
  requestPasswordReset,
  resendConfirmation,
  resolveClient,
  resolveSeller,
  signIn,
  signOut,
  signUp,
  updatePassword,
  validateNewPassword,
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
  loadPublicAgentResult,
  loadSellerClientPortal,
  sendClientSupport,
  setAgentActive,
  type PortalBundle,
} from './lib/realData';
import { PLATFORM_NAME } from './lib/config';
import SellerBrandMark, { useSellerBrand } from './components/SellerBrandMark';
import { brandFromLocalBrand, type SellerBrandLookup } from './lib/sellerBrand';
import { buildBookingFromCollected, parseAppointmentDateTime } from './lib/bookings';
import { industryTemplate, prospectDemoKnowledge, suggestGoal } from './lib/industries';
import type { Agent, AgentStatus, AppState, Booking, Brand, BusinessType, CallDoneResult, ChatMessage, CheckoutMethod, Client, KnowledgeSource, Lead, PaymentLink, PaymentRecord, PaymentRequest, PhoneSetup, PlatformSettings, PromoCode, Prospect, SupportMessage, Webhook } from './lib/types';

type Screen =
  | { kind: 'landing' }
  | { kind: 'pricing' }
  | { kind: 'marketing'; slug: MarketingSlug }
  | { kind: 'checkout' }
  | { kind: 'owner' }
  | { kind: 'login' }
  | { kind: 'dashboard' }
  | { kind: 'demo' }
  | { kind: 'widget'; clientId: string; agentId?: string }
  | { kind: 'call'; clientId: string; agentId?: string; dialledNumber?: string }
  | { kind: 'portal'; clientId: string }
  | { kind: 'join'; sellerId: string }
  | { kind: 'sellerLanding'; sellerId: string }
  | { kind: 'pay'; token: string }
  | { kind: 'demoPay'; snapshot: string }
  | { kind: 'demoTest'; snapshot: string }
  | { kind: 'test'; agentId: string }
  | { kind: 'embed'; agentId: string }
  | { kind: 'notfound' };

// ---- Hash routing (pure) ----
// Every hash route the app handles:
//   '' / '#'              landing (null here; caller decides)
//   #/pricing             pricing        #/checkout[?ref=<sellerId>]
//   #/login               sign-in        #/dashboard  seller dashboard
//   #/demo                public demo dashboard (sample data, no signup)
//   #/owner               owner (unlisted, role-gated)
//   #/join/<sellerId>     client self-signup
//   #/s/<sellerId>        per-seller white-label landing page
//   #/pay/<token>         public payment-link page
//   #/demo-pay/<snap>     sample pay link (demo snapshot, no real payment)
//   #/demo-test/<snap>    sample agent test link (demo snapshot)
//   #/test/<agentId>      public test link
//   #/embed/<agentId>     public chat embed
//   #/portal/<clientId>   client portal / seller preview
// Dashboard tabs and the widget/call screens are in-app state, not
// hash routes (a widget refresh needs the dashboard's loaded data).
// Auth callback hashes (#access_token… / #error=…) are recognised by
// parseAuthCallbackHash BEFORE this runs and never reach here as routes.
// Malformed input must land on the in-app not-found page, never crash
// (bad %-encoding used to throw URIError out of decodeURIComponent and
// blank the app) and never silently open the wrong screen: extra path
// segments, empty/whitespace ids and ids decoding to contain / ? # are
// not-found. A query string on any route (shared links pick up
// ?utm=… etc.) is ignored for routing; checkout keeps its ?ref=.
export function parseHashRoute(rawHash: string): Screen | null {
  if (!rawHash || rawHash === '#') return null;
  if (!rawHash.startsWith('#/')) return { kind: 'notfound' };
  const queryAt = rawHash.indexOf('?');
  const rawPath = queryAt === -1 ? rawHash : rawHash.slice(0, queryAt);
  // Collapse repeated slashes and drop trailing ones: '#//pay//<token>/'
  // is the same link as '#/pay/<token>'.
  const path = rawPath.replace(/\/{2,}/g, '/').replace(/\/+$/, '') || '#';
  if (path === '#') return null;
  const lower = path.toLowerCase();
  // Owner access is only via this unlisted route — it is not linked anywhere in the UI.
  if (lower === '#/owner') return { kind: 'owner' };
  if (lower === '#/pricing') return { kind: 'pricing' };
  if (lower === '#/login') return { kind: 'login' };
  if (lower === '#/dashboard') return { kind: 'dashboard' };
  if (lower === '#/demo') return { kind: 'demo' };
  if (lower === '#/checkout' || lower === '#/get-started' || lower === '#/signup') return { kind: 'checkout' };
  const marketingSlug = lower.replace('#/', '');
  // Inline list keeps parseHashRoute pure/self-contained for tests;
  // keep in sync with MARKETING_SLUGS in lib/marketing.ts.
  if (['white-label','platform-overview','ai-call-agents','website-chatbots','ai-powered-landing-page','client-portal','how-it-works','use-cases','ai-voice-library','ai-integrations','income-calculator','faq','affiliate','playbook','sales-resources','learn-more','help','tutorials','support','community','terms','privacy','refund-policy','cookie-policy','acceptable-use','data-processing','terms-of-service','privacy-policy','refund','refunds','cookies','acceptable-use-policy','dpa','data-processing-addendum','affiliates','referrals','resources','guides','guide','learn','help-center','help-centre','tutorial','videos','contact','contact-us','seller-community'].includes(marketingSlug)) {
    return { kind: 'marketing', slug: marketingSlug as MarketingSlug };
  }
  const param = path.match(/^#\/(join|pay|embed|test|portal|s|demo-pay|demo-test)\/([^/]+)$/i);
  if (param) {
    let id: string;
    try {
      id = decodeURIComponent(param[2]);
    } catch {
      return { kind: 'notfound' }; // bad %-encoding, e.g. '#/pay/%'
    }
    if (!id.trim() || /[\s/?#\u0000-\u001f]/.test(id)) return { kind: 'notfound' };
    switch (param[1].toLowerCase()) {
      case 'join': return { kind: 'join', sellerId: id };
      case 's': return { kind: 'sellerLanding', sellerId: id };
      case 'pay': return { kind: 'pay', token: id };
      case 'demo-pay': return { kind: 'demoPay', snapshot: id };
      case 'demo-test': return { kind: 'demoTest', snapshot: id };
      case 'embed': return { kind: 'embed', agentId: id };
      case 'test': return { kind: 'test', agentId: id };
      default: return { kind: 'portal', clientId: id };
    }
  }
  // Batch 9 (no-404 rule): any other unknown hash is an in-app
  // "not found" page with a working back button — never a bare
  // browser 404 and never a silent stay on the old screen.
  return { kind: 'notfound' };
}
// ---- end hash routing ----

function screenFromHash(): Screen | null {
  // Canonicalise a case-mangled checkout hash in place so Checkout's
  // referral reader (which matches '#/checkout?ref=' exactly) still
  // sees the ?ref= a shared affiliate link carried.
  const hash = window.location.hash;
  const checkout = hash.match(/^#\/checkout(\?.*)?$/i);
  if (checkout && !hash.startsWith('#/checkout')) {
    window.history.replaceState(null, '', `${window.location.pathname}#/checkout${checkout[1] ?? ''}`);
  }
  return parseHashRoute(window.location.hash);
}

// Email-link callback present in the hash on first load (password
// reset / confirmation). Recognised before the hash router runs so a
// reset link never lands on "Page not found". The token hash itself
// is left untouched here — the auth client consumes it and emits
// PASSWORD_RECOVERY; the app clears the hash only after the new
// password is saved or the user cancels. An error hash (expired /
// invalid link) carries no token and is cleared once read.
const initialAuthCallback = parseAuthCallbackHash(window.location.hash);

function recoveryLinkErrorMessage(description: string): string {
  const d = description.toLowerCase();
  if (d.includes('expired') || d.includes('invalid')) {
    return 'This password reset link is invalid or has expired. Enter your email below and tap “Forgot password?” to get a new link.';
  }
  return description
    ? `This link could not be used (${description}). Enter your email below and tap “Forgot password?” to get a new password reset link.`
    : 'This link could not be used. Enter your email below and tap “Forgot password?” to get a new password reset link.';
}

function friendlyAuthError(message: string): string {
  // Pure mapping lives in lib/authGuard (unit-tested): weak/common
  // password, security-purpose rate limit, invalid email format,
  // refresh-token expiry and network failure all get a plain next
  // step instead of the raw service text.
  return friendlyAuthMessage(message);
}

/** Password input with a Show/Hide toggle and a Caps Lock warning —
 * the two silent causes of "correct password rejected" on sign-in.
 * autoComplete differs per form: 'current-password' to sign in,
 * 'new-password' when creating/resetting, so password managers
 * offer to save/generate on the right screens. */
function PasswordField(p: {
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: 'current-password' | 'new-password';
  minLength?: number;
}) {
  const [visible, setVisible] = useState(false);
  const [capsLock, setCapsLock] = useState(false);
  return (
    <label>
      {p.label}
      <input
        value={p.value}
        onChange={(e) => p.onChange(e.target.value)}
        onKeyUp={(e) => setCapsLock(e.getModifierState?.('CapsLock') ?? false)}
        onKeyDown={(e) => setCapsLock(e.getModifierState?.('CapsLock') ?? false)}
        onBlur={() => setCapsLock(false)}
        type={visible ? 'text' : 'password'}
        required
        minLength={p.minLength}
        autoComplete={p.autoComplete}
        autoCapitalize="none"
        autoCorrect="off"
        spellCheck={false}
      />
      <button className="btn ghost small" type="button" onClick={() => setVisible((v) => !v)}>
        {visible ? 'Hide password' : 'Show password'}
      </button>
      {capsLock && <span className="err">Caps Lock is on — passwords are case-sensitive.</span>}
    </label>
  );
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
  /** 'new-password' on the create-account form so password managers
   *  offer to generate/save; sign-in keeps 'current-password'. */
  passwordAutoComplete?: 'current-password' | 'new-password';
  children?: ReactNode;
  /** Wave 6: when the sign-in surface belongs to a seller (client
   *  portal link), show that seller's brand instead of the platform's.
   *  Absent (seller/owner login) or unresolved = platform brand. */
  brandLookup?: SellerBrandLookup;
}

function AuthForm(p: AuthFormProps) {
  const brand = useSellerBrand(p.brandLookup ?? null);
  function submit(e: FormEvent) {
    e.preventDefault();
    p.onSubmit();
  }
  return (
    <div className="login-wrap">
      <form className="card login" onSubmit={submit}>
        <SellerBrandMark brand={brand} />
        <p className="muted" style={{ textAlign: 'center', margin: 0 }}>{p.title}</p>
        <p className="muted">{p.subtitle}</p>
        <label>Email<input value={p.email} onChange={(e) => p.onEmail(e.target.value)} type="email" inputMode="email" required autoComplete="email" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
        <PasswordField label="Password" value={p.password} onChange={p.onPassword} autoComplete={p.passwordAutoComplete ?? 'current-password'} minLength={p.passwordAutoComplete === 'new-password' ? 6 : undefined} />
        {p.error && <p className="err">{p.error}</p>}
        {p.notice && <p className="ok">{p.notice}</p>}
        <button className="btn primary" type="submit" disabled={p.busy} style={{ background: brand.accent, borderColor: brand.accent }}>{p.busy ? 'Please wait…' : p.submitLabel}</button>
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
function EmbedPage({ agentId, demoAgent, demoClient, demoSources, accent, demoBrand, onDemoLead }: {
  agentId: string;
  demoAgent: Agent | undefined;
  demoClient: Client | undefined;
  demoSources: KnowledgeSource[];
  accent: string;
  demoBrand?: Brand;
  onDemoLead: (clientId: string, agentId: string, name: string, phone: string, note: string, collectedData: Record<string, string>) => Promise<boolean>;
}) {
  const [bundle, setBundle] = useState<Awaited<ReturnType<typeof loadPublicAgent>>>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'missing' | 'error'>(isRealMode ? 'loading' : 'ready');
  const [loadAttempt, setLoadAttempt] = useState(0);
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
  // Chat transcript persistence (DELTA #16): one session id per embed
  // chat, generated on the visitor's first message and reused for
  // every save, so the whole session is one chats row updated in
  // place. Keyed by agent id so opening a different agent's embed
  // page starts a fresh session row. Note the ChatWidget below gets
  // the `preview` prop for inline positioning only — this is a real
  // public chat and its transcript IS saved (unlike the Chatbot
  // Builder preview, which never leaves local state). Best-effort:
  // until DELTA #16 runs the save fails, is logged, and the chat
  // carries on; nothing on screen claims the transcript was saved.
  const chatSessionRef = useRef<{ agentId: string; sessionId: string } | null>(null);
  // Retry-safe lead save (see handleLead). This hook MUST stay with
  // the other hooks at the top: it used to sit after the loading /
  // missing / paused early returns, so the hook count changed
  // between renders and React crashed the embed page.
  const savedLeadRef = useRef<{ key: string; leadId: string } | null>(null);

  function handleMessages(msgs: ChatMessage[]) {
    setMessages(msgs);
    if (!isRealMode || !bundle) return;
    if (shouldPersistChat(msgs)) {
      if (chatSessionRef.current?.agentId !== bundle.agent.id) {
        chatSessionRef.current = { agentId: bundle.agent.id, sessionId: newChatSessionId() };
      }
      persistChatSession(bundle.agent.id, chatSessionRef.current.sessionId, msgs).then(({ error }) => {
        if (error) console.error('Chat transcript save failed:', error);
      });
    }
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
    loadPublicAgentResult(agentId)
      .then(({ bundle: b, error }) => {
        if (cancelled) return;
        setBundle(b);
        setLoadState(b ? 'ready' : error ? 'error' : 'missing');
      })
      .catch(() => {
        if (!cancelled) setLoadState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, loadAttempt]);

  if (isRealMode && loadState === 'loading') {
    return (
      <div className="card wide">
        <p className="muted">Loading chat…</p>
      </div>
    );
  }

  if (isRealMode && loadState === 'error') {
    return (
      <div className="card wide" role="alert">
        <h2>Chat could not load</h2>
        <p className="muted">
          Something went wrong while loading this chat — your link may still be valid. Please try
          again, or contact the business directly.
        </p>
        <button className="btn" onClick={() => setLoadAttempt((n) => n + 1)}>Try again</button>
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
          {bundle?.offlineMessage
            ? bundle.offlineMessage
            : `${client.businessName.replace(/ \(Demo\)$/, '')}'s chat assistant is paused right now. Please contact the business directly.`}
        </p>
      </div>
    );
  }

  async function handleLead(name: string, phone: string, note: string, collectedData: Record<string, string>): Promise<boolean> {
    if (!isRealMode || !bundle) {
      return onDemoLead(client!.id, agent!.id, name, phone, note, collectedData);
    }
    // Retry-safe: if the lead saved but the booking failed, a retry
    // reuses the DB lead id instead of inserting a duplicate lead.
    const key = `${name}|${phone}|${JSON.stringify(collectedData)}`;
    let leadId = savedLeadRef.current?.key === key ? savedLeadRef.current.leadId : null;
    if (!leadId) {
      const res = await insertPublicLead({
        sellerId: bundle.sellerId,
        clientId: bundle.client.id,
        agentId: bundle.agent.id,
        name,
        phone,
        note,
        source: 'chat_widget',
        collectedData,
      });
      if (res.error || !res.leadId) {
        console.error('Embed lead insert failed:', res.error);
        return false;
      }
      leadId = res.leadId;
      savedLeadRef.current = { key, leadId };
      void fireWebhookEvent('lead_captured', { leadId, clientId: bundle.client.id, agentId: bundle.agent.id, name, phone, note, collectedData });
    }
    const booking = buildBookingFromCollected({
      leadId,
      clientId: bundle.client.id,
      agentId: bundle.agent.id,
      name,
      phone,
      collected: collectedData,
      source: 'chat_widget',
      timezone: bundle.agent.timezone,
    });
    if (booking) {
      const res = await insertPublicBooking({
        sellerId: bundle.sellerId,
        clientId: bundle.client.id,
        agentId: bundle.agent.id,
        leadId,
        name: booking.name,
        phone: booking.phone,
        service: booking.service ?? '',
        appointment: booking.appointment,
        appointmentAt: booking.appointmentAt,
        appointmentTimezone: booking.appointmentTimezone,
        source: 'chat_widget',
      });
      if (res.error) {
        console.error('Embed booking insert failed:', res.error);
        return false;
      }
      void fireWebhookEvent('booking_created', { bookingId: res.bookingId, leadId, clientId: bundle.client.id, agentId: bundle.agent.id, name: booking.name, phone: booking.phone, service: booking.service, appointment: booking.appointment, appointmentAt: booking.appointmentAt ?? null, appointmentTimezone: booking.appointmentTimezone ?? null, status: booking.status });
    } else if (collectedData.appointment || collectedData.reservation) {
      // Appointment was given but rejected (e.g. in the past): honest
      // failure so the visitor is asked for a future time, matching
      // maybeBookFromCollected — never a silent "all done" with no
      // booking on the server. The lead itself is saved; a retry
      // reuses its id.
      return false;
    }
    return true;
  }

  // White-label: the seller behind this embed (real mode: DELTA #17b
  // brand on the public bundle; demo: this browser's seller brand).
  const sellerBrand = isRealMode ? bundle?.sellerBrand : brandFromLocalBrand(demoBrand);
  const brandAccent = sellerBrand?.isSellerBrand ? sellerBrand.accent : accent;

  // Inside the client-site iframe panel the chat fills the panel —
  // no page heading behind a floating box. Opened as a direct link,
  // the same route keeps its heading card.
  let inIframe = false;
  try {
    inIframe = window.self !== window.top;
  } catch {
    inIframe = true;
  }
  const chat = (
    <ChatWidget
      agent={agent}
      businessName={client.businessName}
      sources={sources}
      messages={messages}
      onMessages={handleMessages}
      onLead={handleLead}
      accent={brandAccent}
      preview
      defaultOpen
      fill={inIframe}
      demoMode={!isRealMode}
    />
  );
  if (inIframe) return <div className="embed-fill">{chat}</div>;
  return (
    <div className="card wide">
      {sellerBrand?.isSellerBrand && <SellerBrandMark brand={sellerBrand} size="small" align="left" />}
      <h2>{client.businessName.replace(/ \(Demo\)$/, '')}</h2>
      <p className="muted">Chat with {agent.name} — ask a question or book an appointment.</p>
      {chat}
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
  // Last Dialer number per client, this session only (never persisted,
  // never in the URL): reopening the Dialer after Back keeps the edited
  // number. Held here because the dashboard unmounts during a test call.
  const lastDialledRef = useRef<Record<string, string>>({});
  // Chat transcript persistence (DELTA #16): one session id per client
  // for the seller widget-demo chat, generated on the first visitor
  // message and reused for every save (one chats row per session,
  // updated in place). The in-memory history is kept in state, so
  // reopening the widget continues the same session row; after a
  // page reload a new session row starts and the old one remains.
  const chatSessionIdsRef = useRef<Map<string, string>>(new Map());
  // Retry-safe addLead: key -> {localId, dbLeadId, bookingDone}. A
  // widget retry after a booking failure reuses the saved lead
  // instead of inserting a duplicate lead + duplicate local row.
  const savedWidgetLeadRef = useRef<Map<string, { localId: string; dbLeadId: string | null; bookingDone: boolean }>>(new Map());
  const effState = isRealMode && sellerState ? sellerState : state;
  const [screen, setScreen] = useState<Screen>(() =>
    initialAuthCallback ? { kind: 'login' } : screenFromHash() ?? { kind: 'landing' },
  );
  const [email, setEmail] = useState(isRealMode ? '' : 'seller@example.com');
  const [password, setPassword] = useState('');

  // Real-mode auth state. session === undefined means "still checking".
  const [session, setSession] = useState<Session | null | undefined>(isRealMode ? undefined : null);
  const [loginMode, setLoginMode] = useState<'signin' | 'signup'>('signin');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState(() =>
    initialAuthCallback?.kind === 'error'
      ? recoveryLinkErrorMessage(initialAuthCallback.description)
      : '',
  );
  const [authNotice, setAuthNotice] = useState('');
  // Last auth email sent (reset link / confirmation resend): both
  // buttons cool down together so an impatient re-tap cannot burn
  // the service rate limit and replace "email sent" with an error.
  const [authEmailSentAt, setAuthEmailSentAt] = useState<number | null>(null);
  const [authNow, setAuthNow] = useState(() => Date.now());
  const authEmailCooldown = authEmailCooldownLeft(authEmailSentAt, authNow);
  useEffect(() => {
    if (authEmailCooldown <= 0) return;
    const t = window.setInterval(() => setAuthNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [authEmailCooldown > 0]);
  // In-flight latch for auth submits (the disabled button alone does
  // not stop a fast Enter/double-tap before re-render).
  const authBusyRef = useRef(false);
  // True while WE sign out (button / recovery exit), so the resulting
  // SIGNED_OUT event is not reported as an unexpected session expiry.
  const manualSignOutRef = useRef(false);
  // The account the user explicitly signed out of on THIS browser.
  // If the server sign-out failed, an in-flight token refresh or a
  // tab-refocus event could replay that session and silently sign
  // them back in; the auth listener ignores such events until an
  // explicit sign-in (or a password-recovery link) clears this.
  const signedOutUserRef = useRef<string | null>(null);
  const sessionUserRef = useRef<string | null>(null);
  // Password recovery: true from the moment a reset link lands (hash
  // callback or PASSWORD_RECOVERY event) until the new password is
  // saved or the user cancels. While true, the set-new-password
  // screen wins over every route and role routing is paused — the
  // recovery session must not slip into a dashboard first.
  const [recoveryMode, setRecoveryMode] = useState(initialAuthCallback?.kind === 'recovery');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showRecoveryPassword, setShowRecoveryPassword] = useState(false);
  const [recoveryCapsLock, setRecoveryCapsLock] = useState(false);
  const [adminGate, setAdminGate] = useState<'unknown' | 'admin' | 'denied'>('unknown');
  const [sellerGate, setSellerGate] = useState<'unknown' | 'active' | 'suspended' | 'expired' | 'pending'>('unknown');
  const [sellerRow, setSellerRow] = useState<SellerRow | null>(null);
  const [clientGate, setClientGate] = useState<'unknown' | 'client' | 'none'>('unknown');
  const [clientRow, setClientRow] = useState<ClientRow | null>(null);
  const [portalGate, setPortalGate] = useState<'unknown' | 'ready' | 'none' | 'error'>('unknown');
  // Bumped by the portal load-error / partial-failure Try again buttons;
  // in the load effects' deps so retry really refetches.
  const [portalRetry, setPortalRetry] = useState(0);
  const [previewRetry, setPreviewRetry] = useState(0);
  const [portalBundle, setPortalBundle] = useState<PortalBundle | null>(null);
  // Seller preview of a client's portal (Batch 4): a seller opening
  // #/portal/<clientId> from their dashboard sees the client's portal
  // read-only, instead of the old "Ask your provider" dead end.
  const [previewBundle, setPreviewBundle] = useState<PortalBundle | null>(null);
  const [previewGate, setPreviewGate] = useState<'unknown' | 'ready' | 'none' | 'error'>('unknown');
  const [toggleError, setToggleError] = useState('');
  // Payment links for the open portal (client or seller preview), loaded
  // via data.ts listClientPaymentLinks — RLS scopes the read to the
  // linked client / owning seller. Keyed by client id so a stale load
  // can never show another client's links.
  const [portalLinks, setPortalLinks] = useState<Record<string, PaymentLink[]>>({});
  // Stored chat transcripts for the open portal (DELTA #16), loaded
  // via chatPersist listClientChats — RLS scopes the read to the
  // linked client / owning seller. Keyed by client id like
  // portalLinks so a stale load never shows another client's chats.
  const [portalChats, setPortalChats] = useState<Record<string, ChatMessage[]>>({});
  // Load-failure flags for those two sections, keyed the same way: a
  // failed read must surface in the portal's failed-sections notice,
  // not look like "no payment links / no chats yet".
  const [portalLinksFailed, setPortalLinksFailed] = useState<Record<string, boolean>>({});
  const [portalChatsFailed, setPortalChatsFailed] = useState<Record<string, boolean>>({});
  // Last test-call database sync failure, if any — shown on the dashboard
  // so a failed count save is visible instead of silently lost.
  const [callSyncError, setCallSyncError] = useState('');

  useEffect(() => saveState(state), [state]);
  useEffect(() => {
    document.documentElement.style.setProperty('--accent', state.brand.accent);
  }, [state.brand.accent]);

  useEffect(() => {
    // An expired/invalid email link leaves an error hash with no
    // token in it — its message is already on the sign-in form, so
    // clear the hash to keep routing (and reloads) clean. A token
    // hash (recovery/confirmation) is NOT cleared here: the auth
    // client still has to consume it.
    if (initialAuthCallback?.kind === 'error') {
      window.history.replaceState(null, '', `${window.location.pathname}#/login`);
    }
    function onHash() {
      // A callback hash can also arrive while the app is already open
      // (link opened in this tab) — handle it before the router,
      // which would otherwise show "Page not found".
      const callback = parseAuthCallbackHash(window.location.hash);
      if (callback?.kind === 'recovery') {
        setRecoveryMode(true);
        setAuthError('');
        setScreen({ kind: 'login' });
        return;
      }
      if (callback?.kind === 'error') {
        setRecoveryMode(false);
        setLoginMode('signin');
        setAuthError(recoveryLinkErrorMessage(callback.description));
        setScreen({ kind: 'login' });
        window.history.replaceState(null, '', `${window.location.pathname}#/login`);
        return;
      }
      if (callback?.kind === 'session') {
        setScreen({ kind: 'login' });
        return;
      }
      const s = screenFromHash();
      if (s) {
        if (s.kind === 'dashboard' || s.kind === 'demo') portalFromDashboardRef.current = false;
        setScreen(s);
        return;
      }
      // Hash cleared / Back to the no-hash entry: the URL now names the
      // landing page, so a hash-routed screen must not stay up under it
      // (Back from #/pricing used to keep showing pricing). Login is
      // exempt: the auth client itself clears a callback hash with
      // `location.hash = ''`, and that must not bounce a sign-in or
      // password-recovery screen to landing.
      setScreen((prev) => (prev.kind === 'login' || prev.kind === 'landing' ? prev : { kind: 'landing' }));
    }
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  // Widget demo / test call are in-app screens on the dashboard hash:
  // opening one pushes a marked history entry (same URL) so browser
  // Back returns to the dashboard list instead of leaving it, and
  // Forward reopens the same screen (2026-12-22). Portal preview
  // opened from the dashboard likewise returns via history, so Back
  // after the in-app Back button does not bounce into the portal.
  const portalFromDashboardRef = useRef(false);
  useEffect(() => {
    function onPop(e: PopStateEvent) {
      const overlay = parseOverlayHistoryState(e.state);
      if (overlay && (screen.kind === 'dashboard' || screen.kind === 'demo')) {
        setScreen(overlay.kind === 'widget'
          ? { kind: 'widget', clientId: overlay.clientId, agentId: overlay.agentId }
          : { kind: 'call', clientId: overlay.clientId, agentId: overlay.agentId, dialledNumber: overlay.dialledNumber });
      } else if (!overlay && (screen.kind === 'widget' || screen.kind === 'call')) {
        const back = parseHashRoute(window.location.hash);
        setScreen(back && (back.kind === 'demo' || back.kind === 'dashboard') ? back : { kind: 'dashboard' });
      }
    }
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [screen.kind]);

  function openOverlay(next: { kind: 'widget' | 'call'; clientId: string; agentId?: string; dialledNumber?: string }) {
    try {
      window.history.pushState(
        makeOverlayHistoryState(next.kind, next.clientId, next.agentId, next.dialledNumber),
        '', window.location.href,
      );
    } catch { /* history unavailable — in-app Back still works */ }
    window.scrollTo({ top: 0, behavior: 'auto' });
    setScreen(next);
  }

  // Real mode: track the Supabase session and load the public platform fee.
  useEffect(() => {
    if (!isRealMode) return;
    getSession().then(setSession);
    const unsub = onAuthChange((s, event) => {
      const nextUser = s?.user?.id ?? null;
      if (shouldIgnoreResurrectedSession(event, nextUser, signedOutUserRef.current)) {
        // Replay of the session the user just signed out of here
        // (failed server sign-out + refresh/refocus). Stay signed out.
        return;
      }
      if (event === 'PASSWORD_RECOVERY') signedOutUserRef.current = null;
      const prevUser = sessionUserRef.current;
      if (event === 'SIGNED_OUT' || (prevUser && nextUser && prevUser !== nextUser)) {
        // Session ended outside the sign-out button (expiry, another
        // tab, password changed elsewhere) or a different account
        // signed in over this one: the previous account's in-memory
        // dashboard/portal data and local drafts must not flash or
        // leak into the next account.
        setSellerState(null);
        setPortalLinks({});
        setPortalChats({});
        setPassword('');
        clearCachedSellerId();
        clearSellerScopedLocalStorage();
        if (event === 'SIGNED_OUT' && prevUser && !manualSignOutRef.current) {
          setAuthNotice('You have been signed out (your session ended). Sign in again to continue — your saved work is still in your account.');
        }
      }
      if (event === 'SIGNED_OUT') manualSignOutRef.current = false;
      sessionUserRef.current = nextUser;
      setSession(s);
      if (event === 'PASSWORD_RECOVERY') {
        // Arrived from a reset-email link: set-new-password first,
        // normal role routing only after that (see recoveryMode).
        setRecoveryMode(true);
        setAuthError('');
        setScreen({ kind: 'login' });
      }
    });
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
      // Suspended wins over expired: renewing alone does not restore a
      // suspended seller, so they must see the suspended message, not a
      // "renew to resume" promise that renewal would not keep.
      if (!cancelled) { setSellerGate(row ? (row.status === 'active' && isSellerExpired(row.expires_at) ? 'expired' : row.status) : 'pending'); setSellerRow(row); }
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
  // Paused during password recovery: the recovery session is a real
  // session, but the user must set a new password before any
  // dashboard opens.
  useEffect(() => {
    if (!isRealMode || recoveryMode || screen.kind !== 'login' || !session || role === 'unknown') return;
    if (role === 'admin') {
      window.location.hash = '#/owner';
      setScreen({ kind: 'owner' });
    } else if (role === 'seller') {
      goSellerDashboard();
    } else if (role === 'client' && clientRow) {
      window.location.hash = `#/portal/${clientRow.id}`;
      setScreen({ kind: 'portal', clientId: clientRow.id });
    }
    // suspended / none stay on the login screen (blocked / pending-approval views).
  }, [screen.kind, session, role, clientRow, recoveryMode]);

  // Return-to-app restore (2026-12-13): reload / tab discard with no
  // hash used to dump a signed-in seller on landing/demo. When the
  // session + role resolve and the URL names no screen, go back to
  // the last signed-in route instead. An explicit hash always wins,
  // and goHome (Back to home) is a deliberate tap after this ran.
  const restoredRouteRef = useRef(false);
  useEffect(() => {
    if (!isRealMode || recoveryMode || restoredRouteRef.current) return;
    if (screen.kind !== 'landing' || !session || role === 'unknown') return;
    if (window.location.hash && window.location.hash !== '#') return;
    const last = loadLastRoute();
    restoredRouteRef.current = true;
    if (last === '#/dashboard' && role === 'seller') goSellerDashboard();
    else if (last === '#/owner' && role === 'admin') goOwner();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen.kind, session, role, recoveryMode]);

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
    }).catch((e) => {
      // A rejected load must not leave "Loading your portal…" up
      // forever: show a plain load error with a working retry. The
      // raw error stays in the console, never on the client's screen.
      if (cancelled) return;
      console.error('Client portal load failed:', e);
      setPortalGate('error');
    });
    return () => {
      cancelled = true;
    };
  }, [screen.kind, session, clientGate, clientRow, portalRetry]);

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
    }).catch((e) => {
      // Load failure is not "no such client" — error card + retry,
      // not a false "Client portal not found" or stuck loading.
      if (cancelled) return;
      console.error('Client portal preview load failed:', e);
      setPreviewGate('error');
    });
    return () => {
      cancelled = true;
    };
    // screen.clientId: switching portal links must reload, not show
    // the previous client's bundle.
  }, [screen.kind, screen.kind === 'portal' ? screen.clientId : '', session, role, previewRetry]);

  const portalClientIds = [portalBundle?.client.id, previewBundle?.client.id]
    .filter((x, i, arr): x is string => Boolean(x) && arr.indexOf(x) === i)
    .join(',');
  useEffect(() => {
    if (!isRealMode || !portalClientIds) return;
    let cancelled = false;
    for (const clientId of portalClientIds.split(',')) {
      // The loaders report failure instead of throwing (raw error to
      // the console there); keep the last good rows on a failed
      // refetch so Try again never blanks data already on screen.
      listClientPaymentLinks(clientId).then(({ links, failed }) => {
        if (cancelled) return;
        if (!failed) setPortalLinks((prev) => ({ ...prev, [clientId]: links }));
        setPortalLinksFailed((prev) => ({ ...prev, [clientId]: failed }));
      }).catch((e) => {
        console.error('Portal payment links load failed:', e);
        if (!cancelled) setPortalLinksFailed((prev) => ({ ...prev, [clientId]: true }));
      });
      listClientChats(clientId).then(({ chats, failed }) => {
        if (cancelled) return;
        if (!failed) setPortalChats((prev) => ({ ...prev, [clientId]: chats }));
        setPortalChatsFailed((prev) => ({ ...prev, [clientId]: failed }));
      }).catch((e) => {
        console.error('Portal chats load failed:', e);
        if (!cancelled) setPortalChatsFailed((prev) => ({ ...prev, [clientId]: true }));
      });
    }
    return () => {
      cancelled = true;
    };
    // portalRetry/previewRetry: the portal Try again button must
    // refetch these two sections too, not just the bundle.
  }, [portalClientIds, portalRetry, previewRetry]);

  const accent = state.brand.accent;

  function goHome() {
    // Deliberate home: do not restore the signed-in route on next load.
    clearLastRoute();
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
    // #/login is a real route: refresh/back stay on sign-in instead of
    // dropping to landing under a cleared hash.
    window.location.hash = '#/login';
    if (prefillEmail) setEmail(prefillEmail);
    setPassword('');
    setLoginMode(mode);
    setAuthError('');
    setScreen({ kind: 'login' });
  }

  function goSellerDashboard() {
    // In-app Back from widget/call/portal-preview: pop the entry we
    // pushed so browser Back/Forward stay consistent afterwards.
    if ((screen.kind === 'widget' || screen.kind === 'call') && parseOverlayHistoryState(window.history.state)) {
      window.history.back();
      return;
    }
    if (screen.kind === 'portal' && portalFromDashboardRef.current) {
      portalFromDashboardRef.current = false;
      window.history.back();
      return;
    }
    saveLastRoute('#/dashboard');
    window.location.hash = '#/dashboard';
    setScreen({ kind: 'dashboard' });
  }

  function goOwner() {
    saveLastRoute('#/owner');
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
      goSellerDashboard();
      return;
    }
    if (!session || role === 'unknown') {
      goLogin('signin');
      return;
    }
    if (role === 'admin') goOwner();
    else if (role === 'seller') goSellerDashboard();
    else if (role === 'client') goPortal();
    else goLogin('signin'); // suspended / none: blocked or pending-approval view
  }

  async function handleSignOut() {
    manualSignOutRef.current = true;
    signedOutUserRef.current = session?.user?.id ?? sessionUserRef.current;
    clearLastRoute();
    clearCachedSellerId();
    setPortalLinks({});
    setPortalChats({});
    setSellerState(null);
    // Local scope: this browser signs out, the same account stays
    // signed in on the seller's phone/other devices. A returned error
    // means the server could not confirm it; this browser is still
    // signed out (persisted session purged in signOut), and the
    // notice says so honestly on the sign-in screen.
    const { error: signOutError } = await signOut('local');
    // No SIGNED_OUT event fires when the server sign-out failed, so
    // reset here too — otherwise a later genuine session expiry
    // would be silently swallowed as "manual".
    manualSignOutRef.current = false;
    setPassword('');
    setSession(null);
    setAuthError('');
    setAuthNotice(signOutError ? signOutServerFailureNotice('local') : '');
    goHome();
    if (isRealMode) clearSellerScopedLocalStorage();
  }

  async function handleSignIn() {
    if (authBusyRef.current) return;
    authBusyRef.current = true;
    setAuthBusy(true);
    setAuthError('');
    setAuthNotice('');
    try {
      const { error } = await signIn(email, password);
      setPassword('');
      if (error) {
        setAuthError(friendlyAuthError(error));
        return;
      }
      // Explicit sign-in: the signed-out guard no longer applies.
      signedOutUserRef.current = null;
      const s = await getSession();
      setSession(s);
    } finally {
      authBusyRef.current = false;
      setAuthBusy(false);
    }
  }

  async function handleSignUp() {
    if (authBusyRef.current) return;
    authBusyRef.current = true;
    setAuthBusy(true);
    setAuthError('');
    setAuthNotice('');
    try {
      const { error, needsConfirmation } = await signUp(email, password);
      setPassword('');
      if (error) {
        setAuthError(friendlyAuthError(error));
        return;
      }
      if (needsConfirmation) {
        setLoginMode('signin');
        setAuthNotice('Account created. Please confirm your email, then sign in with the same email. No confirmation email? Use “Resend confirmation email” below. Once your payment is verified, your seller dashboard opens automatically.');
        return;
      }
      signedOutUserRef.current = null;
      const s = await getSession();
      setSession(s);
    } finally {
      authBusyRef.current = false;
      setAuthBusy(false);
    }
  }

  // "Forgot password?" — send a reset link to the email typed in the
  // sign-in form. The reply is deliberately identical whether or not
  // an account exists for that address, so this form can never be
  // used to check which emails are registered.
  async function handleForgotPassword() {
    setAuthError('');
    setAuthNotice('');
    if (!isRealMode) {
      setAuthError('Password reset is not available in demo mode — there is no real account to reset.');
      return;
    }
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setAuthError('Enter your email address above first, then tap “Forgot password?”.');
      return;
    }
    if (authBusyRef.current) return;
    const cooldown = authEmailCooldownLeft(authEmailSentAt, Date.now());
    if (cooldown > 0) {
      setAuthNotice(`An email was just sent. Please check your inbox (and spam folder) — you can request another in ${cooldown} seconds.`);
      return;
    }
    authBusyRef.current = true;
    setAuthBusy(true);
    try {
      const { error } = await requestPasswordReset(trimmed);
      if (error) {
        // Sending failed (rate limit / network) — say that plainly,
        // without revealing anything about the account itself.
        setAuthError(
          /rate limit|too many|security purposes|only request/i.test(error)
            ? 'Too many reset emails just now. Please wait a few minutes and try again.'
            : 'We could not send the reset email just now. Please try again in a few minutes.',
        );
        return;
      }
      setAuthEmailSentAt(Date.now());
      setAuthNow(Date.now());
      setAuthNotice(`If an account exists for ${trimmed}, a password reset link has been sent to it. Check your inbox (and the spam folder), then open the link to set a new password.`);
    } finally {
      authBusyRef.current = false;
      setAuthBusy(false);
    }
  }

  // "Resend confirmation email" — a lost/expired confirmation email
  // used to be a dead end (sign-in: confirm first; sign-up: account
  // exists). Same generic reply + shared cooldown as password reset,
  // so it reveals nothing about whether the account exists.
  async function handleResendConfirmation() {
    setAuthError('');
    setAuthNotice('');
    if (!isRealMode) {
      setAuthError('Email confirmation is not available in demo mode — there is no real account to confirm.');
      return;
    }
    const trimmed = email.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      setAuthError('Enter your email address above first, then tap “Resend confirmation email”.');
      return;
    }
    if (authBusyRef.current) return;
    const cooldown = authEmailCooldownLeft(authEmailSentAt, Date.now());
    if (cooldown > 0) {
      setAuthNotice(`An email was just sent. Please check your inbox (and spam folder) — you can request another in ${cooldown} seconds.`);
      return;
    }
    authBusyRef.current = true;
    setAuthBusy(true);
    try {
      const { error } = await resendConfirmation(trimmed);
      if (error) {
        setAuthError(
          /rate limit|too many|security purposes|only request/i.test(error)
            ? 'Too many emails just now. Please wait a few minutes and try again.'
            : 'We could not send the confirmation email just now. Please try again in a few minutes.',
        );
        return;
      }
      setAuthEmailSentAt(Date.now());
      setAuthNow(Date.now());
      setAuthNotice(`If an account exists for ${trimmed} and still needs confirmation, a new confirmation link has been sent to it. Check your inbox (and the spam folder), then sign in.`);
    } finally {
      authBusyRef.current = false;
      setAuthBusy(false);
    }
  }

  // Leave recovery and return to the normal sign-in flow. The
  // recovery session is signed out first: after a reset the user
  // signs in with the new password like everyone else, and cancelling
  // must not leave a half-finished recovery session signed in.
  async function exitRecovery(notice: string) {
    manualSignOutRef.current = true;
    signedOutUserRef.current = session?.user?.id ?? sessionUserRef.current;
    setRecoveryMode(false);
    setNewPassword('');
    setConfirmPassword('');
    setAuthError('');
    setAuthNotice(notice);
    setLoginMode('signin');
    window.history.replaceState(null, '', `${window.location.pathname}#/login`);
    if (isRealMode) {
      const { error: signOutError } = await signOut();
      setSession(null);
      manualSignOutRef.current = false;
      if (signOutError) {
        // Global sign-out unconfirmed: this browser is signed out
        // (persisted session purged), other devices may not be.
        const failure = signOutServerFailureNotice('global');
        setAuthNotice(notice ? `${notice} ${failure}` : failure);
      }
    }
    setScreen({ kind: 'login' });
  }

  async function handleUpdatePassword() {
    setAuthError('');
    setAuthNotice('');
    if (!isRealMode) {
      setAuthError('Password reset is not available in demo mode — there is no real account to reset.');
      return;
    }
    const invalid = validateNewPassword(newPassword, confirmPassword);
    if (invalid) {
      setAuthError(invalid);
      return;
    }
    if (authBusyRef.current) return;
    authBusyRef.current = true;
    setAuthBusy(true);
    try {
      const { error } = await updatePassword(newPassword);
      if (error) {
        setAuthError(friendlyAuthError(error));
        return;
      }
    } finally {
      authBusyRef.current = false;
      setAuthBusy(false);
    }
    await exitRecovery('Your password has been updated. Sign in with your new password.');
  }

  function addClient(c: Omit<Client, 'id' | 'createdAt' | 'demo'>) {
    const client: Client = { ...c, id: uid(), demo: false, createdAt: new Date().toISOString().slice(0, 10) };
    setState((s) => ({ ...s, clients: [...s.clients, client] }));
    return { id: client.id };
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
    // Retry-safe: the widget keeps a failed lead for one-tap retry.
    // The same key reuses the local row + DB lead id and only retries
    // the part that failed (booking), never a duplicate lead.
    const key = `${clientId}|${agentId ?? ''}|${name}|${phone}|${JSON.stringify(collectedData ?? {})}`;
    const prior = savedWidgetLeadRef.current.get(key);
    if (prior?.bookingDone) return true;
    const localId = prior?.localId ?? uid();
    if (!prior) {
      const lead: Lead = {
        id: localId,
        clientId,
        agentId,
        name,
        phone,
        note,
        collectedData,
        at: new Date().toISOString(),
        demo: false,
      };
      setState((s) => ({ ...s, leads: [...s.leads, lead] }));
      savedWidgetLeadRef.current.set(key, { localId, dbLeadId: null, bookingDone: false });
    }
    if (!isRealMode) {
      const booked = await maybeBookFromCollected(clientId, agentId, localId, name, phone, collectedData, 'chat_widget');
      if (booked) savedWidgetLeadRef.current.set(key, { localId, dbLeadId: null, bookingDone: true });
      return booked;
    }
    // Real mode: save the lead FIRST and use the DB lead id for the
    // booking — a local uid() in bookings.lead_id fails the uuid/FK
    // column and the booking was silently lost.
    const agent = agentId ? effState.agents.find((a) => a.id === agentId) : undefined;
    if (!agent?.sellerId || !agentId) return false;
    let leadId = prior?.dbLeadId ?? null;
    if (!leadId) {
      const res = await insertPublicLead({
        sellerId: agent.sellerId,
        clientId,
        agentId,
        name,
        phone,
        note,
        source: 'chat_widget',
        collectedData: collectedData ?? {},
      });
      if (res.error || !res.leadId) {
        console.error('Lead insert failed:', res.error);
        return false;
      }
      leadId = res.leadId;
      savedWidgetLeadRef.current.set(key, { localId, dbLeadId: leadId, bookingDone: false });
      setState((s) => ({ ...s, leads: s.leads.map((l) => (l.id === localId ? { ...l, id: leadId as string } : l)) }));
      void fireWebhookEvent('lead_captured', { leadId, clientId, agentId, name, phone, note, collectedData: collectedData ?? {} });
    }
    const booked = await maybeBookFromCollected(clientId, agentId, leadId, name, phone, collectedData, 'chat_widget');
    if (booked) savedWidgetLeadRef.current.set(key, { localId, dbLeadId: leadId, bookingDone: true });
    return booked;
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
    const msg: SupportMessage = { id: uid(), clientId, from: 'client', text, at: new Date().toISOString() };
    setState((s) => ({ ...s, support: [...s.support, msg] }));
  }

  function supportReply(clientId: string, text: string) {
    const msg: SupportMessage = { id: uid(), clientId, from: 'seller', text, at: new Date().toISOString() };
    setState((s) => ({ ...s, support: [...s.support, msg] }));
  }

  function saveSettings(settings: PlatformSettings) {
    setState((s) => ({ ...s, settings }));
  }

  // Returns what actually happened so callers (Ava) never claim a
  // save that did not happen: 'saved' = row inserted (real mode),
  // 'demo' = noted in local demo state only, nothing sent to a
  // server, 'failed' = real-mode insert failed (raw error to the
  // console only, and no phantom local entry is kept).
  async function addPlatformLead(
    name: string,
    phone: string,
    interest: string,
  ): Promise<'saved' | 'demo' | 'failed'> {
    if (isRealMode) {
      try {
        const { error } = await insertPlatformLead(name, phone, interest);
        if (error) {
          console.error('Platform lead insert failed:', error);
          return 'failed';
        }
      } catch (e) {
        console.error('Platform lead insert failed:', e);
        return 'failed';
      }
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
    return isRealMode ? 'saved' : 'demo';
  }

  // Seller community waitlist (Step 7): the seller joins via a platform
  // lead with interest 'Community waitlist'. The community opens in Phase 2.
  async function joinCommunity(): Promise<boolean> {
    const outcome = await addPlatformLead(sellerRow?.name ?? 'Seller', sellerRow?.phone ?? '', 'Community waitlist');
    return outcome !== 'failed';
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

  function saveAgent(a: Omit<Agent, 'id' | 'demo'>, existingId?: string) {
    if (existingId) {
      setState((s) => ({ ...s, agents: s.agents.map((x) => (x.id === existingId ? { ...x, ...a } : x)) }));
      return { id: existingId };
    }
    const agent: Agent = { ...a, id: uid(), demo: false };
    setState((s) => ({ ...s, agents: [...s.agents, agent] }));
    return { id: agent.id };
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
  async function addBooking(b: Omit<Booking, 'id' | 'demo' | 'at'>): Promise<boolean> {
    // Structured datetime safety net: paths that already parsed pass
    // appointmentAt (null = tried, ambiguous — never re-read later,
    // "tomorrow" would shift). Only an untouched record is parsed now,
    // in the agent's timezone.
    const agentForTz = b.agentId
      ? effState.agents.find((a) => a.id === b.agentId)
        ?? state.agents.find((a) => a.id === b.agentId)
      : undefined;
    const parsed = b.appointmentAt === undefined
      ? parseAppointmentDateTime(b.appointment, { timezone: agentForTz?.timezone })
      : null;
    const enriched: Omit<Booking, 'id' | 'demo' | 'at'> = b.appointmentAt === undefined
      ? {
        ...b,
        appointmentAt: parsed?.appointmentAt ?? null,
        appointmentTimezone: parsed?.timezone ?? null,
      }
      : b;
    const booking: Booking = { ...enriched, id: newUuid(), at: new Date().toISOString(), demo: false };
    setState((s) => ({ ...s, bookings: [...s.bookings, booking] }));
    if (isRealMode) {
      const agent = b.agentId ? effState.agents.find((a) => a.id === b.agentId) : undefined;
      if (!agent?.sellerId || !b.agentId) {
        // Same rollback as the insert-error path below: the caller is
        // told the booking failed, so it must not stay on screen as
        // if saved (it would vanish on reload).
        setState((s) => ({ ...s, bookings: s.bookings.filter((x) => x.id !== booking.id) }));
        return false;
      }
      {
        const { error, bookingId } = await insertPublicBooking({
          id: booking.id,
          sellerId: agent.sellerId,
          clientId: b.clientId,
          agentId: b.agentId,
          leadId: b.leadId,
          name: b.name,
          phone: b.phone,
          service: b.service ?? '',
          appointment: b.appointment,
          appointmentAt: booking.appointmentAt,
          appointmentTimezone: booking.appointmentTimezone,
          source: b.source,
        });
        if (error) {
          // Honest failure: remove the optimistic local booking and
          // tell the caller, so the visitor can retry instead of
          // hearing "all done" for a booking that never saved.
          console.error('Booking insert failed:', error);
          setState((s) => ({ ...s, bookings: s.bookings.filter((x) => x.id !== booking.id) }));
          return false;
        }
        void fireWebhookEvent('booking_created', { bookingId: bookingId ?? booking.id, leadId: b.leadId ?? null, clientId: b.clientId, agentId: b.agentId, name: b.name, phone: b.phone, service: b.service, appointment: b.appointment, appointmentAt: booking.appointmentAt ?? null, appointmentTimezone: booking.appointmentTimezone ?? null, status: booking.status });
      }
      setSellerState((prev) => (prev ? { ...prev, bookings: [...prev.bookings, booking] } : prev));
    }
    return true;
  }

  async function maybeBookFromCollected(
    clientId: string,
    agentId: string | undefined,
    leadId: string,
    name: string,
    phone: string,
    collected: Record<string, string> | undefined,
    source: 'chat_widget' | 'test_call',
  ): Promise<boolean> {
    if (!agentId) return true;
    const agent = effState.agents.find((a) => a.id === agentId)
      ?? state.agents.find((a) => a.id === agentId);
    const booking = buildBookingFromCollected({
      leadId, clientId, agentId, name, phone, collected, source,
      timezone: agent?.timezone,
    });
    if (!booking) {
      // Appointment was given but rejected (e.g. in the past): honest
      // failure, not a silent "booked". No appointment = lead only.
      return !(collected?.appointment || collected?.reservation);
    }
    return addBooking(booking);
  }

  function setChats(clientId: string, msgs: ChatMessage[], agentId?: string) {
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
      const prevUser = (agentId ? state.chatsByAgent?.[agentId] ?? [] : state.chats[clientId] ?? [])
        .filter((m) => m.role === 'user').length;
      const nextUser = msgs.filter((m) => m.role === 'user').length;
      // Exact agent the seller opened — never the client's first agent.
      const agent = agentId
        ? effState.agents.find((a) => a.id === agentId)
        : effState.agents.find((a) => a.clientId === clientId);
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
      // Transcript persistence (DELTA #16): save the growing session
      // through insert_public_chat. The seller is signed in, so the
      // RPC's owning-seller branch also covers testing a draft/paused
      // agent here (the public branch requires active + live seller).
      // Best-effort like the counter: until DELTA #16 runs the save
      // fails, is logged, and nothing claims it was saved. The live
      // messages are also merged into the dashboard-reported state
      // (deduped against transcripts loaded from the database); the
      // Conversations tab itself reads the Dashboard workspace, which
      // reloads from the database when the seller returns to it.
      if (agent && shouldPersistChat(msgs)) {
        let sessionId = chatSessionIdsRef.current.get(agent.id);
        if (!sessionId) {
          sessionId = newChatSessionId();
          chatSessionIdsRef.current.set(agent.id, sessionId);
        }
        persistChatSession(agent.id, sessionId, msgs).then(({ error }) => {
          if (error) console.error('Chat transcript save failed:', error);
        });
        setSellerState((prev) =>
          prev
            ? {
                ...prev,
                chats: {
                  ...prev.chats,
                  [clientId]: mergeChatMessages(prev.chats[clientId] ?? [], msgs),
                },
                chatsByAgent: {
                  ...(prev.chatsByAgent ?? {}),
                  [agent.id]: mergeChatMessages(prev.chatsByAgent?.[agent.id] ?? [], msgs),
                },
              }
            : prev,
        );
      }
    }
    setState((s) => {
      const prev = agentId ? s.chatsByAgent?.[agentId] ?? [] : s.chats[clientId] ?? [];
      const prevUser = prev.filter((m) => m.role === 'user').length;
      const nextUser = msgs.filter((m) => m.role === 'user').length;
      // Chats count SESSIONS, not user messages.
      const diff = prevUser === 0 && nextUser > 0 ? 1 : 0;
      const demoAgent = agentId
        ? s.agents.find((a) => a.id === agentId)
        : s.agents.find((a) => a.clientId === clientId);
      return {
        ...s,
        chats: { ...s.chats, [clientId]: msgs },
        chatsByAgent: demoAgent
          ? { ...(s.chatsByAgent ?? {}), [demoAgent.id]: msgs }
          : s.chatsByAgent,
        agents: diff && demoAgent
          ? s.agents.map((a) => (a.id === demoAgent.id ? { ...a, chatsCount: a.chatsCount + diff } : a))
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
      // Includes the zero-row case (client select-only policy): the
      // status did NOT change, so say so instead of flipping the UI.
      setToggleError(
        /permission|not changed/i.test(error)
          ? 'Agent status was not changed — your seller manages the agent status. Please message them in Support below to change it.'
          : 'Agent status could not be changed just now. Please try again in a moment.',
      );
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
      at: new Date().toISOString(),
    };
    setPortalBundle({ ...portalBundle, support: [...portalBundle.support, msg] });
    return true;
  }

  function callDone(clientId: string, agentId: string, result: CallDoneResult) {
    const collectedData = result.collected;
    // Empty/details-free call: record the call, but never invent a
    // lead named "Test Call Visitor" with phone "—".
    const hasLeadDetails = Boolean(collectedData.name?.trim() && collectedData.phone?.trim());
    const name = collectedData.name || 'Test Call Visitor';
    const phone = collectedData.phone || '—';
    const summary = Object.entries(collectedData).map(([k, v]) => `${k}: ${v}`).join(' · ');
    const callRecord = {
      id: uid(),
      clientId,
      agentId,
      caller: `${phone} (Test call)`,
      summary: `Test call simulation: booking details collected — ${summary}`,
      durationSec: result.durationSec,
      at: new Date().toISOString(),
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
      at: new Date().toISOString(),
      demo: false,
    };
    setState((s) => ({
      ...s,
      agents: s.agents.map((a) => (a.id === agentId ? { ...a, callsCount: a.callsCount + 1 } : a)),
      calls: [...s.calls, callRecord],
      leads: hasLeadDetails ? [...s.leads, leadRecord] : s.leads,
    }));
    if (!isRealMode && hasLeadDetails) {
      void maybeBookFromCollected(clientId, agentId, leadRecord.id, name, phone, collectedData, 'test_call');
    }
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
              leads: hasLeadDetails ? [...prev.leads, leadRecord] : prev.leads,
            }
          : prev,
      );
      setCallSyncError('');
      // Several saves below can fail independently; collect their
      // honest messages instead of each overwriting the last.
      const reportSyncError = (msg: string) =>
        setCallSyncError((prev) => (prev ? `${prev} ${msg}` : msg));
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
          reportSyncError(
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
      createCallRow(callRecord, agentId).then(() => {
        void fireWebhookEvent('call_ended', { clientId, agentId, caller: phone, summary: callRecord.summary, durationSec: result.durationSec, collectedData });
      }).catch((e) => {
        // Was console-only: the call sat in Conversations looking
        // saved, then vanished on reload. Roll the optimistic row
        // back and say so where the seller can see it.
        console.error('Call record save failed:', e);
        setState((s) => ({ ...s, calls: s.calls.filter((c) => c.id !== callRecord.id) }));
        setSellerState((prev) => (prev ? { ...prev, calls: prev.calls.filter((c) => c.id !== callRecord.id) } : prev));
        reportSyncError('This test call could not be saved to the database, so it will not appear in Conversations after a reload.');
      });
      if (hasLeadDetails && !agent?.sellerId) {
        setState((s) => ({ ...s, leads: s.leads.filter((l) => l.id !== leadRecord.id) }));
        setSellerState((prev) => (prev ? { ...prev, leads: prev.leads.filter((l) => l.id !== leadRecord.id) } : prev));
        reportSyncError('The lead from this test call could not be saved (the agent record is incomplete), so no booking was made from it. Reload the dashboard and try again.');
      }
      if (agent?.sellerId && hasLeadDetails) {
        // Lead first, booking with the DB lead id (never the local id).
        insertPublicLead({
          sellerId: agent.sellerId,
          clientId,
          agentId,
          name,
          phone,
          note: `Lead from test call: ${summary}`,
          source: 'test_call',
          collectedData,
        }).then(({ error, leadId }) => {
          if (error || !leadId) {
            // Was console-only with the optimistic lead left on
            // screen: it looked captured, then vanished on reload
            // and no booking was ever attempted. Roll back + say so.
            console.error('Lead insert failed:', error);
            setState((s) => ({ ...s, leads: s.leads.filter((l) => l.id !== leadRecord.id) }));
            setSellerState((prev) => (prev ? { ...prev, leads: prev.leads.filter((l) => l.id !== leadRecord.id) } : prev));
            reportSyncError('The lead from this test call could not be saved to the database, so no booking was made from it.');
            return;
          }
          setState((s) => ({ ...s, leads: s.leads.map((l) => (l.id === leadRecord.id ? { ...l, id: leadId } : l)) }));
          setSellerState((prev) => (prev ? { ...prev, leads: prev.leads.map((l) => (l.id === leadRecord.id ? { ...l, id: leadId } : l)) } : prev));
          void fireWebhookEvent('lead_captured', { leadId, clientId, agentId, name, phone, note: leadRecord.note, collectedData });
          void maybeBookFromCollected(clientId, agentId, leadId, name, phone, collectedData, 'test_call').then((booked) => {
            if (!booked) {
              reportSyncError('The lead from this test call was saved, but its booking could not be saved. Check the Calendar tab after reloading.');
            }
          });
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
        'Salon & Beauty': 'salon',
      };
      const existing = findReusableClient(s.clients, { businessName: prospect.businessName, email: prospect.email, phone: prospect.whatsapp });
      const client: Client = existing ?? {
        id: uid(),
        businessName: prospect.businessName,
        type: typeMap[prospect.industry] ?? 'other',
        phone: prospect.whatsapp || '—',
        city: prospect.city || '—',
        monthlyPrice: 0,
        // Keep the prospect's email on the client row: portal access is
        // sent to it, and the client claim matches on it.
        contactEmail: prospect.email,
        contactPhone: prospect.whatsapp,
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
          knowledge: prospectDemoKnowledge(prospect.industry, prospect.businessName),
        }),
        id: uid(),
        demo: false,
      };
      return {
        ...s,
        clients: existing ? s.clients : [...s.clients, client],
        agents: [...s.agents, agent],
        prospects: s.prospects.map((x) => (x.id === prospectId ? { ...x, testAgentId: agent.id } : x)),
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
  function createPaymentLink(input: { clientId: string; label: string; amountPkr: number; currency: string; method: PaymentLink['method']; amountUsdMinor?: number | null; fxRatePkrPerUsd?: number | null; amountPkrMinor?: number | null }): PaymentLink {
    const link: PaymentLink = {
      ...input,
      currency: 'USD',
      provider: input.method === 'Safepay' ? 'safepay' : null,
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
    // Safepay amountPkr is the PKR charge, not USD (see linkUsdAmount).
    // No USD snapshot = no honest USD record: refuse (the Payments tab
    // shows "could not be verified") instead of inflating Paid totals.
    const usdAmount = linkUsdAmount(link);
    if (usdAmount === null) return Promise.resolve(false);
    setState((s) => ({
      ...s,
      paymentLinks: s.paymentLinks.map((l) => (l.id === link.id ? { ...l, status: 'paid' as const, paidAt: new Date().toISOString().slice(0, 10) } : l)),
    }));
    // Batch 9: linkId ties the record to this link — the Payments tab
    // hides Verify once a record with this linkId exists, so a link can
    // never be verified (and counted) twice.
    addPayment({ clientId: link.clientId, label: `${link.label} (payment link)`, amount: usdAmount, method: link.method, status: 'Paid', linkId: link.id });
    void fireWebhookEvent('payment_paid', { paymentLinkId: link.id, clientId: link.clientId, label: link.label, amount: usdAmount, currency: link.currency ?? 'USD', method: link.method });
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
    if (link.status === 'claimed' || link.status === 'paid') return true;
    if (link.status !== 'active') return false;
    setState((s) => ({
      ...s,
      paymentLinks: s.paymentLinks.map((l) =>
        l.token === token ? { ...l, status: 'claimed' as const, reference: reference || undefined } : l,
      ),
    }));
    // Pending claim record in USD; a Safepay link with no USD snapshot
    // records 0 (unknown) — never its PKR charge as dollars.
    addPayment({ clientId: link.clientId, label: `${link.label} (payment link)`, amount: linkUsdAmount(link) ?? 0, method: link.method, status: 'Pending' });
    return true;
  }

  function findClientAgent(clientId: string, agentId?: string) {
    const client = effState.clients.find((c) => c.id === clientId);
    const agent = agentId
      ? effState.agents.find((a) => a.id === agentId && a.clientId === clientId)
      : effState.agents.find((a) => a.clientId === clientId);
    return { client, agent };
  }

  // ---- Real-mode gate screens ----

  // Set-new-password screen, shown when a reset-email link lands.
  // Wins over every other screen while recoveryMode is on.
  function renderRecovery() {
    if (!isRealMode) {
      return (
        <div className="login-wrap">
          <div className="card login">
            <img src="/logo.svg" alt="AW Tech logo" className="logo big" />
            <h1>{PLATFORM_NAME}</h1>
            <p className="muted" style={{ textAlign: 'center', margin: 0 }}>Set a new password</p>
            <p className="err">Password reset is not available in demo mode — there is no real account to reset.</p>
            <button className="btn ghost" type="button" onClick={() => void exitRecovery('')}>← Back to sign in</button>
          </div>
        </div>
      );
    }
    if (session === undefined) {
      return (
        <div className="login-wrap">
          <div className="card login">
            <img src="/logo.svg" alt="AW Tech logo" className="logo big" />
            <h1>{PLATFORM_NAME}</h1>
            <p className="muted">Checking your reset link…</p>
          </div>
        </div>
      );
    }
    if (!session) {
      // The link's token did not produce a session (expired / already
      // used) — there is nothing to update, so say so and offer the
      // way back to request a fresh link.
      return (
        <div className="login-wrap">
          <div className="card login">
            <img src="/logo.svg" alt="AW Tech logo" className="logo big" />
            <h1>{PLATFORM_NAME}</h1>
            <p className="muted" style={{ textAlign: 'center', margin: 0 }}>Set a new password</p>
            <p className="err">This password reset link is invalid or has expired. Go back to sign in and tap “Forgot password?” to get a new link.</p>
            <button className="btn primary" type="button" onClick={() => void exitRecovery('')}>Back to sign in</button>
          </div>
        </div>
      );
    }
    return (
      <div className="login-wrap">
        <form
          className="card login"
          onSubmit={(e) => {
            e.preventDefault();
            void handleUpdatePassword();
          }}
        >
          <img src="/logo.svg" alt="AW Tech logo" className="logo big" />
          <h1>{PLATFORM_NAME}</h1>
          <p className="muted" style={{ textAlign: 'center', margin: 0 }}>Set a new password</p>
          <p className="muted">Choose a new password for your account (at least 6 characters). You will then sign in with it.</p>
          <label>New password<input value={newPassword} onChange={(e) => setNewPassword(e.target.value)} onKeyUp={(e) => setRecoveryCapsLock(e.getModifierState?.('CapsLock') ?? false)} onBlur={() => setRecoveryCapsLock(false)} type={showRecoveryPassword ? 'text' : 'password'} required minLength={6} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
          <label>Confirm new password<input value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} onKeyUp={(e) => setRecoveryCapsLock(e.getModifierState?.('CapsLock') ?? false)} onBlur={() => setRecoveryCapsLock(false)} type={showRecoveryPassword ? 'text' : 'password'} required minLength={6} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false} /></label>
          <button className="btn ghost small" type="button" onClick={() => setShowRecoveryPassword((v) => !v)}>{showRecoveryPassword ? 'Hide password' : 'Show password'}</button>
          {recoveryCapsLock && <p className="err">Caps Lock is on — passwords are case-sensitive.</p>}
          {authError && <p className="err">{authError}</p>}
          {authNotice && <p className="ok">{authNotice}</p>}
          <button className="btn primary" type="submit" disabled={authBusy}>{authBusy ? 'Please wait…' : 'Set new password'}</button>
          <button className="btn ghost" type="button" disabled={authBusy} onClick={() => void exitRecovery('')}>← Back to sign in</button>
        </form>
      </div>
    );
  }

  // ONE sign-in form for everyone (seller, owner, client). After auth,
  // role resolution routes each account to its own dashboard.
  function renderAuthForm(brandLookup?: SellerBrandLookup) {
    if (loginMode === 'signup') {
      return (
        <AuthForm
          brandLookup={brandLookup}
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
          passwordAutoComplete="new-password"
        >
          <button className="btn ghost" type="button" onClick={() => { setLoginMode('signin'); setPassword(''); setAuthError(''); }}>Already have an account? Sign in</button>
          <button className="btn ghost" type="button" onClick={goHome}>← Back to home</button>
        </AuthForm>
      );
    }
    return (
      <AuthForm
        brandLookup={brandLookup}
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
        <button className="btn ghost" type="button" disabled={authBusy || authEmailCooldown > 0} onClick={() => void handleForgotPassword()}>{authEmailCooldown > 0 ? `Forgot password? (wait ${authEmailCooldown}s)` : 'Forgot password?'}</button>
        <button className="btn ghost" type="button" disabled={authBusy || authEmailCooldown > 0} onClick={() => void handleResendConfirmation()}>{authEmailCooldown > 0 ? `Resend confirmation email (wait ${authEmailCooldown}s)` : 'Resend confirmation email'}</button>
        <button className="btn ghost" type="button" onClick={() => { setLoginMode('signup'); setPassword(''); setAuthError(''); setAuthNotice(''); }}>New here? Create an account</button>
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
              <button className="btn primary" onClick={goSellerDashboard}>Open dashboard</button>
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
            <button className="btn primary" onClick={() => window.location.reload()}>I already paid — check again</button>
            <button className="btn" onClick={goCheckout}>New seller — go to checkout</button>
            <button className="btn" onClick={handleSignOut}>Sign out</button>
            <button className="btn ghost" onClick={goHome}>Back to home</button>
          </div>
          <p className="muted small">Already paid? Do not pay again — check again above, or sign out and sign in with the same email after verification.</p>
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

  // Bundle sections + the separately loaded payment-links/chats
  // sections, so one failed-sections notice covers every portal read.
  function portalFailedSections(bundle: PortalBundle) {
    return [
      ...bundle.failedSections,
      ...(portalChatsFailed[bundle.client.id] ? ['chats' as const] : []),
      ...(portalLinksFailed[bundle.client.id] ? ['paymentLinks' as const] : []),
    ];
  }

  function renderPortalGate() {
    if (session === undefined) return <LoadingCard text="Loading…" />;
    // Signed-out portal link: the URL names the client, so the seller
    // behind it is known — sign-in carries that seller's brand.
    if (!session) return renderAuthForm(screen.kind === 'portal' ? { clientId: screen.clientId } : undefined);
    // Seller/admin preview: show the named client's portal read-only.
    // (Before Batch 4 this fell through to "Ask your provider for access"
    // for every seller — the portal was unreachable in real mode.)
    if (role === 'seller' || role === 'admin') {
      if (previewGate === 'unknown') return <LoadingCard text="Loading client portal…" />;
      if (previewGate === 'error') {
        return (
          <div className="card wide">
            <h2>Client portal could not be loaded</h2>
            <p className="muted">Something went wrong while loading this client's portal. Please check your connection and try again.</p>
            <div className="cta-row">
              <button className="btn primary" onClick={() => setPreviewRetry((n) => n + 1)}>Try again</button>
              <button className="btn" onClick={goDashboardByRole}>Go to my dashboard</button>
              <button className="btn" onClick={handleSignOut}>Sign out</button>
            </div>
          </div>
        );
      }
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
        bookings: previewBundle.bookings,
        support: previewBundle.support,
        paymentLinks: portalLinks[previewBundle.client.id] ?? [],
        chats: { [previewBundle.client.id]: portalChats[previewBundle.client.id] ?? [] },
      };
      return (
        <ClientPortal
          client={previewBundle.client}
          agent={previewBundle.agent}
          agents={previewBundle.agents}
          calls={previewBundle.calls}
          subscription={previewBundle.subscription}
          phoneUsage={previewBundle.phoneUsage}
          preview
          state={portalState}
          accent={accent}
          onBack={goSellerDashboard}
          onToggleAgent={portalToggleAgent}
          onSupportSend={portalSupportSend}
          toggleError={toggleError}
          backLabel="← Seller dashboard"
          onSignOut={handleSignOut}
          sellerBrand={previewBundle.sellerBrand}
          failedSections={portalFailedSections(previewBundle)}
          onRetryLoad={() => setPreviewRetry((n) => n + 1)}
        />
      );
    }
    if (portalGate === 'unknown') return <LoadingCard text="Loading your portal…" />;
    if (portalGate === 'error') {
      return (
        <div className="card wide">
          <h2>Your portal could not be loaded</h2>
          <p className="muted">Something went wrong while loading your portal. Please check your connection and try again. If it keeps happening, contact your provider.</p>
          <div className="cta-row">
            <button className="btn primary" onClick={() => setPortalRetry((n) => n + 1)}>Try again</button>
            <button className="btn" onClick={handleSignOut}>Sign out</button>
            <button className="btn ghost" onClick={goHome}>Back to home</button>
          </div>
        </div>
      );
    }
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
      bookings: portalBundle.bookings,
      support: portalBundle.support,
      paymentLinks: portalLinks[portalBundle.client.id] ?? [],
      chats: { [portalBundle.client.id]: portalChats[portalBundle.client.id] ?? [] },
    };
    return (
      <ClientPortal
        client={portalBundle.client}
        agent={portalBundle.agent}
        agents={portalBundle.agents}
        calls={portalBundle.calls}
        subscription={portalBundle.subscription}
        phoneUsage={portalBundle.phoneUsage}
        state={portalState}
        accent={accent}
        onBack={goHome}
        onToggleAgent={portalToggleAgent}
        onSupportSend={portalSupportSend}
        toggleError={toggleError}
        backLabel="← Home"
        onSignOut={handleSignOut}
        sellerBrand={portalBundle.sellerBrand}
        failedSections={portalFailedSections(portalBundle)}
        onRetryLoad={() => setPortalRetry((n) => n + 1)}
      />
    );
  }

  // ---- Screen rendering ----

  // Password recovery beats every route: a reset link must land on
  // set-new-password, never on a dashboard or "Page not found".
  if (recoveryMode) return renderRecovery();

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
    return <ClientSignup key={screen.sellerId} sellerId={screen.sellerId} demoBrand={state.brand} />;
  }

  if (screen.kind === 'sellerLanding') {
    // Keyed by seller so navigating between sellers' pages remounts
    // (fresh brand lookup + tab title) instead of reusing state.
    return (
      <SellerLanding
        key={screen.sellerId}
        sellerId={screen.sellerId}
        demoBrand={state.brand}
        onHome={goHome}
      />
    );
  }

  if (screen.kind === 'demoTest') {
    const snap = decodeDemoTestSnapshot(screen.snapshot);
    if (!snap) {
      return (
        <div className="card wide">
          <h2>Sample demo link not available</h2>
          <p className="muted">This sample link is incomplete or was copied incorrectly. Ask the seller who sent it for a fresh test link.</p>
          <div className="cta-row">
            <button className="btn" onClick={goHome}>Back to home</button>
          </div>
        </div>
      );
    }
    return (
      <TestLinkPage
        key={screen.snapshot}
        agentId={snap.agent.id}
        agent={snap.agent}
        client={snap.client}
        sources={[]}
        accent={accent}
        demoSnapshot
        onCallDone={() => { /* sample only — nothing saved */ }}
        onHome={goHome}
      />
    );
  }

  if (screen.kind === 'demoPay') {
    const snap = decodeDemoPaySnapshot(screen.snapshot);
    if (!snap) {
      return (
        <div className="card wide">
          <h2>Sample payment link not available</h2>
          <p className="muted">This sample link is incomplete or was copied incorrectly. Ask the seller who sent it for a fresh sample pay link.</p>
          <div className="cta-row">
            <button className="btn" onClick={goHome}>Back to home</button>
          </div>
        </div>
      );
    }
    return (
      <PayPage
        key={screen.snapshot}
        token=""
        state={effState}
        demoSnapshot={snap}
        onConfirmPaid={() => true}
        onHome={goHome}
      />
    );
  }

  if (screen.kind === 'pay') {
    return (
      <PayPage
        key={screen.token}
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
        key={screen.agentId}
        agentId={screen.agentId}
        demoAgent={agent}
        demoClient={client}
        demoSources={state.knowledgeSources}
        accent={accent}
        demoBrand={state.brand}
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
        key={screen.agentId}
        agentId={screen.agentId}
        agent={agent}
        client={client}
        sources={state.knowledgeSources}
        accent={accent}
        demoBrand={state.brand}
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

  if (screen.kind === 'demo') {
    return <DemoDashboard onGetStarted={goCheckout} onHome={goHome} />;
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

  if (screen.kind === 'marketing') {
    return (
      <Marketing
        key={screen.slug}
        slug={screen.slug}
        settings={state.settings}
        onHome={goHome}
        onSignIn={() => goLogin('signin')}
        onGetStarted={goCheckout}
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
            goSellerDashboard();
          }}
        >
          <img src="/logo.svg" alt="AW Tech logo" className="logo big" />
          <h1>{PLATFORM_NAME}</h1>
          <p className="muted" style={{ textAlign: 'center', margin: 0 }}>Seller Login</p>
          <p className="muted">This is a demo login — no real account is created, and your data stays in this browser. Real sign-in with Supabase Auth arrives in Phase 2.</p>
          <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required /></label>
          <label>Password<input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="Any password works in the demo" /></label>
          {authError && <p className="err">{authError}</p>}
          {authNotice && <p className="ok">{authNotice}</p>}
          <button className="btn primary" type="submit">Open dashboard</button>
          <button className="btn ghost" type="button" onClick={() => void handleForgotPassword()}>Forgot password?</button>
          <button className="btn ghost" type="button" onClick={goHome}>← Back to landing page</button>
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
        key={screen.clientId}
        client={client}
        agent={agent}
        agents={state.agents.filter((a) => a.clientId === client.id)}
        state={state}
        accent={accent}
        onBack={goSellerDashboard}
        canToggleAgent
        onToggleAgent={toggleAgent}
        onSupportSend={async (clientId, text) => {
          supportSend(clientId, text);
          return true;
        }}
        onSignOut={goHome}
        sellerBrand={brandFromLocalBrand(state.brand)}
      />
    );
  }

  // Seller-only screens: dashboard, widget demo, test call.
  if (isRealMode) {
    if (session === undefined) return <LoadingCard text="Loading…" />;
    if (!session || role !== 'seller') return renderAccountGate();
  }

  if (screen.kind === 'widget' || screen.kind === 'call') {
    const { client, agent } = findClientAgent(screen.clientId, screen.agentId);
    if (!client || !agent) {
      return (
        <div className="card wide">
          <p>No agent has been created for this client yet. Create one under AI Agents first.</p>
          <button className="btn" onClick={goSellerDashboard}>Back to dashboard</button>
        </div>
      );
    }
    if (screen.kind === 'widget') {
      return (
        <WidgetDemo
          key={agent.id}
          client={client}
          agent={agent}
          sources={effState.knowledgeSources}
          accent={accent}
          messages={state.chatsByAgent?.[agent.id] ?? []}
          onMessages={(msgs) => setChats(client.id, msgs, agent.id)}
          onLead={(name, phone, note, collectedData) => addLead(client.id, agent.id, name, phone, note, collectedData)}
          onBack={goSellerDashboard}
        />
      );
    }
    return (
      <TestCall
        key={`${agent.id}:${screen.dialledNumber ?? ''}`}
        client={client}
        agent={agent}
        sources={effState.knowledgeSources}
        accent={accent}
        dialledNumber={screen.dialledNumber}
        onClose={goSellerDashboard}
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
      sellerExpiresAt={sellerRow?.expires_at ?? null}
      onRenew={goCheckout}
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
      onUpdateSource={(src) => setState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.map((x) => (x.id === src.id ? src : x)) }))}
      onAddAgentLead={(agentId, clientId, name, phone, note) => addLead(clientId, agentId, name, phone, note)}
      onUpdateLeadStatus={(leadId, status) => setState((s) => ({ ...s, leads: s.leads.map((l) => (l.id === leadId ? { ...l, status } : l)) }))}
      onToggleSource={toggleSource}
      onDeleteSource={deleteSource}
      onAddPayment={addPayment}
      onCreatePaymentLink={createPaymentLink}
      onCancelPaymentLink={cancelPaymentLink}
      onVerifyPayment={verifyPayment}
      onVerifyPaymentLink={verifyPaymentLink}
      onAddPhoneSetup={addPhoneSetup}
      onDeletePhoneSetup={deletePhoneSetup}
      onOpenWidget={(clientId, agentId) => openOverlay({ kind: 'widget', clientId, agentId })}
      onOpenCall={(clientId, agentId, dialledNumber) => { if (dialledNumber) lastDialledRef.current[clientId] = dialledNumber; openOverlay({ kind: 'call', clientId, agentId, dialledNumber }); }}
      lastDialledByClient={lastDialledRef.current}
      onOpenPortal={(clientId) => { portalFromDashboardRef.current = true; window.location.hash = `#/portal/${clientId}`; window.scrollTo({ top: 0, behavior: 'auto' }); setScreen({ kind: 'portal', clientId }); }}
      onOpenLanding={goHome}
      onRealState={setSellerState}
      callSyncError={callSyncError || undefined}
      onJoinCommunity={joinCommunity}
      onLogout={isRealMode ? handleSignOut : goHome}
    />
  );
}
