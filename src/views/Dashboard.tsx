import { useState } from 'react';
import type { Agent, AgentStatus, AgentType, AppState, BusinessType, Client, KnowledgeSource, PaymentRecord, Prospect, ProspectStatus } from '../lib/types';
import { DEFAULT_DATA_FIELDS, DEFAULT_WIDGET } from '../lib/types';
import { INDUSTRIES, generateSystemPrompt, industryTemplate, suggestGoal } from '../lib/industries';
import AgentStudio, { copyText, testLinkFor } from '../components/AgentStudio';

interface Props {
  state: AppState;
  onAddClient: (c: Omit<Client, 'id' | 'createdAt' | 'demo'>) => string;
  onSaveAgent: (a: Omit<Agent, 'id' | 'demo'>, existingId?: string) => string;
  onSaveAgentFull: (a: Agent) => void;
  onSetAgentStatus: (agentId: string, status: AgentStatus) => void;
  onSetPrice: (clientId: string, price: number) => void;
  onSetBrand: (name: string, accent: string, logoUrl: string) => void;
  onSupportReply: (clientId: string, text: string) => void;
  onAddProspect: (p: Omit<Prospect, 'id' | 'demo' | 'createdAt' | 'testAgentId'>) => void;
  onUpdateProspect: (id: string, patch: Partial<Prospect>) => void;
  onCreateProspectDemo: (prospectId: string) => void;
  onAddSource: (s: Omit<KnowledgeSource, 'id' | 'demo'>) => void;
  onToggleSource: (id: string) => void;
  onDeleteSource: (id: string) => void;
  onAddPayment: (pay: Omit<PaymentRecord, 'id' | 'demo' | 'at'>) => void;
  onOpenWidget: (clientId: string) => void;
  onOpenCall: (clientId: string) => void;
  onOpenPortal: (clientId: string) => void;
  onOpenLanding: () => void;
  onLogout: () => void;
  dataMode: string;
}

type Tab =
  | 'overview' | 'agents' | 'numbers' | 'prospects'
  | 'clients' | 'landing' | 'calendar' | 'leads'
  | 'payments' | 'billing' | 'videos' | 'support';

const NAV: { section: string; items: { tab: Tab; label: string }[] }[] = [
  {
    section: 'BUILD',
    items: [
      { tab: 'agents', label: 'AI Agents' },
      { tab: 'numbers', label: 'Phone Numbers' },
      { tab: 'prospects', label: 'Prospects' },
    ],
  },
  {
    section: 'MANAGE',
    items: [
      { tab: 'clients', label: 'Clients' },
      { tab: 'landing', label: 'Landing Page' },
      { tab: 'calendar', label: 'Calendar' },
      { tab: 'leads', label: 'Leads' },
    ],
  },
  {
    section: 'FINANCE',
    items: [
      { tab: 'payments', label: 'Payments' },
      { tab: 'billing', label: 'Client Billing' },
    ],
  },
  {
    section: 'HELP',
    items: [
      { tab: 'videos', label: 'Help Videos' },
      { tab: 'support', label: 'Support' },
    ],
  },
];

export function newAgentFields(opts: {
  clientId: string;
  name: string;
  businessName: string;
  industry: string;
  agentType: AgentType;
  voiceGoal: string;
  chatbotGoal: string;
  firstMessage: string;
  knowledge: string;
}): Omit<Agent, 'id' | 'demo'> {
  return {
    clientId: opts.clientId,
    name: opts.name,
    greeting: opts.firstMessage,
    knowledge: opts.knowledge,
    voice: 'OpenAI — Alloy',
    llmKey: '',
    voiceKey: '',
    active: false,
    industry: opts.industry,
    agentType: opts.agentType,
    status: 'draft',
    voiceGoal: opts.voiceGoal,
    chatbotGoal: opts.chatbotGoal,
    firstMessage: opts.firstMessage,
    systemPrompt: generateSystemPrompt({
      businessName: opts.businessName,
      agentName: opts.name,
      industry: opts.industry,
      voiceGoal: opts.voiceGoal,
      chatbotGoal: opts.chatbotGoal,
      knowledge: opts.knowledge,
    }),
    personalityDefault: true,
    timezone: 'Asia/Karachi',
    language: 'English+Urdu mix',
    llmModel: 'GPT-4.1 (recommended)',
    responsiveness: 50,
    voiceProvider: 'OpenAI',
    voiceName: 'Alloy',
    dataFields: structuredClone(DEFAULT_DATA_FIELDS),
    widget: structuredClone(DEFAULT_WIDGET),
    callsCount: 0,
    chatsCount: 0,
  };
}

