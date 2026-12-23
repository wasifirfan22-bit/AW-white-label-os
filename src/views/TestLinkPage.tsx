import { useEffect, useRef, useState } from 'react';
import TestCall from './TestCall';
import type { Agent, Brand, CallDoneResult, ChatMessage, Client, KnowledgeSource } from '../lib/types';
import ChatWidget from '../components/ChatWidget';
import { isRealMode } from '../lib/supabase';
import SellerBrandMark from '../components/SellerBrandMark';
import { brandFromLocalBrand } from '../lib/sellerBrand';
import { incrementAgentCalls, incrementAgentChats, insertPublicBooking, insertPublicCall, insertPublicLead, loadPublicAgentResult, type PublicAgentBundle } from '../lib/realData';
import { appointmentFromCollected, buildBookingFromCollected, parseAppointmentDateTime } from '../lib/bookings';
import { newChatSessionId, persistChatSession, shouldPersistChat } from '../lib/chatPersist';
import { fireWebhookEvent } from '../lib/webhooks';

interface Props {
  agentId: string;
  agent: Agent | undefined;
  client: Client | undefined;
  sources: KnowledgeSource[];
  accent: string;
  /** Demo mode: the seller's own in-browser brand (real mode resolves
   *  it from the agent's seller, DELTA #17b). */
  demoBrand?: Brand;
  onCallDone: (result: CallDoneResult) => void;
  onHome: () => void;
  /** Sample snapshot link (#/demo-test/…): agent/client come from the
   *  link itself, labelled sample, nothing saved to any account. */
  demoSnapshot?: boolean;
}

