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
  realMode?: boolean;
}

const TIMEZONES = [
  'Asia/Karachi', 'Europe/London', 'America/New_York', 'America/Chicago',
  'America/Los_Angeles', 'Asia/Dubai', 'Asia/Kolkata', 'Australia/Sydney', 'UTC',
];
const LANGUAGES = ['English', 'Urdu', 'English+Urdu mix', 'Punjabi', 'Arabic'];
const LLM_MODELS = ['GPT-4.1 (recommended)', 'GPT-4.1 Mini', 'Gemini Flash', 'Gemini Pro', 'Claude Sonnet', 'Claude Haiku'];

const VOICES: Record<VoiceProvider, { name: string; style: string }[]> = {
  OpenAI: [
    { name: 'Alloy', style: 'Neutral and balanced — suitable for any business' },
    { name: 'Echo', style: 'Warm male voice with a friendly tone' },
    { name: 'Fable', style: 'Expressive, storytelling style' },
    { name: 'Onyx', style: 'Deep and confident male voice' },
    { name: 'Nova', style: 'Bright female voice, energetic' },
    { name: 'Shimmer', style: 'Soft female voice with a gentle tone' },
    { name: 'Ash', style: 'Clear and professional' },
    { name: 'Coral', style: 'Friendly female voice' },
  ],
  ElevenLabs: [
    { name: 'Rachel', style: 'Calm female narration voice' },
    { name: 'Adam', style: 'Deep male voice, ideal for narration' },
    { name: 'Bella', style: 'Soft and gentle female voice' },
    { name: 'Antoni', style: 'Warm male voice' },
    { name: 'Elli', style: 'Young female voice, fresh' },
    { name: 'Josh', style: 'Young male voice, casual' },
    { name: 'Sam', style: 'Raspy male voice with character' },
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
    setMsg(p.realMode ? 'Studio settings saved to your account.' : 'Studio settings saved. These settings will remain after you reload the page.');
  }

  function regenPrompt() {
    setSystemPrompt(generateSystemPrompt({ businessName, agentName: name, industry, voiceGoal, chatbotGoal, knowledge }));
    setMsg('System prompt regenerated from the business details. Click Save to make it permanent.');
  }

  function onIndustryChange(v: string) {
    setIndustry(v);
    const t = industryTemplate(v);
    setVoiceGoal(t.voiceGoal);
    setChatbotGoal(t.chatbotGoal);
    setMsg(`Goal templates for the "${v}" industry have been applied — you can edit them if needed.`);
  }

  function previewVoice(vName: string) {
    if (!('speechSynthesis' in window)) {
      setMsg('Voice preview is not available in this browser. Select a voice and save it; the actual provider voice will be available in Phase 2.');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(`Hello! I am ${name}, the AI assistant for ${businessName}. I can help you with bookings and questions.`);
    const match = window.speechSynthesis.getVoices().find((v) => v.name.toLowerCase().includes(vName.toLowerCase()));
    if (match) u.voice = match;
    window.speechSynthesis.speak(u);
    setMsg(`Previewing "${vName}" using your browser voice. The actual ${voiceProvider} voice will run in Phase 2 using the seller API key.`);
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
      setMsg('Please keep the avatar under 400KB (in the demo, it is saved in your browser).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setWidget({ ...widget, avatarUrl: String(reader.result) });
      setMsg('Avatar applied. Click Save, then view it in the widget demo.');
    };
    reader.readAsDataURL(file);
  }

  function onKnowledgeFile(file: File | undefined) {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      p.onAddSource({ agentId: a.id, kind: 'file', title: file.name, content: String(reader.result).slice(0, 20000), url: '', enabled: true });
      setMsg(`File "${file.name}" has been added as a knowledge source. The chatbot will now answer using it as well.`);
    };
    reader.readAsText(file);
  }

  async function doCopy(label: string, text: string) {
    const ok = await copyText(text);
    setCopied(ok ? `${label} copied.` : `${label} could not be copied — please select the text and copy it manually.`);
  }

  const embedSnippet = `<script src="${window.location.origin}/widget.js" data-agent="${a.id}" data-business="${businessName}" async></script>\n<!-- Demo: the production widget script will be available in Phase 2. For now, test using the widget demo: ${testLinkFor(a.id)} -->`;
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
          {a.status !== 'active' && <button className="btn primary" onClick={() => { p.onSetStatus(a.id, 'active'); setMsg('Agent published (Active).'); }}>Publish</button>}
          {a.status === 'active' && <button className="btn" onClick={() => { p.onSetStatus(a.id, 'paused'); setMsg('Agent paused.'); }}>Pause</button>}
          {a.status === 'paused' && <button className="btn" onClick={() => { p.onSetStatus(a.id, 'draft'); setMsg('Agent moved back to Draft.'); }}>Move to Draft</button>}
          <button className="btn" onClick={() => doCopy('Test link', testLinkFor(a.id))}>Copy Test Link</button>
          <a className="btn" href={testLinkFor(a.id)} target="_blank" rel="noreferrer">Open Test Link</a>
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
        <label className="block">Voice Goal (purpose of the call agent)
          <textarea rows={3} value={voiceGoal} onChange={(e) => setVoiceGoal(e.target.value)} aria-label="Voice Goal" />
        </label>
        <label className="block">Chatbot Goal (purpose of the website chatbot)
          <textarea rows={3} value={chatbotGoal} onChange={(e) => setChatbotGoal(e.target.value)} aria-label="Chatbot Goal" />
        </label>
        <div className="cta-row">
          <button className="btn small" onClick={() => { setVoiceGoal(suggestGoal(industry, businessName, 'voice')); setChatbotGoal(suggestGoal(industry, businessName, 'chat')); setMsg('Suggestion applied (from a local template — no API call was made). You can edit it if needed.'); }}>
            Let AI Suggest
          </button>
          <span className="muted small">Suggestions are generated from the industry and business name, and can be edited.</span>
        </div>
        <label className="block">First Message (the agent's opening line)
          <input value={firstMessage} onChange={(e) => setFirstMessage(e.target.value)} aria-label="First Message" />
        </label>
        <label className="block">Business Knowledge — one fact per line, or "Q: question A: answer"
          <textarea rows={5} value={knowledge} onChange={(e) => setKnowledge(e.target.value)} aria-label="Business knowledge" />
        </label>
        <label className="block">System Prompt (generated from business details; editable)
          <textarea rows={6} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} aria-label="System Prompt" />
        </label>
        <button className="btn small" onClick={regenPrompt}>Regenerate Prompt from Details</button>
        <div className="form-grid">
          <label>Default personality
            <select value={personalityDefault ? 'on' : 'off'} onChange={(e) => setPersonalityDefault(e.target.value === 'on')} aria-label="Default personality">
              <option value="on">On — polite default personality</option>
              <option value="off">Off — follow the prompt only</option>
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
          <label>LLM Model (setting — live calls will use the seller key in Phase 2)
            <select value={llmModel} onChange={(e) => setLlmModel(e.target.value)} aria-label="LLM Model">
              {LLM_MODELS.map((m) => <option key={m}>{m}</option>)}
            </select>
          </label>
        </div>
        <label className="block">Responsiveness: <strong>{responsivenessLabel(responsiveness)}</strong> (Fast ← → Thoughtful)
          <input type="range" min={0} max={100} value={responsiveness} onChange={(e) => setResponsiveness(Number(e.target.value))} aria-label="Responsiveness" />
        </label>
        <div className="form-grid">
          <label>LLM API Key (seller's own)
            <input type="password" value={llmKey} onChange={(e) => setLlmKey(e.target.value)} placeholder="sk-…" autoComplete="off" />
          </label>
          <label>Voice API Key (seller's own)
            <input type="password" value={voiceKey} onChange={(e) => setVoiceKey(e.target.value)} placeholder="voice key…" autoComplete="off" />
          </label>
        </div>
        <p className="muted small">{p.realMode
          ? "API keys belong to the seller — usage is billed to the seller's provider account. For security, keys are not stored in the database in this phase; saving records only that a key is set, so please enter the key again after reloading. Encrypted key storage arrives in Phase 2."
          : "API keys belong to the seller — usage is billed to the seller's provider account. In the demo, keys stay only in this browser and are not sent anywhere. In Phase 2, keys will be stored in encrypted server storage, not in the browser."}</p>
      </div>

      <div className="card wide">
        <h2>Data Collection — What the Agent Will Ask</h2>
        <p className="muted">Fields that are ON will be asked by the chatbot and test call during a booking or order, and saved with the lead. Name and Phone are always collected so the lead remains useful.</p>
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
                <button type="button" className="btn small ghost" onClick={() => setFields(fields.filter((x) => x.key !== f.key))}>Remove</button>
              )}
            </label>
          ))}
        </div>
        <div className="widget-input inline">
          <input value={customLabel} onChange={(e) => setCustomLabel(e.target.value)} placeholder="Custom field name, e.g. Vehicle Number" aria-label="Custom field name" />
          <button onClick={addCustomField}>Add Custom Field</button>
        </div>
      </div>

      <div className="card wide">
        <h2>Voice picker</h2>
        <div className="mode-toggle">
          {(['OpenAI', 'ElevenLabs'] as VoiceProvider[]).map((prov) => (
            <button key={prov} className={`btn small ${voiceProvider === prov ? 'primary' : ''}`} onClick={() => setVoiceProvider(prov)}>{prov}</button>
          ))}
        </div>
        <input value={voiceSearch} onChange={(e) => setVoiceSearch(e.target.value)} placeholder="Search voices…" aria-label="Voice search" />
        <ul className="list">
          {filteredVoices.map((v) => (
            <li key={v.name} className="client-row">
              <div className="client-main">
                <strong>{v.name}</strong> {voiceName === v.name && voiceProvider === a.voiceProvider || voiceName === v.name ? <span className="tag">Selected</span> : null}
                <div className="muted">{v.style}</div>
              </div>
              <div className="row-actions">
                <button className="btn small" onClick={() => previewVoice(v.name)}>Preview</button>
                <button className="btn small" onClick={() => { setVoiceName(v.name); setMsg(`Voice "${v.name}" selected. Click Save to apply.`); }}>Select</button>
              </div>
            </li>
          ))}
          {filteredVoices.length === 0 && <li className="muted">No voices match your search.</li>}
        </ul>
        <p className="muted small">Preview uses your browser voice. The actual {voiceProvider} voice will run in Phase 2 using the seller API key — no provider API call is made at this stage.</p>
      </div>

      <div className="card wide">
        <h2>Knowledge sources</h2>
        <p className="muted">The chatbot answers using the base knowledge as well as enabled sources. URL sources will be read automatically in Phase 2.</p>
        <ul className="list">
          {mySources.map((s) => (
            <li key={s.id} className="client-row">
              <div className="client-main">
                <strong>{s.title}</strong> <span className="tag">{s.kind === 'text' ? 'Text' : s.kind === 'url' ? 'URL' : 'File'}</span> {s.demo && <span className="tag">Demo</span>}
                <div className="muted">{s.kind === 'url' ? `${s.url} — will be read automatically in Phase 2` : s.content.slice(0, 120)}</div>
              </div>
              <div className="row-actions">
                <button className="btn small" onClick={() => p.onToggleSource(s.id)}>{s.enabled ? 'ON — Turn Off' : 'OFF — Turn On'}</button>
                <button className="btn small ghost" onClick={() => p.onDeleteSource(s.id)}>Delete</button>
              </div>
            </li>
          ))}
          {mySources.length === 0 && <li className="muted">No additional sources yet. Add a text, URL, or file source below.</li>}
        </ul>
        <div className="form-grid">
          <label>Text source title<input value={srcTitle} onChange={(e) => setSrcTitle(e.target.value)} placeholder="e.g. Eid Offer" /></label>
          <label>URL source title<input value={srcUrlTitle} onChange={(e) => setSrcUrlTitle(e.target.value)} placeholder="e.g. Website Menu Page" /></label>
          <label>URL<input value={srcUrl} onChange={(e) => setSrcUrl(e.target.value)} placeholder="https://…" /></label>
        </div>
        <label className="block">Text Source Content — "Q: question A: answer" lines
          <textarea rows={3} value={srcBody} onChange={(e) => setSrcBody(e.target.value)} placeholder={'Q: What is the Eid offer? A: …'} />
        </label>
        <div className="cta-row">
          <button className="btn small" onClick={() => { if (!srcBody.trim()) { setMsg('Content is required for a text source.'); return; } p.onAddSource({ agentId: a.id, kind: 'text', title: srcTitle.trim() || 'Text source', content: srcBody.trim(), url: '', enabled: true }); setSrcTitle(''); setSrcBody(''); setMsg('Text source added.'); }}>Add Text Source</button>
          <button className="btn small" onClick={() => { if (!srcUrl.trim()) { setMsg('A URL is required.'); return; } p.onAddSource({ agentId: a.id, kind: 'url', title: srcUrlTitle.trim() || 'URL source', content: '', url: srcUrl.trim(), enabled: true }); setSrcUrl(''); setSrcUrlTitle(''); setMsg('URL source saved — it will be read automatically in Phase 2; answers will not use it yet.'); }}>Add URL Source</button>
          <label className="btn small file-btn">Add File (.txt/.md)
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
            <WidgetIconMark icon={widget.icon} /> Start Chat
          </span>
        </div>
        <p className="muted small">Save your changes and open the "Widget demo" — the size, icon, avatar, and shade will appear there.</p>
      </div>

      <div className="card wide">
        <h2>Connect</h2>
        <div className="grid3">
          <div className="card">
            <h3>Phone Number</h3>
            <p className="muted">A real number will be connected in Phase 2 (with telephony). For now, test the agent using the test call simulation.</p>
            <button className="btn small" onClick={() => p.onOpenCall(a.clientId)}>Start Test Call</button>
          </div>
          <div className="card">
            <h3>Chatbot Embed</h3>
            <p className="muted">This snippet will be added to the client website. In the demo, it can be tested through the widget demo.</p>
            <textarea rows={4} readOnly value={embedSnippet} aria-label="Embed snippet" />
            <button className="btn small" onClick={() => doCopy('Embed snippet', embedSnippet)}>Copy Snippet</button>
          </div>
          <div className="card">
            <h3>Agent Access</h3>
            <p className="muted">Share the portal link with the client — there they can view chats, calls, and leads.</p>
            <div className="cta-row">
              <button className="btn small" onClick={() => doCopy('Portal link', portalLinkFor(a.clientId))}>Copy Portal Link</button>
              <button className="btn small" onClick={() => p.onOpenPortal(a.clientId)}>Open Portal</button>
            </div>
          </div>
        </div>
      </div>

      <div className="cta-row">
        <button className="btn primary big" onClick={save}>Save Studio Settings</button>
        {msg && <p className="ok">{msg}</p>}
      </div>
    </div>
  );
}
