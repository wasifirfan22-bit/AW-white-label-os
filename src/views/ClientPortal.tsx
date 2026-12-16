import { useState } from 'react';
import type { Agent, AppState, Client, DemoCall } from '../lib/types';
import type { PortalCall, PortalPhoneUsage, PortalSubscription } from '../lib/realData';
import { formatCents } from '../lib/phoneBilling';
import { paymentLinkFor, testLinkFor } from '../components/AgentStudio';
import { demoPayLinkFor, demoTestLinkFor } from '../lib/demoLinks';
import { formatMinutes } from '../lib/usage';
import { formatMoney, sellerCurrency } from '../lib/config';
import SellerBrandMark from '../components/SellerBrandMark';
import type { SellerBrand } from '../lib/sellerBrand';

function formatAtDisplay(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString('en-GB');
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
  onSupportSend: (clientId: string, text: string) => Promise<boolean>;
  toggleError?: string;
  backLabel?: string;
  onSignOut?: () => void;
  /** Wave 6: the seller's white-label brand for the portal header.
   *  Absent / platform fallback = previous unbranded header. */
  sellerBrand?: SellerBrand;
}

export default function ClientPortal({ client, agent, agents, calls, subscription, phoneUsage, preview, state, onBack, onToggleAgent, onSupportSend, toggleError, backLabel, onSignOut, sellerBrand }: Props) {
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
  const [supportDraft, setSupportDraft] = useState('');
  const [supportMsg, setSupportMsg] = useState('');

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
      <h1>{client.businessName}</h1>
      <p className="muted">{client.city} · {client.phone}</p>

      <div className="card wide">
        <h2>Your AI agents ({allAgents.length})</h2>
        {allAgents.length === 0 ? (
          <p className="muted">No agent created yet. Your seller will set one up for you.</p>
        ) : (
          <ul className="list">
            {allAgents.map((a) => (
              <li key={a.id} className="client-row">
                <div className="client-main">
                  <strong>{a.name}</strong> · {a.status === 'active' ? 'ON' : a.status === 'paused' ? 'Paused' : 'Draft'}
                  <div className="muted small">
                    {a.agentType === 'both' ? 'Call agent + Chatbot' : a.agentType === 'voice' ? 'Call agent' : 'Chatbot'} · {a.industry}
                  </div>
                  <div className="muted">Chats: {a.chatsCount} · Calls: {a.callsCount}</div>
                  {a.status === 'active' && (
                    <div className="row-actions">
                      <a className="btn small" href={a.demo ? demoTestLinkFor(a, client) : testLinkFor(a.id)} target="_blank" rel="noreferrer">Test my agent</a>
                    </div>
                  )}
                </div>
                {!preview && (
                  <button className="btn small" onClick={() => onToggleAgent(a.id)}>
                    {a.active ? 'Turn agent off' : 'Turn agent on'}
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        <p className="muted">Total chats: {usageChats} · Total calls: {usageCalls} · Bookings: {activeBookings.length}{cancelledBookings > 0 ? ` (${cancelledBookings} cancelled)` : ''}</p>
        {toggleError && <p className="err">{toggleError}</p>}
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
            <span className="muted small"> (per billed minute, charged by your provider)</span>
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
                {c.summary && <div className="muted">{c.summary}</div>}
                {c.durationSec > 0 && <div className="muted small">Duration: {formatMinutes(c.durationSec)}</div>}
                {c.recordingUrl ? (
                  <audio controls src={c.recordingUrl} preload="none" style={{ width: '100%', marginTop: 6 }}>
                    Your browser cannot play this recording.
                  </audio>
                ) : (
                  <div className="muted small">Recording not available yet — audio recordings arrive with real phone calls (Setup pending — telephony provider keys).</div>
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
          <p className="muted">No calls yet. When someone calls your agent, the call will appear here. Real phone calls are Setup pending until telephony provider keys are connected; test calls appear here as soon as they happen.</p>
        )}
      </div>

      <div className="card wide">
        <h2>Chats</h2>
        {chats.length === 0 ? (
          <p className="muted">No chats yet. When a visitor chats with your website chatbot, the conversation will appear here.</p>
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
          <p className="muted">No bookings yet. When a visitor books through your agent, the booking will appear here.</p>
        ) : (
          <ul className="list">
            {bookings.map((b) => (
              <li key={b.id} className="client-row">
                <div className="client-main">
                  <strong>{b.name}</strong> · {b.phone} <span className="tag">{b.status}</span>
                  <div className="muted">{b.service ? `${b.service} · ` : ''}{b.appointment}</div>
                  <div className="muted small">Received {String(b.at).slice(0, 16).replace('T', ' ')}</div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card wide">
        <h2>Billing</h2>
        <p>
          <strong>Monthly price: {formatMoney(client.monthlyPrice, sellerCurrency())}</strong>
        </p>
        {subscription ? (
          <p className="muted">
            Subscription: {subscription.status} · {formatMoney(subscription.amountPkr, sellerCurrency())} · valid until {subscription.periodEnd}
          </p>
        ) : (
          <p className="muted">No subscription record yet — your seller manages billing. Ask them in Support below if you need an invoice.</p>
        )}
        {state.paymentLinks.filter((l) => l.clientId === client.id).length > 0 && (
          <>
            <h3>Payment links from your seller</h3>
            <ul className="list">
              {state.paymentLinks.filter((l) => l.clientId === client.id).map((l) => (
                <li key={l.id} className="client-row">
                  <div className="client-main">
                    <strong>{formatMoney(l.amountPkr, l.currency ?? sellerCurrency())}</strong> — {l.label} <span className="tag">{l.status}</span>
                    <div className="muted">{l.method} · {l.createdAt}</div>
                  </div>
                  {l.status === 'active' && (
                    <div className="row-actions">
                      <a className="btn small" href={l.demo ? demoPayLinkFor(l, client.businessName) : paymentLinkFor(l.token)} target="_blank" rel="noreferrer">{l.demo ? 'Open sample pay link' : 'Pay now'}</a>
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
          <p className="muted">No leads yet. When a visitor books through your chat widget, the lead will appear here.</p>
        ) : (
          <ul className="list">
            {leads.map((l) => (
              <li key={l.id}>
                <strong>{l.name}</strong> · {l.phone} {l.demo && <span className="tag">Demo</span>}
                <div className="muted">{formatAtDisplay(l.at)} — {l.note}</div>
                {l.collectedData && Object.keys(l.collectedData).length > 0 && (
                  <div className="collected">
                    {Object.entries(l.collectedData).map(([k, v]) => <span key={k} className="tag">{k}: {v}</span>)}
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
          {support.length === 0 && <p className="muted">No messages yet.</p>}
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
              if (!supportDraft.trim()) return;
              const ok = await onSupportSend(client.id, supportDraft.trim());
              if (!ok) {
                setSupportMsg('Message could not be sent. Please try again.');
                return;
              }
              setSupportDraft('');
              setSupportMsg('Message sent to your seller. It will appear in the Support tab of the seller dashboard.');
            }}
          >
            <input value={supportDraft} onChange={(e) => setSupportDraft(e.target.value)} placeholder="e.g. I would like to change the agent's hours…" aria-label="Support message" />
            <button type="submit">Send</button>
          </form>
        )}
        {supportMsg && <p className="ok">{supportMsg}</p>}
      </div>
    </div>
  );
}