// Public demo page a prospect opens from the shared test link.
// Real mode: the agent is loaded from Supabase (active agents are publicly
// readable for test links) and test leads are saved to public.leads.
// Demo mode: the agent is resolved from this browser's local store.
export default function TestLinkPage({ agentId, agent, client, sources, accent, demoBrand, onCallDone, onHome, demoSnapshot }: Props) {
  const [calling, setCalling] = useState(false);
  const [chatting, setChatting] = useState(false);
  // Once opened, the chat stays mounted (hidden) across Hide and
  // across a test call: unmounting wiped the typed draft and any
  // half-collected booking fields while the transcript stayed.
  const [chatMounted, setChatMounted] = useState(false);
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [bundle, setBundle] = useState<PublicAgentBundle | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'missing' | 'error'>(isRealMode && !demoSnapshot ? 'loading' : 'ready');
  const [loadAttempt, setLoadAttempt] = useState(0);
  const [saveNotice, setSaveNotice] = useState<{ ok: boolean; text: string } | null>(null);
  // Same collected details submitted twice (second test call, double
  // onCallDone) must not create a second lead + booking — the chat
  // path already dedupes this way, the call path did not.
  const savedCallRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isRealMode || demoSnapshot) return;
    let cancelled = false;
    setLoadState('loading');
    loadPublicAgentResult(agentId)
      .then(({ bundle: b, error }) => {
        if (cancelled) return;
        if (b) {
          setBundle(b);
          setLoadState('ready');
        } else if (error) {
          // Temporary load failure: never claim the link is invalid.
          console.error('Demo load failed:', error);
          setLoadState('error');
        } else {
          setLoadState('missing');
        }
      })
      .catch((e) => {
        if (cancelled) return;
        console.error('Demo load failed:', e);
        setLoadState('error');
      });
    return () => {
      cancelled = true;
    };
  }, [agentId, demoSnapshot, loadAttempt]);

  const realAgent = isRealMode && !demoSnapshot ? bundle?.agent : agent;
  const realClient = isRealMode && !demoSnapshot ? bundle?.client : client;
  const realSources = isRealMode && !demoSnapshot ? bundle?.sources ?? [] : sources;
  // White-label: the seller behind this demo link, not the platform.
  // Platform fallback until DELTA #17b / no branding set.
  const sellerBrand = isRealMode && !demoSnapshot ? bundle?.sellerBrand : brandFromLocalBrand(demoBrand);
  const brandAccent = sellerBrand?.isSellerBrand ? sellerBrand.accent : accent;

  function handleCallDone(result: CallDoneResult) {
    const data = result.collected;
    if (demoSnapshot) {
      setSaveNotice({ ok: true, text: 'Sample demo — your test details stay in this browser and were not sent to any business.' });
      return;
    }
    if (isRealMode && bundle) {
      const callKey = JSON.stringify(data);
      if (savedCallRef.current === callKey) {
        setSaveNotice({ ok: true, text: 'Thank you — these details were already saved from your earlier test call, so they were not sent twice.' });
        return;
      }
      // No contact details collected: call record only, no fake lead.
      const hasLeadDetails = Boolean(data.name?.trim() && data.phone?.trim());
      const summary = Object.entries(data).map(([k, v]) => `${k}: ${v}`).join(' · ');
      const appointment = appointmentFromCollected(data);
      savedCallRef.current = callKey;
      setSaveNotice({ ok: true, text: 'Saving your details…' });
      void (async () => {
        const failed: string[] = [];
        // Lead first: the booking carries the DB lead id.
        const leadRes = hasLeadDetails ? await insertPublicLead({
          sellerId: bundle.sellerId,
          clientId: bundle.client.id,
          agentId: bundle.agent.id,
          name: data.name || 'Test Call Visitor',
          phone: data.phone || '—',
          note: `Lead from test call: ${summary}`,
          source: 'test_call',
          collectedData: data,
        }) : { error: null, leadId: null };
        const leadJob = { label: 'your contact details' };
        if (hasLeadDetails && (leadRes.error || !leadRes.leadId)) failed.push(leadJob.label);
        else if (hasLeadDetails && leadRes.leadId) void fireWebhookEvent('lead_captured', { leadId: leadRes.leadId, clientId: bundle.client.id, agentId: bundle.agent.id, name: data.name || 'Test Call Visitor', phone: data.phone || '—', note: `Lead from test call: ${summary}`, collectedData: data });
        const jobs: Array<Promise<{ error: string | null }>> = [
          insertPublicCall({
            agentId: bundle.agent.id,
            clientId: bundle.client.id,
            callerNumber: data.phone || '—',
            summary: `Lead from test call: ${summary}`,
            transcript: result.transcript,
            durationSec: result.durationSec,
          }).then((r) => {
            if (!r.error) void fireWebhookEvent('call_ended', { clientId: bundle.client.id, agentId: bundle.agent.id, caller: data.phone || '—', summary, durationSec: result.durationSec, collectedData: data });
            return r;
          }),
        ];
        if (appointment) {
          const parsed = parseAppointmentDateTime(appointment, { timezone: bundle.agent.timezone });
          jobs.push(insertPublicBooking({
            sellerId: bundle.sellerId,
            clientId: bundle.client.id,
            agentId: bundle.agent.id,
            leadId: leadRes.leadId ?? undefined,
            name: data.name || 'Test Call Visitor',
            phone: data.phone || '—',
            service: data.service || '',
            appointment,
            appointmentAt: parsed?.appointmentAt ?? null,
            appointmentTimezone: parsed?.timezone ?? null,
            source: 'test_call',
          }).then((r) => {
            if (!r.error) void fireWebhookEvent('booking_created', { bookingId: r.bookingId, leadId: leadRes.leadId, clientId: bundle.client.id, agentId: bundle.agent.id, name: data.name || 'Test Call Visitor', phone: data.phone || '—', service: data.service || '', appointment, appointmentAt: parsed?.appointmentAt ?? null, appointmentTimezone: parsed?.timezone ?? null, status: 'booked' });
            return r;
          }));
        }
        // Call-count bump is best-effort only (authenticated-only RPC);
        // it must never decide the visitor's success message.
        void incrementAgentCalls(bundle.agent.id, bundle.agent.callsCount ?? 0).catch(() => {});
        const labels = (appointment
          ? [{ label: 'the call record' }, { label: 'your appointment booking' }]
          : [{ label: 'the call record' }]).map((j) => j.label);
        const results = await Promise.allSettled(jobs);
        results.forEach((r, idx) => {
          if (r.status === 'rejected' || r.value.error) failed.push(labels[idx]);
        });
        if (failed.length) {
          if (savedCallRef.current === callKey) savedCallRef.current = null;
          console.error('Test-link save failed for:', failed.join(', '));
          setSaveNotice({
            ok: false,
            text: `Sorry — we could not save ${failed.join(' and ')}. Please contact the business directly so they do not miss you${appointment ? ' or your appointment' : ''}.`,
          });
        } else if (appointment && !hasLeadDetails) {
          // Booking row saved, but with no name/phone the business
          // cannot confirm it — never claim it will.
          setSaveNotice({
            ok: false,
            text: 'Your appointment request was saved, but no contact details were collected, so the business cannot confirm it. Please contact the business directly to confirm your appointment.',
          });
        } else {
          setSaveNotice({
            ok: true,
            text: appointment
              ? 'Thank you — your details and appointment request were saved. The business will confirm shortly.'
              : 'Thank you — your details were saved and sent to the business.',
          });
        }
      })().catch((e) => {
        if (savedCallRef.current === callKey) savedCallRef.current = null;
        console.error('Test-link save failed:', e);
        setSaveNotice({
          ok: false,
          text: 'Sorry — we could not save your details. Please contact the business directly so they do not miss you.',
        });
      });
      return;
    }
    onCallDone(result);
    setSaveNotice({ ok: true, text: 'Demo mode — your test details were saved in this browser for the seller to review.' });
  }

  // Test-link chat: count the session once, persist the transcript,
  // and save lead + booking with honest success (return false on any
  // failure so the widget offers a retry instead of claiming sent).
  const countedChatAgentRef = useRef<string | null>(null);
  const chatSessionRef = useRef<{ agentId: string; sessionId: string } | null>(null);
  const savedChatLeadRef = useRef<{ key: string; leadId: string } | null>(null);
  const chatLeadInFlightRef = useRef<{ key: string; promise: Promise<boolean> } | null>(null);
  function handleChatMessages(msgs: ChatMessage[]) {
    setChatMessages(msgs);
    if (!isRealMode || demoSnapshot || !bundle) return;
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
      if (error) {
        console.error('Chat count update failed:', error);
        // Let the next message retry instead of never counting.
        if (countedChatAgentRef.current === bundle.agent.id) countedChatAgentRef.current = null;
      }
    });
  }

  async function handleChatLead(leadName: string, leadPhone: string, note: string, collectedData?: Record<string, string>): Promise<boolean> {
    // Two submits of the same details before the first insert
    // resolves would both pass the saved-lead check and insert twice.
    const key = `${leadName}|${leadPhone}|${JSON.stringify(collectedData ?? {})}`;
    if (chatLeadInFlightRef.current?.key === key) return chatLeadInFlightRef.current.promise;
    const promise = handleChatLeadInner(leadName, leadPhone, note, collectedData);
    chatLeadInFlightRef.current = { key, promise };
    try {
      return await promise;
    } catch (e) {
      console.error('Chat lead save failed:', e);
      setSaveNotice({ ok: false, text: 'Sorry — we could not save your details. Please contact the business directly.' });
      return false;
    } finally {
      if (chatLeadInFlightRef.current?.key === key) chatLeadInFlightRef.current = null;
    }
  }

  async function handleChatLeadInner(leadName: string, leadPhone: string, note: string, collectedData?: Record<string, string>): Promise<boolean> {
    if (demoSnapshot || !isRealMode) {
      setSaveNotice({ ok: true, text: demoSnapshot
        ? 'Sample demo — chat details stay in this browser and were not sent to any business.'
        : 'Demo mode — chat details stay in this browser and were not sent to any business.' });
      return true;
    }
    if (!bundle) {
      setSaveNotice({ ok: false, text: 'Sorry — we could not save your details. Please contact the business directly.' });
      return false;
    }
    const data = collectedData ?? {};
    const key = `${leadName}|${leadPhone}|${JSON.stringify(data)}`;
    let leadId = savedChatLeadRef.current?.key === key ? savedChatLeadRef.current.leadId : null;
    if (!leadId) {
      const res = await insertPublicLead({
        sellerId: bundle.sellerId,
        clientId: bundle.client.id,
        agentId: bundle.agent.id,
        name: leadName,
        phone: leadPhone,
        note: note || 'Lead from test-link chat',
        source: 'chat_widget',
        collectedData: data,
      });
      if (res.error || !res.leadId) {
        setSaveNotice({ ok: false, text: 'Sorry — we could not save your details. Please contact the business directly.' });
        return false;
      }
      leadId = res.leadId;
      savedChatLeadRef.current = { key, leadId };
      void fireWebhookEvent('lead_captured', { leadId, clientId: bundle.client.id, agentId: bundle.agent.id, name: leadName, phone: leadPhone, note, collectedData: data });
    }
    const booking = buildBookingFromCollected({
      leadId,
      clientId: bundle.client.id,
      agentId: bundle.agent.id,
      name: leadName,
      phone: leadPhone,
      collected: data,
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
        setSaveNotice({ ok: false, text: 'Sorry — your details were saved but the appointment booking was not. Please contact the business directly to confirm your appointment.' });
        return false;
      }
      void fireWebhookEvent('booking_created', { bookingId: res.bookingId, leadId, clientId: bundle.client.id, agentId: bundle.agent.id, name: booking.name, phone: booking.phone, service: booking.service, appointment: booking.appointment, appointmentAt: booking.appointmentAt ?? null, appointmentTimezone: booking.appointmentTimezone ?? null, status: booking.status });
      setSaveNotice({ ok: true, text: 'Thank you — your details and appointment request were saved. The business will confirm shortly.' });
      return true;
    }
    setSaveNotice({ ok: true, text: 'Thank you — your details were saved and sent to the business.' });
    return true;
  }

  if (isRealMode && !demoSnapshot && loadState === 'loading') {
    return (
      <div className="testlink-wrap">
        <div className="card testlink-card">
          <p className="eyebrow">AI AGENT DEMO</p>
          <p className="muted" role="status">Loading demo…</p>
        </div>
      </div>
    );
  }

  if (isRealMode && !demoSnapshot && loadState === 'error') {
    return (
      <div className="testlink-wrap">
        <div className="card testlink-card">
          <p className="eyebrow">AI AGENT DEMO</p>
          <h1>Demo could not load</h1>
          <p className="muted" role="alert">
            Something went wrong while loading this demo — this is usually a temporary
            connection problem, and your link may still be valid. Please check your
            connection and try again.
          </p>
          <div className="cta-row center">
            <button className="btn" onClick={() => setLoadAttempt((n) => n + 1)}>Try again</button>
            <button className="btn ghost" onClick={onHome}>Go to home</button>
          </div>
        </div>
      </div>
    );
  }

  if (!realAgent || !realClient) {
    return (
      <div className="testlink-wrap">
        <div className="card testlink-card">
          <p className="eyebrow">AI AGENT DEMO</p>
          <h1>Demo not found</h1>
          <p className="muted">
            {isRealMode
              ? 'This demo link is not available. The agent may be paused, or the link may be incorrect. Please ask the seller for a new test link.'
              : "The agent for this link was not found in this browser. In demo mode the agent is saved in the seller's browser — please open the link on the same device and browser where the agent was created, or ask the seller for a new test link."}
          </p>
          <button className="btn" onClick={onHome}>Go to home</button>
        </div>
      </div>
    );
  }

  // Batch 9: the seller behind this demo is suspended or expired — the
  // link is paused instead of opening the agent. Same card for both
  // reasons, so the reason is not leaked to the visitor.
  if (isRealMode && !demoSnapshot && bundle?.sellerPaused) {
    return (
      <div className="testlink-wrap">
        <div className="card testlink-card">
          <p className="eyebrow">AI AGENT DEMO</p>
          <h1>This demo is paused</h1>
          <p className="muted">
            {bundle?.offlineMessage
              ? bundle.offlineMessage
              : "This demo is temporarily unavailable because the seller's account is paused. Please contact the seller for a new test link once their account is active again."}
          </p>
          {/* White-label: a branded seller's prospect never lands on
              the platform home (same rule as the main demo card). */}
          {!sellerBrand?.isSellerBrand && <button className="btn" onClick={onHome}>Go to home</button>}
        </div>
      </div>
    );
  }

  // Draft/paused agent in demo mode: warn instead of pretending live.
  if (!isRealMode && !demoSnapshot && realAgent.status !== 'active') {
    return (
      <div className="testlink-wrap">
        <div className="card testlink-card">
          <p className="eyebrow">AI AGENT DEMO</p>
          <h1>This demo is not published yet</h1>
          <p className="muted">
            This agent is {realAgent.status} — the test link only opens after the seller publishes it.
            Ask the seller to publish the agent, then open this link again.
          </p>
          {!sellerBrand?.isSellerBrand && <button className="btn" onClick={onHome}>Go to home</button>}
        </div>
      </div>
    );
  }

  // Stable sibling in both branches (same tree position) so the
  // widget state survives Hide/show and a test call in between.
  // The widget itself is fixed-position; the card keeps a same-size
  // placeholder so the layout does not jump.
  const chatBox = chatMounted && realAgent.agentType !== 'voice' ? (
    <div style={{ position: 'relative', display: chatting && !calling ? undefined : 'none' }}>
      <ChatWidget
        agent={realAgent}
        businessName={realClient.businessName}
        messages={chatMessages}
        sources={realSources}
        onMessages={handleChatMessages}
        onLead={handleChatLead}
        accent={brandAccent}
        demoMode={demoSnapshot}
        // The visitor already clicked "Chat with …" — opening
        // on a closed FAB would demand a second, dead click.
        defaultOpen
      />
    </div>
  ) : null;

  if (calling) {
    return (
      <>
      <div>
        {saveNotice && <p className={saveNotice.ok ? 'ok' : 'err'} role={saveNotice.ok ? 'status' : 'alert'} style={{ padding: '12px 16px 0', textAlign: 'center', overflowWrap: 'anywhere' }}>{saveNotice.text}</p>}
        <TestCall
          client={realClient}
          agent={realAgent}
          sources={realSources}
          accent={brandAccent}
          onClose={() => setCalling(false)}
          demoMode={demoSnapshot}
          onCallDone={handleCallDone}
          closeLabel="Back to demo card"
        />
      </div>
      {chatBox}
      </>
    );
  }

  return (
    <>
    <div className="testlink-wrap">
      <div className="card testlink-card">
        {sellerBrand?.isSellerBrand && <SellerBrandMark brand={sellerBrand} size="small" />}
        <p className="eyebrow">AI AGENT DEMO{demoSnapshot ? ' — SAMPLE' : ''}</p>
        {demoSnapshot && <p className="muted small">Live sample — this agent was created in the public demo dashboard. Nothing here is saved to a real business account.</p>}
        <p className="ready-line"><span className="ready-dot" aria-hidden="true" /> Ready to test</p>
        <span className="business-pill" style={{ overflowWrap: 'anywhere', maxWidth: '100%' }}>{realClient.businessName.replace(/ \(Demo\)$/, '')}</span>
        <h1 style={{ overflowWrap: 'anywhere' }}>Meet {realAgent.name}</h1>
        <p className="lead">{realAgent.agentType === 'chat' ? 'Your AI Chat Assistant' : realAgent.agentType === 'voice' ? 'Your AI Phone Assistant' : 'Your AI Phone & Chat Assistant'}</p>
        <div className="call-avatar" style={{ background: brandAccent }} aria-hidden="true">{Array.from(realAgent.name.trim())[0] ?? '?'}</div>
        <div className="cta-row center">
          {realAgent.agentType !== 'chat' && (
            <button className="btn big call-btn-green" style={{ overflowWrap: 'anywhere', maxWidth: '100%' }} onClick={() => { setSaveNotice(null); setCalling(true); }}>Call {realAgent.name}</button>
          )}
          {realAgent.agentType !== 'voice' && (
            <button className="btn big" style={{ overflowWrap: 'anywhere', maxWidth: '100%' }} aria-expanded={chatting} onClick={() => { if (!chatting) { setChatMounted(true); setSaveNotice(null); } setChatting((v) => !v); }}>
              {chatting ? 'Hide chat test' : `Chat with ${realAgent.name}`}
            </button>
          )}
        </div>
        {/* Above the chat frame: the fixed widget panel can cover a
            notice rendered below it on mobile, hiding save failures. */}
        {saveNotice && <p className={saveNotice.ok ? 'ok' : 'err'} role={saveNotice.ok ? 'status' : 'alert'}>{saveNotice.text}</p>}
        {chatting && realAgent.agentType !== 'voice' && (
          <div style={{ minHeight: 420, marginTop: 12 }} aria-hidden="true" />
        )}
        <p className="muted small">
          {demoSnapshot
            ? 'Test simulation — no real phone number is used, and nothing here is saved to a real business account.'
            : isRealMode
              ? 'Test simulation — no real phone number is used. Details you share are saved as a lead for this business.'
              : 'Test simulation — no real phone number is used. Details you share stay in this browser as a demo lead.'}
        </p>
        {!sellerBrand?.isSellerBrand && <button className="btn ghost" onClick={onHome}>Go to home</button>}
      </div>
    </div>
    {chatBox}
    </>
  );
}
