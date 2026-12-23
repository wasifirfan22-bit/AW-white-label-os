import { useEffect, useRef, useState } from 'react';
import type { Agent, AppState, Client, DemoCall } from '../lib/types';
import type { PortalCall, PortalPhoneUsage, PortalSection, PortalSubscription } from '../lib/realData';
import { formatCents } from '../lib/phoneBilling';
import { paymentLinkFor, testLinkFor } from '../components/AgentStudio';
import { demoPayLinkFor, demoTestLinkFor } from '../lib/demoLinks';
import { formatMinutes } from '../lib/usage';
import { formatMoney, sellerCurrency } from '../lib/config';
import { formatPkrMinor, formatUsdMinor } from '../lib/sellerWallet';
import SellerBrandMark from '../components/SellerBrandMark';
import type { SellerBrand } from '../lib/sellerBrand';
import { subscriptionStatusLabel } from '../lib/expiry';
import { clearTabDraft, loadTabDraft, saveTabDraft } from '../lib/drafts';

/** Payment-link status in the CLIENT's words. The seller list label
 *  (sellerFlowGuard) is written for the seller and reads as an
 *  instruction to someone else when shown in the portal. */
function clientPaymentStatusLabel(status: string): string {
  switch (status) {
    case 'active': return 'Waiting for payment';
    case 'claimed': return 'Waiting for your seller to verify';
    case 'paid': return 'Paid';
    case 'cancelled': return 'Cancelled';
    case 'refunded': return 'Refunded';
    case 'disputed': return 'Disputed — under review';
    default: return 'Status unavailable — ask your seller';
  }
}

/** Booking status in the client's words (stored values are lowercase
 *  internal tags: booked/confirmed/cancelled). */
function bookingStatusLabel(status: string): string {
  switch (status) {
    case 'booked': return 'Booked';
    case 'confirmed': return 'Confirmed';
    case 'cancelled': return 'Cancelled';
    default: return 'Status unavailable — ask your seller';
  }
}

/** Stored payment-method tags in the client's words ('Bank' alone
 *  reads as a fragment next to the amount). */
function paymentMethodLabel(method: string): string {
  switch (method) {
    case 'Bank': return 'Bank transfer';
    case 'Card': return 'Card';
    case 'Safepay': return 'Card via Safepay';
    case 'Other': return 'Other — ask your seller';
    default: return method;
  }
}

/** Collected-field keys are internal camelCase (partySize); show the
 *  client readable words instead. */
function collectedKeyLabel(key: string): string {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').trim();
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key;
}

function formatAtDisplay(at: string): string {
  // Date-only stamps carry no time: show the date alone instead of an
  // invented local time; impossible dates stay raw, never rolled over.
  const dateOnly = at.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const d = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    const valid = d.getFullYear() === Number(dateOnly[1])
      && d.getMonth() === Number(dateOnly[2]) - 1 && d.getDate() === Number(dateOnly[3]);
    return valid ? d.toLocaleDateString('en-GB') : at;
  }
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString('en-GB');
}

/** Date-only values (subscription period end) must not shift a day
 *  with the viewer's timezone, and never show as a raw ISO string. */
function formatDateOnlyDisplay(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v);
  if (!m) return formatAtDisplay(v);
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const valid = d.getFullYear() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1
    && d.getDate() === Number(m[3]);
  return valid ? d.toLocaleDateString('en-GB') : v;
}

/** Structured booking instant in the timezone it was booked in, so
 *  "Tomorrow at 4 PM" also shows the exact date/time + zone instead of
 *  leaving the client to guess which day/timezone was meant. */
function formatAppointmentAt(at: string | null | undefined, tz: string | null | undefined): string {
  if (!at) return '';
  const d = new Date(at);
  if (Number.isNaN(d.getTime())) return '';
  try {
    const zone = tz || undefined;
    return `${d.toLocaleString('en-GB', { timeZone: zone })}${zone ? ` (${zone.replace(/_/g, ' ')})` : ''}`;
  } catch {
    return d.toLocaleString('en-GB');
  }
}

/** Subscription rows are inserted 'active' and never flipped when the
 *  period passes, so a past period end must not read "Active · valid
 *  until <past date>". Date-only compare in local time. */
function subscriptionEnded(periodEnd: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(periodEnd);
  if (!m) return false;
  const end = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return end.getTime() < today.getTime();
}

