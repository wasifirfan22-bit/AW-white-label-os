import { useState } from 'react';
import type { Agent, AppState, BusinessType, Client } from '../lib/types';

interface Props {
  state: AppState;
  onAddClient: (c: Omit<Client, 'id' | 'createdAt' | 'demo'>) => string;
  onSaveAgent: (a: Omit<Agent, 'id' | 'demo'>, existingId?: string) => void;
  onSetPrice: (clientId: string, price: number) => void;
  onSetBrand: (name: string, accent: string, logoUrl: string) => void;
  onSupportReply: (clientId: string, text: string) => void;
  onOpenWidget: (clientId: string) => void;
  onOpenCall: (clientId: string) => void;
  onOpenPortal: (clientId: string) => void;
  onLogout: () => void;
  dataMode: string;
}

type Tab = 'overview' | 'clients' | 'agents' | 'leads' | 'support' | 'branding';

const VOICES = [
  'Female — Urdu/English (demo)',
  'Male — Urdu/English (demo)',
  'Female — English UK (demo)',
  'Male — English US (demo)',
];

export default function Dashboard(p: Props) {
  const [tab, setTab] = useState<Tab>('overview');
  const accent = p.state.brand.accent;

  const activeAgents = p.state.agents.filter((a) => a.active).length;
  const chatTotal = Object.values(p.state.chats).reduce(
    (n, msgs) => n + msgs.filter((m) => m.role === 'user').length,
    0,
  );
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

      <nav className="tabs">
        {(['overview', 'clients', 'agents', 'leads', 'support', 'branding'] as Tab[]).map((t) => (
          <button
            key={t}
            className={`tab ${tab === t ? 'active' : ''}`}
           
            onClick={() => setTab(t)}
          >
            {t === 'overview' ? 'Overview' : t === 'clients' ? 'Clients' : t === 'agents' ? 'Agents' : t === 'leads' ? `Leads (${p.state.leads.length})` : t === 'support' ? `Support (${p.state.support.filter((s) => s.from === 'client').length})` : 'Branding'}
          </button>
        ))}
      </nav>

      {tab === 'overview' && (
        <>
          <div className="grid4">
            <div className="card kpi"><span className="kpi-num">{p.state.clients.length}</span><span>Clients</span></div>
            <div className="card kpi"><span className="kpi-num">{activeAgents}</span><span>Active agents</span></div>
            <div className="card kpi"><span className="kpi-num">{chatTotal}</span><span>Chats (is session)</span></div>
            <div className="card kpi"><span className="kpi-num">{p.state.calls.length}</span><span>Calls (demo)</span></div>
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
              <li>Clients tab mein ek asal business add karein.</li>
              <li>Agents tab mein uske liye agent banayein — greeting aur knowledge likhein.</li>
              <li>Client card par "Widget demo" dabayein aur chat test karein.</li>
              <li>"Test call" se call simulation dekhein, phir "Client portal" se owner ka view dekhein.</li>
            </ol>
          </div>
        </>
      )}

      {tab === 'clients' && <ClientsTab {...p} />}
      {tab === 'agents' && <AgentsTab {...p} />}
      {tab === 'leads' && <LeadsTab {...p} />}
      {tab === 'support' && <SupportTab {...p} />}
      {tab === 'branding' && <BrandingTab {...p} />}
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
  const accent = p.state.brand.accent;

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
    setMsg('Client add ho gaya. Ab Agents tab mein uska agent banayein.');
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
                  <div className="muted">{c.type} · {c.city} · {c.phone} · Agent: {agent ? `${agent.name} (${agent.active ? 'ON' : 'OFF'})` : 'nahi bana'}</div>
                </div>
                <PriceEditor price={c.monthlyPrice} onSave={(v) => p.onSetPrice(c.id, v)} accent={accent} />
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

function PriceEditor({ price, onSave, accent }: { price: number; onSave: (v: number) => void; accent: string }) {
  const [val, setVal] = useState(String(price));
  const [saved, setSaved] = useState(false);
  return (
    <div className="price-editor">
      <label>Rs./month
        <input type="number" min="0" value={val} onChange={(e) => { setVal(e.target.value); setSaved(false); }} />
      </label>
      <button className="btn small" style={{ background: accent, color: '#fff' }} onClick={() => { onSave(Math.max(0, Number(val) || 0)); setSaved(true); }}>
        {saved ? 'Save ho gaya ✓' : 'Price save'}
      </button>
    </div>
  );
}

function AgentsTab(p: Props) {
  const [mode, setMode] = useState<'guided' | 'form'>('guided');
  const [clientId, setClientId] = useState(p.state.clients[0]?.id ?? '');
  const [name, setName] = useState('');
  const [greeting, setGreeting] = useState('');
  const [knowledge, setKnowledge] = useState('');
  const [voice, setVoice] = useState(VOICES[0]);
  const [llmKey, setLlmKey] = useState('');
  const [voiceKey, setVoiceKey] = useState('');
  const [editingId, setEditingId] = useState<string | undefined>(undefined);
  const [msg, setMsg] = useState('');
  const accent = p.state.brand.accent;

  function loadAgent(a: Agent) {
    setMode('form');
    setEditingId(a.id);
    setClientId(a.clientId);
    setName(a.name);
    setGreeting(a.greeting);
    setKnowledge(a.knowledge);
    setVoice(a.voice);
    setLlmKey(a.llmKey);
    setVoiceKey(a.voiceKey);
    setMsg(`"${a.name}" edit ho raha hai.`);
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!clientId || !name.trim() || !greeting.trim()) {
      setMsg('Client, agent name aur greeting lazmi hain.');
      return;
    }
    p.onSaveAgent(
      { clientId, name: name.trim(), greeting: greeting.trim(), knowledge: knowledge.trim(), voice, llmKey, voiceKey, active: true },
      editingId,
    );
    setMsg(editingId ? 'Agent update ho gaya.' : 'Agent ban gaya. Clients tab se widget demo test karein.');
    setEditingId(undefined);
  }

  return (
    <>
      <div className="mode-toggle">
        <button className={`btn small ${mode === 'guided' ? 'primary' : ''}`} style={mode === 'guided' ? { background: accent } : undefined} onClick={() => setMode('guided')}>
          Guided chat se banayein (asaan)
        </button>
        <button className={`btn small ${mode === 'form' ? 'primary' : ''}`} style={mode === 'form' ? { background: accent } : undefined} onClick={() => setMode('form')}>
          Form se banayein
        </button>
      </div>
      {mode === 'guided' && <GuidedBuilder {...p} />}
      {mode === 'form' && (
      <form className="card wide" onSubmit={submit}>
        <h2>{editingId ? 'Agent edit karein' : 'Naya agent banayein'}</h2>
        <div className="form-grid">
          <label>Client
            <select value={clientId} onChange={(e) => setClientId(e.target.value)}>
              {p.state.clients.map((c) => <option key={c.id} value={c.id}>{c.businessName}</option>)}
            </select>
          </label>
          <label>Agent name<input value={name} onChange={(e) => setName(e.target.value)} placeholder="Masalan: Rose Assistant" /></label>
          <label>Voice (demo options)
            <select value={voice} onChange={(e) => setVoice(e.target.value)}>
              {VOICES.map((v) => <option key={v}>{v}</option>)}
            </select>
          </label>
        </div>
        <label className="block">Greeting (agent ki pehli line)
          <input value={greeting} onChange={(e) => setGreeting(e.target.value)} placeholder="Assalam-o-Alaikum! … mein khush amdeed." />
        </label>
        <label className="block">Business knowledge — har line ek fact, ya "Q: sawal A: jawab"
          <textarea rows={6} value={knowledge} onChange={(e) => setKnowledge(e.target.value)} placeholder={'Q: Price kya hai? A: …\nQ: Timings? A: …'} />
        </label>
        <div className="form-grid">
          <label>LLM API key (seller ki apni)
            <input type="password" value={llmKey} onChange={(e) => setLlmKey(e.target.value)} placeholder="sk-…" autoComplete="off" />
          </label>
          <label>Voice API key (seller ki apni)
            <input type="password" value={voiceKey} onChange={(e) => setVoiceKey(e.target.value)} placeholder="voice key…" autoComplete="off" />
          </label>
        </div>
        <p className="muted small">
          Keys seller ki apni hoti hain aur usage ka bill seller ke provider account par aata hai.
          Demo mein keys sirf is browser ke localStorage mein rehti hain, kahin bheji nahi jatin.
          Asal keys kabhi chat ya screenshot mein share na karein.
        </p>
        <button className="btn primary" type="submit">{editingId ? 'Agent update karein' : 'Agent banayein'}</button>
        {msg && <p className="ok">{msg}</p>}
      </form>
      )}

      <div className="card wide">
        <h2>Agents ({p.state.agents.length})</h2>
        <ul className="list">
          {p.state.agents.map((a) => {
            const client = p.state.clients.find((c) => c.id === a.clientId);
            return (
              <li key={a.id} className="client-row">
                <div className="client-main">
                  <strong>{a.name}</strong> {a.demo && <span className="tag">Demo</span>} <span className="tag">{a.active ? 'ON' : 'OFF'}</span>
                  <div className="muted">{client?.businessName ?? '—'} · {a.voice} · Keys: LLM {a.llmKey ? 'lagi hai' : 'nahi'}, Voice {a.voiceKey ? 'lagi hai' : 'nahi'}</div>
                </div>
                <button className="btn small" onClick={() => loadAgent(a)}>Edit karein</button>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

const MONO_SHADES = [
  { label: 'Black', value: '#111111' },
  { label: 'Dark grey', value: '#3f3f46' },
  { label: 'Grey', value: '#6b7280' },
];

function BrandingTab(p: Props) {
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

  return (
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
  );
}

function LeadsTab(p: Props) {
  return (
    <div className="card wide">
      <h2>Leads ({p.state.leads.length})</h2>
      <p className="muted">Ye leads clients ke chatbot widget se aati hain jab visitor booking ya rabta maangta hai. Demo lead par "Demo" tag hai.</p>
      {p.state.leads.length === 0 ? (
        <p className="muted">Abhi koi lead nahi. Kisi client ka widget demo khol kar booking test karein.</p>
      ) : (
        <ul className="list">
          {[...p.state.leads].reverse().map((l) => {
            const client = p.state.clients.find((c) => c.id === l.clientId);
            return (
              <li key={l.id} className="client-row">
                <div className="client-main">
                  <strong>{l.name}</strong> · {l.phone} {l.demo && <span className="tag">Demo</span>}
                  <div className="muted">{client?.businessName ?? '—'} · {l.at}</div>
                  <div className="muted">{l.note}</div>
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

function SupportTab(p: Props) {
  const accent = p.state.brand.accent;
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

const GUIDED_QUESTIONS = [
  'Assalam-o-Alaikum! Main aapko chat mein agent bana deta hoon. Pehle business ka naam bataein.',
  'Business kis type ka hai? Neeche se chunein.',
  'Ab services aur unki prices likhein — har line mein ek service. Masalan: Haircut — Rs. 800',
  'Business ki timings kya hain? Masalan: Roz subah 11 se raat 9 tak.',
  'Agent ki greeting kya ho? Maine ek suggestion likh di hai, chahein to badal dein.',
];

function GuidedBuilder(p: Props) {
  const accent = p.state.brand.accent;
  const [step, setStep] = useState(0);
  const [businessName, setBusinessName] = useState('');
  const [type, setType] = useState<BusinessType>('salon');
  const [services, setServices] = useState('');
  const [hours, setHours] = useState('');
  const [greeting, setGreeting] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');

  function next() {
    setErr('');
    if (step === 0 && !businessName.trim()) { setErr('Business ka naam lazmi hai.'); return; }
    if (step === 2 && !services.trim()) { setErr('Kam az kam ek service likhein.'); return; }
    if (step === 3 && !hours.trim()) { setErr('Timings lazmi hain.'); return; }
    if (step === 3) {
      setGreeting(`Assalam-o-Alaikum! ${businessName.trim()} mein khush amdeed. Main aapki booking aur sawalon mein madad kar sakta hoon.`);
    }
    setStep((s) => s + 1);
  }

  function finish() {
    const existing = p.state.clients.find(
      (c) => c.businessName.toLowerCase() === businessName.trim().toLowerCase(),
    );
    const clientId = existing
      ? existing.id
      : p.onAddClient({ businessName: businessName.trim(), type, phone: '—', city: '—', monthlyPrice: 15000 });
    const knowledge = [
      ...services.split('\n').map((l) => l.trim()).filter(Boolean).map((l) => `Q: ${l.split(/[—:-]/)[0].trim()} A: ${l}`),
      `Q: Timings kya hain? A: ${hours.trim()}`,
    ].join('\n');
    p.onSaveAgent({
      clientId,
      name: `${businessName.trim().split(' ')[0]} Assistant`,
      greeting: greeting.trim(),
      knowledge,
      voice: VOICES[0],
      llmKey: '',
      voiceKey: '',
      active: true,
    });
    setDone(true);
  }

  if (done) {
    return (
      <div className="card wide guided">
        <div className="bubble agent">Ho gaya! <strong>{businessName}</strong> ka agent ban gaya hai. Ab Clients tab mein ja kar "Widget demo" dabayein aur chat test karein.</div>
        <button className="btn" onClick={() => { setStep(0); setDone(false); setBusinessName(''); setServices(''); setHours(''); setGreeting(''); }}>Ek aur agent banayein</button>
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
                {i === 0 ? businessName : i === 1 ? type : i === 2 ? services : i === 3 ? hours : greeting}
              </div>
            )}
          </div>
        ))}
        {step === 5 && (
          <div className="bubble agent">
            Sab tayyar hai! <strong>{businessName}</strong> ({type}) ka agent in services ke saath banega.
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
        <div className="cta-row">
          {(['salon', 'clinic', 'restaurant', 'gym', 'other'] as BusinessType[]).map((t) => (
            <button key={t} className={`btn small ${type === t ? 'primary' : ''}`} style={type === t ? { background: accent } : undefined} onClick={() => setType(t)}>{t}</button>
          ))}
          <button className="btn small" onClick={next}>Aage</button>
        </div>
      )}
      {step === 2 && (
        <>
          <textarea rows={4} value={services} onChange={(e) => setServices(e.target.value)} placeholder={'Haircut — Rs. 800\nFacial — Rs. 2,500'} aria-label="Services aur prices" />
          <button className="btn primary" onClick={next}>Aage</button>
        </>
      )}
      {step === 3 && (
        <div className="widget-input inline">
          <input value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Roz subah 11 se raat 9 tak" aria-label="Timings" />
          <button onClick={next}>Aage</button>
        </div>
      )}
      {step === 4 && (
        <>
          <textarea rows={2} value={greeting} onChange={(e) => setGreeting(e.target.value)} aria-label="Greeting" />
          <button className="btn primary" onClick={next}>Aage</button>
        </>
      )}
      {step === 5 && (
        <button className="btn primary big" onClick={finish}>Agent banayein</button>
      )}
      {err && <p className="err">{err}</p>}
      <p className="muted small">API keys baad mein Form mode mein agent edit karke lagayi ja sakti hain — keys seller ki apni hoti hain.</p>
    </div>
  );
}
