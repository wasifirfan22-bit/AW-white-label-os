import { useEffect, useRef, useState } from 'react';
import Dashboard, { newAgentFields } from './Dashboard';
import { industryTemplate, prospectDemoKnowledge, suggestGoal } from '../lib/industries';
import type { BusinessType } from '../lib/types';
import WidgetDemo from './WidgetDemo';
import TestCall from './TestCall';
import ClientPortal from './ClientPortal';
import type { AppState } from '../lib/types';
import { buildDemoDashboardState, DEMO_SELLER_NAME } from '../lib/demoDashboard';
import { uid } from '../lib/store';
import { buildBookingFromCollected } from '../lib/bookings';
import type { PlatformSettings } from '../lib/types';
import { SEED_YEARLY_FEE_PKR, effectiveYearlyFee, formatPkr, yearlyFeeIsFallback } from '../lib/config';
import { loadPlatformSettings } from '../lib/realData';
import { isRealMode } from '../lib/supabase';
import { applyPageSeo } from '../lib/marketing';

const TOUR_STEPS = [
  { title: '1 · Clients & agents', text: 'Sample clients and their agents are already loaded. Open a client to see its agent, leads and bookings — all sample data.' },
  { title: '2 · Try the chatbot', text: 'Use “Open widget” on a sample client and chat as a customer. Bookings you make here appear in Bookings and the client portal (sample only).' },
  { title: '3 · Try a test call', text: 'Use “Test call” to hear how an agent answers in the browser. Real phone numbers are Setup pending.' },
  { title: '4 · Client portal', text: 'Open the portal preview to see exactly what your client sees under your brand — never another client’s data.' },
  { title: '5 · Payments & wallet', text: 'Create a sample payment link and check the sample wallet. No real money moves in this demo; card payments are Setup pending.' },
];

