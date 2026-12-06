import { useState } from 'react';
import type { Agent, AgentStatus, Client, DataField, KnowledgeSource, VoiceProvider, WidgetIcon, WidgetSize } from '../lib/types';
import { INDUSTRIES, generateSystemPrompt, industryTemplate, suggestGoal } from '../lib/industries';
import { WidgetIconMark } from './ChatWidget';

interface Props {
  agent: Agent;
  client: Client | undefined;
  sources: KnowledgeSource[];
  onSave: (a: Agent) => void;
  onSetStatus: (agentId: string, status: AgentStatus) => void;
  onAddSource: (s: Omit<KnowledgeSource, 'id' | 'demo'>) => void;
  onToggleSource: (id: string) => void;
  onDeleteSource: (id: string) => void;
  onOpenWidget: (clientId: string) => void;
  onOpenCall: (clientId: string) => void;
  onOpenPortal: (clientId: string) => void;
  onBack: () => void;
}

const TIMEZONES = [
  'Asia/Karachi', 'Europe/London', 'America/New_York', 'America/Chicago',
  'America/Los_Angeles', 'Asia/Dubai', 'Asia/Kolkata', 'Australia/Sydney', 'UTC',
];
const LANGUAGES = ['English', 'Urdu', 'English+Urdu mix', 'Punjabi', 'Arabic'];
const LLM_MODELS = ['GPT-4.1 (recommended)', 'GPT-4.1 Mini', 'Gemini Flash', 'Gemini Pro', 'Claude Sonnet', 'Claude Haiku'];

const VOICES: Record<VoiceProvider, { name: string; style: string }[]> = {
  OpenAI: [
    { name: 'Alloy', style: 'Neutral, balanced — har business ke liye theek' },
    { name: 'Echo', style: 'Warm male voice, dostana andaaz' },
    { name: 'Fable', style: 'Expressive, kahani sunane wala andaaz' },
    { name: 'Onyx', style: 'Deep aur confident male voice' },
    { name: 'Nova', style: 'Bright female voice, energetic' },
    { name: 'Shimmer', style: 'Soft female voice, naram lehja' },
    { name: 'Ash', style: 'Clear aur professional' },
    { name: 'Coral', style: 'Friendly female voice' },
  ],
  ElevenLabs: [
    { name: 'Rachel', style: 'Calm female narration voice' },
    { name: 'Adam', style: 'Deep male voice, narration ke liye' },
    { name: 'Bella', style: 'Soft female voice, naram' },
    { name: 'Antoni', style: 'Warm male voice' },
    { name: 'Elli', style: 'Young female voice, fresh' },
    { name: 'Josh', style: 'Young male voice, casual' },
    { name: 'Sam', style: 'Raspy male voice, character wala' },
    { name: 'Domi', style: 'Strong female voice, confident' },
  ],
};

const MONO_SHADES = [
  { label: 'Black', value: '#111111' },
  { label: 'Dark grey', value: '#3f3f46' },
  { label: 'Grey', value: '#6b7280' },
];

export function testLinkFor(agentId: string): string {
  return `${window.location.origin}${window.location.pathname}#/test/${agentId}`;
}

export function portalLinkFor(clientId: string): string {
  return `${window.location.origin}${window.location.pathname}#/portal/${clientId}`;
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }
}

function responsivenessLabel(v: number): string {
  return v < 34 ? 'Fast' : v < 67 ? 'Balanced' : 'Thoughtful';
}

