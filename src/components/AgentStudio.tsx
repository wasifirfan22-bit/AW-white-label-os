import { useState } from 'react';
import type { Agent, AgentStatus, ChatMessage, Client, DataField, DemoCall, KnowledgeSource, Lead, SmsAction, TransferAction, VoiceProvider, WidgetIcon, WidgetSize, WidgetThemeName } from '../lib/types';
import { WIDGET_THEMES, widgetThemeColor } from '../lib/types';
import { INDUSTRIES, generateSystemPrompt, industryTemplate, suggestGoal } from '../lib/industries';
import { portalInviteText, waDigits } from '../lib/clientShare';
import { WidgetIconMark } from './ChatWidget';

interface Props {
  agent: Agent;
  client: Client | undefined;
  sources: KnowledgeSource[];
  leads: Lead[];
  chats: ChatMessage[];
  calls: DemoCall[];
  onSave: (a: Agent) => void;
  onSetStatus: (agentId: string, status: AgentStatus) => void;
  onAddSource: (s: Omit<KnowledgeSource, 'id' | 'demo'>) => void;
  onToggleSource: (id: string) => void;
  onDeleteSource: (id: string) => void;
  onOpenWidget: (clientId: string) => void;
  onOpenCall: (clientId: string) => void;
  onOpenPortal: (clientId: string) => void;
  onOpenDialer?: (clientId: string) => void;
  onOpenAdvanced?: () => void;
  onOpenVideos?: () => void;
  onUpdateClient?: (clientId: string, patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>>) => void;
  onBack: () => void;
  realMode?: boolean;
  sellerName?: string;
}

type StudioTab =
  | 'agent' | 'sms' | 'integrations' | 'knowledge' | 'chatbot'
  | 'conversations' | 'leads' | 'contacts' | 'analysis' | 'connect';

const STUDIO_TABS: { tab: StudioTab; label: string }[] = [
  { tab: 'agent', label: 'Agent' },
  { tab: 'sms', label: 'SMS & Transfer' },
  { tab: 'integrations', label: 'Integrations' },
  { tab: 'knowledge', label: 'Knowledge Base' },
  { tab: 'chatbot', label: 'Chatbot Builder' },
  { tab: 'conversations', label: 'Conversations' },
  { tab: 'leads', label: 'Leads' },
  { tab: 'contacts', label: 'Contacts' },
  { tab: 'analysis', label: 'Analysis' },
  { tab: 'connect', label: 'Connect' },
];

const TIMEZONES = [
  'Asia/Karachi', 'Europe/London', 'America/New_York', 'America/Chicago',
  'America/Los_Angeles', 'Asia/Dubai', 'Asia/Kolkata', 'Australia/Sydney', 'UTC',
];
const LANGUAGES = ['English', 'Urdu', 'English+Urdu mix', 'Punjabi', 'Arabic'];
const LLM_MODELS = ['GPT-4.1', 'GPT-4.1 Mini', 'Gemini Flash', 'Gemini Pro', 'Claude Sonnet', 'Claude Haiku'];
const BOT_LLM_MODELS = ['GPT-4o mini (default)', 'GPT-4o', 'GPT-4.1', 'Gemini Flash', 'Claude Sonnet'];
const WAIT_TIMES = ['Instant', '1 Second', '2 Seconds', '5 Seconds'];
const ANSWER_STYLES = ['Friendly & concise', 'Detailed', 'Short answers'];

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
    { name: 'Jessica Anne Bogart', style: 'Friendly and conversational' },
    { name: 'Roger', style: 'Laid-back, casual, resonant' },
    { name: 'Sarah', style: 'Mature, reassuring, confident' },
    { name: 'Laura', style: 'Enthusiastic, quirky attitude' },
    { name: 'Charlie', style: 'Confident and energetic' },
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

// App-picker rows shown in the "Choose an app" modal. Descriptions are our
// own short summaries — no app is connected yet (Phase 3), so every row is
// honestly marked "Coming soon" and has no connect button.
const APP_PICKER: { name: string; desc: string }[] = [
  { name: 'Salesforce', desc: 'Cloud CRM for tracking customers and sales.' },
  { name: 'HighLevel', desc: 'All-in-one sales and marketing platform for agencies.' },
  { name: 'Pipedrive', desc: 'Sales-focused CRM for managing deals and pipelines.' },
  { name: 'Zoho CRM', desc: 'Online CRM for customer relationships and follow-ups.' },
  { name: 'Keap', desc: 'Small-business CRM with email marketing and automation.' },
  { name: 'ActiveCampaign', desc: 'Email marketing and automation platform.' },
  { name: 'Shopify', desc: 'All-in-one eCommerce platform for online stores.' },
  { name: 'WooCommerce', desc: 'Open-source eCommerce extension for WordPress.' },
  { name: 'Gmail', desc: 'Send and receive the agent’s emails from Gmail.' },
  { name: 'Slack', desc: 'Team messaging — send call and lead updates to a channel.' },
  { name: 'Calendly', desc: 'Scheduling links for bookings and appointments.' },
  { name: 'HubSpot', desc: 'CRM with marketing, sales and service tools.' },
];

export function testLinkFor(agentId: string): string {
  return `${window.location.origin}${window.location.pathname}#/test/${agentId}`;
}

export function portalLinkFor(clientId: string): string {
  return `${window.location.origin}${window.location.pathname}#/portal/${clientId}`;
}

