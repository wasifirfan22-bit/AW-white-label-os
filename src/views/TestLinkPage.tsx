import { useEffect, useState } from 'react';
import TestCall from './TestCall';
import type { Agent, Brand, CallDoneResult, ChatMessage, Client, KnowledgeSource } from '../lib/types';
import ChatWidget from '../components/ChatWidget';
import { isRealMode } from '../lib/supabase';
import SellerBrandMark from '../components/SellerBrandMark';
import { brandFromLocalBrand } from '../lib/sellerBrand';
import { incrementAgentCalls, insertPublicBooking, insertPublicCall, insertPublicLead, loadPublicAgent, type PublicAgentBundle } from '../lib/realData';
import { appointmentFromCollected, parseAppointmentDateTime } from '../lib/bookings';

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
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [bundle, setBundle] = useState<PublicAgentBundle | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'missing'>(isRealMode && !demoSnapshot ? 'loading' : 'ready');
  const [saveNotice, setSaveNotice] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isRealMode || demoSnapshot) return;
    let cancelled = false;
    loadPublicAgent(agentId).then((b) => {
      if (cancelled) return;
      if (b) {
        setBundle(b);
        setLoadState('ready');
      } else {
        setLoadState('missing');
      }
    });
    return () => {
      cancelled = true;
    };
  }, [agentId]);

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
      const summary = Object.entries(data).map(([k, v]) => `${k}: ${v}`).join(' · ');
      const appointment = appointmentFromCollected(data);
      setSaveNotice({ ok: true, text: 'Saving your details…' });
      // Save lead + call record (+ booking when an appointment was given)
      // and tell the visitor honestly if any of it failed — never claim
      // success from a console-only error.
      const jobs: Array<{ label: string; run: Promise<{ error: string | null }> }> = [
        {
          label: 'your contact details',
          run: insertPublicLead({
            sellerId: bundle.sellerId,
            clientId: bundle.client.id,
            agentId: bundle.agent.id,
            name: data.name || 'Test Call Visitor',
            phone: data.phone || '—',
            note: `Lead from test call: ${summary}`,
            source: 'test_call',
            collectedData: data,
          }),
        },
        {
          label: 'the call record',
          run: insertPublicCall({
            agentId: bundle.agent.id,
            clientId: bundle.client.id,
            callerNumber: data.phone || '—',
            summary: `Lead from test call: ${summary}`,
            transcript: result.transcript,
            durationSec: result.durationSec,
          }),
        },
      ];
      if (appointment) {
        // Structured start, read now in the agent's timezone; null when
        // the visitor's words were ambiguous (free text still saved).
        const parsed = parseAppointmentDateTime(appointment, {
          timezone: bundle.agent.timezone,
        });
        jobs.push({
          label: 'your appointment booking',
          run: insertPublicBooking({
            sellerId: bundle.sellerId,
            clientId: bundle.client.id,
            agentId: bundle.agent.id,
            name: data.name || 'Test Call Visitor',
            phone: data.phone || '—',
            service: data.service || '',
            appointment,
            appointmentAt: parsed?.appointmentAt ?? null,
            appointmentTimezone: parsed?.timezone ?? null,
            source: 'test_call',
          }),
        });
      }
      // Call-count bump is NOT part of the visitor's success criteria:
      // increment_agent_calls is authenticated-only (owning seller/admin),
      // so it always fails for an anonymous test-link visitor and must
      // never make them think their details were not saved. The saved
      // call record above is what usage counts fall back to. Fire it
      // best-effort and silently (it still counts when a signed-in seller
      // tests their own link); ignore the result either way.
      void incrementAgentCalls(bundle.agent.id, bundle.agent.callsCount ?? 0).catch(() => {});
      Promise.allSettled(jobs.map((j) => j.run)).then((results) => {
        const failed = results
          .map((r, idx) => ({ r, label: jobs[idx].label }))
          .filter(({ r }) => r.status === 'rejected' || r.value.error)
          .map(({ label }) => label);
        if (failed.length) {
          console.error('Test-link save failed for:', failed.join(', '));
          setSaveNotice({
            ok: false,
            text: `Sorry — we could not save ${failed.join(' and ')}. Please contact the business directly so they do not miss you${appointment ? ' or your appointment' : ''}.`,
          });
        } else {
          setSaveNotice({
            ok: true,
            text: appointment
              ? 'Thank you — your details and appointment request were saved. The business will confirm shortly.'
              : 'Thank you — your details were saved and sent to the business.',
          });
        }
      });
      return;
    }
    onCallDone(result);
  }

  if (isRealMode && !demoSnapshot && loadState === 'loading') {
    return (
      <div className="testlink-wrap">
        <div className="card testlink-card">
          <p className="eyebrow">AI AGENT DEMO</p>
          <p className="muted">Loading demo…</p>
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
            This demo is temporarily unavailable because the seller's account is paused. Please contact the seller for a new test link once their account is active again.
          </p>
          <button className="btn" onClick={onHome}>Go to home</button>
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
          <button className="btn" onClick={onHome}>Go to home</button>
        </div>
      </div>
    );
  }

  if (calling) {
    return (
      <>
      {saveNotice && <p className={saveNotice.ok ? 'ok' : 'err'} role="status">{saveNotice.text}</p>}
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
      </>
    );
  }

  return (
    <div className="testlink-wrap">
      <div className="card testlink-card">
        {sellerBrand?.isSellerBrand && <SellerBrandMark brand={sellerBrand} size="small" />}
        <p className="eyebrow">AI AGENT DEMO{demoSnapshot ? ' — SAMPLE' : ''}</p>
        {demoSnapshot && <p className="muted small">Live sample — this agent was created in the public demo dashboard. Nothing here is saved to a real business account.</p>}
        <p className="ready-line"><span className="ready-dot" aria-hidden="true" /> Ready to test</p>
        <span className="business-pill">{realClient.businessName.replace(/ \(Demo\)$/, '')}</span>
        <h1>Meet {realAgent.name}</h1>
        <p className="lead">Your AI Phone Assistant</p>
        <div className="call-avatar" style={{ background: brandAccent }}>{realAgent.name.slice(0, 1)}</div>
        <div className="cta-row center">
          {realAgent.agentType !== 'chat' && (
            <button className="btn big call-btn-green" onClick={() => setCalling(true)}>Call {realAgent.name}</button>
          )}
          {realAgent.agentType !== 'voice' && (
            <button className="btn big" onClick={() => setChatting((v) => !v)}>
              {chatting ? 'Hide chat test' : `Chat with ${realAgent.name}`}
            </button>
          )}
        </div>
        {chatting && realAgent.agentType !== 'voice' && (
          <div style={{ position: 'relative', minHeight: 420, marginTop: 12 }}>
            <ChatWidget
              agent={realAgent}
              businessName={realClient.businessName}
              messages={chatMessages}
              sources={realSources}
              onMessages={setChatMessages}
              onLead={(leadName, leadPhone, note, collectedData) => {
                if (isRealMode && bundle) {
                  void insertPublicLead({
                    sellerId: bundle.sellerId,
                    clientId: bundle.client.id,
                    agentId: bundle.agent.id,
                    name: leadName,
                    phone: leadPhone,
                    note: note || 'Lead from test-link chat',
                    source: 'chat_widget',
                    collectedData: collectedData ?? {},
                  }).then(({ error }) => {
                    setSaveNotice(error
                      ? { ok: false, text: 'Sorry — we could not save your details. Please contact the business directly.' }
                      : { ok: true, text: 'Thank you — your details were saved and sent to the business.' });
                  });
                } else {
                  setSaveNotice({ ok: true, text: 'Sample demo — chat details stay in this browser and were not sent to any business.' });
                }
              }}
              accent={brandAccent}
              demoMode={demoSnapshot}
            />
          </div>
        )}
        {saveNotice && <p className={saveNotice.ok ? 'ok' : 'err'} role="status">{saveNotice.text}</p>}
        <p className="muted small">
          Test simulation — no real phone number is used. Details shared are saved as a demo lead.
        </p>
        <button className="btn ghost" onClick={onHome}>Go to home</button>
      </div>
    </div>
  );
}
