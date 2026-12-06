import { useEffect, useState } from 'react';
import Landing from './views/Landing';
import Dashboard from './views/Dashboard';
import WidgetDemo from './views/WidgetDemo';
import TestCall from './views/TestCall';
import ClientPortal from './views/ClientPortal';
import OwnerDashboard from './views/OwnerDashboard';
import { loadState, saveState, uid } from './lib/store';
import { dataMode } from './lib/supabase';
import { PLATFORM_NAME } from './lib/config';
import type { Agent, AppState, ChatMessage, Client, Lead, PlatformSettings, SupportMessage } from './lib/types';

type Screen =
  | { kind: 'landing' }
  | { kind: 'owner' }
  | { kind: 'login' }
  | { kind: 'dashboard' }
  | { kind: 'widget'; clientId: string }
  | { kind: 'call'; clientId: string }
  | { kind: 'portal'; clientId: string };

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  const [screen, setScreen] = useState<Screen>({ kind: 'landing' });
  const [email, setEmail] = useState('seller@demo.pk');
  const [password, setPassword] = useState('');

  useEffect(() => saveState(state), [state]);
  useEffect(() => {
    document.documentElement.style.setProperty('--accent', state.brand.accent);
  }, [state.brand.accent]);

  const accent = state.brand.accent;

  function addClient(c: Omit<Client, 'id' | 'createdAt' | 'demo'>): string {
    const client: Client = { ...c, id: uid(), demo: false, createdAt: new Date().toISOString().slice(0, 10) };
    setState((s) => ({ ...s, clients: [...s.clients, client] }));
    return client.id;
  }

  function addLead(clientId: string, name: string, phone: string, note: string) {
    const lead: Lead = {
      id: uid(),
      clientId,
      name,
      phone,
      note,
      at: new Date().toLocaleString('en-GB'),
      demo: false,
    };
    setState((s) => ({ ...s, leads: [...s.leads, lead] }));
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

  function addPlatformLead(name: string, phone: string, interest: string) {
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

  function toggleSeller(sellerId: string) {
    setState((s) => ({
      ...s,
      sellers: s.sellers.map((x) =>
        x.id === sellerId ? { ...x, status: x.status === 'active' ? 'suspended' : 'active' } : x,
      ),
    }));
  }

  function saveAgent(a: Omit<Agent, 'id' | 'demo'>, existingId?: string) {
    setState((s) => {
      if (existingId) {
        return { ...s, agents: s.agents.map((x) => (x.id === existingId ? { ...x, ...a } : x)) };
      }
      const agent: Agent = { ...a, id: uid(), demo: false };
      return { ...s, agents: [...s.agents, agent] };
    });
  }

  function setPrice(clientId: string, price: number) {
    setState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, monthlyPrice: price } : c)) }));
  }

  function setBrand(name: string, color: string, logoUrl: string) {
    setState((s) => ({ ...s, brand: { name, accent: color, logoUrl } }));
  }

  function setChats(clientId: string, msgs: ChatMessage[]) {
    setState((s) => ({ ...s, chats: { ...s.chats, [clientId]: msgs } }));
  }

  function toggleAgent(agentId: string) {
    setState((s) => ({ ...s, agents: s.agents.map((a) => (a.id === agentId ? { ...a, active: !a.active } : a)) }));
  }

  function findClientAgent(clientId: string) {
    const client = state.clients.find((c) => c.id === clientId);
    const agent = state.agents.find((a) => a.clientId === clientId);
    return { client, agent };
  }

  if (screen.kind === 'landing') {
    return (
      <Landing
        accent={accent}
        brandName={state.brand.name}
        settings={state.settings}
        onSellerLogin={() => setScreen({ kind: 'login' })}
        onOwnerLogin={() => setScreen({ kind: 'owner' })}
        onPlatformLead={addPlatformLead}
      />
    );
  }

  if (screen.kind === 'owner') {
    return (
      <OwnerDashboard
        state={state}
        onSaveSettings={saveSettings}
        onToggleSeller={toggleSeller}
        onBack={() => setScreen({ kind: 'landing' })}
      />
    );
  }

  if (screen.kind === 'login') {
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
          <p className="muted">Ye demo login hai — koi asal account nahi banta, data isi browser mein rehta hai. Asal login Phase 2 mein Supabase Auth se hoga.</p>
          <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} type="email" required /></label>
          <label>Password<input value={password} onChange={(e) => setPassword(e.target.value)} type="password" placeholder="Demo mein koi bhi password chalega" /></label>
          <button className="btn primary" type="submit">Dashboard kholein</button>
          <button className="btn ghost" type="button" onClick={() => setScreen({ kind: 'landing' })}>← Landing par wapas</button>
        </form>
      </div>
    );
  }

  if (screen.kind === 'widget' || screen.kind === 'call') {
    const { client, agent } = findClientAgent(screen.clientId);
    if (!client || !agent) {
      return (
        <div className="card wide">
          <p>Is client ka agent nahi bana. Pehle Agents tab mein agent banayein.</p>
          <button className="btn" onClick={() => setScreen({ kind: 'dashboard' })}>Dashboard par wapas</button>
        </div>
      );
    }
    if (screen.kind === 'widget') {
      return (
        <WidgetDemo
          client={client}
          agent={agent}
          accent={accent}
          messages={state.chats[client.id] ?? []}
          onMessages={(msgs) => setChats(client.id, msgs)}
          onLead={(name, phone, note) => addLead(client.id, name, phone, note)}
          onBack={() => setScreen({ kind: 'dashboard' })}
        />
      );
    }
    return <TestCall client={client} agent={agent} accent={accent} onClose={() => setScreen({ kind: 'dashboard' })} />;
  }

  if (screen.kind === 'portal') {
    const { client, agent } = findClientAgent(screen.clientId);
    if (!client) return null;
    return (
      <ClientPortal
        client={client}
        agent={agent}
        state={state}
        accent={accent}
        onBack={() => setScreen({ kind: 'dashboard' })}
        onToggleAgent={toggleAgent}
        onSupportSend={supportSend}
      />
    );
  }

  return (
    <Dashboard
      state={state}
      dataMode={dataMode}
      onAddClient={addClient}
      onSaveAgent={saveAgent}
      onSetPrice={setPrice}
      onSetBrand={setBrand}
      onSupportReply={supportReply}
      onOpenWidget={(clientId) => setScreen({ kind: 'widget', clientId })}
      onOpenCall={(clientId) => setScreen({ kind: 'call', clientId })}
      onOpenPortal={(clientId) => setScreen({ kind: 'portal', clientId })}
      onLogout={() => setScreen({ kind: 'landing' })}
    />
  );
}
