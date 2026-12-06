import { useEffect, useState } from 'react';
import Landing from './views/Landing';
import Dashboard, { newAgentFields } from './views/Dashboard';
import WidgetDemo from './views/WidgetDemo';
import TestCall from './views/TestCall';
import TestLinkPage from './views/TestLinkPage';
import ClientPortal from './views/ClientPortal';
import OwnerDashboard from './views/OwnerDashboard';
import { loadState, saveState, uid } from './lib/store';
import { dataMode } from './lib/supabase';
import { PLATFORM_NAME } from './lib/config';
import { industryTemplate, suggestGoal } from './lib/industries';
import type { Agent, AgentStatus, AppState, BusinessType, ChatMessage, Client, KnowledgeSource, Lead, PaymentRecord, PlatformSettings, Prospect, SupportMessage } from './lib/types';

type Screen =
  | { kind: 'landing' }
  | { kind: 'owner' }
  | { kind: 'login' }
  | { kind: 'dashboard' }
  | { kind: 'widget'; clientId: string }
  | { kind: 'call'; clientId: string }
  | { kind: 'portal'; clientId: string }
  | { kind: 'test'; agentId: string };

function screenFromHash(): Screen | null {
  // Owner access sirf is unlisted route se hai — UI mein kahin link nahi hai.
  if (window.location.hash === '#/owner') return { kind: 'owner' };
  const m = window.location.hash.match(/^#\/(test|portal)\/(.+)$/);
  if (!m) return null;
  return m[1] === 'test' ? { kind: 'test', agentId: m[2] } : { kind: 'portal', clientId: m[2] };
}

export default function App() {
  const [state, setState] = useState<AppState>(() => loadState());
  const [screen, setScreen] = useState<Screen>(() => screenFromHash() ?? { kind: 'landing' });
  const [email, setEmail] = useState('seller@demo.pk');
  const [password, setPassword] = useState('');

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

  const accent = state.brand.accent;

  function goHome() {
    if (window.location.hash) window.history.pushState(null, '', window.location.pathname);
    setScreen({ kind: 'landing' });
  }

  function addClient(c: Omit<Client, 'id' | 'createdAt' | 'demo'>): string {
    const client: Client = { ...c, id: uid(), demo: false, createdAt: new Date().toISOString().slice(0, 10) };
    setState((s) => ({ ...s, clients: [...s.clients, client] }));
    return client.id;
  }

  function addLead(clientId: string, agentId: string | undefined, name: string, phone: string, note: string, collectedData?: Record<string, string>) {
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

  function setAgentStatus(agentId: string, status: AgentStatus) {
    setState((s) => ({
      ...s,
      agents: s.agents.map((a) => (a.id === agentId ? { ...a, status, active: status === 'active' } : a)),
    }));
  }

  function setPrice(clientId: string, price: number) {
    setState((s) => ({ ...s, clients: s.clients.map((c) => (c.id === clientId ? { ...c, monthlyPrice: price } : c)) }));
  }

  function setBrand(name: string, color: string, logoUrl: string) {
    setState((s) => ({ ...s, brand: { name, accent: color, logoUrl } }));
  }

  function setChats(clientId: string, msgs: ChatMessage[]) {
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

  function callDone(clientId: string, agentId: string, collectedData: Record<string, string>) {
    const name = collectedData.name || 'Test Call Visitor';
    const phone = collectedData.phone || '—';
    const summary = Object.entries(collectedData).map(([k, v]) => `${k}: ${v}`).join(' · ');
    setState((s) => ({
      ...s,
      agents: s.agents.map((a) => (a.id === agentId ? { ...a, callsCount: a.callsCount + 1 } : a)),
      calls: [
        ...s.calls,
        {
          id: uid(),
          clientId,
          caller: `${phone} (Test call)`,
          summary: `Test call simulation: booking data collect hua — ${summary}`,
          durationSec: 0,
          at: new Date().toLocaleString('en-GB'),
          demo: false,
        },
      ],
      leads: [
        ...s.leads,
        {
          id: uid(),
          clientId,
          agentId,
          name,
          phone,
          note: `Test call se lead: ${summary}`,
          collectedData,
          at: new Date().toLocaleString('en-GB'),
          demo: false,
        },
      ],
    }));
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
          firstMessage: `Assalam-o-Alaikum! ${prospect.businessName} mein khush amdeed. Main aapki booking aur sawalon mein madad kar sakta hoon.`,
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

  function findClientAgent(clientId: string) {
    const client = state.clients.find((c) => c.id === clientId);
    const agent = state.agents.find((a) => a.clientId === clientId);
    return { client, agent };
  }

  if (screen.kind === 'test') {
    const agent = state.agents.find((a) => a.id === screen.agentId);
    const client = agent ? state.clients.find((c) => c.id === agent.clientId) : undefined;
    return (
      <TestLinkPage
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
        onSellerLogin={() => setScreen({ kind: 'login' })}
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
        onBack={goHome}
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
          <p>Is client ka agent nahi bana. Pehle AI Agents mein agent banayein.</p>
          <button className="btn" onClick={() => setScreen({ kind: 'dashboard' })}>Dashboard par wapas</button>
        </div>
      );
    }
    if (screen.kind === 'widget') {
      return (
        <WidgetDemo
          client={client}
          agent={agent}
          sources={state.knowledgeSources}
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
        sources={state.knowledgeSources}
        accent={accent}
        onClose={() => setScreen({ kind: 'dashboard' })}
        onCallDone={(data) => callDone(client.id, agent.id, data)}
      />
    );
  }

  if (screen.kind === 'portal') {
    const { client, agent } = findClientAgent(screen.clientId);
    if (!client) {
      return (
        <div className="card wide">
          <p>Client portal nahi mila. Demo mode mein portal seller ke browser mein hota hai — link usi browser mein kholein.</p>
          <button className="btn" onClick={goHome}>Home par jayein</button>
        </div>
      );
    }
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
      onSaveAgentFull={saveAgentFull}
      onSetAgentStatus={setAgentStatus}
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
      onOpenWidget={(clientId) => setScreen({ kind: 'widget', clientId })}
      onOpenCall={(clientId) => setScreen({ kind: 'call', clientId })}
      onOpenPortal={(clientId) => setScreen({ kind: 'portal', clientId })}
      onOpenLanding={() => setScreen({ kind: 'landing' })}
      onLogout={() => setScreen({ kind: 'landing' })}
    />
  );
}
