import { useState } from 'react';
import Dashboard from './Dashboard';
import WidgetDemo from './WidgetDemo';
import TestCall from './TestCall';
import ClientPortal from './ClientPortal';
import type { AppState } from '../lib/types';
import { buildDemoDashboardState, DEMO_SELLER_NAME } from '../lib/demoDashboard';
import { uid } from '../lib/store';

// Public demo dashboard (#/demo): no signup, sample data only, every
// action sandboxed in this browser's memory. Nothing here reads or
// writes real seller/owner data; Reset restores the sample workspace.
export default function DemoDashboard({ onGetStarted, onHome }: { onGetStarted: () => void; onHome: () => void }) {
  const [state, setState] = useState<AppState>(() => buildDemoDashboardState());
  const [sub, setSub] = useState<{ kind: 'widget' | 'call' | 'portal'; clientId: string } | null>(null);
  const [resetKey, setResetKey] = useState(0);

  function reset() {
    setState(buildDemoDashboardState());
    setSub(null);
    setResetKey((k) => k + 1);
  }

  const banner = (
    <div className="demo-banner" role="note">
      <span>
        <strong>Live demo — sample data.</strong> Explore the seller dashboard freely; changes stay in
        your browser and reset anytime. Real phone numbers, WhatsApp and card payments are Setup pending.
      </span>
      <span className="demo-banner-actions">
        <button type="button" className="btn" onClick={reset}>Reset demo</button>
        <button type="button" className="btn primary" onClick={onGetStarted}>Get Started — $249/year</button>
      </span>
    </div>
  );

  if (sub) {
    const client = state.clients.find((c) => c.id === sub.clientId);
    const agent = state.agents.find((a) => a.clientId === sub.clientId);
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
              onMessages={(msgs) => setState((s) => ({ ...s, chats: { ...s.chats, [client.id]: msgs } }))}
              onLead={(name, phone, note, collectedData) =>
                setState((s) => ({ ...s, leads: [{ id: uid(), clientId: client.id, agentId: agent.id, name, phone, note, collectedData, at: new Date().toLocaleString('en-GB'), demo: true }, ...s.leads] }))}
              onBack={() => setSub(null)}
            />
          </>
        );
      }
      if (sub.kind === 'call') {
        return (
          <>{banner}
            <TestCall
              client={client}
              agent={agent}
              sources={state.knowledgeSources}
              accent="#111111"
              onClose={() => setSub(null)}
              onCallDone={(data) =>
                setState((s) => ({
                  ...s,
                  calls: [{ id: uid(), clientId: client.id, agentId: agent.id, caller: 'Demo test call (Sample)', summary: 'Demo test call from the public demo dashboard.', durationSec: data.durationSec, at: new Date().toLocaleString('en-GB'), demo: true, transcript: data.transcript }, ...s.calls],
                  agents: s.agents.map((a) => (a.id === agent.id ? { ...a, callsCount: a.callsCount + 1 } : a)),
                }))}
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
          return id;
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
          return id;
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
        onCreateProspectDemo={() => { /* sample prospect demo is already seeded */ }}
        onAddSource={(src) => setState((s) => ({ ...s, knowledgeSources: [...s.knowledgeSources, { ...src, id: uid(), demo: true }] }))}
        onUpdateSource={(src) => setState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.map((x) => (x.id === src.id ? src : x)) }))}
        onAddAgentLead={(agentId, clientId, name, phone, note) =>
          setState((s) => ({ ...s, leads: [{ id: uid(), clientId, agentId, name, phone, note, at: new Date().toLocaleString('en-GB'), demo: true }, ...s.leads] }))}
        onUpdateLeadStatus={(leadId, status) => setState((s) => ({ ...s, leads: s.leads.map((l) => (l.id === leadId ? { ...l, status } : l)) }))}
        onToggleSource={(id) => setState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.map((x) => (x.id === id ? { ...x, enabled: !x.enabled } : x)) }))}
        onDeleteSource={(id) => setState((s) => ({ ...s, knowledgeSources: s.knowledgeSources.filter((x) => x.id !== id) }))}
        onAddPayment={(pay) => setState((s) => ({ ...s, payments: [{ ...pay, id: uid(), demo: true, at: new Date().toISOString().slice(0, 10) }, ...s.payments] }))}
        onCreatePaymentLink={(input) => {
          const link = { id: uid(), token: `sample-${uid()}`, sellerId: '', clientId: input.clientId, label: input.label, amountPkr: input.amountPkr, currency: input.currency, method: input.method, status: 'active' as const, createdAt: new Date().toISOString().slice(0, 10), demo: true };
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
        onOpenWidget={(clientId) => setSub({ kind: 'widget', clientId })}
        onOpenCall={(clientId) => setSub({ kind: 'call', clientId })}
        onOpenPortal={(clientId) => setSub({ kind: 'portal', clientId })}
        onOpenLanding={onHome}
        onLogout={onHome}
      />
    </>
  );
}