export function paymentLinkFor(token: string): string {
  return `${window.location.origin}${window.location.pathname}#/pay/${token}`;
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
  const [studioTab, setStudioTab] = useState<StudioTab>('agent');
  const [expandedCall, setExpandedCall] = useState<string | null>(null);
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
  const [llmModel, setLlmModel] = useState(a.llmModel === 'GPT-4.1 (recommended)' ? 'GPT-4.1' : a.llmModel);
  const [responsiveness, setResponsiveness] = useState(a.responsiveness);
  const [voiceProvider, setVoiceProvider] = useState<VoiceProvider>(a.voiceProvider);
  const [voiceName, setVoiceName] = useState(a.voiceName);
  const [voiceSearch, setVoiceSearch] = useState('');
  const [fields, setFields] = useState<DataField[]>(structuredClone(a.dataFields));
  const [customLabel, setCustomLabel] = useState('');
  const [widget, setWidget] = useState(structuredClone(a.widget));
  const [llmKey, setLlmKey] = useState(a.llmKey);
  const [voiceKey, setVoiceKey] = useState(a.voiceKey);
  const [transferPhone, setTransferPhone] = useState(a.transferPhone ?? '');
  const [smsEnabled, setSmsEnabled] = useState(a.smsEnabled ?? false);
  const [msg, setMsg] = useState('');
  const [srcTitle, setSrcTitle] = useState('');
  const [srcBody, setSrcBody] = useState('');
  const [srcUrl, setSrcUrl] = useState('');
  const [srcUrlTitle, setSrcUrlTitle] = useState('');
  const [copied, setCopied] = useState('');
  const [showDataModal, setShowDataModal] = useState(false);
  // Call Transfer / SMS actions (kept on the agent; in real mode they are
  // not yet a DB column, so they live in memory for this session).
  const [transferActions, setTransferActions] = useState<TransferAction[]>(a.transferActions || []);
  const [smsActions, setSmsActions] = useState<SmsAction[]>(a.smsActions || []);
  const [newTransferName, setNewTransferName] = useState('');
  const [newTransferPhone, setNewTransferPhone] = useState('');
  const [newSmsName, setNewSmsName] = useState('');
  const [newSmsMessage, setNewSmsMessage] = useState('');
  const [sendConfirmation, setSendConfirmation] = useState(false);
  // Knowledge Base
  const [kbSearch, setKbSearch] = useState('');
  const [kbMode, setKbMode] = useState<'list' | 'url' | 'files' | 'text' | 'library'>('list');
  // Integrations
  const [appModal, setAppModal] = useState(false);
  const [appSearch, setAppSearch] = useState('');
  const [integrationRequest, setIntegrationRequest] = useState(a.integrationRequest || '');
  // Bot Builder (Chatbot Builder modal)
  const [botOpen, setBotOpen] = useState(false);
  const [botTab, setBotTab] = useState<'setup' | 'goals' | 'settings' | 'appearance'>('setup');
  const [botBusinessName, setBotBusinessName] = useState(p.client?.businessName ?? 'Business');
  const [botWebsite, setBotWebsite] = useState(p.client?.website || a.website || '');
  const [botWaitTime, setBotWaitTime] = useState(a.botWaitTime || 'Instant');
  const [botAnswerStyle, setBotAnswerStyle] = useState(a.botAnswerStyle || 'Friendly & concise');
  const [botLlmModel, setBotLlmModel] = useState(a.botLlmModel || 'GPT-4o mini (default)');
  const [botPersonality, setBotPersonality] = useState(a.botPersonality || '');
  const [botGoal, setBotGoal] = useState(a.chatbotGoal || '');
  const [botAdditionalInfo, setBotAdditionalInfo] = useState(a.botAdditionalInfo || '');
  const [botOfflineMessage, setBotOfflineMessage] = useState(a.botOfflineMessage || "We're away right now — leave a message and we'll get back to you.");
  const [botLeadCapture, setBotLeadCapture] = useState(a.botLeadCapture ?? true);

  const businessName = p.client?.businessName ?? 'Business';
  const mySources = p.sources.filter((s) => s.agentId === a.id);
  const statusLabel = a.status === 'active' ? 'Active' : a.status === 'paused' ? 'Paused' : 'Draft';
  const initials = name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
  const contacts = Array.from(
    new Map(p.leads.map((l) => [l.phone, l])).values(),
  );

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
      transferPhone: transferActions[0]?.phone || transferPhone.trim(),
      smsEnabled,
      transferActions,
      smsActions,
      botLlmModel,
      botPersonality,
      botGoal,
      botAdditionalInfo,
      botWaitTime,
      botAnswerStyle,
      botOfflineMessage,
      botLeadCapture,
      integrationRequest: integrationRequest || undefined,
    });
    if (p.onUpdateClient && p.client && (botBusinessName !== p.client.businessName || botWebsite !== (p.client.website || ''))) {
      p.onUpdateClient(p.client.id, { businessName: botBusinessName, website: botWebsite || undefined });
    }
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

  function talkToAgent() {
    if (!('speechSynthesis' in window)) {
      setMsg('Voice playback is not available in this browser.');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(firstMessage || a.greeting);
    const match = window.speechSynthesis.getVoices().find((v) => v.name.toLowerCase().includes(voiceName.toLowerCase()));
    if (match) u.voice = match;
    window.speechSynthesis.speak(u);
    setMsg(`Playing the agent greeting with the "${voiceName}" voice (browser preview).`);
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

  function openDialer() {
    if (p.onOpenDialer) p.onOpenDialer(a.clientId);
    else p.onOpenCall(a.clientId);
  }

  const embedSnippet = `<script src="${window.location.origin}/widget.js" data-agent="${a.id}" data-business="${businessName}" async></script>\n<!-- Demo: the production widget script will be available in Phase 2. For now, test using the widget demo: ${testLinkFor(a.id)} -->`;
  const filteredVoices = VOICES[voiceProvider].filter(
    (v) => v.name.toLowerCase().includes(voiceSearch.toLowerCase()) || v.style.toLowerCase().includes(voiceSearch.toLowerCase()),
  );

  return (
    <div className="studio-layout">
      <div className="studio-main">
        <button className="btn ghost" onClick={p.onBack}>← Agents list</button>
        <div className="card wide studio-topbar">
          <div className="studio-top-left">
            <span className="talk-avatar" aria-hidden="true">{initials}</span>
            <div>
              <div className="studio-name-row">
                <strong className="studio-agent-name">{name}</strong>
                <span className="tag big-tag">{statusLabel}</span>
              </div>
              <div className="muted small">{businessName} · {a.industry}</div>
            </div>
          </div>
          <div className="studio-top-centre">
            <div className="studio-robot" aria-hidden="true">🤖</div>
            <div>
              <strong>Hey {p.sellerName ? p.sellerName.split(/\s+/)[0] : 'Seller'}</strong>
              <div className="muted small">What&apos;s plan today?</div>
            </div>
          </div>
          <div className="studio-top-right">
            <button className="btn" onClick={openDialer}>Dialer</button>
            {p.onOpenAdvanced && <button className="btn" onClick={p.onOpenAdvanced}>Advanced</button>}
            <button className="btn" onClick={() => doCopy('Test link', testLinkFor(a.id))}>Test Link</button>
            {a.status !== 'active' && <button className="btn primary" onClick={() => { p.onSetStatus(a.id, 'active'); setMsg('Agent published (Active).'); }}>Publish</button>}
            {a.status === 'active' && <button className="btn" onClick={() => { p.onSetStatus(a.id, 'paused'); setMsg('Agent paused.'); }}>Pause</button>}
            {a.status === 'paused' && <button className="btn" onClick={() => { p.onSetStatus(a.id, 'draft'); setMsg('Agent moved back to Draft.'); }}>Move to Draft</button>}
          </div>
          {copied && <p className="ok">{copied}</p>}
        </div>

        <div className="tabs" role="tablist" aria-label="Agent Studio sections">
          {STUDIO_TABS.map((t) => (
            <button
              key={t.tab}
              type="button"
              role="tab"
              aria-selected={studioTab === t.tab}
              className={`tab ${studioTab === t.tab ? 'active' : ''}`}
              onClick={() => setStudioTab(t.tab)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {studioTab === 'agent' && (
          <>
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
              <label className="block">First Message (the agent's opening line)
                <input value={firstMessage} onChange={(e) => setFirstMessage(e.target.value)} aria-label="First Message" />
              </label>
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
            </div>

            <div className="card wide">
              <h2>Prompt</h2>
              <label className="block">System Prompt (generated from business details; editable)
                <textarea rows={6} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} aria-label="System Prompt" />
              </label>
              <button className="btn small" onClick={regenPrompt}>Regenerate Prompt from Details</button>
              <label className="block">Business Knowledge — one fact per line, or "Q: question A: answer"
                <textarea rows={5} value={knowledge} onChange={(e) => setKnowledge(e.target.value)} aria-label="Business knowledge" />
              </label>
            </div>

            <div className="card wide">
              <h2>Business Information</h2>
              <div className="form-grid">
                <div>
                  <label className="block">Data — what the agent collects during the call</label>
                  <button className="btn" onClick={() => setShowDataModal(true)}>Data</button>
                  <p className="muted small">
                    {fields.filter((f) => f.enabled).length} of {fields.length} fields enabled.
                  </p>
                </div>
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
                <label>LLM Model
                  <select value={llmModel} onChange={(e) => setLlmModel(e.target.value)} aria-label="LLM Model">
                    {LLM_MODELS.map((m) => <option key={m}>{m}</option>)}
                  </select>
                  <span className="muted small">GPT-4.1 — Recommended model.</span>
                </label>
              </div>
              <label className="block">Responsiveness: <strong>{responsivenessLabel(responsiveness)}</strong> (Fast ← → Thoughtful)
                <input type="range" min={0} max={100} value={responsiveness} onChange={(e) => setResponsiveness(Number(e.target.value))} aria-label="Responsiveness" />
              </label>
              <label className="block">Default personality
                <select value={personalityDefault ? 'on' : 'off'} onChange={(e) => setPersonalityDefault(e.target.value === 'on')} aria-label="Default personality">
                  <option value="on">On — polite default personality</option>
                  <option value="off">Off — follow the prompt only</option>
                </select>
              </label>
            </div>

            <div className="card wide">
              <h2>Voice</h2>
              <div className="mode-toggle">
                {(['OpenAI', 'ElevenLabs'] as VoiceProvider[]).map((prov) => (
                  <button key={prov} className={`btn small ${voiceProvider === prov ? 'primary' : ''}`} onClick={() => setVoiceProvider(prov)}>{prov}</button>
                ))}
              </div>
              <input
                value={voiceSearch}
                onChange={(e) => setVoiceSearch(e.target.value)}
                placeholder={voiceProvider === 'ElevenLabs' ? 'Search ElevenLabs voices...' : 'Search OpenAI voices...'}
                aria-label="Search voices"
                style={{ marginTop: 10 }}
              />
              <ul className="list talk-voice-list">
                {filteredVoices.map((v) => (
                  <li key={v.name} className="client-row">
                    <div className="client-main">
                      <strong>{v.name}</strong> {voiceName === v.name && <span className="tag">Selected</span>}
                      <div className="muted">{v.style}</div>
                    </div>
                    <div className="row-actions">
                      <button className="btn small" onClick={() => previewVoice(v.name)} aria-label={`Preview ${v.name}`}>▶ Preview</button>
                      <button className="btn small" onClick={() => { setVoiceName(v.name); setMsg(`Voice "${v.name}" selected. Click Save to apply.`); }}>Select</button>
                    </div>
                  </li>
                ))}
                {filteredVoices.length === 0 && <li className="muted">No voices match your search.</li>}
              </ul>
              <p className="muted small">Preview uses your browser voice. The actual {voiceProvider} voice will run in Phase 2 using the seller API key — no provider API call is made at this stage.</p>
            </div>

            <div className="card wide">
              <h2>API Keys (seller's own)</h2>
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
          </>
        )}

        {studioTab === 'sms' && (
          <div className="card wide">
            <h2>Advanced Actions Configuration</h2>
            <p className="muted">When a caller asks for a human, the agent offers to transfer the call. SMS actions send a message after a booking or order.</p>
            <div className="grid2">
              <div className="card">
                <h3>Call Transfer Actions</h3>
                {transferActions.length === 0 ? (
                  <p className="empty-state">No transfer actions yet. Add one to let the agent hand a caller to a real person.</p>
                ) : (
                  <ul className="list">
                    {transferActions.map((ta) => (
                      <li key={ta.id} className="client-row">
                        <div className="client-main">
                          <strong>{ta.name}</strong>
                          <div className="muted">{ta.phone}</div>
                        </div>
                        <button className="btn small ghost" onClick={() => setTransferActions(transferActions.filter((x) => x.id !== ta.id))}>Remove</button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="form-grid">
                  <label>Action name<input value={newTransferName} onChange={(e) => setNewTransferName(e.target.value)} placeholder="e.g. Transfer to owner" /></label>
                  <label>Phone number<input value={newTransferPhone} onChange={(e) => setNewTransferPhone(e.target.value)} placeholder="e.g. 0300-1234567" /></label>
                </div>
                <button
                  className="btn small"
                  onClick={() => {
                    if (!newTransferPhone.trim()) { setMsg('A phone number is required for a transfer action.'); return; }
                    setTransferActions([...transferActions, { id: `ta-${Date.now()}`, name: newTransferName.trim() || 'Transfer to human', phone: newTransferPhone.trim() }]);
                    setNewTransferName('');
                    setNewTransferPhone('');
                    setMsg('Transfer action added. Click Save Studio Settings to keep it.');
                  }}
                >
                  + Add Transfer Action
                </button>
              </div>
              <div className="card">
                <h3>SMS Actions</h3>
                {smsActions.length === 0 ? (
                  <p className="empty-state">No SMS actions yet. Add one to text the caller after a booking or order.</p>
                ) : (
                  <ul className="list">
                    {smsActions.map((sa) => (
                      <li key={sa.id} className="client-row">
                        <div className="client-main">
                          <strong>{sa.name}</strong>
                          <div className="muted">{sa.message}</div>
                        </div>
                        <button className="btn small ghost" onClick={() => setSmsActions(smsActions.filter((x) => x.id !== sa.id))}>Remove</button>
                      </li>
                    ))}
                  </ul>
                )}
                <div className="form-grid">
                  <label>Action name<input value={newSmsName} onChange={(e) => setNewSmsName(e.target.value)} placeholder="e.g. Booking confirmation" /></label>
                  <label>Message<input value={newSmsMessage} onChange={(e) => setNewSmsMessage(e.target.value)} placeholder="e.g. Your booking is confirmed. See you soon!" /></label>
                </div>
                <button
                  className="btn small"
                  onClick={() => {
                    if (!newSmsMessage.trim()) { setMsg('A message is required for an SMS action.'); return; }
                    setSmsActions([...smsActions, { id: `sa-${Date.now()}`, name: newSmsName.trim() || 'SMS confirmation', message: newSmsMessage.trim() }]);
                    setNewSmsName('');
                    setNewSmsMessage('');
                    setMsg('SMS action added. Click Save Studio Settings to keep it.');
                  }}
                >
                  + Add SMS Action
                </button>
              </div>
            </div>
            <h3 style={{ marginTop: 18 }}>Send Confirmations</h3>
            <label className="check-item">
              <input
                type="checkbox"
                checked={sendConfirmation}
                onChange={(e) => { setSendConfirmation(e.target.checked); setSmsEnabled(e.target.checked); }}
                aria-label="Send confirmation to caller"
              />
              Send confirmation to caller
            </label>
            <p className="muted small">Live call transfer and SMS sending need real telephony, so they arrive with Phase 2. Until then, the actions above are saved with the agent and used by the test call simulation.</p>
          </div>
        )}

        {studioTab === 'integrations' && (
          <div className="card wide">
            <h2>Connect your apps</h2>
            <p className="muted">Connect the agent to the tools the business already uses, so it can check bookings and save leads where the business already works.</p>
            <div className="grid2">
              <div className="card">
                <h3>Caller details</h3>
                {fields.filter((f) => f.enabled).length === 0 ? (
                  <p className="muted">No details chosen yet.</p>
                ) : (
                  <ul className="list">
                    {fields.filter((f) => f.enabled).map((f) => (
                      <li key={f.key} className="muted small">{f.label}</li>
                    ))}
                  </ul>
                )}
                <button className="btn small" onClick={() => setShowDataModal(true)}>Edit fields</button>
              </div>
              <div className="card">
                <h3>Your connections</h3>
                <p className="muted">No apps connected yet. Real app connections arrive in Phase 3 — nothing here is connected yet.</p>
                <button className="btn small" onClick={() => setAppModal(true)}>+ Connect an app</button>
              </div>
            </div>
            <h3 style={{ marginTop: 18 }}>Give your agent access to your apps</h3>
            <p className="muted">Pick an app and tell the agent what it should do with it — for example, check Calendly for open slots, or add every lead to a Google Sheet.</p>
            <div className="cta-row">
              <button className="btn" onClick={() => setAppModal(true)}>+ Browse all apps</button>
              <button className="btn" onClick={() => { if (p.onOpenVideos) p.onOpenVideos(); else setMsg('Help videos open from the dashboard Help section.'); }}>Watch the video guide</button>
            </div>
            <label className="block" style={{ marginTop: 14 }}>What should your agent do?
              <textarea
                rows={3}
                value={integrationRequest}
                onChange={(e) => setIntegrationRequest(e.target.value)}
                placeholder="e.g. When a caller books, check the calendar for the date and add the booking to Google Sheets."
                aria-label="What should your agent do?"
              />
            </label>
            <p className="muted small">Saved with the agent. The agent will follow this instruction once the app is connected in Phase 3.</p>
          </div>
        )}

        {studioTab === 'knowledge' && (
          <div className="card wide">
            <h2>Knowledge Base</h2>
            <p className="muted">The chatbot answers using the base knowledge as well as enabled sources. URL sources added here are read automatically in Phase 2. To teach the agent from a website right now, use &lsquo;Read website&rsquo; in AI Home when you create the agent.</p>
            <input
              value={kbSearch}
              onChange={(e) => setKbSearch(e.target.value)}
              placeholder="Search Knowledge Base..."
              aria-label="Search Knowledge Base"
            />
            <div className="grid2" style={{ marginTop: 14 }}>
              <button className="card kb-add-card" onClick={() => setKbMode('url')}>
                <h3>Add URL</h3>
                <p className="muted">Add a page from the business website — it will be read automatically in Phase 2. To use a website now, use &lsquo;Read website&rsquo; in AI Home.</p>
              </button>
              <button className="card kb-add-card" onClick={() => setKbMode('files')}>
                <h3>Add Files</h3>
                <p className="muted">Upload a .txt or .md file — menus, price lists, policies.</p>
              </button>
              <button className="card kb-add-card" onClick={() => setKbMode('text')}>
                <h3>Create Text</h3>
                <p className="muted">Write facts and Q&amp;A lines the agent can answer from right away.</p>
              </button>
              <button className="card kb-add-card" onClick={() => setKbMode('library')}>
                <h3>Add from Library</h3>
                <p className="muted">Start from a ready-made knowledge pack for this industry.</p>
              </button>
            </div>

            {kbMode === 'url' && (
              <div className="card" style={{ marginTop: 14 }}>
                <h3>Add URL</h3>
                <div className="form-grid">
                  <label>URL title<input value={srcUrlTitle} onChange={(e) => setSrcUrlTitle(e.target.value)} placeholder="e.g. Website Menu Page" /></label>
                  <label>URL<input value={srcUrl} onChange={(e) => setSrcUrl(e.target.value)} placeholder="https://…" /></label>
                </div>
                <div className="cta-row">
                  <button className="btn small" onClick={() => { if (!srcUrl.trim()) { setMsg('A URL is required.'); return; } p.onAddSource({ agentId: a.id, kind: 'url', title: srcUrlTitle.trim() || 'URL source', content: '', url: srcUrl.trim(), enabled: true }); setSrcUrl(''); setSrcUrlTitle(''); setKbMode('list'); setMsg('URL source saved — it will be read automatically in Phase 2; answers will not use it yet. To use a website now, use "Read website" in AI Home.'); }}>Add URL Source</button>
                  <button className="btn small ghost" onClick={() => setKbMode('list')}>Cancel</button>
                </div>
              </div>
            )}
            {kbMode === 'files' && (
              <div className="card" style={{ marginTop: 14 }}>
                <h3>Add Files</h3>
                <p className="muted">Choose a .txt or .md file. Its text becomes a knowledge source for this agent.</p>
                <label className="btn small file-btn">Choose file (.txt/.md)
                  <input type="file" accept=".txt,.md" hidden onChange={(e) => { onKnowledgeFile(e.target.files?.[0]); setKbMode('list'); }} />
                </label>
                <button className="btn small ghost" onClick={() => setKbMode('list')}>Cancel</button>
              </div>
            )}
            {kbMode === 'text' && (
              <div className="card" style={{ marginTop: 14 }}>
                <h3>Create Text</h3>
                <label className="block">Title
                  <input value={srcTitle} onChange={(e) => setSrcTitle(e.target.value)} placeholder="e.g. Eid Offer" />
                </label>
                <label className="block">Content — "Q: question A: answer" lines
                  <textarea rows={3} value={srcBody} onChange={(e) => setSrcBody(e.target.value)} placeholder={'Q: What is the Eid offer? A: …'} />
                </label>
                <div className="cta-row">
                  <button className="btn small" onClick={() => { if (!srcBody.trim()) { setMsg('Content is required for a text source.'); return; } p.onAddSource({ agentId: a.id, kind: 'text', title: srcTitle.trim() || 'Text source', content: srcBody.trim(), url: '', enabled: true }); setSrcTitle(''); setSrcBody(''); setKbMode('list'); setMsg('Text source added.'); }}>Add Text Source</button>
                  <button className="btn small ghost" onClick={() => setKbMode('list')}>Cancel</button>
                </div>
              </div>
            )}
            {kbMode === 'library' && (
              <div className="card" style={{ marginTop: 14 }}>
                <h3>Add from Library</h3>
                <p className="muted">Ready-made knowledge packs built from the industry template. Add one and edit it afterwards.</p>
                <div className="cta-row">
                  <button
                    className="btn small"
                    onClick={() => {
                      const t = industryTemplate(industry);
                      p.onAddSource({ agentId: a.id, kind: 'text', title: `${industry} knowledge pack`, content: t.knowledge.join('\n'), url: '', enabled: true });
                      setKbMode('list');
                      setMsg('Industry knowledge pack added from the library.');
                    }}
                  >
                    Add {industry} knowledge pack
                  </button>
                  <button className="btn small ghost" onClick={() => setKbMode('list')}>Cancel</button>
                </div>
              </div>
            )}

            <h3 style={{ marginTop: 18 }}>KNOWLEDGE BASE ITEMS</h3>
            <ul className="list">
              {mySources
                .filter((s) => !kbSearch.trim() || s.title.toLowerCase().includes(kbSearch.toLowerCase()) || s.content.toLowerCase().includes(kbSearch.toLowerCase()))
                .map((s) => (
                  <li key={s.id} className="client-row">
                    <div className="client-main">
                      <strong>{s.title}</strong> <span className="tag">{s.kind === 'text' ? 'Text' : s.kind === 'url' ? 'URL' : 'File'}</span> {s.demo && <span className="tag">Demo</span>}
                      <div className="muted">{s.kind === 'url' ? `${s.url} — read automatically in Phase 2; use "Read website" in AI Home to use a site now` : s.content.slice(0, 120)}</div>
                    </div>
                    <div className="row-actions">
                      <button className="btn small" onClick={() => p.onToggleSource(s.id)}>{s.enabled ? 'ON — Turn Off' : 'OFF — Turn On'}</button>
                      <button className="btn small ghost" onClick={() => p.onDeleteSource(s.id)}>Delete</button>
                    </div>
                  </li>
                ))}
              {mySources.length === 0 && (
                <li className="empty-state">No knowledge base items yet. Add a URL, file, text, or a pack from the library above.</li>
              )}
              {mySources.length > 0 && mySources.filter((s) => !kbSearch.trim() || s.title.toLowerCase().includes(kbSearch.toLowerCase()) || s.content.toLowerCase().includes(kbSearch.toLowerCase())).length === 0 && (
                <li className="muted">No items match &ldquo;{kbSearch}&rdquo;.</li>
              )}
            </ul>
          </div>
        )}

        {studioTab === 'chatbot' && (
          <div className="card wide">
            <h2>Chatbot Builder</h2>
            <p className="muted">This is the chatbot that will appear on the client website. Build it below, then test it with the widget demo.</p>
            <div className="site-preview">
              <div className="site-preview-bar">
                <span className="site-dot" aria-hidden="true" />
                <span className="site-dot" aria-hidden="true" />
                <span className="site-dot" aria-hidden="true" />
                <span className="site-url">{botWebsite || `${businessName.toLowerCase().replace(/[^a-z0-9]+/g, '')}.com`}</span>
              </div>
              <div className="site-preview-body">
                <h3>{businessName}</h3>
                <p className="muted">
                  {p.client?.city || '—'} · {p.client?.phone || '—'} · {a.industry}
                </p>
                <p className="muted small">Website preview — the real site content appears here in Phase 2. The chatbot bubble below is live and uses this agent&apos;s knowledge.</p>
                <div className="cta-row">
                  <button className="btn primary" onClick={() => setBotOpen(true)}>Bot Builder</button>
                  <button className="btn" onClick={() => p.onOpenWidget(a.clientId)}>Widget demo</button>
                </div>
              </div>
              <div className="site-preview-widget">
                <span className="widget-fab preview-fab size-normal" style={{ background: widgetThemeColor(widget) }}>
                  <WidgetIconMark icon={widget.icon} iconUrl={widget.iconUrl} /> Chat with us
                </span>
              </div>
            </div>
            <div className="widget-preview">
              <div className="widget-head preview-head" style={{ background: widgetThemeColor(widget) }}>
                <div className="widget-head-main">
                  {widget.avatarUrl ? <img src={widget.avatarUrl} alt="" className="widget-avatar" /> : <span className="widget-avatar fallback">{initials}</span>}
                  <div><strong>{name}</strong><div className="widget-sub">{businessName} · Online - Replies instantly</div></div>
                </div>
              </div>
              <p className="muted small" style={{ padding: 12 }}>
                Current widget: {WIDGET_THEMES.find((t) => t.name === widget.theme)?.name ?? 'Classic'} theme · {widget.size} size · {widget.icon} icon · {widget.position === 'left' ? 'bottom left' : 'bottom right'}.
                Change it in Bot Builder → Appearance, then save.
              </p>
            </div>
            <p className="muted small">Save your changes and open the &quot;Widget demo&quot; — the size, icon, avatar, and shade will appear there.</p>
          </div>
        )}

        {studioTab === 'conversations' && (
          <div className="card wide">
            <h2>Conversations</h2>
            <p className="muted">Chats and test calls for {businessName}. Test-call transcripts are shown below; live call recordings arrive with Phase 2 telephony.</p>
            {p.chats.length === 0 && p.calls.length === 0 && (
              <p className="empty-state">No conversations yet. When visitors chat with the widget or a test call runs, the transcript appears here.</p>
            )}
            {p.calls.length > 0 && (
              <>
                <h3>Calls</h3>
                <ul className="list">
                  {p.calls.map((c) => (
                    <li key={c.id} className="client-row">
                      <div className="client-main">
                        <strong>{c.caller}</strong>
                        <div className="muted">{c.summary}</div>
                        <div className="muted small">{c.at} · {c.durationSec}s · Test call</div>
                        {c.recordingUrl ? (
                          <audio controls src={c.recordingUrl} preload="none" style={{ width: '100%', marginTop: 6 }}>
                            Your browser cannot play this recording.
                          </audio>
                        ) : (
                          <div className="muted small">Recording not available yet — audio recordings arrive with real phone calls (Phase 2 telephony).</div>
                        )}
                        {c.transcript && c.transcript.length > 0 && (
                          <>
                            <button className="btn small" onClick={() => setExpandedCall(expandedCall === c.id ? null : c.id)}>
                              {expandedCall === c.id ? 'Hide transcript' : 'Show transcript'}
                            </button>
                            {expandedCall === c.id && (
                              <div className="transcript">
                                {c.transcript.map((t, i) => (
                                  <div key={i} className={`bubble ${t.who === 'agent' ? 'agent' : 'user'}`}>
                                    <strong>{t.who === 'agent' ? 'Agent' : 'Caller'}: </strong>{t.text}
                                  </div>
                                ))}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {p.chats.length > 0 && (
              <>
                <h3>Latest chat</h3>
                <div className="transcript">
                  {p.chats.slice(-12).map((m, i) => (
                    <div key={i} className={`bubble ${m.role}`}>{m.text}</div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {studioTab === 'leads' && (
          <div className="card wide">
            <h2>Leads ({p.leads.length})</h2>
            <p className="muted">Every lead this agent captured — from the chatbot, test calls, and the public test link.</p>
            {!p.client?.reviewUrl && (
              <p className="muted small">Ask leads for a Google review: add the client\u2019s Google review link in Clients → Edit, and the button appears here.</p>
            )}
            {p.leads.length === 0 ? (
              <p className="empty-state">No leads yet. Leads appear here as soon as a visitor books, orders, or leaves their details with this agent.</p>
            ) : (
              <div className="table-wrap">
                <table className="table">
                  <thead>
                    <tr><th>Name</th><th>Phone</th><th>Note</th><th>Collected</th><th>Date</th>{p.client?.reviewUrl ? <th>Review</th> : null}</tr>
                  </thead>
                  <tbody>
                    {[...p.leads].reverse().map((l) => (
                      <tr key={l.id}>
                        <td><strong>{l.name}</strong></td>
                        <td>{l.phone}</td>
                        <td>{l.note}</td>
                        <td>{l.collectedData ? Object.entries(l.collectedData).map(([k, v]) => `${k}: ${v}`).join(' · ') : '—'}</td>
                        <td>{l.at}</td>
                        {p.client?.reviewUrl && (
                          <td>
                            <a className="btn small" href={`https://wa.me/${waDigits(l.phone)}?text=${encodeURIComponent(`Hello ${l.name}, thank you for visiting ${businessName}! If you had a good experience, please leave us a Google review here: ${p.client.reviewUrl}`)}`} target="_blank" rel="noreferrer">Ask for review</a>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {studioTab === 'contacts' && (
          <div className="card wide">
            <h2>Contacts ({contacts.length})</h2>
            <p className="muted">Contacts are built from the leads this agent captures — one entry per phone number.</p>
            <div className="card">
              <h3>{businessName}</h3>
              <p className="muted">
                {p.client?.contactName ? `${p.client.contactName} · ` : ''}{p.client?.contactPhone || p.client?.phone || '—'}{p.client?.contactEmail ? ` · ${p.client.contactEmail}` : ''}
              </p>
              <p className="muted small">Business contact (from the client record).</p>
            </div>
            {contacts.length === 0 ? (
              <p className="empty-state">No contacts yet — they appear here once the agent captures its first lead.</p>
            ) : (
              <ul className="list">
                {contacts.map((l) => (
                  <li key={l.id} className="client-row">
                    <div className="client-main">
                      <strong>{l.name}</strong>
                      <div className="muted">{l.phone} · {l.at}</div>
                      {l.note && <div className="muted small">{l.note}</div>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {studioTab === 'analysis' && (
          <div className="card wide">
            <h2>Analysis</h2>
            <p className="muted">Real totals for this agent — nothing estimated.</p>
            <div className="stat-row">
              <div className="stat-card"><span className="stat-num">{a.callsCount}</span><span>Calls</span></div>
              <div className="stat-card"><span className="stat-num">{a.chatsCount}</span><span>Chats</span></div>
              <div className="stat-card"><span className="stat-num">{p.leads.length}</span><span>Leads captured</span></div>
              <div className="stat-card"><span className="stat-num">{contacts.length}</span><span>Contacts</span></div>
              <div className="stat-card"><span className="stat-num">{p.calls.length ? `${Math.round(p.calls.reduce((n, c) => n + c.durationSec, 0) / p.calls.length)}s` : '—'}</span><span>Avg call duration</span></div>
              <div className="stat-card"><span className="stat-num">{p.calls.length ? `${Math.round(p.calls.reduce((n, c) => n + c.durationSec, 0) / 60)} min` : '—'}</span><span>Total talk time</span></div>
            </div>
            <p className="muted small">Detailed analytics — call outcomes, missed-call recovery and per-day trends — arrive with Phase 2 telephony. No estimated numbers are shown here.</p>
          </div>
        )}

        {studioTab === 'connect' && (
          <div className="card wide">
            <h2>Connect Your AI Agent</h2>
            <p className="muted">Three ways to put this agent in front of customers — by phone, on the website, and in the client portal.</p>
            <div className="cta-row" style={{ marginBottom: 14 }}>
              <button className="btn" onClick={() => { if (p.onOpenVideos) p.onOpenVideos(); else setMsg('Help videos open from the dashboard Help section.'); }}>Watch the video guide</button>
            </div>
            <div className="grid3">
              <div className="card">
                <h3>Connect with Phone Number</h3>
                <p className="muted">A real number will be connected in Phase 2 (with telephony). For now, test the agent using the test call simulation.</p>
                <button className="btn small" onClick={() => p.onOpenCall(a.clientId)}>Start Test Call</button>
              </div>
              <div className="card">
                <h3>Connect Chatbot</h3>
                <p className="muted">This snippet will be added to the client website. In the demo, it can be tested through the widget demo.</p>
                <textarea rows={4} readOnly value={embedSnippet} aria-label="Embed snippet" />
                <button className="btn small" onClick={() => doCopy('Embed snippet', embedSnippet)}>Copy Snippet</button>
                <button className="btn small" onClick={() => p.onOpenWidget(a.clientId)}>Widget demo</button>
              </div>
              <div className="card">
                <h3>Agent Access</h3>
                <p className="muted">Share the portal link with the client — there they can view chats, calls, and leads.</p>
                {a.status !== 'active' && (
                  <p className="err">This agent is {a.status === 'draft' ? 'a draft' : 'paused'} — publish it first so the client can open the portal and test the agent.</p>
                )}
                {p.client && !p.client.contactEmail && (
                  <p className="muted">Add the client's contact email in the Clients tab first — portal access is sent to that email.</p>
                )}
                <div className="cta-row">
                  <button className="btn small" onClick={() => doCopy('Portal link', portalLinkFor(a.clientId))}>Copy Portal Link</button>
                  <button className="btn small" onClick={() => p.onOpenPortal(a.clientId)}>Open Portal</button>
                </div>
                {p.client && p.client.contactEmail && (
                  <div className="cta-row">
                    <a className="btn small" href={`https://wa.me/${waDigits(p.client.contactPhone || p.client.phone)}?text=${encodeURIComponent(portalInviteText(p.client, portalLinkFor(a.clientId)))}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
                    <a className="btn small" href={`mailto:${p.client.contactEmail}?subject=${encodeURIComponent('Your AI agent portal is ready')}&body=${encodeURIComponent(portalInviteText(p.client, portalLinkFor(a.clientId)))}`}>Send by Email</a>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="cta-row">
          <button className="btn primary big" onClick={save}>Save Studio Settings</button>
          {msg && <p className="ok">{msg}</p>}
        </div>
      </div>

      <aside className="studio-side" aria-label="Talk to your agent">
        <div className="card talk-panel">
          <h2>Talk to Your Agent</h2>
          <p className="talk-ready"><span className="ready-dot" aria-hidden="true" /> READY</p>
          <div className="talk-head">
            <span className="talk-avatar" aria-hidden="true">{initials}</span>
            <div>
              <strong>{name}</strong>
              <div className="muted small">{businessName} · {voiceProvider} — {voiceName}</div>
            </div>
          </div>
          <p className="muted">&ldquo;{firstMessage || a.greeting}&rdquo;</p>
          <h3>Live Testing</h3>
          <p className="muted small">Call your agent now and hear how it greets callers, with the selected voice. This is a test call — no real phone number is used.</p>
          <button className="btn primary big" onClick={() => p.onOpenCall(a.clientId)}>Call Now</button>
          <p className="muted small">Plays the first message using your browser voice. The real {voiceProvider} voice runs in Phase 2 with the seller API key.</p>
          <button className="btn" onClick={talkToAgent}>▶ Hear the greeting</button>
        </div>
      </aside>

      {showDataModal && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="What to Collect During the Call">
          <div className="modal-card">
            <h2>What to Collect During the Call</h2>
            <p className="muted">Fields that are ON will be asked by the agent during a booking or order, and saved with the lead.</p>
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
              <input value={customLabel} onChange={(e) => setCustomLabel(e.target.value)} placeholder="Add custom field..." aria-label="Add custom field" />
              <button onClick={addCustomField}>Add Custom Field</button>
            </div>
            <div className="modal-actions">
              <button className="btn ghost" onClick={() => setShowDataModal(false)}>Cancel</button>
              <button className="btn primary" onClick={() => { setShowDataModal(false); setMsg('Data fields updated. Click Save Studio Settings to make them permanent.'); }}>Save</button>
            </div>
          </div>
        </div>
      )}

      {appModal && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Choose an app">
          <div className="modal-card">
            <h2>Choose an app</h2>
            <input
              value={appSearch}
              onChange={(e) => setAppSearch(e.target.value)}
              placeholder="Search 2,000+ apps (Calendly, HubSpot, Shopify...)"
              aria-label="Search apps"
            />
            <ul className="list">
              {APP_PICKER.filter((ap) => !appSearch.trim() || ap.name.toLowerCase().includes(appSearch.toLowerCase()) || ap.desc.toLowerCase().includes(appSearch.toLowerCase())).map((ap) => (
                <li key={ap.name} className="client-row">
                  <div className="client-main">
                    <strong>{ap.name}</strong>
                    <div className="muted">{ap.desc}</div>
                  </div>
                  <span className="tag">Coming soon</span>
                </li>
              ))}
              {APP_PICKER.filter((ap) => !appSearch.trim() || ap.name.toLowerCase().includes(appSearch.toLowerCase()) || ap.desc.toLowerCase().includes(appSearch.toLowerCase())).length === 0 && (
                <li className="muted">No apps match &ldquo;{appSearch}&rdquo;.</li>
              )}
            </ul>
            <p className="muted small">Real app connections arrive in Phase 3 — for now, note the app in &ldquo;What should your agent do?&rdquo; on the Integrations tab.</p>
            <div className="modal-actions">
              <button className="btn primary" onClick={() => setAppModal(false)}>Close</button>
            </div>
          </div>
        </div>
      )}

      {botOpen && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="Bot Builder">
          <div className="modal-card wide-modal">
            <div className="modal-head">
              <h2>Bot Builder</h2>
              <button
                className="btn small"
                onClick={() => {
                  if (!botGoal.trim()) setBotGoal(suggestGoal(industry, businessName, 'chat'));
                  if (!botPersonality.trim()) setBotPersonality(`A friendly, helpful assistant for ${businessName}. Polite, concise, and always helpful.`);
                  setMsg('Auto-filled from the industry template — review and edit before saving.');
                }}
              >
                Auto-Fill with AI
              </button>
            </div>
            <div className="tabs" role="tablist" aria-label="Bot Builder sections">
              {([
                ['setup', 'Bot Setup'],
                ['goals', 'Bot Goals'],
                ['settings', 'Chat Settings'],
                ['appearance', 'Appearance'],
              ] as const).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  aria-selected={botTab === tab}
                  className={`tab ${botTab === tab ? 'active' : ''}`}
                  onClick={() => setBotTab(tab)}
                >
                  {label}
                </button>
              ))}
            </div>

            {botTab === 'setup' && (
              <div className="form-grid">
                <label>Bot Name
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sarah" />
                </label>
                <label>Business Name
                  <input value={botBusinessName} onChange={(e) => setBotBusinessName(e.target.value)} />
                </label>
                <label>Business Website
                  <input value={botWebsite} onChange={(e) => setBotWebsite(e.target.value)} placeholder="https://yourwebsite.com" />
                </label>
                <label>Wait Time Before Responding
                  <select value={botWaitTime} onChange={(e) => setBotWaitTime(e.target.value)} aria-label="Wait Time Before Responding">
                    {WAIT_TIMES.map((w) => <option key={w}>{w}</option>)}
                  </select>
                </label>
                <label>Response Settings
                  <select value={botAnswerStyle} onChange={(e) => setBotAnswerStyle(e.target.value)} aria-label="Response Settings">
                    {ANSWER_STYLES.map((s) => <option key={s}>{s}</option>)}
                  </select>
                </label>
              </div>
            )}

            {botTab === 'goals' && (
              <>
                <label className="block">LLM Model
                  <select value={botLlmModel} onChange={(e) => setBotLlmModel(e.target.value)} aria-label="Bot LLM Model">
                    {BOT_LLM_MODELS.map((m) => <option key={m}>{m}</option>)}
                  </select>
                </label>
                <label className="block">Personality
                  <textarea rows={3} value={botPersonality} onChange={(e) => setBotPersonality(e.target.value)} placeholder="e.g. Friendly, warm, and professional — like the best receptionist." aria-label="Bot personality" />
                </label>
                <label className="block">Goal
                  <textarea rows={3} value={botGoal} onChange={(e) => setBotGoal(e.target.value)} placeholder="What should this chatbot achieve for visitors?" aria-label="Bot goal" />
                </label>
                <label className="block">Additional Information
                  <textarea rows={3} value={botAdditionalInfo} onChange={(e) => setBotAdditionalInfo(e.target.value)} placeholder="Anything else the chatbot should know." aria-label="Additional information" />
                </label>
              </>
            )}

            {botTab === 'settings' && (
              <>
                <label className="block">Greeting (first message visitors see)
                  <input value={firstMessage} onChange={(e) => setFirstMessage(e.target.value)} aria-label="Chat greeting" />
                </label>
                <label className="block">Offline message (shown when the business is closed)
                  <textarea rows={2} value={botOfflineMessage} onChange={(e) => setBotOfflineMessage(e.target.value)} aria-label="Offline message" />
                </label>
                <label className="check-item">
                  <input type="checkbox" checked={botLeadCapture} onChange={(e) => setBotLeadCapture(e.target.checked)} aria-label="Capture leads from chat" />
                  Capture leads from chat (ask for name and phone during a booking)
                </label>
              </>
            )}

            {botTab === 'appearance' && (
              <>
                <h3>Color Theme</h3>
                <div className="theme-grid">
                  {WIDGET_THEMES.map((t) => (
                    <button
                      key={t.name}
                      type="button"
                      className={`theme-swatch ${widget.theme === t.name ? 'selected' : ''}`}
                      onClick={() => setWidget({ ...widget, theme: t.name, shade: t.color })}
                      aria-pressed={widget.theme === t.name}
                    >
                      <span className="swatch-dot" style={{ background: t.color }} aria-hidden="true" />
                      {t.name}
                    </button>
                  ))}
                </div>
                {widget.theme === 'Custom' && (
                  <label className="block">Custom color
                    <input type="color" value={widget.customColor || '#111111'} onChange={(e) => setWidget({ ...widget, customColor: e.target.value, shade: e.target.value })} aria-label="Custom theme color" />
                  </label>
                )}
                <h3 style={{ marginTop: 16 }}>Widget Size</h3>
                <div className="mode-toggle">
                  {(['compact', 'normal', 'large', 'custom'] as WidgetSize[]).map((s) => (
                    <button key={s} className={`btn small ${widget.size === s ? 'primary' : ''}`} onClick={() => setWidget({ ...widget, size: s })}>
                      {s === 'compact' ? 'Compact' : s === 'normal' ? 'Normal' : s === 'large' ? 'Large' : 'Custom'}
                    </button>
                  ))}
                </div>
                {widget.size === 'custom' && (
                  <label className="block">Custom width (px)
                    <input type="number" min={280} max={480} value={widget.customWidth ?? 360} onChange={(e) => setWidget({ ...widget, customWidth: Number(e.target.value) })} aria-label="Custom widget width" />
                  </label>
                )}
                <h3 style={{ marginTop: 16 }}>Icon</h3>
                <div className="mode-toggle">
                  {(['doodle', 'bubbles', 'phone', 'upload'] as WidgetIcon[]).map((ic) => (
                    <button key={ic} className={`btn small ${widget.icon === ic ? 'primary' : ''}`} onClick={() => setWidget({ ...widget, icon: ic })}>
                      {ic === 'doodle' ? 'Doodle' : ic === 'bubbles' ? 'Bubbles' : ic === 'phone' ? 'Phone' : 'Upload'}
                    </button>
                  ))}
                </div>
                {widget.icon === 'upload' && (
                  <label className="block">Upload your icon
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const reader = new FileReader();
                        reader.onload = () => setWidget({ ...widget, iconUrl: String(reader.result) });
                        reader.readAsDataURL(file);
                      }}
                    />
                  </label>
                )}
                <h3 style={{ marginTop: 16 }}>Position</h3>
                <div className="mode-toggle">
                  <button className={`btn small ${widget.position !== 'left' ? 'primary' : ''}`} onClick={() => setWidget({ ...widget, position: 'right' })}>Bottom Right</button>
                  <button className={`btn small ${widget.position === 'left' ? 'primary' : ''}`} onClick={() => setWidget({ ...widget, position: 'left' })}>Bottom Left</button>
                </div>
                <label className="block" style={{ marginTop: 14 }}>Avatar image
                  <input type="file" accept="image/*" onChange={(e) => onAvatarFile(e.target.files?.[0])} />
                </label>
              </>
            )}

            <div className="modal-actions">
              <button className="btn ghost" onClick={() => setBotOpen(false)}>Cancel</button>
              <button className="btn primary" onClick={() => { save(); setBotOpen(false); }}>Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