interface Props {
  client: Client;
  agent: Agent | undefined;
  agents?: Agent[];
  calls?: PortalCall[];
  subscription?: PortalSubscription | null;
  /** DELTA #19: real phone usage cost, shown only when rows exist. */
  phoneUsage?: PortalPhoneUsage | null;
  preview?: boolean;
  state: AppState;
  accent: string;
  onBack: () => void;
  onToggleAgent: (agentId: string) => void;
  /** True only where the toggle can really save (demo sandbox / local
   *  demo portal). A real client's agent status is seller-managed
   *  (select-only RLS), so the portal explains that instead of showing
   *  a button that always fails. */
  canToggleAgent?: boolean;
  onSupportSend: (clientId: string, text: string) => Promise<boolean>;
  toggleError?: string;
  backLabel?: string;
  onSignOut?: () => void;
  /** Wave 6: the seller's white-label brand for the portal header.
   *  Absent / platform fallback = previous unbranded header. */
  sellerBrand?: SellerBrand;
  /** Real-mode sections whose load failed. Those sections say "could
   *  not be loaded" instead of pretending nothing exists yet. Absent
   *  in demo/local portals, which load from local state. 'chats' and
   *  'paymentLinks' load separately from the portal bundle (App), so
   *  they join the same notice from there. */
  failedSections?: (PortalSection | 'chats' | 'paymentLinks')[];
  /** Reload the portal data (real mode). Shown with the load-failure
   *  notice; must actually refetch, not just dismiss the notice. */
  onRetryLoad?: () => void;
}

/** Failed-section names in the client's words, for the load notice. */
const FAILED_SECTION_LABELS: Record<PortalSection | 'chats' | 'paymentLinks', string> = {
  agents: 'your agents',
  leads: 'leads',
  bookings: 'bookings',
  support: 'support messages',
  calls: 'calls',
  subscription: 'billing',
  chats: 'chat transcripts',
  paymentLinks: 'payment links',
};