export default function AgentStudio(p: Props) {
  const a = p.agent;
  const [name, setName] = useState(a.name);
  const [industry, setIndustry] = useState(a.industry);
  const [agentType, setAgentType] = useState(a.agentType);
  const [voiceGoal, setVoiceGoal] = useState(a.voiceGoal);
  const [chatbotGoal, setChatbotGoal] = useState(a.chatbotGoal);
  const [firstMessage, setFirstMessage] = useState(a.firstMessage);
  const [systemPrompt, setSystemPrompt] = useState(a.systemPrompt);
  const [knowledge, setKnowledge] = useState(a.knowledge);
  const [personalityDefault, setPersonalityDefault] = useState(a.personalityDefault);
  const [timezone, setTimezone] = useState(a.timezone);
  const [language, setLanguage] = useState(a.language);
  const [llmModel, setLlmModel] = useState(a.llmModel);
  const [responsiveness, setResponsiveness] = useState(a.responsiveness);
  const [voiceProvider, setVoiceProvider] = useState<VoiceProvider>(a.voiceProvider);
  const [voiceName, setVoiceName] = useState(a.voiceName);
  const [voiceSearch, setVoiceSearch] = useState('');
  const [fields, setFields] = useState<DataField[]>(structuredClone(a.dataFields));
  const [customLabel, setCustomLabel] = useState('');
  const [widget, setWidget] = useState(structuredClone(a.widget));
  const [llmKey, setLlmKey] = useState(a.llmKey);
  const [voiceKey, setVoiceKey] = useState(a.voiceKey);
  const [msg, setMsg] = useState('');
  const [srcTitle, setSrcTitle] = useState('');
  const [srcBody, setSrcBody] = useState('');
  const [srcUrl, setSrcUrl] = useState('');
  const [srcUrlTitle, setSrcUrlTitle] = useState('');
  const [copied, setCopied] = useState('');

  const businessName = p.client?.businessName ?? 'Business';
  const mySources = p.sources.filter((s) => s.agentId === a.id);
  const statusLabel = a.status === 'active' ? 'Active (Published)' : a.status === 'paused' ? 'Paused' : 'Draft';

  function save() {
    p.onSave({
      ...a,
      name: name.trim() || a.name,
      industry,
      agentType,
      voiceGoal,
      chatbotGoal,
      firstMessage,
      greeting: firstMessage,
      systemPrompt,
      knowledge,
      personalityDefault,
      timezone,
      language,
      llmModel,
      responsiveness,
      voiceProvider,
      voiceName,
      voice: `${voiceProvider} — ${voiceName}`,
      dataFields: fields,
      widget,
      llmKey,
      voiceKey,
    });
    setMsg('Studio settings save ho gayin. Page reload karke bhi yahi settings milengi.');
  }

  function regenPrompt() {
    setSystemPrompt(generateSystemPrompt({ businessName, agentName: name, industry, voiceGoal, chatbotGoal, knowledge }));
    setMsg('System prompt business facts se dobara ban gaya. Save dabayein to permanent ho jayega.');
  }

  function onIndustryChange(v: string) {
    setIndustry(v);
    const t = industryTemplate(v);
    setVoiceGoal(t.voiceGoal);
    setChatbotGoal(t.chatbotGoal);
    setMsg(`Industry "${v}" ke goal templates bhar diye gaye hain — chahein to edit kar lein.`);
  }

  function previewVoice(vName: string) {
    if (!('speechSynthesis' in window)) {
      setMsg('Is browser mein awaaz preview available nahi hai. Voice select karke save kar dein, asal provider voice Phase 2 mein chalegi.');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(`Assalam-o-Alaikum! Main ${name} hoon, ${businessName} ki AI assistant. Main aapki booking aur sawalon mein madad kar sakti hoon.`);
    const match = window.speechSynthesis.getVoices().find((v) => v.name.toLowerCase().includes(vName.toLowerCase()));
    if (match) u.voice = match;
    window.speechSynthesis.speak(u);
    setMsg(`"${vName}" ka preview browser ki awaaz mein sunaya gaya hai. Asal ${voiceProvider} voice Phase 2 mein seller ki API key se chalegi.`);
  }

  function addCustomField() {
    const label = customLabel.trim();
    if (!label) return;
    const key = `custom-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${fields.length}`;
    setFields([...fields, { key, label, enabled: true, custom: true }]);
    setCustomLabel('');
  }

  function onAvatarFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 400 * 1024) {
      setMsg('Avatar 400KB se chhota rakhein (demo mein browser mein save hota hai).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setWidget({ ...widget, avatarUrl: String(reader.result) });
      setMsg('Avatar lag gaya. Save dabayein, phir widget demo mein nazar aayega.');
    };
    reader.readAsDataURL(file);
  }

  function onKnowledgeFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      p.onAddSource({ agentId: a.id, kind: 'file', title: file.name, content: String(reader.result).slice(0, 20000), url: '', enabled: true });
      setMsg(`File "${file.name}" knowledge source ban gayi. Chatbot ab is se bhi jawab dega.`);
    };
    reader.readAsText(file);
  }

  async function doCopy(label: string, text: string) {
    const ok = await copyText(text);
    setCopied(ok ? `${label} copy ho gaya.` : `${label} copy nahi hua — text select karke manually copy karein.`);
  }

  const embedSnippet = `<script src="${window.location.origin}/widget.js" data-agent="${a.id}" data-business="${businessName}" async></script>\n<!-- Demo: asal widget script Phase 2 mein milegi. Abhi widget demo se test karein: ${testLinkFor(a.id)} -->`;
  const filteredVoices = VOICES[voiceProvider].filter(
    (v) => v.name.toLowerCase().includes(voiceSearch.toLowerCase()) || v.style.toLowerCase().includes(voiceSearch.toLowerCase()),
  );

  return (
    <div>
      <button className="btn ghost" onClick={p.onBack}>← Agents list</button>
      <div className="card wide">
        <div className="client-row">
          <div className="client-main">
            <h2>{a.name} — Agent Studio</h2>
            <p className="muted">{businessName} · {a.industry} · Calls: {a.callsCount} · Chats: {a.chatsCount}</p>
          </div>
          <span className="tag big-tag">{statusLabel}</span>
        </div>
        <div className="cta-row">
          {a.status !== 'active' && <button className="btn primary" onClick={() => { p.onSetStatus(a.id, 'active'); setMsg('Agent publish ho gaya (Active).'); }}>Publish karein</button>}
          {a.status === 'active' && <button className="btn" onClick={() => { p.onSetStatus(a.id, 'paused'); setMsg('Agent pause ho gaya.'); }}>Pause karein</button>}
          {a.status === 'paused' && <button className="btn" onClick={() => { p.onSetStatus(a.id, 'draft'); setMsg('Agent wapas Draft mein chala gaya.'); }}>Draft mein bhejein</button>}
          <button className="btn" onClick={() => doCopy('Test link', testLinkFor(a.id))}>Copy Test Link</button>
          <a className="btn" href={testLinkFor(a.id)} target="_blank" rel="noreferrer">Test link kholein</a>
          <button className="btn" onClick={() => p.onOpenWidget(a.clientId)}>Widget demo</button>
          <button className="btn" onClick={() => p.onOpenCall(a.clientId)}>Test call</button>
        </div>
        {copied && <p className="ok">{copied}</p>}
      </div>

      <div className="card wide">
        <h2>Agent settings</h2>
        <div className="form-grid">
          <label>Agent name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label>Industry
            <select value={industry} onChange={(e) => onIndustryChange(e.target.value)} aria-label="Industry">
              {INDUSTRIES.map((i) => <option key={i.name}>{i.name}</option>)}
            </select>
          </label>
          <label>Agent type
            <select value={agentType} onChange={(e) => setAgentType(e.target.value as Agent['agentType'])} aria-label="Agent type">
              <option value="both">Voice + Chatbot</option>
              <option value="voice">Voice Only</option>
              <option value="chat">Chatbot Only</option>
            </select>
          </label>
        </div>
        <label className="block">Voice Goal (call agent ka maqsad)
          <textarea rows={3} value={voiceGoal} onChange={(e) => setVoiceGoal(e.target.value)} aria-label="Voice Goal" />
        </label>
        <label className="block">Chatbot Goal (website chatbot ka maqsad)
          <textarea rows={3} value={chatbotGoal} onChange={(e) => setChatbotGoal(e.target.value)} aria-label="Chatbot Goal" />
        </label>
        <div className="cta-row">
          <button className="btn small" onClick={() => { setVoiceGoal(suggestGoal(industry, businessName, 'voice')); setChatbotGoal(suggestGoal(industry, businessName, 'chat')); setMsg('Suggestion bhar di gayi hai (local template se — koi API call nahi hui). Chahein to edit kar lein.'); }}>
            Let AI Suggest
          </button>
          <span className="muted small">Suggestion industry + business name se banti hai, edit kar sakte hain.</span>
        </div>
        <label className="block">First Message (agent ki pehli line)
          <input value={firstMessage} onChange={(e) => setFirstMessage(e.target.value)} aria-label="First Message" />
        </label>
        <label className="block">Business knowledge — har line ek fact, ya "Q: sawal A: jawab"
          <textarea rows={5} value={knowledge} onChange={(e) => setKnowledge(e.target.value)} aria-label="Business knowledge" />
        </label>
        <label className="block">System Prompt (business facts se banta hai, edit ho sakta hai)
          <textarea rows={6} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} aria-label="System Prompt" />
        </label>
        <button className="btn small" onClick={regenPrompt}>Prompt facts se dobara banayein</button>
        <div className="form-grid">
          <label>Default personality
            <select value={personalityDefault ? 'on' : 'off'} onChange={(e) => setPersonalityDefault(e.target.value === 'on')} aria-label="Default personality">
              <option value="on">On — polite default personality</option>
              <option value="off">Off — sirf prompt follow kare</option>
            </select>
          </label>
          <label>Timezone
            <select value={timezone} onChange={(e) => setTimezone(e.target.value)} aria-label="Timezone">
              {TIMEZONES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </label>
          <label>Language
            <select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Language">
              {LANGUAGES.map((l) => <option key={l}>{l}</option>)}
            </select>
          </label>
          <label>LLM Model (setting — asal call Phase 2 mein seller key se)
            <select value={llmModel} onChange={(e) => setLlmModel(e.target.value)} aria-label="LLM Model">
              {LLM_MODELS.map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
        </div>
        <label className="block">Responsiveness: <strong>{responsivenessLabel(responsiveness)}</strong> (Fast ← → Thoughtful)
          <input type="range" min={0} max={100} value={responsiveness} onChange={(e) => setResponsiveness(Number(e.target.value))} aria-label="Responsiveness" />
        </label>
        <div className="form-grid">
          <label>LLM API key (seller ki apni)
            <input type="password" value={llmKey} onChange={(e) => setLlmKey(e.target.value)} placeholder="sk-…" autoComplete="off" />
          </label>
          <label>Voice API key (seller ki apni)
            <input type="password" value={voiceKey} onChange={(e) => setVoiceKey(e.target.value)} placeholder="voice key…" autoComplete="off" />
          </label>
        </div>
        <p className="muted small">Keys seller ki apni hoti hain — usage ka bill seller ke provider account par aata hai. Demo mein keys sirf is browser mein rehti hain, kahin bheji nahi jatin. Phase 2 mein keys encrypted server storage mein hongi, browser mein nahi.</p>
      </div>

      <div className="card wide">
        <h2>Data collection — agent kya poochega</h2>
        <p className="muted">Jo fields ON hain, chatbot aur test call booking/order ke waqt wahi poochega aur lead par save karega. Name aur Phone hamesha liye jate hain taake lead kaam ki ho.</p>
        <div className="check-grid">
          {fields.map((f) => (
            <label key={f.key} className="check-item">
              <input
                type="checkbox"
                checked={f.enabled}
                onChange={(e) => setFields(fields.map((x) => (x.key === f.key ? { ...x, enabled: e.target.checked } : x)))}
                aria-label={f.label}
              />
              {f.label}
              {f.custom && (
                <button type="button" className="btn small ghost" onClick={() => setFields(fields.filter((x) => x.key !== f.key))}>Hatayein</button>
              )}
            </label>
          ))}
        </div>
        <div className="widget-input inline">
          <input value={customLabel} onChange={(e) => setCustomLabel(e.target.value)} placeholder="Custom field ka naam, masalan: Vehicle Number" aria-label="Custom field naam" />
          <button onClick={addCustomField}>Custom field add karein</button>
        </div>
      </div>

      <div className="card wide">
        <h2>Voice picker</h2>
        <div className="mode-toggle">
          {(['OpenAI', 'ElevenLabs'] as VoiceProvider[]).map((prov) => (
            <button key={prov} className={`btn small ${voiceProvider === prov ? 'primary' : ''}`} onClick={() => setVoiceProvider(prov)}>{prov}</button>
          ))}
        </div>
        <input value={voiceSearch} onChange={(e) => setVoiceSearch(e.target.value)} placeholder="Voice search karein…" aria-label="Voice search" />
        <ul className="list">
          {filteredVoices.map((v) => (
            <li key={v.name} className="client-row">
              <div className="client-main">
                <strong>{v.name}</strong> {voiceName === v.name && voiceProvider === a.voiceProvider || voiceName === v.name ? <span className="tag">Selected</span> : null}
                <div className="muted">{v.style}</div>
              </div>
              <div className="row-actions">
                <button className="btn small" onClick={() => previewVoice(v.name)}>Preview</button>
                <button className="btn small" onClick={() => { setVoiceName(v.name); setMsg(`Voice "${v.name}" select ho gayi. Save dabayein.`); }}>Select karein</button>
              </div>
            </li>
          ))}
          {filteredVoices.length === 0 && <li className="muted">Is search se koi voice nahi mili.</li>}
        </ul>
        <p className="muted small">Preview browser ki awaaz mein hota hai. Asal {voiceProvider} voice Phase 2 mein seller ki API key se chalegi — koi provider API call abhi nahi hoti.</p>
      </div>

      <div className="card wide">
        <h2>Knowledge sources</h2>
        <p className="muted">Chatbot base knowledge ke saath enabled sources se bhi jawab deta hai. URL sources Phase 2 mein auto-read hongi.</p>
        <ul className="list">
          {mySources.map((s) => (
            <li key={s.id} className="client-row">
              <div className="client-main">
                <strong>{s.title}</strong> <span className="tag">{s.kind === 'text' ? 'Text' : s.kind === 'url' ? 'URL' : 'File'}</span> {s.demo && <span className="tag">Demo</span>}
                <div className="muted">{s.kind === 'url' ? `${s.url} — Phase 2 mein auto-read hoga` : s.content.slice(0, 120)}</div>
              </div>
              <div className="row-actions">
                <button className="btn small" onClick={() => p.onToggleSource(s.id)}>{s.enabled ? 'ON hai — band karein' : 'OFF hai — chalu karein'}</button>
                <button className="btn small ghost" onClick={() => p.onDeleteSource(s.id)}>Delete</button>
              </div>
            </li>
          ))}
          {mySources.length === 0 && <li className="muted">Abhi koi extra source nahi. Neeche se text, URL ya file add karein.</li>}
        </ul>
        <div className="form-grid">
          <label>Text source title<input value={srcTitle} onChange={(e) => setSrcTitle(e.target.value)} placeholder="Masalan: Eid offer" /></label>
          <label>URL source title<input value={srcUrlTitle} onChange={(e) => setSrcUrlTitle(e.target.value)} placeholder="Masalan: Website menu page" /></label>
          <label>URL<input value={srcUrl} onChange={(e) => setSrcUrl(e.target.value)} placeholder="https://…" /></label>
        </div>
        <label className="block">Text source body — "Q: sawal A: jawab" lines
          <textarea rows={3} value={srcBody} onChange={(e) => setSrcBody(e.target.value)} placeholder={'Q: Eid offer kya hai? A: …'} />
        </label>
        <div className="cta-row">
          <button className="btn small" onClick={() => { if (!srcBody.trim()) { setMsg('Text source ke liye body lazmi hai.'); return; } p.onAddSource({ agentId: a.id, kind: 'text', title: srcTitle.trim() || 'Text source', content: srcBody.trim(), url: '', enabled: true }); setSrcTitle(''); setSrcBody(''); setMsg('Text source add ho gaya.'); }}>Text source add karein</button>
          <button className="btn small" onClick={() => { if (!srcUrl.trim()) { setMsg('URL lazmi hai.'); return; } p.onAddSource({ agentId: a.id, kind: 'url', title: srcUrlTitle.trim() || 'URL source', content: '', url: srcUrl.trim(), enabled: true }); setSrcUrl(''); setSrcUrlTitle(''); setMsg('URL source save ho gaya — Phase 2 mein auto-read hoga, abhi jawab is se nahi aayega.'); }}>URL source add karein</button>
          <label className="btn small file-btn">File add karein (.txt/.md)
            <input type="file" accept=".txt,.md" hidden onChange={(e) => onKnowledgeFile(e.target.files?.[0])} />
          </label>
        </div>
      </div>

      <div className="card wide">
        <h2>Widget settings</h2>
        <div className="form-grid">
          <label>Size
            <select value={widget.size} onChange={(e) => setWidget({ ...widget, size: e.target.value as WidgetSize })} aria-label="Widget size">
              <option value="compact">Compact</option>
              <option value="normal">Normal</option>
              <option value="large">Large</option>
            </select>
          </label>
          <label>Icon
            <select value={widget.icon} onChange={(e) => setWidget({ ...widget, icon: e.target.value as WidgetIcon })} aria-label="Widget icon">
              <option value="dots">Dots</option>
              <option value="stack">Stack</option>
              <option value="bubbles">Bubbles</option>
              <option value="phone">Phone</option>
            </select>
          </label>
          <label>Shade (black/grey)
            <select value={widget.shade} onChange={(e) => setWidget({ ...widget, shade: e.target.value })} aria-label="Widget shade">
              {MONO_SHADES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <label>Avatar image
            <input type="file" accept="image/*" onChange={(e) => onAvatarFile(e.target.files?.[0])} />
          </label>
        </div>
        <div className="widget-preview">
          <div className="widget-head preview-head" style={{ background: widget.shade }}>
            <div className="widget-head-main">
              {widget.avatarUrl ? <img src={widget.avatarUrl} alt="" className="widget-avatar" /> : <span className="widget-avatar fallback">{name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()}</span>}
              <div><strong>{name}</strong><div className="widget-sub">{businessName}</div></div>
            </div>
          </div>
          <span className={`widget-fab preview-fab size-${widget.size}`} style={{ background: widget.shade }}>
            <WidgetIconMark icon={widget.icon} /> Chat karein
          </span>
        </div>
        <p className="muted small">Save karke "Widget demo" kholein — size, icon, avatar aur shade wahan nazar aayenge.</p>
      </div>

      <div className="card wide">
        <h2>Connect</h2>
        <div className="grid3">
          <div className="card">
            <h3>Phone Number</h3>
            <p className="muted">Asal number Phase 2 mein connect hoga (telephony ke saath). Abhi test call simulation se agent test karein.</p>
            <button className="btn small" onClick={() => p.onOpenCall(a.clientId)}>Test call karein</button>
          </div>
          <div className="card">
            <h3>Chatbot Embed</h3>
            <p className="muted">Ye snippet client ki website par lagega. Demo mein widget demo se test hota hai.</p>
            <textarea rows={4} readOnly value={embedSnippet} aria-label="Embed snippet" />
            <button className="btn small" onClick={() => doCopy('Embed snippet', embedSnippet)}>Snippet copy karein</button>
          </div>
          <div className="card">
            <h3>Agent Access</h3>
            <p className="muted">Client ko uske portal ka link dein — wahan wo chats, calls aur leads dekhega.</p>
            <div className="cta-row">
              <button className="btn small" onClick={() => doCopy('Portal link', portalLinkFor(a.clientId))}>Portal link copy karein</button>
              <button className="btn small" onClick={() => p.onOpenPortal(a.clientId)}>Portal kholein</button>
            </div>
          </div>
        </div>
      </div>

      <div className="cta-row">
        <button className="btn primary big" onClick={save}>Studio settings save karein</button>
        {msg && <p className="ok">{msg}</p>}
      </div>
    </div>
  );
}