// Public demo dashboard (#/demo): no signup, sample data only, every
// action sandboxed in this browser's memory. Nothing here reads or
// writes real seller/owner data; Reset restores the sample workspace.
export default function DemoDashboard({ onGetStarted, onHome, settings }: { onGetStarted: () => void; onHome: () => void; settings?: PlatformSettings }) {
  const [state, setState] = useState<AppState>(() => {
    const s = buildDemoDashboardState();
    // Sample brand everywhere in the demo — never the real platform
    // brand dressed up as a seller, never a real seller's brand.
    s.brand = { ...s.brand, name: DEMO_SELLER_NAME };
    return s;
  });
  // agentId/dialledNumber mirror the real flow: the Dialer hands over
  // the exact agent and the number typed (simulation only — shown on
  // the test-call screen, never stored as the caller, never in the URL).
  const [sub, setSub] = useState<{ kind: 'widget' | 'call' | 'portal'; clientId: string; agentId?: string; dialledNumber?: string } | null>(null);
  // Last Dialer number per client, this demo session only (never
  // persisted): reopening the Dialer after Back keeps the edited number
  // instead of silently reverting to the client's stored phone. Held
  // here because Dashboard unmounts while a sub-screen is open.
  const lastDialledRef = useRef<Record<string, string>>({});
  const [resetKey, setResetKey] = useState(0);
  const [tourStep, setTourStep] = useState<number | null>(null);
  // Fee comes from live platform settings (same source as pricing and
  // checkout) — never hard-coded. Seed only until settings load.
  const [fee, setFee] = useState<number>(settings ? effectiveYearlyFee(settings) : SEED_YEARLY_FEE_PKR);
  // Until owner-saved settings prove otherwise, the fee on the CTA is
  // the seed fallback — label it indicative like every public page,
  // never present the fallback as the owner's set price.
  const [feeIndicative, setFeeIndicative] = useState<boolean>(settings ? yearlyFeeIsFallback(settings) : true);
  useEffect(() => {
    applyPageSeo({ title: 'Live demo dashboard — AW White Label Hub', description: 'Explore the seller dashboard with sample data, no signup. Changes stay in your browser.' });
    if (settings) { setFee(effectiveYearlyFee(settings)); setFeeIndicative(yearlyFeeIsFallback(settings)); return; }
    if (!isRealMode) return;
    let cancelled = false;
    loadPlatformSettings().then((loaded) => {
      if (!cancelled && loaded) { setFee(effectiveYearlyFee(loaded)); setFeeIndicative(yearlyFeeIsFallback(loaded)); }
    }).catch(() => { /* seed fee stays, labelled indicative, until settings load */ });
    return () => { cancelled = true; };
  }, [settings]);

  function reset() {
    const fresh = buildDemoDashboardState();
    fresh.brand = { ...fresh.brand, name: DEMO_SELLER_NAME };
    setState(fresh);
    setSub(null);
    setTourStep(null);
    lastDialledRef.current = {};
    setResetKey((k) => k + 1);
  }

  const banner = (
    <div className="demo-banner" role="note">
      <span>
        <strong>Live demo — sample data ({DEMO_SELLER_NAME}).</strong> Explore the seller dashboard freely; changes stay in
        your browser and reset anytime. Real phone numbers, WhatsApp and card payments are Setup pending.
      </span>
      <span className="demo-banner-actions">
        <button type="button" className="btn" onClick={onHome}>Home</button>
        <a className="btn" href="#/pricing">Pricing</a>
        <a className="btn" href="#/faq">FAQ</a>
        <button type="button" className="btn" onClick={() => setTourStep(0)}>Guided tour</button>
        <button type="button" className="btn" onClick={reset}>Reset demo</button>
        <button type="button" className="btn primary" style={{ whiteSpace: 'normal' }} onClick={onGetStarted}>Get Started — {formatPkr(fee)}/year{feeIndicative ? ' (indicative)' : ''}</button>
      </span>
    </div>
  );

  if (sub) {
    const client = state.clients.find((c) => c.id === sub.clientId);
    // The exact agent the seller picked (Dialer/Test call menu), never
    // silently the client's first agent; fall back only when no agent
    // was named or it no longer belongs to this client.
    const agent = state.agents.find((a) => a.id === sub.agentId && a.clientId === sub.clientId)
      ?? state.agents.find((a) => a.clientId === sub.clientId);
    if (client && agent) {
      if (sub.kind === 'widget') {
        return (
          <>{banner}
            <WidgetDemo
              client={client}
              agent={agent}
              sources={state.knowledgeSources}
              accent="#111111"
              messages={state.chats[client.id] ?? []}
              onMessages={(msgs) => setState((s) => {
                // Chat counter moves with the transcript, so portal
                // Usage and the Chats list never disagree.
                const prevUser = (s.chats[client.id] ?? []).filter((m) => m.role === 'user').length;
                const nextUser = msgs.filter((m) => m.role === 'user').length;
                const diff = Math.max(0, nextUser - prevUser);
                return {
                  ...s,
                  chats: { ...s.chats, [client.id]: msgs },
                  agents: diff ? s.agents.map((a) => (a.id === agent.id ? { ...a, chatsCount: a.chatsCount + diff } : a)) : s.agents,
                };
              })}
              onLead={(name, phone, note, collectedData) =>
                setState((s) => {
                  const leadId = uid();
                  // A demo booking must land in Bookings/Calendar/portal
                  // too, not only as a lead (self-test 2026-12-16).
                  const booking = buildBookingFromCollected({
                    leadId, clientId: client.id, agentId: agent.id, name, phone,
                    collected: collectedData, source: 'chat_widget', timezone: agent.timezone,
                  });
                  return {
                    ...s,
                    leads: [{ id: leadId, clientId: client.id, agentId: agent.id, name, phone, note, collectedData, at: new Date().toLocaleString('en-GB'), demo: true }, ...s.leads],
                    bookings: booking
                      ? [{ ...booking, id: uid(), demo: true, at: new Date().toLocaleString('en-GB') }, ...s.bookings]
                      : s.bookings,
                  };
                })}
              onBack={() => setSub(null)}
              demoMode
            />
          </>
        );
      }
      if (sub.kind === 'call') {
        return (
          <>{banner}
            <TestCall
              key={`${agent.id}:${sub.dialledNumber ?? ''}`}
              client={client}
              agent={agent}
              sources={state.knowledgeSources}
              accent="#111111"
              demoMode
              dialledNumber={sub.dialledNumber}
              onClose={() => setSub(null)}
              onCallDone={(data) =>
                setState((s) => {
                  const leadId = uid();
                  const name = data.collected.name || 'Demo test caller (Sample)';
                  const phone = data.collected.phone || '—';
                  const booking = buildBookingFromCollected({
                    leadId, clientId: client.id, agentId: agent.id, name, phone,
                    collected: data.collected, source: 'test_call', timezone: agent.timezone,
                  });
                  return {
                    ...s,
                    calls: [{ id: uid(), clientId: client.id, agentId: agent.id, caller: 'Demo test call (Sample)', summary: 'Demo test call from the sample demo dashboard.', durationSec: data.durationSec, at: new Date().toLocaleString('en-GB'), demo: true, transcript: data.transcript }, ...s.calls],
                    leads: data.collected.name || data.collected.phone
                      ? [{ id: leadId, clientId: client.id, agentId: agent.id, name, phone, note: 'Lead from test call (Sample)', collectedData: data.collected, at: new Date().toLocaleString('en-GB'), demo: true }, ...s.leads]
                      : s.leads,
                    bookings: booking
                      ? [{ ...booking, id: uid(), demo: true, at: new Date().toLocaleString('en-GB') }, ...s.bookings]
                      : s.bookings,
                    agents: s.agents.map((a) => (a.id === agent.id ? { ...a, callsCount: a.callsCount + 1 } : a)),
                  };
                })}
            />
          </>
        );
      }
      return (
        <>{banner}
          <ClientPortal
            client={client}
            agent={agent}
            agents={state.agents.filter((a) => a.clientId === client.id)}
            state={state}
            accent="#111111"
            preview
            canToggleAgent
            onBack={() => setSub(null)}
            onToggleAgent={(agentId) =>
              setState((s) => ({ ...s, agents: s.agents.map((a) => (a.id === agentId ? { ...a, active: !a.active, status: a.active ? 'paused' : 'active' } : a)) }))}
            onSupportSend={async (clientId, text) => {
              setState((s) => ({ ...s, support: [...s.support, { id: uid(), clientId, from: 'client', text, at: new Date().toLocaleString('en-GB') }] }));
              return true;
            }}
          />
        </>
      );
    }
  }

  return (
    <>
      {banner}
      {tourStep !== null && (
        <div className="demo-banner" role="region" aria-label="Guided tour">
          <span>
            <strong>{TOUR_STEPS[tourStep].title}</strong> — {TOUR_STEPS[tourStep].text}
          </span>
          <span className="demo-banner-actions">
            <button type="button" className="btn" disabled={tourStep === 0} onClick={() => setTourStep((t) => Math.max(0, (t ?? 0) - 1))}>Back</button>
            {tourStep < TOUR_STEPS.length - 1 ? (
              <button type="button" className="btn primary" onClick={() => setTourStep((t) => Math.min(TOUR_STEPS.length - 1, (t ?? 0) + 1))}>Next</button>
            ) : (
              <button type="button" className="btn primary" style={{ whiteSpace: 'normal' }} onClick={onGetStarted}>Get Started — {formatPkr(fee)}/year{feeIndicative ? ' (indicative)' : ''}</button>
            )}
            <button type="button" className="btn" onClick={() => setTourStep(null)}>Close tour</button>
          </span>
        </div>
      )}
      <Dashboard
        key={resetKey}
        state={state}
        dataMode="demo"
        demoMode
        sellerName={DEMO_SELLER_NAME}
        sellerEmail="demo@example.com"
        onAddClient={(c) => {
          const id = uid();
          setState((s) => ({ ...s, clients: [...s.clients, { ...c, id, demo: true, status: 'active', createdAt: new Date().toISOString().slice(0, 10) }] }));
          return { id };
        }}
        onUpdateClient={(clientId, patch) => setState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, ...patch } : c)) }))}
        onDeleteClient={(clientId) => setState((s) => ({ ...s, clients: s.clients.filter((c) => c.id !== clientId) }))}
        onAddBooking={(b) => setState((s) => ({ ...s, bookings: [{ ...b, id: uid(), demo: true, at: new Date().toLocaleString('en-GB') }, ...s.bookings] }))}
        onUpdateBookingStatus={(id, status) => setState((s) => ({ ...s, bookings: s.bookings.map((b) => (b.id === id ? { ...b, status } : b)) }))}
        onAddWebhook={(w) => setState((s) => ({ ...s, webhooks: [...s.webhooks, { ...w, id: uid(), demo: true, createdAt: new Date().toISOString().slice(0, 10) }] }))}
        onUpdateWebhook={(id, patch) => setState((s) => ({ ...s, webhooks: s.webhooks.map((w) => (w.id === id ? { ...w, ...patch } : w)) }))}
        onDeleteWebhook={(id) => setState((s) => ({ ...s, webhooks: s.webhooks.filter((w) => w.id !== id) }))}
        onSaveAgent={(a, existingId) => {
          const id = existingId ?? uid();
          setState((s) => ({ ...s, agents: s.agents.some((x) => x.id === id) ? s.agents.map((x) => (x.id === id ? { ...a, id, demo: true } : x)) : [...s.agents, { ...a, id, demo: true }] }));
          return { id };
        }}
        onSaveAgentFull={(a) => setState((s) => ({ ...s, agents: s.agents.map((x) => (x.id === a.id ? { ...a, demo: true } : x)) }))}
        onSetAgentStatus={(agentId, status) => setState((s) => ({ ...s, agents: s.agents.map((a) => (a.id === agentId ? { ...a, status, active: status === 'active' } : a)) }))}
        onDeleteAgent={(agentId) => setState((s) => ({ ...s, agents: s.agents.filter((a) => a.id !== agentId) }))}
        onSetPrice={(clientId, price) => setState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, monthlyPrice: price } : c)) }))}
        onSetBrand={(name, accent, logoUrl, pay, extra) =>
          setState((s) => ({ ...s, brand: { ...s.brand, name, accent, logoUrl, ...pay, ...extra, whatsappStatus: extra?.whatsappNumber ? 'not_connected' : s.brand.whatsappStatus } }))}
        onSupportReply={(clientId, text) => setState((s) => ({ ...s, support: [...s.support, { id: uid(), clientId, from: 'seller', text, at: new Date().toLocaleString('en-GB') }] }))}
        onAddProspect={(p) => setState((s) => ({ ...s, prospects: [...s.prospects, { ...p, id: uid(), demo: true, testAgentId: '', createdAt: new Date().toISOString().slice(0, 10) }] }))}
        onUpdateProspect={(id, patch) => setState((s) => ({ ...s, prospects: s.prospects.map((p) => (p.id === id ? { ...p, ...patch } : p)) }))}
        onCreateProspectDemo={(prospectId) => setState((s) => {
          const prospect = s.prospects.find((x) => x.id === prospectId);
          if (!prospect || prospect.testAgentId) return s;
          const typeMap: Record<string, BusinessType> = {
            'Healthcare & Medical': 'clinic', 'Food & Beverage': 'restaurant',
            'Fitness & Wellness': 'gym', 'Salon & Beauty': 'salon',
          };
          const existing = s.clients.find((c) => c.businessName.toLowerCase() === prospect.businessName.toLowerCase());
          const client = existing ?? {
            id: uid(), businessName: prospect.businessName,
            type: typeMap[prospect.industry] ?? 'other' as BusinessType,
            phone: '—', city: prospect.city || '—', monthlyPrice: 0,
            contactEmail: prospect.email, demo: true, status: 'active' as const,
            createdAt: new Date().toISOString().slice(0, 10),
          };
          const t = industryTemplate(prospect.industry);
          const agent = {
            ...newAgentFields({
              clientId: client.id,
              name: `${prospect.businessName.split(' ')[0]} Assistant`,
              businessName: prospect.businessName,
              industry: prospect.industry,
              agentType: 'both',
              voiceGoal: suggestGoal(prospect.industry, prospect.businessName, 'voice'),
              chatbotGoal: suggestGoal(prospect.industry, prospect.businessName, 'chat'),
              firstMessage: `Hello! Welcome to ${prospect.businessName}. How can I help you today?`,
              knowledge: prospectDemoKnowledge(prospect.industry, prospect.businessName),
            }),
            id: uid(), demo: true, status: 'active' as const, active: true,
          };
          return {
            ...s,
            clients: existing ? s.clients : [...s.clients, client],
            agents: [...s.agents, agent],
            prospects: s.prospects.map((x) => (x.id === prospectId ? { ...x, testAgentId: agent.id } : x)),
          };
        })}
        onAddSource={(src) => setState((s) => ({ ...s, knowledgeSources: [...s.knowledgeSources, { ...src, id: uid(), demo: true }] }))}
        onUpdateSource={(src) => setState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.map((x) => (x.id === src.id ? src : x)) }))}
        onAddAgentLead={(agentId, clientId, name, phone, note) =>
          setState((s) => ({ ...s, leads: [{ id: uid(), clientId, agentId, name, phone, note, at: new Date().toLocaleString('en-GB'), demo: true }, ...s.leads] }))}
        onUpdateLeadStatus={(leadId, status) => setState((s) => ({ ...s, leads: s.leads.map((l) => (l.id === leadId ? { ...l, status } : l)) }))}
        onToggleSource={(id) => setState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x)) }))}
        onDeleteSource={(id) => setState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.filter((x) => x.id !== id) }))}
        onAddPayment={(pay) => setState((s) => ({ ...s, payments: [{ ...pay, id: uid(), demo: true, at: new Date().toISOString().slice(0, 10) }, ...s.payments] }))}
        onCreatePaymentLink={(input) => {
          // Keep the Safepay USD/PKR snapshot: dropping it left demo
          // Safepay links with only the PKR charge, shown as dollars.
          const link = { id: uid(), token: `sample-${uid()}`, sellerId: '', clientId: input.clientId, label: input.label, amountPkr: input.amountPkr, currency: input.currency, method: input.method, provider: input.method === 'Safepay' ? 'safepay' as const : null, amountUsdMinor: input.amountUsdMinor ?? null, fxRatePkrPerUsd: input.fxRatePkrPerUsd ?? null, amountPkrMinor: input.amountPkrMinor ?? null, status: 'active' as const, createdAt: new Date().toISOString().slice(0, 10), demo: true };
          setState((s) => ({ ...s, paymentLinks: [link, ...s.paymentLinks] }));
          return link;
        }}
        onCancelPaymentLink={(id) => setState((s) => ({ ...s, paymentLinks: s.paymentLinks.map((l) => (l.id === id ? { ...l, status: 'cancelled' } : l)) }))}
        onVerifyPayment={(id) => setState((s) => ({ ...s, payments: s.payments.map((p) => (p.id === id ? { ...p, status: 'Paid' } : p)) }))}
        onVerifyPaymentLink={(link) => setState((s) => ({ ...s, paymentLinks: s.paymentLinks.map((l) => (l.id === link.id ? { ...l, status: 'paid' } : l)) }))}
        onAddPhoneSetup={async (setup) => {
          const saved = { ...setup, status: 'setup_pending' as const, demo: true };
          setState((s) => ({ ...s, phoneSetups: [saved, ...s.phoneSetups] }));
          return saved;
        }}
        onDeletePhoneSetup={async (id) => setState((s) => ({ ...s, phoneSetups: s.phoneSetups.filter((x) => x.id !== id) }))}
        onOpenWidget={(clientId, agentId) => setSub({ kind: 'widget', clientId, agentId })}
        onOpenCall={(clientId, agentId, dialledNumber) => { if (dialledNumber) lastDialledRef.current[clientId] = dialledNumber; setSub({ kind: 'call', clientId, agentId, dialledNumber }); }}
        lastDialledByClient={lastDialledRef.current}
        onOpenPortal={(clientId) => setSub({ kind: 'portal', clientId })}
        onOpenLanding={onHome}
        onLogout={onHome}
      />
    </>
  );
}