export default function ClientPortal({ client, agent, agents, calls, subscription, phoneUsage, preview, state, onBack, onToggleAgent, canToggleAgent, onSupportSend, toggleError, backLabel, onSignOut, sellerBrand, failedSections, onRetryLoad }: Props) {
  const failed = new Set<PortalSection | 'chats' | 'paymentLinks'>(failedSections ?? []);
  const allAgents = agents && agents.length > 0 ? agents : agent ? [agent] : [];
  const chats = state.chats[client.id] ?? [];
  const localCalls = state.calls.filter((c) => c.clientId === client.id);
  const leads = state.leads.filter((l) => l.clientId === client.id);
  const bookings = (state.bookings ?? []).filter((b) => b.clientId === client.id);
  const support = state.support.filter((s) => s.clientId === client.id);
  // Chat SESSIONS, not user messages: the agent counter counts
  // sessions; a transcript with no counter yet is at least 1 session.
  const chatSessions = chats.some((m) => m.role === 'user') ? 1 : 0;
  const activeBookings = bookings.filter((b) => b.status !== 'cancelled');
  const cancelledBookings = bookings.length - activeBookings.length;
  // Unsent support message survives reload/return (per client);
  // cleared only after the seller actually receives it.
  const [supportDraft, setSupportDraft] = useState(
    () => loadTabDraft<{ text: string }>('portal-support', client.id)?.text ?? '',
  );
  const supportClientRef = useRef(client.id);
  useEffect(() => {
    // On a client switch this effect runs before the reset effect
    // below, still holding the previous client's draft — never save
    // it under the new client's id.
    if (!preview && supportClientRef.current === client.id) {
      saveTabDraft('portal-support', client.id, { text: supportDraft }, !supportDraft.trim());
    }
  }, [preview, client.id, supportDraft]);
  const [supportMsg, setSupportMsg] = useState('');
  const [supportFailed, setSupportFailed] = useState(false);
  const [supportSending, setSupportSending] = useState(false);
  const supportLatchRef = useRef(false);
  const supportInputRef = useRef<HTMLInputElement>(null);
  // Seller preview can switch clients without unmounting (App renders
  // the preview portal unkeyed): the previous client's unsent draft
  // and send result must not carry into — or be saved under — the
  // next client's portal.
  useEffect(() => {
    if (supportClientRef.current === client.id) return;
    supportClientRef.current = client.id;
    setSupportDraft(loadTabDraft<{ text: string }>('portal-support', client.id)?.text ?? '');
    setSupportMsg('');
    setSupportFailed(false);
  }, [client.id]);

  // Test-call leads are the visible call activity until real telephony
  // writes rows to the calls table (Phase 2). Show both, honestly labelled.
  const testCallLeads = leads.filter((l) => l.note.startsWith('Lead from test call'));
  const totalCalls = allAgents.reduce((sum, a) => sum + (a.callsCount || 0), 0);
  const totalChats = allAgents.reduce((sum, a) => sum + (a.chatsCount || 0), 0);
  // Usage (Step 4): real minutes from saved call rows only — never
  // estimated. In real mode the rows arrive via the `calls` prop; in demo
  // mode they live in state.calls.
  // One source for Usage AND the Calls list: real rows via the prop,
  // demo/local sample records from state. The list used to read only
  // the prop, so demo portals showed counts + minutes but
  // "No calls yet" (retest 2026-12-16).
  const usageCallRows: PortalCall[] = calls && calls.length > 0
    ? calls
    : localCalls.map((c) => ({
        id: c.id, caller: c.caller, summary: c.summary, at: c.at,
        durationSec: c.durationSec, recordingUrl: c.recordingUrl ?? null,
      }));
  const usageCallSec = usageCallRows.reduce((n, c) => n + Math.max(0, c.durationSec || 0), 0);
  const usageCalls = Math.max(totalCalls, usageCallRows.length);
  const usageChats = Math.max(totalChats, chatSessions);

  return (
    <div className="portal">
      <div className="row-actions">
        <button className="btn ghost" onClick={onBack}>{backLabel ?? '← Seller dashboard'}</button>
        {onSignOut && <button className="btn ghost" onClick={onSignOut}>Sign out</button>}
      </div>
      {preview && (
        <div className="card wide">
          <p className="muted" style={{ margin: 0 }}>
            <strong>Preview — you are viewing this portal as the seller.</strong> This is exactly what {client.businessName} sees
            after signing in. Changes here are disabled in preview.
          </p>
        </div>
      )}
      {sellerBrand?.isSellerBrand && <SellerBrandMark brand={sellerBrand} size="small" align="left" />}
      <h1 style={{ overflowWrap: 'anywhere' }}>{client.businessName}</h1>
      {failed.size > 0 && (
        <div className="card wide" role="alert">
          <p style={{ margin: 0 }}>
            <strong>Some of your portal information could not be loaded</strong> ({[...failed].map((s) => FAILED_SECTION_LABELS[s]).join(', ')}).
            Those sections below may look empty, but that does not mean your data is gone — please try again.
            If it keeps happening, contact your seller.
          </p>
          {onRetryLoad && (
            <div className="cta-row">
              <button className="btn primary" onClick={onRetryLoad}>Try again</button>
            </div>
          )}
        </div>
      )}
      {/* Skip empty/'—' placeholders instead of "— · —" under the name. */}
      {[client.city, client.phone].filter((v) => v && v.trim() && v.trim() !== '—').length > 0 && (
        <p className="muted">{[client.city, client.phone].filter((v) => v && v.trim() && v.trim() !== '—').join(' · ')}</p>
      )}

      <div className="card wide">
        <h2>Your AI agents ({allAgents.length})</h2>
        {allAgents.length === 0 ? (
          failed.has('agents')
            ? <p className="muted">Your agents could not be loaded. Please use Try again above.</p>
            : <p className="muted">No agent created yet. Your seller will set one up for you.</p>
        ) : (
          <ul className="list">
            {allAgents.map((a) => (
              <li key={a.id} className="client-row">
                <div className="client-main">
                  <strong>{a.name}</strong> · {a.status === 'active' ? 'ON' : a.status === 'paused' ? 'Paused' : 'Draft'}
                  <div className="muted small">
                    {[a.agentType === 'both' ? 'Call agent + Chatbot' : a.agentType === 'voice' ? 'Call agent' : 'Chatbot', a.industry?.trim()].filter(Boolean).join(' · ')}
                  </div>
                  <div className="muted">Chats: {a.chatsCount ?? 0} · Calls: {a.callsCount ?? 0}</div>
                  {a.status === 'active' ? (
                    <div className="row-actions">
                      <a className="btn small" href={a.demo ? demoTestLinkFor(a, client) : testLinkFor(a.id)} target="_blank" rel="noreferrer">Test my agent</a>
                    </div>
                  ) : !preview && (
                    <div className="muted small">The test link opens once this agent is ON — message your seller in Support below if it should be on.</div>
                  )}
                </div>
                {canToggleAgent && !preview && (
                  <button className="btn small" onClick={() => onToggleAgent(a.id)}>
                    {a.status === 'active' ? 'Turn agent off' : 'Turn agent on'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {!canToggleAgent && !preview && allAgents.length > 0 && (
          <p className="muted small">Turning an agent on or off is managed by your seller — message them in Support below if you need a change.</p>
        )}
        <p className="muted">Total chats: {usageChats} · Total calls: {usageCalls} · Bookings: {activeBookings.length}{cancelledBookings > 0 ? ` (${cancelledBookings} cancelled)` : ''}</p>
        {toggleError && <p className="err" role="alert">{toggleError}</p>}
      </div>

      <div className="card wide">
        <h2>Usage</h2>
        <p>
          <strong>{formatMinutes(usageCallSec)}</strong> of calls · <strong>{usageCalls}</strong> calls · <strong>{usageChats}</strong> chat sessions · <strong>{activeBookings.length}</strong> bookings{cancelledBookings > 0 ? <> · <strong>{cancelledBookings}</strong> cancelled</> : null} · <strong>{leads.length}</strong> leads
        </p>
        <p className="muted small">Counted from your real calls and chats only — nothing here is estimated. Call minutes come from the saved call records.</p>
        {phoneUsage && (
          <p>
            Phone usage: <strong>{phoneUsage.minutesBilled} billed minutes</strong>
            {phoneUsage.smsCount > 0 && <> · <strong>{phoneUsage.smsCount} SMS</strong></>}
            {' '}· usage cost <strong>{formatCents(phoneUsage.chargeCents)}</strong>
            <span className="muted small"> (at your seller's per-minute rate)</span>
          </p>
        )}
      </div>

      <div className="card wide">
        <h2>Calls</h2>
        {usageCallRows.length > 0 ? (
          <ul className="list">
            {usageCallRows.map((c) => (
              <li key={c.id}>
                <strong>{c.caller}</strong> · {formatAtDisplay(c.at)}
                {c.summary && <div className="muted">{c.summary.replace(/^Lead from test call: /, 'Test call — ')}</div>}
                {c.durationSec > 0 && <div className="muted small">Duration: {formatMinutes(c.durationSec)}</div>}
                {c.recordingUrl ? (
                  <audio controls src={c.recordingUrl} preload="none" style={{ width: '100%', marginTop: 6 }}>
                    Your browser cannot play this recording.
                  </audio>
                ) : (
                  <div className="muted small">Recording not available yet — audio recordings arrive with real phone calls.</div>
                )}
              </li>
            ))}
          </ul>
        ) : testCallLeads.length > 0 ? (
          <ul className="list">
            {testCallLeads.map((l) => (
              <li key={l.id}>
                <strong>{l.name}</strong> · {l.phone} · {formatAtDisplay(l.at)}
                <div className="muted">Test call — {l.note.replace(/^Lead from test call: /, '')}</div>
              </li>
            ))}
          </ul>
        ) : (
          failed.has('calls')
            ? <p className="muted">Your calls could not be loaded. Please use Try again above.</p>
            : <p className="muted">No calls yet. When someone calls your agent, the call will appear here. Real phone calls are Setup pending until your seller connects a phone number; test calls appear here as soon as they happen.</p>
        )}
      </div>

      <div className="card wide">
        <h2>Chats</h2>
        {chats.length === 0 ? (
          failed.has('chats')
            ? <p className="muted">Your chat transcripts could not be loaded. Please use Try again above.</p>
            : <p className="muted">No chats yet. When a visitor chats with your website chatbot, the conversation will appear here.</p>
        ) : (
          <>
            <p className="muted small">Latest {Math.min(chats.length, 50)} saved messages, oldest first. Total chats above counts chat sessions; this list shows the saved transcript messages.</p>
            <div className="transcript">
              {chats.slice(-50).map((m, i) => (
                <div key={`${m.at}-${i}`} className={`bubble ${m.role === 'user' ? 'user' : 'agent'}`}>
                  <strong>{m.role === 'user' ? 'Visitor' : 'Agent'}:</strong> {m.text}
                  {m.at && <div className="muted small">{formatAtDisplay(m.at)}</div>}
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="card wide">
        <h2>Bookings ({activeBookings.length}{cancelledBookings > 0 ? ` · ${cancelledBookings} cancelled` : ''})</h2>
        {bookings.length === 0 ? (
          failed.has('bookings')
            ? <p className="muted">Your bookings could not be loaded. Please use Try again above.</p>
            : <p className="muted">No bookings yet. When a visitor books through your agent, the booking will appear here.</p>
        ) : (
          <ul className="list">
            {bookings.map((b) => (
              <li key={b.id} className="client-row">
                <div className="client-main">
                  <strong>{b.name}</strong> · {b.phone} <span className="tag">{bookingStatusLabel(b.status)}</span>
                  <div className="muted">{b.service ? `${b.service} · ` : ''}{b.appointment}</div>
                  {formatAppointmentAt(b.appointmentAt, b.appointmentTimezone) && (
                    <div className="muted small">Appointment time: {formatAppointmentAt(b.appointmentAt, b.appointmentTimezone)}</div>
                  )}
                  <div className="muted small">Received {formatAtDisplay(String(b.at))}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card wide">
        <h2>Billing</h2>
        <p>
          {client.monthlyPrice > 0
            ? <strong>Monthly price: {formatMoney(client.monthlyPrice, sellerCurrency())}</strong>
            : <strong>Monthly price: not set yet</strong>}
          {client.monthlyPrice > 0 ? null : <span className="muted"> — your seller has not set a monthly price for this account yet.</span>}
        </p>
        {subscription ? (
          subscriptionEnded(subscription.periodEnd) ? (
            <p className="muted">
              Subscription: Ended {formatDateOnlyDisplay(subscription.periodEnd)}{subscription.amountPkr > 0 ? ` · ${formatMoney(subscription.amountPkr, sellerCurrency())}` : ''} — please ask your seller in Support below about renewing, or use a payment link from them if they sent one.
            </p>
          ) : subscription.status !== 'active' ? (
            // Cancelled/other stored status with a future period end
            // must not read "valid until <future date>".
            <p className="muted">
              Subscription: {subscriptionStatusLabel(subscription.status, subscription.periodEnd)}{subscription.amountPkr > 0 ? ` · ${formatMoney(subscription.amountPkr, sellerCurrency())}` : ''} — please ask your seller in Support below if you need this restored or renewed.
            </p>
          ) : (
            <p className="muted">
              Subscription: {subscriptionStatusLabel(subscription.status, subscription.periodEnd)}{subscription.amountPkr > 0 ? ` · ${formatMoney(subscription.amountPkr, sellerCurrency())}` : ''} · valid until {formatDateOnlyDisplay(subscription.periodEnd)}
            </p>
          )
        ) : (
          failed.has('subscription')
            ? <p className="muted">Your subscription could not be loaded. Please use Try again above.</p>
            : <p className="muted">No subscription record yet — your seller manages billing. Ask them in Support below if you need an invoice.</p>
        )}
        {failed.has('paymentLinks') && state.paymentLinks.filter((l) => l.clientId === client.id).length === 0 && (
          <>
            <h3>Payment links from your seller</h3>
            <p className="muted">Your payment links could not be loaded. Please use Try again above — if your seller sent you a payment link, it has not disappeared.</p>
          </>
        )}
        {state.paymentLinks.filter((l) => l.clientId === client.id).length > 0 && (
          <>
            <h3>Payment links from your seller</h3>
            <ul className="list">
              {state.paymentLinks.filter((l) => l.clientId === client.id).map((l) => (
                <li key={l.id} className="client-row">
                  <div className="client-main">
                    {/* Safepay amountPkr is the PKR charge: show the USD
                        price + PKR charged, like the seller Payments
                        list. No USD snapshot = PKR charge only, never
                        the PKR number with a $ sign. The subscription
                        amount above is already USD once verified, so it
                        is rendered as-is (no second conversion). */}
                    <strong>{l.method === 'Safepay'
                      ? (l.amountUsdMinor
                        ? `${formatUsdMinor(l.amountUsdMinor)} (charged ${formatPkrMinor(l.amountPkrMinor ?? l.amountPkr * 100)})`
                        : `${formatPkrMinor(l.amountPkrMinor ?? l.amountPkr * 100)} charged (USD price not recorded)`)
                      : formatMoney(l.amountPkr, l.currency ?? sellerCurrency())}</strong> — {l.label} <span className="tag">{clientPaymentStatusLabel(l.status)}</span>
                    <div className="muted">{paymentMethodLabel(l.method)} · {formatAtDisplay(l.createdAt)}</div>
                  </div>
                  {l.status === 'active' ? (
                    <div className="row-actions">
                      <a className="btn small" href={l.demo ? demoPayLinkFor(l, client.businessName) : paymentLinkFor(l.token)} target="_blank" rel="noreferrer">{l.demo ? 'Open sample pay link' : 'Pay now'}</a>
                    </div>
                  ) : (
                    <div className="muted small">
                      {l.status === 'claimed'
                        ? 'You told your seller you paid — they will verify it. Please do not pay again.'
                        : l.status === 'paid'
                          ? 'Paid — nothing more to pay on this link.'
                          : 'This link is not open for payment — ask your seller if you need a new one.'}
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="card wide">
        <h2>Leads</h2>
        {leads.length === 0 ? (
          failed.has('leads')
            ? <p className="muted">Your leads could not be loaded. Please use Try again above.</p>
            : <p className="muted">No leads yet. When a visitor leaves their details through your chat widget or a test call, the lead will appear here.</p>
        ) : (
          <ul className="list">
            {leads.map((l) => (
              <li key={l.id}>
                <strong>{l.name}</strong> · {l.phone} {l.demo && <span className="tag">Demo</span>}
                <div className="muted">{formatAtDisplay(l.at)} — {l.note}</div>
                {l.collectedData && Object.entries(l.collectedData).some(([k, v]) => v?.trim() && !['name', 'phone'].includes(k.toLowerCase())) && (
                  <div className="collected">
                    {Object.entries(l.collectedData)
                      .filter(([k, v]) => v?.trim() && !['name', 'phone'].includes(k.toLowerCase()))
                      .map(([k, v]) => <span key={k} className="tag">{collectedKeyLabel(k)}: {v}</span>)}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card wide">
        <h2>Support</h2>
        <p className="muted">Message your seller here.</p>
        <div className="transcript">
          {support.length === 0 && (failed.has('support')
            ? <p className="muted">Your support messages could not be loaded. Please use Try again above — you can still send a new message below.</p>
            : <p className="muted">No messages yet.</p>)}
          {support.map((s) => (
            <div key={s.id} className={`bubble ${s.from === 'client' ? 'user' : 'agent'}`}>
              <strong>{s.from === 'client' ? 'You' : 'Seller'}:</strong> {s.text}
              <div className="muted small">{formatAtDisplay(s.at)}</div>
            </div>
          ))}
        </div>
        {!preview && (
          <form
            className="widget-input inline"
            onSubmit={async (e) => {
              e.preventDefault();
              if (supportLatchRef.current || !supportDraft.trim()) return;
              supportLatchRef.current = true;
              setSupportSending(true);
              try {
                const ok = await onSupportSend(client.id, supportDraft.trim());
                if (!ok) {
                  setSupportFailed(true);
                  setSupportMsg('Message could not be sent — your text is still here. Please try again.');
                  return;
                }
                setSupportDraft('');
                clearTabDraft('portal-support', client.id);
                setSupportFailed(false);
                setSupportMsg('Message sent to your seller. It will appear in the Support tab of the seller dashboard.');
              } catch {
                setSupportFailed(true);
                setSupportMsg('Message could not be sent — your text is still here. Please try again.');
              } finally {
                supportLatchRef.current = false;
                setSupportSending(false);
                // The input was disabled while sending, which drops
                // focus to the page top — put it back for the next
                // message instead of making the client hunt for it.
                window.requestAnimationFrame(() => supportInputRef.current?.focus());
              }
            }}
          >
            <input ref={supportInputRef} value={supportDraft} disabled={supportSending} maxLength={2000} onChange={(e) => { setSupportDraft(e.target.value); setSupportMsg(''); setSupportFailed(false); }} placeholder="e.g. I would like to change the agent's hours…" aria-label="Support message" />
            <button type="submit" disabled={supportSending || !supportDraft.trim()}>{supportSending ? 'Sending…' : 'Send'}</button>
          </form>
        )}
        {/* No silent truncation: warn before the 2000-char cap bites. */}
        {!preview && supportDraft.length > 1800 && (
          <p className="muted small">{supportDraft.length}/2000 characters{supportDraft.length >= 2000 ? ' — maximum reached, extra text will not be added.' : ''}</p>
        )}
        {supportMsg && <p className={supportFailed ? 'err' : 'ok'} role={supportFailed ? 'alert' : 'status'}>{supportMsg}</p>}
      </div>
    </div>
  );
}