export default function Dashboard(p: Props) {
  const [tab, setTab] = useState<Tab>('overview');

  const activeAgents = p.state.agents.filter((a) => a.status === 'active').length;
  const chatTotal = p.state.agents.reduce((n, a) => n + a.chatsCount, 0);
  const callTotal = p.state.agents.reduce((n, a) => n + a.callsCount, 0);
  const monthlyRevenue = p.state.clients.reduce((n, c) => n + c.monthlyPrice, 0);

  return (
    <div className="dash">
      <header className="dash-head">
        <div className="brand-row">
          <img src={p.state.brand.logoUrl || '/logo.svg'} alt="logo" className="logo" />
          <div>
            <strong>{p.state.brand.name}</strong>
            <div className="small light">Seller Dashboard · {p.dataMode === 'demo' ? 'Demo mode (local data)' : 'Supabase connected'}</div>
          </div>
        </div>
        <button className="btn light-btn" onClick={p.onLogout}>Logout</button>
      </header>

      <div className="dash-layout">
        <aside className="side-nav" aria-label="Seller sections">
          <button className={`side-item ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>Dashboard</button>
          {NAV.map((group) => (
            <div key={group.section} className="side-group">
              <div className="side-section">{group.section}</div>
              {group.items.map((item) => (
                <button
                  key={item.tab}
                  className={`side-item ${tab === item.tab ? 'active' : ''}`}
                  onClick={() => setTab(item.tab)}
                >
                  {item.label}
                  {item.tab === 'leads' && ` (${p.state.leads.length})`}
                  {item.tab === 'support' && ` (${p.state.support.filter((s) => s.from === 'client').length})`}
                  {item.tab === 'prospects' && ` (${p.state.prospects.length})`}
                </button>
              ))}
            </div>
          ))}
        </aside>

        <main className="dash-main">
          {tab === 'overview' && (
            <>
              <div className="grid4">
                <div className="card kpi"><span className="kpi-num">{p.state.clients.length}</span><span>Clients</span></div>
                <div className="card kpi"><span className="kpi-num">{activeAgents}</span><span>Active agents</span></div>
                <div className="card kpi"><span className="kpi-num">{chatTotal}</span><span>Chats</span></div>
                <div className="card kpi"><span className="kpi-num">{callTotal}</span><span>Test calls</span></div>
              </div>
              <div className="card wide">
                <h2>Aapka platform plan</h2>
                <p className="big-num">
                  PKR {(p.state.settings.foundingFeePkr ?? p.state.settings.yearlyFeePkr).toLocaleString()}/year
                </p>
                <p className="muted">
                  {p.state.settings.foundingFeePkr !== null && <>{p.state.settings.foundingLabel} chal raha hai (asal fee PKR {p.state.settings.yearlyFeePkr.toLocaleString()}). </>}
                  Saal bhar unlimited agents aur clients. LLM + voice usage aapki apni API keys se bill hota hai.
                  Ye fee platform owner set karta hai — landing page par bhi yahi fee dikhti hai.
                </p>
              </div>
              <div className="card wide">
                <h2>Monthly revenue (seller prices se)</h2>
                <p className="big-num">Rs. {monthlyRevenue.toLocaleString()}</p>
                <p className="muted">Ye un prices ka total hai jo aap ne har client ke liye set ki hain. Demo clients ke saath "Demo" tag laga hai — asal clients aap khud add karein ge.</p>
              </div>
              <div className="card wide">
                <h2>Quick demo steps</h2>
                <ol className="steps-list">
                  <li>Prospects mein business add karein, "Create demo agent" dabayein — test link ban jayega.</li>
                  <li>Test link prospect ko bhejein; wo khud agent ko call karke test karega.</li>
                  <li>AI Agents mein agent khol kar Studio se voice, data fields aur widget set karein, phir Publish karein.</li>
                  <li>Clients tab se widget demo, test call aur client portal check karein.</li>
                </ol>
              </div>
            </>
          )}

          {tab === 'agents' && <AgentsTab {...p} />}
          {tab === 'numbers' && <NumbersTab {...p} />}
          {tab === 'prospects' && <ProspectsTab {...p} />}
          {tab === 'clients' && <ClientsTab {...p} />}
          {tab === 'landing' && <LandingTab {...p} />}
          {tab === 'calendar' && <CalendarTab {...p} />}
          {tab === 'leads' && <LeadsTab {...p} />}
          {tab === 'payments' && <PaymentsTab {...p} />}
          {tab === 'billing' && <BillingTab {...p} />}
          {tab === 'videos' && <VideosTab />}
          {tab === 'support' && <SupportTab {...p} />}
        </main>
      </div>
    </div>
  );
}

function ClientsTab(p: Props) {
  const [name, setName] = useState('');
  const [type, setType] = useState<BusinessType>('salon');
  const [phone, setPhone] = useState('');
  const [city, setCity] = useState('');
  const [price, setPrice] = useState('15000');
  const [msg, setMsg] = useState('');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim() || !phone.trim()) {
      setMsg('Business name aur phone lazmi hain.');
      return;
    }
    p.onAddClient({
      businessName: name.trim(),
      type,
      phone: phone.trim(),
      city: city.trim() || '—',
      monthlyPrice: Math.max(0, Number(price) || 0),
    });
    setName(''); setPhone(''); setCity('');
    setMsg('Client add ho gaya. Ab AI Agents mein uska agent banayein.');
  }

  return (
    <>
      <form className="card wide" onSubmit={submit}>
        <h2>Naya client add karein</h2>
        <div className="form-grid">
          <label>Business name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Masalan: Rose Salon" /></label>
          <label>Business type
            <select value={type} onChange={(e) => setType(e.target.value as BusinessType)}>
              <option value="salon">Salon</option>
              <option value="clinic">Clinic</option>
              <option value="restaurant">Restaurant</option>
              <option value="gym">Gym</option>
              <option value="other">Other</option>
            </select>
          </label>
          <label>Phone<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="03xx-xxxxxxx" /></label>
          <label>City<input value={city} onChange={(e) => setCity(e.target.value)} placeholder="Karachi" /></label>
          <label>Monthly price (Rs.)<input type="number" min="0" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
        </div>
        <button className="btn primary" type="submit">Client add karein</button>
        {msg && <p className="ok">{msg}</p>}
      </form>

      <div className="card wide">
        <h2>Clients ({p.state.clients.length})</h2>
        <ul className="list">
          {p.state.clients.map((c) => {
            const agent = p.state.agents.find((a) => a.clientId === c.id);
            return (
              <li key={c.id} className="client-row">
                <div className="client-main">
                  <strong>{c.businessName}</strong> {c.demo && <span className="tag">Demo</span>}
                  <div className="muted">{c.type} · {c.city} · {c.phone} · Agent: {agent ? `${agent.name} (${agent.status})` : 'nahi bana'}</div>
                </div>
                <PriceEditor price={c.monthlyPrice} onSave={(v) => p.onSetPrice(c.id, v)} />
                <div className="row-actions">
                  <button className="btn small" disabled={!agent} onClick={() => p.onOpenWidget(c.id)}>Widget demo</button>
                  <button className="btn small" disabled={!agent} onClick={() => p.onOpenCall(c.id)}>Test call</button>
                  <button className="btn small" onClick={() => p.onOpenPortal(c.id)}>Client portal</button>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

function PriceEditor({ price, onSave }: { price: number; onSave: (v: number) => void }) {
  const [val, setVal] = useState(String(price));
  const [saved, setSaved] = useState(false);
  return (
    <div className="price-editor">
      <label>Rs./month
        <input type="number" min="0" value={val} onChange={(e) => { setVal(e.target.value); setSaved(false); }} />
      </label>
      <button className="btn small" onClick={() => { onSave(Math.max(0, Number(val) || 0)); setSaved(true); }}>
        {saved ? 'Save ho gaya ✓' : 'Price save'}
      </button>
    </div>
  );
}

function statusBadge(a: Agent): string {
  return a.status === 'active' ? 'Active' : a.status === 'paused' ? 'Paused' : 'Draft';
}

function typeLabel(t: AgentType): string {
  return t === 'both' ? 'Voice + Chatbot' : t === 'voice' ? 'Voice Only' : 'Chatbot Only';
}

function AgentsTab(p: Props) {
  const [mode, setMode] = useState<'guided' | 'form'>('guided');
  const [studioId, setStudioId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | AgentType>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AgentStatus>('all');
  const [search, setSearch] = useState('');
  const [copied, setCopied] = useState('');

  const studioAgent = studioId ? p.state.agents.find((a) => a.id === studioId) : undefined;
  if (studioAgent) {
    return (
      <AgentStudio
        agent={studioAgent}
        client={p.state.clients.find((c) => c.id === studioAgent.clientId)}
        sources={p.state.knowledgeSources}
        onSave={p.onSaveAgentFull}
        onSetStatus={p.onSetAgentStatus}
        onAddSource={p.onAddSource}
        onToggleSource={p.onToggleSource}
        onDeleteSource={p.onDeleteSource}
        onOpenWidget={p.onOpenWidget}
        onOpenCall={p.onOpenCall}
        onOpenPortal={p.onOpenPortal}
        onBack={() => setStudioId(null)}
      />
    );
  }

  const filtered = p.state.agents.filter((a) => {
    if (typeFilter !== 'all' && a.agentType !== typeFilter) return false;
    if (statusFilter !== 'all' && a.status !== statusFilter) return false;
    const q = search.toLowerCase();
    if (!q) return true;
    const client = p.state.clients.find((c) => c.id === a.clientId);
    return a.name.toLowerCase().includes(q) || a.industry.toLowerCase().includes(q) || (client?.businessName.toLowerCase().includes(q) ?? false);
  });

  return (
    <>
      <div className="card wide">
        <h2>AI Agents ({filtered.length} / {p.state.agents.length})</h2>
        <div className="form-grid">
          <label>Type filter
            <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value as 'all' | AgentType)} aria-label="Type filter">
              <option value="all">All</option>
              <option value="both">Voice + Chatbot</option>
              <option value="voice">Voice Only</option>
              <option value="chat">Chatbot Only</option>
            </select>
          </label>
          <label>Status filter
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as 'all' | AgentStatus)} aria-label="Status filter">
              <option value="all">All</option>
              <option value="draft">Draft</option>
              <option value="active">Active</option>
              <option value="paused">Paused</option>
            </select>
          </label>
          <label>Search<input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Agent, business ya industry…" aria-label="Agent search" /></label>
        </div>
        <div className="agent-grid">
          {filtered.map((a) => {
            const client = p.state.clients.find((c) => c.id === a.clientId);
            return (
              <div key={a.id} className="card agent-card">
                <div className="client-row">
                  <strong>{a.name}</strong>
                  <span className="tag">{statusBadge(a)}</span>
                </div>
                {a.demo && <span className="tag">Demo</span>}
                <p className="muted">{client?.businessName ?? '—'} · {a.industry} · {typeLabel(a.agentType)}</p>
                <p className="muted">Calls: {a.callsCount} · Chats: {a.chatsCount} · {a.voiceProvider} — {a.voiceName}</p>
                <div className="row-actions">
                  <button className="btn small primary" onClick={() => setStudioId(a.id)}>Studio kholein</button>
                  {a.status !== 'active' ? (
                    <button className="btn small" onClick={() => p.onSetAgentStatus(a.id, 'active')}>Publish</button>
                  ) : (
                    <button className="btn small" onClick={() => p.onSetAgentStatus(a.id, 'paused')}>Pause</button>
                  )}
                  <button className="btn small" onClick={async () => setCopied((await copyText(testLinkFor(a.id))) ? `${a.name} ka test link copy ho gaya.` : 'Copy nahi hua — Studio se copy karein.')}>Copy Test Link</button>
                  <button className="btn small" onClick={() => p.onOpenWidget(a.clientId)}>Widget</button>
                  <button className="btn small" onClick={() => p.onOpenCall(a.clientId)}>Test call</button>
                </div>
              </div>
            );
          })}
          {filtered.length === 0 && <p className="muted">Is filter se koi agent nahi mila.</p>}
        </div>
        {copied && <p className="ok">{copied}</p>}
      </div>

      <div className="mode-toggle">
        <button className={`btn small ${mode === 'guided' ? 'primary' : ''}`} onClick={() => setMode('guided')}>
          Guided chat se banayein (asaan)
        </button>
        <button className={`btn small ${mode === 'form' ? 'primary' : ''}`} onClick={() => setMode('form')}>
          Form se banayein
        </button>
      </div>
      {mode === 'guided' && <GuidedBuilder {...p} onCreated={(id) => setStudioId(id)} />}
      {mode === 'form' && <FormBuilder {...p} onCreated={(id) => setStudioId(id)} />}
    </>
  );
}

function FormBuilder(p: Props & { onCreated: (agentId: string) => void }) {
  const [clientId, setClientId] = useState(p.state.clients[0]?.id ?? '');
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState('Other');
  const [agentType, setAgentType] = useState<AgentType>('both');
  const [voiceGoal, setVoiceGoal] = useState(industryTemplate('Other').voiceGoal);
  const [chatbotGoal, setChatbotGoal] = useState(industryTemplate('Other').chatbotGoal);
  const [firstMessage, setFirstMessage] = useState('');
  const [knowledge, setKnowledge] = useState(industryTemplate('Other').knowledge.join('\n'));
  const [msg, setMsg] = useState('');

  const client = p.state.clients.find((c) => c.id === clientId);

  function onIndustryChange(v: string) {
    setIndustry(v);
    const t = industryTemplate(v);
    setVoiceGoal(t.voiceGoal);
    setChatbotGoal(t.chatbotGoal);
    setKnowledge(t.knowledge.join('\n'));
    setMsg(`Industry "${v}" ke templates bhar diye gaye — edit kar sakte hain.`);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId || !name.trim() || !firstMessage.trim()) {
      setMsg('Client, agent name aur first message lazmi hain.');
      return;
    }
    const id = p.onSaveAgent(newAgentFields({
      clientId,
      name: name.trim(),
      businessName: client?.businessName ?? 'Business',
      industry,
      agentType,
      voiceGoal,
      chatbotGoal,
      firstMessage: firstMessage.trim(),
      knowledge: knowledge.trim(),
    }));
    setMsg('Agent Draft ban gaya. Studio khul raha hai — wahan se Publish karein.');
    p.onCreated(id);
  }

  return (
    <form className="card wide" onSubmit={submit}>
      <h2>Naya agent banayein (Form)</h2>
      <div className="form-grid">
        <label>Client
          <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
            {p.state.clients.map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
          </select>
        </label>
        <label>Agent name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Masalan: Rose Assistant" /></label>
        <label>Industry
          <select value={industry} onChange={(e) => onIndustryChange(e.target.value)} aria-label="Industry">
            {INDUSTRIES.map((i) => <option key={i.name}>{i.name}</option>)}
          </select>
        </label>
        <label>Agent type
          <select value={agentType} onChange={(e) => setAgentType(e.target.value as AgentType)} aria-label="Agent type">
            <option value="both">Voice + Chatbot</option>
            <option value="voice">Voice Only</option>
            <option value="chat">Chatbot Only</option>
          </select>
        </label>
      </div>
      <label className="block">Voice Goal
        <textarea rows={3} value={voiceGoal} onChange={(e) => setVoiceGoal(e.target.value)} aria-label="Voice Goal" />
      </label>
      <label className="block">Chatbot Goal
        <textarea rows={3} value={chatbotGoal} onChange={(e) => setChatbotGoal(e.target.value)} aria-label="Chatbot Goal" />
      </label>
      <div className="cta-row">
        <button type="button" className="btn small" onClick={() => { setVoiceGoal(suggestGoal(industry, client?.businessName ?? '', 'voice')); setChatbotGoal(suggestGoal(industry, client?.businessName ?? '', 'chat')); setMsg('Suggestion bhar di gayi (local template — koi API call nahi).'); }}>
          Let AI Suggest
        </button>
      </div>
      <label className="block">First Message
        <input value={firstMessage} onChange={(e) => setFirstMessage(e.target.value)} placeholder="Assalam-o-Alaikum! … mein khush amdeed." aria-label="First Message" />
      </label>
      <label className="block">Business knowledge — har line ek fact, ya "Q: sawal A: jawab"
        <textarea rows={5} value={knowledge} onChange={(e) => setKnowledge(e.target.value)} aria-label="Business knowledge" />
      </label>
      <button className="btn primary" type="submit">Agent banayein (Draft)</button>
      {msg && <p className="ok">{msg}</p>}
      <p className="muted small">Agent Draft banta hai. Studio mein voice, data fields aur widget set karke Publish karein. API keys bhi Studio mein lagti hain — keys seller ki apni hoti hain.</p>
    </form>
  );
}

const GUIDED_QUESTIONS = [
  'Assalam-o-Alaikum! Main aapko chat mein agent bana deta hoon. Pehle business ka naam bataein.',
  'Business ki industry chunein — usi hisaab se goals aur knowledge ban jayegi.',
  'Agent kis type ka ho? Call Agent, Chatbot, ya dono?',
  'Ab services aur unki prices likhein — har line mein ek service. Masalan: Haircut — Rs. 800',
  'Business ki timings kya hain? Masalan: Roz subah 11 se raat 9 tak.',
  'Agent ki first message (greeting) — maine suggestion likh di hai, chahein to badal dein.',
];

function GuidedBuilder(p: Props & { onCreated: (agentId: string) => void }) {
  const [step, setStep] = useState(0);
  const [businessName, setBusinessName] = useState('');
  const [industry, setIndustry] = useState('Fitness & Wellness');
  const [agentType, setAgentType] = useState<AgentType>('both');
  const [services, setServices] = useState('');
  const [hours, setHours] = useState('');
  const [firstMessage, setFirstMessage] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');

  function next() {
    setErr('');
    if (step === 0 && !businessName.trim()) { setErr('Business ka naam lazmi hai.'); return; }
    if (step === 3 && !services.trim()) { setErr('Kam az kam ek service likhein.'); return; }
    if (step === 4 && !hours.trim()) { setErr('Timings lazmi hain.'); return; }
    if (step === 4) {
      setFirstMessage(`Assalam-o-Alaikum! ${businessName.trim()} mein khush amdeed. Main aapki booking aur sawalon mein madad kar sakta hoon.`);
    }
    setStep((s) => s + 1);
  }

  function finish() {
    const existing = p.state.clients.find(
      (c) => c.businessName.toLowerCase() === businessName.trim().toLowerCase(),
    );
    const typeMap: Record<string, BusinessType> = {
      'Healthcare & Medical': 'clinic',
      'Food & Beverage': 'restaurant',
      'Fitness & Wellness': 'gym',
    };
    const clientId = existing
      ? existing.id
      : p.onAddClient({ businessName: businessName.trim(), type: typeMap[industry] ?? 'other', phone: '—', city: '—', monthlyPrice: 15000 });
    const t = industryTemplate(industry);
    const knowledge = [
      ...services.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => `Q: ${l.split(/[—:-]/)[0].trim()} A: ${l}`),
      `Q: Timings kya hain? A: ${hours.trim()}`,
      ...t.knowledge,
    ].join('\n');
    const id = p.onSaveAgent(newAgentFields({
      clientId,
      name: `${businessName.trim().split(' ')[0]} Assistant`,
      businessName: businessName.trim(),
      industry,
      agentType,
      voiceGoal: suggestGoal(industry, businessName.trim(), 'voice'),
      chatbotGoal: suggestGoal(industry, businessName.trim(), 'chat'),
      firstMessage: firstMessage.trim(),
      knowledge,
    }));
    setDone(true);
    p.onCreated(id);
  }

  if (done) {
    return (
      <div className="card wide guided">
        <div className="bubble agent">Ho gaya! <strong>{businessName}</strong> ka agent Draft ban gaya hai. Studio khul raha hai — wahan se Publish aur test link lein.</div>
        <button className="btn" onClick={() => { setStep(0); setDone(false); setBusinessName(''); setServices(''); setHours(''); setFirstMessage(''); }}>Ek aur agent banayein</button>
      </div>
    );
  }

  return (
    <div className="card wide guided">
      <h2>Guided builder — chat mein agent banayein</h2>
      <div className="transcript">
        {GUIDED_QUESTIONS.slice(0, step + 1).map((q, i) => (
          <div key={i}>
            <div className="bubble agent">{q}</div>
            {i < step && (
              <div className="bubble user">
                {i === 0 ? businessName : i === 1 ? industry : i === 2 ? typeLabel(agentType) : i === 3 ? services : i === 4 ? hours : firstMessage}
              </div>
            )}
          </div>
        ))}
        {step === 6 && (
          <div className="bubble agent">
            Sab tayyar hai! <strong>{businessName}</strong> ({industry}, {typeLabel(agentType)}) ka agent banega.
            Neeche "Agent banayein" dabayein.
          </div>
        )}
      </div>

      {step === 0 && (
        <div className="widget-input inline">
          <input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Masalan: Rose Salon" aria-label="Business ka naam" />
          <button onClick={next}>Aage</button>
        </div>
      )}
      {step === 1 && (
        <>
          <label className="block">Industry
            <select value={industry} onChange={(e) => setIndustry(e.target.value)} aria-label="Industry">
              {INDUSTRIES.map((i) => <option key={i.name}>{i.name}</option>)}
            </select>
          </label>
          <p className="muted small">Is industry ka Voice Goal: {industryTemplate(industry).voiceGoal}</p>
          <button className="btn primary" onClick={next}>Aage</button>
        </>
      )}
      {step === 2 && (
        <div className="cta-row">
          {([['voice', 'Call Agent'], ['chat', 'Chatbot'], ['both', 'Dono (Both)']] as [AgentType, string][]).map(([v, label]) => (
            <button key={v} className={`btn small ${agentType === v ? 'primary' : ''}`} onClick={() => setAgentType(v)}>{label}</button>
          ))}
          <button className="btn small" onClick={next}>Aage</button>
        </div>
      )}
      {step === 3 && (
        <>
          <textarea rows={4} value={services} onChange={(e) => setServices(e.target.value)} placeholder={'Haircut — Rs. 800\nFacial — Rs. 2,500'} aria-label="Services aur prices" />
          <button className="btn primary" onClick={next}>Aage</button>
        </>
      )}
      {step === 4 && (
        <div className="widget-input inline">
          <input value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Roz subah 11 se raat 9 tak" aria-label="Timings" />
          <button onClick={next}>Aage</button>
        </div>
      )}
      {step === 5 && (
        <>
          <textarea rows={2} value={firstMessage} onChange={(e) => setFirstMessage(e.target.value)} aria-label="First message" />
          <button className="btn primary" onClick={next}>Aage</button>
        </>
      )}
      {step === 6 && (
        <button className="btn primary big" onClick={finish}>Agent banayein</button>
      )}
      {err && <p className="err">{err}</p>}
      <p className="muted small">Goals industry template se bhar jate hain; Studio mein edit ho sakte hain. API keys bhi Studio mein lagti hain — keys seller ki apni hoti hain.</p>
    </div>
  );
}

function NumbersTab(p: Props) {
  return (
    <div className="card wide">
      <h2>Phone Numbers</h2>
      <p className="muted">
        Asal phone numbers Phase 2 mein telephony connect hone par milenge — number ki qeemat
        platform settings se aati hai: <strong>${p.state.settings.phonePriceUsd}/number/month</strong>.
        Abhi har agent ko test call simulation se test karein.
      </p>
      <ul className="list">
        {p.state.agents.map((a) => {
          const client = p.state.clients.find((c) => c.id === a.clientId);
          return (
            <li key={a.id} className="client-row">
              <div className="client-main">
                <strong>{a.name}</strong> <span className="tag">{statusBadge(a)}</span>
                <div className="muted">{client?.businessName ?? '—'} · Number: Phase 2 mein connect hoga</div>
              </div>
              <button className="btn small" onClick={() => p.onOpenCall(a.clientId)}>Test call</button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function ProspectsTab(p: Props) {
  const [businessName, setBusinessName] = useState('');
  const [email, setEmail] = useState('');
  const [industry, setIndustry] = useState('Fitness & Wellness');
  const [msg, setMsg] = useState('');

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!businessName.trim() || !email.trim()) {
      setMsg('Business name aur email lazmi hain.');
      return;
    }
    p.onAddProspect({ businessName: businessName.trim(), email: email.trim(), industry, status: 'New' });
    setBusinessName(''); setEmail('');
    setMsg('Prospect add ho gaya. Ab "Create demo agent" dabayein — test link ban jayega.');
  }

  return (
    <>
      <form className="card wide" onSubmit={submit}>
        <h2>Prospects — demo pehle, pitch baad mein</h2>
        <p className="muted">Har prospect ke liye free demo agent banao, test link email karo, prospect khud agent test karega. Yahan sab track hota hai.</p>
        <div className="form-grid">
          <label>Business name<input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="Masalan: Rose Salon" /></label>
          <label>Email<input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@business.pk" /></label>
          <label>Industry
            <select value={industry} onChange={(e) => setIndustry(e.target.value)} aria-label="Prospect industry">
              {INDUSTRIES.map((i) => <option key={i.name}>{i.name}</option>)}
            </select>
          </label>
        </div>
        <button className="btn primary" type="submit">Prospect add karein</button>
        {msg && <p className="ok">{msg}</p>}
      </form>

      <div className="card wide">
        <h2>Prospect list ({p.state.prospects.length})</h2>
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Business</th><th>Email</th><th>Industry</th><th>Test Link</th><th>Status</th><th>Action</th></tr>
            </thead>
            <tbody>
              {p.state.prospects.map((pr) => (
                <tr key={pr.id}>
                  <td><strong>{pr.businessName}</strong> {pr.demo && <span className="tag">Demo</span>}</td>
                  <td>{pr.email}</td>
                  <td>{pr.industry}</td>
                  <td>
                    {pr.testAgentId ? (
                      <span className="row-actions">
                        <a href={testLinkFor(pr.testAgentId)} target="_blank" rel="noreferrer">Test link</a>
                        <button className="btn small" onClick={async () => setMsg((await copyText(testLinkFor(pr.testAgentId))) ? `${pr.businessName} ka test link copy ho gaya — email mein paste karein.` : 'Copy nahi hua.')}>Copy</button>
                      </span>
                    ) : (
                      <span className="muted">Abhi nahi bana</span>
                    )}
                  </td>
                  <td>
                    <select
                      value={pr.status}
                      onChange={(e) => p.onUpdateProspect(pr.id, { status: e.target.value as ProspectStatus })}
                      aria-label={`Status for ${pr.businessName}`}
                    >
                      {(['New', 'Demo Sent', 'Replied', 'Closed', 'Lost'] as ProspectStatus[]).map((s) => <option key={s}>{s}</option>)}
                    </select>
                  </td>
                  <td>
                    {!pr.testAgentId ? (
                      <button className="btn small primary" onClick={() => { p.onCreateProspectDemo(pr.id); setMsg(`${pr.businessName} ka demo agent ban gaya aur status "Demo Sent" ho gaya. Test link copy karke email karein.`); }}>
                        Create demo agent
                      </button>
                    ) : (
                      <span className="muted small">Demo tayyar hai</span>
                    )}
                  </td>
                </tr>
              ))}
              {p.state.prospects.length === 0 && (
                <tr><td colSpan={6} className="muted">Abhi koi prospect nahi. Upar se pehla prospect add karein.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </>
  );
}

const MONO_SHADES = [
  { label: 'Black', value: '#111111' },
  { label: 'Dark grey', value: '#3f3f46' },
  { label: 'Grey', value: '#6b7280' },
];

function LandingTab(p: Props) {
  const [name, setName] = useState(p.state.brand.name);
  const [shade, setShade] = useState(
    MONO_SHADES.some((s) => s.value === p.state.brand.accent) ? p.state.brand.accent : '#111111',
  );
  const [logoUrl, setLogoUrl] = useState(p.state.brand.logoUrl);
  const [msg, setMsg] = useState('');

  function onLogoFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 500 * 1024) {
      setMsg('Logo 500KB se chhota rakhein (demo mein logo browser mein save hota hai).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setLogoUrl(String(reader.result));
      setMsg('Logo lag gaya. Save dabayein to header mein nazar aayega.');
    };
    reader.readAsDataURL(file);
  }

  const landingUrl = `${window.location.origin}${window.location.pathname}`;

  return (
    <>
      <div className="card wide">
        <h2>Seller landing page</h2>
        <p className="muted">
          Aapki landing page par platform ki fee <strong>PKR {(p.state.settings.foundingFeePkr ?? p.state.settings.yearlyFeePkr).toLocaleString()}/year</strong> dikhti hai
          (fee platform owner set karta hai) aur live demo agent visitors ko platform samjhata hai.
          Custom domain Phase 2 mein connect hoga (${p.state.settings.domainPriceUsd}/month settings se).
        </p>
        <div className="cta-row">
          <button className="btn primary" onClick={p.onOpenLanding}>Landing preview kholein</button>
          <button className="btn" onClick={async () => setMsg((await copyText(landingUrl)) ? 'Landing link copy ho gaya.' : 'Copy nahi hua.')}>Landing link copy karein</button>
        </div>
        <p className="muted small">{landingUrl}</p>
      </div>

      <div className="card wide">
        <h2>Seller branding</h2>
        <p className="muted">
          Dashboard hamesha simple black &amp; white professional rahega — colorful theme nahi hai.
          Seller apna brand naam aur logo laga sakta hai; shade sirf black/grey mein se chuna ja sakta hai.
        </p>
        <div className="form-grid">
          <label>Brand name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Header shade (black/grey)
            <select value={shade} onChange={(e) => setShade(e.target.value)}>
              {MONO_SHADES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <label>Seller logo (image file)
            <input type="file" accept="image/*" onChange={(e) => onLogoFile(e.target.files?.[0])} />
          </label>
        </div>
        <div className="brand-preview" style={{ background: shade }}>
          <img src={logoUrl || '/logo.svg'} alt="Brand logo preview" />
          <span>{name || 'Brand'} — header aisa dikhega</span>
        </div>
        <div className="cta-row">
          <button
            className="btn primary"
            onClick={() => { p.onSetBrand(name.trim() || p.state.brand.name, shade, logoUrl); setMsg('Branding save ho gayi. Upar header mein naya naam aur logo check karein.'); }}
          >
            Branding save karein
          </button>
          {logoUrl && (
            <button className="btn ghost" onClick={() => setLogoUrl('')}>Logo hatayein (default logo)</button>
          )}
        </div>
        {msg && <p className="ok">{msg}</p>}
      </div>
    </>
  );
}

function CalendarTab(p: Props) {
  const bookings = p.state.leads.filter((l) => {
    const d = l.collectedData ?? {};
    return Boolean(d.appointment || d.reservation);
  });
  return (
    <div className="card wide">
      <h2>Calendar — bookings</h2>
      <p className="muted">Ye bookings chatbot aur test calls se aayi hain jahan customer ne appointment ya reservation ka time diya. Asal calendar connect Phase 2 mein hoga.</p>
      {bookings.length === 0 ? (
        <p className="muted">Abhi koi booking nahi. Widget demo mein booking karke test karein — appointment yahan aayegi.</p>
      ) : (
        <ul className="list">
          {[...bookings].reverse().map((l) => {
            const client = p.state.clients.find((c) => c.id === l.clientId);
            const d = l.collectedData ?? {};
            return (
              <li key={l.id} className="client-row">
                <div className="client-main">
                  <strong>{d.appointment || d.reservation}</strong> — {l.name} · {l.phone} {l.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'}{d.service ? ` · ${d.service}` : ''}{d.order ? ` · ${d.order}` : ''}{d.partySize ? ` · Party: ${d.partySize}` : ''}</div>
                  <div className="muted small">Lead aayi: {l.at}</div>
                </div>
                <a className="btn small" href={`https://wa.me/${l.phone.replace(/\D/g, '').replace(/^0/, '92')}`} target="_blank" rel="noreferrer">WhatsApp karein</a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function LeadsTab(p: Props) {
  return (
    <div className="card wide">
      <h2>Leads ({p.state.leads.length})</h2>
      <p className="muted">Ye leads clients ke chatbot widget aur test calls se aati hain. Agent jo data fields poochta hai, wo yahan dikhta hai. Demo lead par "Demo" tag hai.</p>
      {p.state.leads.length === 0 ? (
        <p className="muted">Abhi koi lead nahi. Kisi client ka widget demo khol kar booking test karein.</p>
      ) : (
        <ul className="list">
          {[...p.state.leads].reverse().map((l) => {
            const client = p.state.clients.find((c) => c.id === l.clientId);
            const entries = Object.entries(l.collectedData ?? {});
            return (
              <li key={l.id} className="client-row">
                <div className="client-main">
                  <strong>{l.name}</strong> · {l.phone} {l.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'} · {l.at}</div>
                  <div className="muted">{l.note}</div>
                  {entries.length > 0 && (
                    <div className="collected">
                      {entries.map(([k, v]) => <span key={k} className="tag">{k}: {v}</span>)}
                    </div>
                  )}
                </div>
                <a className="btn small" href={`https://wa.me/${l.phone.replace(/\D/g, '').replace(/^0/, '92')}`} target="_blank" rel="noreferrer">WhatsApp karein</a>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function PaymentsTab(p: Props) {
  const [clientId, setClientId] = useState(p.state.clients[0]?.id ?? '');
  const [label, setLabel] = useState('');
  const [amount, setAmount] = useState('15000');
  const [method, setMethod] = useState<PaymentRecord['method']>('JazzCash');
  const [status, setStatus] = useState<PaymentRecord['status']>('Paid');
  const [msg, setMsg] = useState('');

  const totalPaid = p.state.payments.filter((x) => x.status === 'Paid').reduce((n, x) => n + x.amount, 0);

  return (
    <>
      <form
        className="card wide"
        onSubmit={(e) => {
          e.preventDefault();
          if (!label.trim()) { setMsg('Payment ka label lazmi hai, masalan "December monthly".'); return; }
          p.onAddPayment({ clientId, label: label.trim(), amount: Math.max(0, Number(amount) || 0), method, status });
          setLabel('');
          setMsg('Payment record save ho gaya.');
        }}
      >
        <h2>Payments — manual records</h2>
        <p className="muted">Payments JazzCash / bank / cash se manually record hoti hain. Card gateway Phase 2 mein aayega.</p>
        <div className="form-grid">
          <label>Client
            <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
              {p.state.clients.map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
            </select>
          </label>
          <label>Label<input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Masalan: December monthly" /></label>
          <label>Amount (Rs.)<input type="number" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></label>
          <label>Method
            <select value={method} onChange={(e) => setMethod(e.target.value as PaymentRecord['method'])}>
              <option>JazzCash</option><option>Bank</option><option>Cash</option><option>Other</option>
            </select>
          </label>
          <label>Status
            <select value={status} onChange={(e) => setStatus(e.target.value as PaymentRecord['status'])}>
              <option>Paid</option><option>Pending</option>
            </select>
          </label>
        </div>
        <button className="btn primary" type="submit">Payment record karein</button>
        {msg && <p className="ok">{msg}</p>}
      </form>

      <div className="card wide">
        <h2>Payment records ({p.state.payments.length}) — Paid total: Rs. {totalPaid.toLocaleString()}</h2>
        <ul className="list">
          {[...p.state.payments].reverse().map((pay) => {
            const client = p.state.clients.find((c) => c.id === pay.clientId);
            return (
              <li key={pay.id} className="client-row">
                <div className="client-main">
                  <strong>Rs. {pay.amount.toLocaleString()}</strong> — {pay.label} <span className="tag">{pay.status}</span> {pay.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'} · {pay.method} · {pay.at}</div>
                </div>
              </li>
            );
          })}
          {p.state.payments.length === 0 && <li className="muted">Abhi koi payment record nahi.</li>}
        </ul>
      </div>
    </>
  );
}

function BillingTab(p: Props) {
  const total = p.state.clients.reduce((n, c) => n + c.monthlyPrice, 0);
  return (
    <div className="card wide">
      <h2>Client Billing — monthly total Rs. {total.toLocaleString()}</h2>
      <p className="muted">Har client ki monthly price seller set karta hai. Price badlein to total khud update ho jata hai. Asal invoices Phase 2 mein banein gi.</p>
      <ul className="list">
        {p.state.clients.map((c) => {
          const agent = p.state.agents.find((a) => a.clientId === c.id);
          const lastPay = [...p.state.payments].reverse().find((x) => x.clientId === c.id);
          return (
            <li key={c.id} className="client-row">
              <div className="client-main">
                <strong>{c.businessName}</strong> {c.demo && <span className="tag">Demo</span>}
                <div className="muted">
                  Agent: {agent ? `${agent.name} (${statusBadge(agent)})` : 'nahi bana'} · Last payment: {lastPay ? `Rs. ${lastPay.amount.toLocaleString()} (${lastPay.status}, ${lastPay.at})` : 'koi nahi'}
                </div>
              </div>
              <PriceEditor price={c.monthlyPrice} onSave={(v) => p.onSetPrice(c.id, v)} />
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function VideosTab() {
  const videos = [
    'Agent banana — guided builder se pehla agent',
    'Test link prospect ko bhejna aur demo close karna',
    'Voice aur data fields set karna',
    'Widget client ki website par lagana',
  ];
  return (
    <div className="card wide">
      <h2>Help Videos</h2>
      <p className="muted">Ye videos jald aa rahi hain (Phase 2). Tab tak har screen par Roman Urdu guide likhi hai.</p>
      <ul className="list">
        {videos.map((v) => (
          <li key={v} className="client-row">
            <div className="client-main"><strong>{v}</strong></div>
            <span className="tag">Jald aa raha hai</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function SupportTab(p: Props) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const byClient = p.state.clients
    .map((c) => ({ client: c, msgs: p.state.support.filter((s) => s.clientId === c.id) }))
    .filter((x) => x.msgs.length > 0);

  return (
    <div className="card wide">
      <h2>Support inbox</h2>
      <p className="muted">Clients apne portal se message bhejte hain, jawab yahan se jata hai. Demo mein sab isi browser mein rehta hai.</p>
      {byClient.length === 0 && <p className="muted">Abhi koi support message nahi. Kisi client ke portal se message bhej kar test karein.</p>}
      {byClient.map(({ client, msgs }) => (
        <div key={client.id} className="support-thread">
          <h3>{client.businessName}</h3>
          <div className="transcript">
            {msgs.map((s) => (
              <div key={s.id} className={`bubble ${s.from === 'client' ? 'user' : 'agent'}`}>
                <strong>{s.from === 'client' ? 'Client' : 'Aap (Seller)'}:</strong> {s.text}
                <div className="muted small">{s.at}</div>
              </div>
            ))}
          </div>
          <form
            className="widget-input inline"
            onSubmit={(e) => {
              e.preventDefault();
              const text = (drafts[client.id] ?? '').trim();
              if (!text) return;
              p.onSupportReply(client.id, text);
              setDrafts((d) => ({ ...d, [client.id]: '' }));
            }}
          >
            <input
              value={drafts[client.id] ?? ''}
              onChange={(e) => setDrafts((d) => ({ ...d, [client.id]: e.target.value }))}
              placeholder="Client ko jawab likhein…"
              aria-label={`Jawab for ${client.businessName}`}
            />
            <button type="submit">Jawab bhejein</button>
          </form>
        </div>
      ))}
    </div>
  );
}
