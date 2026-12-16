import { useEffect, useRef, useState } from 'react';
import type { Agent, AgentStatus, ChatMessage, Client, DataField, DemoCall, KnowledgeSource, Lead, SmsAction, TransferAction, VoiceProvider, WidgetIcon, WidgetSize, WidgetThemeName } from '../lib/types';
import { WIDGET_THEMES, widgetThemeColor } from '../lib/types';
import { INDUSTRIES, generateSystemPrompt, industryTemplate, suggestGoal } from '../lib/industries';
import { portalInviteText, waDigits } from '../lib/clientShare';
import ChatWidget from './ChatWidget';
import { buildDemoFromUrl } from '../lib/websiteDemo';
import { TIMEZONES } from '../lib/config';
import { trainingChecklist } from '../lib/brain';
import { clampCustomWidth, escapeHtmlAttr, savedWebsiteUrl } from '../lib/chatbot';
import { clearStudioDraft, loadStudioDraft, saveStudioDraft } from '../lib/drafts';
import { formatKnowledgeItems, parseKnowledgeItems } from '../lib/knowledge';
import { contactsToCsv, parseContactsCsv } from '../lib/contactsCsv';
import type { KnowledgeChannel } from '../lib/types';
import { TutorialVideo } from './TutorialVideo';
import { demoTestLinkFor } from '../lib/demoLinks';

interface Props {
  agent: Agent;
  client: Client | undefined;
  sources: KnowledgeSource[];
  leads: Lead[];
  chats: ChatMessage[];
  calls: DemoCall[];
  onSave: (a: Agent) => Promise<boolean> | void;
  onSetStatus: (agentId: string, status: AgentStatus) => Promise<boolean> | void;
  onUpdateSource?: (s: KnowledgeSource) => void;
  onAddContact?: (name: string, phone: string, note: string) => void;
  onAddSource: (s: Omit<KnowledgeSource, 'id' | 'demo'>) => void;
  onToggleSource: (id: string) => void;
  onDeleteSource: (id: string) => void;
  onOpenWidget: (clientId: string, agentId?: string) => void;
  onOpenCall: (clientId: string, agentId?: string) => void;
  onOpenPortal: (clientId: string) => void;
  onOpenDialer?: (clientId: string, agentId?: string) => void;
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

// Worldwide timezone list lives in lib/config (target markets first).
const LANGUAGES = ['English', 'Spanish', 'French', 'German', 'Arabic', 'Urdu', 'Hindi'];
import { resolveGeminiModel, GEMINI_MODELS } from '../lib/gemini';

// Only models this app can actually call (Gemini API). Batch 9: the old
// list (GPT-4.1, Claude, ...) was display-only — the code always called
// Gemini — so those choices are gone. The model picked here is the model
// the agent's answers really come from (chatbot.ts → askGeminiDetailed).
const LLM_MODEL_LABELS: Record<string, string> = {
  'gemini-3.5-flash-lite': 'Gemini 3.5 Flash-Lite (recommended)',
  'gemini-3.1-flash-lite': 'Gemini 3.1 Flash-Lite (fastest)',
  'gemini-flash-lite-latest': 'Gemini Flash-Lite (latest)',
};
const LLM_MODELS: { value: string; label: string }[] = GEMINI_MODELS.map((value) => ({
  value, label: LLM_MODEL_LABELS[value] ?? value,
}));
const BOT_LLM_MODELS: { value: string; label: string }[] = LLM_MODELS;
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

function formatAtDisplay(at: string): string {
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? at : d.toLocaleString('en-GB');
}

function responsivenessLabel(v: number): string {
  return v < 34 ? 'Fast' : v < 67 ? 'Balanced' : 'Thoughtful';
}

export default function AgentStudio(p: Props) {
  const a = p.agent;
  // Unsaved-edit draft restore (2026-12-13): leaving the app or a
  // reload no longer wipes studio/chatbot-builder work in progress.
  const [savedDraft] = useState<Record<string, unknown> | null>(() => loadStudioDraft(a.id));
  const dv = <T,>(key: string, fallback: T): T =>
    savedDraft && savedDraft[key] !== undefined ? (savedDraft[key] as T) : fallback;
  const [studioTab, setStudioTab] = useState<StudioTab>(() => {
    const saved = dv<string>('studioTab', 'agent');
    return STUDIO_TABS.some((t) => t.tab === saved) ? (saved as StudioTab) : 'agent';
  });
  const [expandedCall, setExpandedCall] = useState<string | null>(null);
  const [name, setName] = useState(() => dv('name', a.name));
  const [industry, setIndustry] = useState(() => dv('industry', a.industry));
  const [agentType, setAgentType] = useState(() => dv('agentType', a.agentType));
  const [voiceGoal, setVoiceGoal] = useState(() => dv('voiceGoal', a.voiceGoal));
  const [chatbotGoal, setChatbotGoal] = useState(() => dv('chatbotGoal', a.chatbotGoal));
  const [firstMessage, setFirstMessage] = useState(() => dv('firstMessage', a.firstMessage));
  const [systemPrompt, setSystemPrompt] = useState(() => dv('systemPrompt', a.systemPrompt));
  const [knowledge, setKnowledge] = useState(() => dv('knowledge', a.knowledge));
  const [personalityDefault, setPersonalityDefault] = useState(() => dv('personalityDefault', a.personalityDefault));
  const [timezone, setTimezone] = useState(() => dv('timezone', a.timezone));
  const [language, setLanguage] = useState(() => dv('language', a.language));
  const [llmModel, setLlmModel] = useState(() => resolveGeminiModel(dv('llmModel', a.llmModel)));
  const [responsiveness, setResponsiveness] = useState(() => dv('responsiveness', a.responsiveness));
  const [voiceProvider, setVoiceProvider] = useState<VoiceProvider>(() => dv('voiceProvider', a.voiceProvider));
  const [voiceName, setVoiceName] = useState(() => dv('voiceName', a.voiceName));
  const [voiceSearch, setVoiceSearch] = useState('');
  const [fields, setFields] = useState<DataField[]>(() => structuredClone(dv('fields', a.dataFields)));
  const [customLabel, setCustomLabel] = useState('');
  const [widget, setWidget] = useState(() => structuredClone(dv('widget', a.widget)));
  // SECURITY (Batch 9 correction): no API-key fields exist in this
  // studio. A seller's LLM/voice key must never be typed into, stored in,
  // or sent from this browser — keys live only in encrypted server-side
  // storage behind a server proxy (Phase 2, not built yet). llmKey and
  // voiceKey are always saved as '' below; old saved values are scrubbed
  // on load in store.ts. Only has_llm_key / has_voice_key booleans are
  // ever written to Supabase (data.ts), never a key value.
  const [transferPhone, setTransferPhone] = useState(() => dv('transferPhone', a.transferPhone ?? ''));
  const [smsEnabled, setSmsEnabled] = useState(() => dv('smsEnabled', a.smsEnabled ?? false));
  const [msg, setMsg] = useState('');
  const [srcTitle, setSrcTitle] = useState('');
  const [srcBody, setSrcBody] = useState('');
  const [srcUrl, setSrcUrl] = useState('');
  const [srcUrlTitle, setSrcUrlTitle] = useState('');
  const [copied, setCopied] = useState('');
  const [showDataModal, setShowDataModal] = useState(false);
  // Call Transfer / SMS actions (kept on the agent; in real mode they are
  // not yet a DB column, so they live in memory for this session).
  const [transferActions, setTransferActions] = useState<TransferAction[]>(() => dv('transferActions', a.transferActions || []));
  const [smsActions, setSmsActions] = useState<SmsAction[]>(() => dv('smsActions', a.smsActions || []));
  const [newTransferName, setNewTransferName] = useState('');
  const [newTransferPhone, setNewTransferPhone] = useState('');
  const [newSmsName, setNewSmsName] = useState('');
  const [newSmsMessage, setNewSmsMessage] = useState('');
  const [sendConfirmation, setSendConfirmation] = useState(() => dv('smsEnabled', a.smsEnabled ?? false));
  // Knowledge Base
  const [kbSearch, setKbSearch] = useState('');
  const [kbMode, setKbMode] = useState<'list' | 'url' | 'files' | 'text' | 'library'>('list');
  // Integrations
  const [appModal, setAppModal] = useState(false);
  const [appSearch, setAppSearch] = useState('');
  const [integrationRequest, setIntegrationRequest] = useState(() => dv('integrationRequest', a.integrationRequest || ''));
  // Bot Builder (Chatbot Builder modal)
  const [botOpen, setBotOpen] = useState(false);
  const [botTab, setBotTab] = useState<'setup' | 'goals' | 'settings' | 'appearance'>(() => {
    const saved = dv<string>('botTab', 'setup');
    return saved === 'goals' || saved === 'settings' || saved === 'appearance' ? saved : 'setup';
  });
  // Chatbot Builder live preview (Fix Batch 8): the real ChatWidget,
  // overlaid on the client's website, using the UNSAVED local edits
  // (name / greeting / widget) so Bot Builder changes show here at once.
  // Preview chat is local only — it never creates a real lead or chat.
  const [previewMessages, setPreviewMessages] = useState<ChatMessage[]>([]);
  const [previewNote, setPreviewNote] = useState('');
  const [previewSite, setPreviewSite] = useState<'live' | 'sample'>('live');
  const [siteLoaded, setSiteLoaded] = useState(false);
  const [siteBlocked, setSiteBlocked] = useState(false);
  // Knowledge Base "Add URL" read state — the URL is actually read now
  // (Batch 8), not parked for later.
  const [readingUrl, setReadingUrl] = useState(false);
  const [kbUrlError, setKbUrlError] = useState('');
  const [kbPaste, setKbPaste] = useState('');
  const [botBusinessName, setBotBusinessName] = useState(() => dv('botBusinessName', p.client?.businessName ?? 'Business'));
  const [botWebsite, setBotWebsite] = useState(() => dv('botWebsite', p.client?.website || a.website || ''));
  const [botWaitTime, setBotWaitTime] = useState(() => dv('botWaitTime', a.botWaitTime || 'Instant'));
  const [botAnswerStyle, setBotAnswerStyle] = useState(() => dv('botAnswerStyle', a.botAnswerStyle || 'Friendly & concise'));
  const [botLlmModel, setBotLlmModel] = useState(() => resolveGeminiModel(dv('botLlmModel', a.botLlmModel || a.llmModel)));
  const [botPersonality, setBotPersonality] = useState(() => dv('botPersonality', a.botPersonality || ''));
  const [botGoal, setBotGoal] = useState(() => dv('botGoal', a.botGoal || a.chatbotGoal || ''));
  const [botAdditionalInfo, setBotAdditionalInfo] = useState(() => dv('botAdditionalInfo', a.botAdditionalInfo || ''));
  const [botOfflineMessage, setBotOfflineMessage] = useState(() => dv('botOfflineMessage', a.botOfflineMessage || "We're away right now — leave a message and we'll get back to you."));
  const [botLeadCapture, setBotLeadCapture] = useState(() => dv('botLeadCapture', a.botLeadCapture ?? true));
  // Modal cancel snapshots: Cancel must actually cancel.
  const [dataSnapshot, setDataSnapshot] = useState<DataField[] | null>(null);
  const [botSnapshot, setBotSnapshot] = useState<Record<string, unknown> | null>(null);
  const [kbEditId, setKbEditId] = useState<string | null>(null);
  const [kbEditTitle, setKbEditTitle] = useState('');
  const [kbEditContent, setKbEditContent] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactNote, setContactNote] = useState('');

  // Autosave unsaved edits (debounced) so navigation away / reload
  // restores them; Save clears the draft.
  useEffect(() => {
    const t = window.setTimeout(() => {
      saveStudioDraft(a.id, {
        studioTab, name, industry, agentType, voiceGoal, chatbotGoal,
        firstMessage, systemPrompt, knowledge, personalityDefault,
        timezone, language, llmModel, responsiveness, voiceProvider,
        voiceName, fields, widget, transferPhone, smsEnabled,
        transferActions, smsActions, integrationRequest, botWaitTime,
        botAnswerStyle, botLlmModel, botPersonality, botGoal,
        botAdditionalInfo, botOfflineMessage, botLeadCapture,
        botBusinessName, botWebsite, botTab,
      });
    }, 300);
    return () => window.clearTimeout(t);
  }, [a.id, studioTab, name, industry, agentType, voiceGoal, chatbotGoal,
    firstMessage, systemPrompt, knowledge, personalityDefault, timezone,
    language, llmModel, responsiveness, voiceProvider, voiceName, fields,
    widget, transferPhone, smsEnabled, transferActions, smsActions,
    integrationRequest, botWaitTime, botAnswerStyle, botLlmModel,
    botPersonality, botGoal, botAdditionalInfo, botOfflineMessage, botLeadCapture,
    botBusinessName, botWebsite, botTab]);

  const businessName = p.client?.businessName ?? 'Business';
  const mySources = p.sources.filter((s) => s.agentId === a.id);
  const statusLabel = a.status === 'active' ? 'Active' : a.status === 'paused' ? 'Paused' : 'Draft';
  const initials = name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
  const contacts = Array.from(
    new Map(p.leads.map((l) => [l.phone, l])).values(),
  );

  // Live-preview agent: ALL unsaved local edits (agent + Bot Builder), so
  // the preview behaves exactly like the saved bot will — wait time,
  // offline message, lead capture, goals, personality, model, data
  // fields, prompt, language, timezone and transfer number included.
  const previewBusinessName = botBusinessName.trim() || businessName;
  const previewAgent: Agent = {
    ...a,
    // Preview is the seller testing their own draft — never "Away".
    status: 'active',
    active: true,
    name,
    firstMessage,
    greeting: firstMessage,
    knowledge,
    widget: { ...widget, customWidth: clampCustomWidth(widget.customWidth) },
    industry,
    agentType,
    voiceGoal,
    chatbotGoal,
    systemPrompt,
    personalityDefault,
    language,
    timezone,
    llmModel,
    responsiveness,
    dataFields: fields,
    transferPhone: transferActions[0]?.phone || transferPhone.trim(),
    botWaitTime,
    botOfflineMessage,
    botLeadCapture,
    botGoal,
    botPersonality,
    botAdditionalInfo,
    botAnswerStyle,
    botLlmModel,
  };
  // Only a real SAVED website is iframed as the "live site" — a domain is
  // never guessed from the business name. No saved URL = sample site.
  const previewSiteUrl = savedWebsiteUrl(p.client?.website || a.website);
  const hasLiveSite = previewSiteUrl !== '';
  const effectivePreviewSite: 'live' | 'sample' = hasLiveSite ? previewSite : 'sample';
  const previewSiteFacts = knowledge.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4);
  const siteLoadedRef = useRef(false);
  // Most real websites block being embedded (X-Frame-Options / CSP), so
  // the live frame may stay blank. If it has not loaded in 6 seconds, fall
  // back to a sample of the same site built from its own facts — the
  // widget on top is live either way, and the switch is shown honestly.
  useEffect(() => {
    siteLoadedRef.current = false;
    setSiteLoaded(false);
    setSiteBlocked(false);
    if (effectivePreviewSite !== 'live' || !previewSiteUrl) return;
    const t = window.setTimeout(() => {
      if (!siteLoadedRef.current) setSiteBlocked(true);
    }, 6000);
    return () => window.clearTimeout(t);
  }, [effectivePreviewSite, previewSiteUrl]);

  // Knowledge Base "Add URL" (Fix Batch 8): read the page NOW and save
  // its facts as the source content, so the chatbot can answer from them.
  // A page that cannot be read is not saved as an empty source.
  async function readKbUrl() {
    const url = srcUrl.trim();
    if (!url) { setMsg('A URL is required.'); return; }
    setReadingUrl(true);
    setKbUrlError('');
    setMsg('Reading the website…');
    const result = await buildDemoFromUrl(url, businessName);
    setReadingUrl(false);
    if (result.ok) {
      p.onAddSource({ agentId: a.id, kind: 'url', title: srcUrlTitle.trim() || 'Website', content: result.lines.join('\n'), url: result.url, enabled: true });
      setSrcUrl('');
      setSrcUrlTitle('');
      setKbMode('list');
      setMsg(`${result.lines.length} facts read from the website — the chatbot can answer from them now.`);
    } else {
      // Paste fallback stays right here under the URL box, with the reason.
      setKbUrlError(result.reason);
      setMsg(`${result.reason} Paste the site text in the box below instead.`);
    }
  }

  function buildAgent(status: AgentStatus = a.status): Agent {
    return {
      ...a,
      status,
      active: status === 'active',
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
      widget: { ...widget, customWidth: clampCustomWidth(widget.customWidth) },
      llmKey: '',
      voiceKey: '',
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
    };
  }

  function validateForPublish(): string | null {
    if (!firstMessage.trim()) return 'Add a greeting (first message) before publishing.';
    const hasKnowledge =
      parseKnowledgeItems(knowledge).length > 0 ||
      mySources.some((src) => src.enabled && src.content.trim());
    if (!hasKnowledge) {
      return 'Add business knowledge (Knowledge Base) before publishing — the agent must not answer from nothing.';
    }
    return null;
  }

  function applyClientEdits() {
    if (!p.onUpdateClient || !p.client) return;
    const businessName = botBusinessName.trim();
    const website = botWebsite.trim();
    const patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>> = {};
    if (businessName && businessName !== p.client.businessName) patch.businessName = businessName;
    if (website !== (p.client.website || '')) patch.website = website || undefined;
    if (Object.keys(patch).length > 0) p.onUpdateClient(p.client.id, patch);
  }

  async function save(): Promise<boolean> {
    const result = await p.onSave(buildAgent());
    if (result === false) {
      // Draft kept: the save did not confirm, so nothing is lost.
      setMsg('Save did not confirm — your draft is kept here. Check the error above and save again.');
      return false;
    }
    clearStudioDraft(a.id);
    applyClientEdits();
    setMsg(p.realMode ? 'Studio settings saved to your account.' : 'Studio settings saved. These settings will remain after you reload the page.');
    return true;
  }

  async function publish() {
    const problem = validateForPublish();
    if (problem) { setMsg(problem); return; }
    // Save first (with the published status), publish only after the
    // save confirms — never publish stale/unsaved edits.
    const saved = await p.onSave(buildAgent('active'));
    if (saved === false) {
      setMsg('Publish stopped: the save did not confirm, so the agent was not published. Your draft is kept.');
      return;
    }
    clearStudioDraft(a.id);
    applyClientEdits();
    const statusResult = await p.onSetStatus(a.id, 'active');
    setMsg(statusResult === false
      ? 'Settings saved, but publishing did not confirm — try Publish again.'
      : 'Agent published (Active).');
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
      setMsg('Voice preview is not available in this browser. Select a voice and save it; the actual provider voice is Setup pending (voice provider key).');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(`Hello! I am ${name}, the AI assistant for ${businessName}. I can help you with bookings and questions.`);
    const match = window.speechSynthesis.getVoices().find((v) => v.name.toLowerCase().includes(vName.toLowerCase()));
    if (match) u.voice = match;
    window.speechSynthesis.speak(u);
    setMsg(`Previewing "${vName}" using your browser voice. The actual ${voiceProvider} voice is Setup pending (seller voice key, server-side).`);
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

  function onIconFile(file: File | undefined) {
    if (!file) return;
    if (file.size > 400 * 1024) {
      setMsg('Please keep the icon under 400KB (in the demo, it is saved in your browser).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setWidget({ ...widget, iconUrl: String(reader.result) });
      setMsg('Icon applied. Click Save, then view it in the widget demo.');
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
    if (p.onOpenDialer) p.onOpenDialer(a.clientId, a.id);
    else p.onOpenCall(a.clientId, a.id);
  }

  const embedBase = `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, '')}`;
  // Demo sandbox: the agent exists only in this browser, so its test
  // link carries a sample snapshot and resolves anywhere; a real
  // website embed needs a real (signed-up, published) agent.
  const ownTestLink = p.realMode ? testLinkFor(a.id) : demoTestLinkFor(previewAgent, p.client);
  const embedSnippet = p.realMode
    ? `<script src="${escapeHtmlAttr(`${embedBase}widget.js`)}" data-agent="${escapeHtmlAttr(a.id)}" data-business="${escapeHtmlAttr(previewBusinessName)}" data-position="${escapeHtmlAttr(widget.position === 'left' ? 'left' : 'right')}" data-color="${escapeHtmlAttr(widgetThemeColor(widget))}" async></script>\n<!-- Opens the chat panel for this agent on the client website. Test it first in the widget demo: ${ownTestLink} -->`
    : `<!-- Sample demo link — opens this agent's test page in any browser. A real website embed snippet is created after signup, when the agent is published. -->\n<a href="${escapeHtmlAttr(ownTestLink)}">Chat with ${escapeHtmlAttr(name)} (sample demo)</a>`;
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
          <div className="studio-top-right">
            <button className="btn" onClick={openDialer}>Dialer</button>
            {p.onOpenAdvanced && <button className="btn" onClick={p.onOpenAdvanced}>Advanced</button>}
            <button className="btn" onClick={() => void doCopy('Test link', ownTestLink).then(() => {
              if (a.status !== 'active') {
                setCopied(`Test link copied. Note: this agent is ${a.status} — the link shows a paused card until you Publish it.`);
              }
            })}>Test Link</button>
            <button className="btn primary" disabled={a.status === 'active'} onClick={() => void publish()}>{a.status === 'active' ? 'Published' : 'Publish'}</button>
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
                <button className="btn small" onClick={() => { setVoiceGoal(suggestGoal(industry, businessName, 'voice')); setChatbotGoal(suggestGoal(industry, businessName, 'chat')); setMsg('Template suggestion applied (no API call) — edit as needed.'); }}>
                  Let AI Suggest
                </button>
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
                  <button className="btn" onClick={() => { setDataSnapshot(structuredClone(fields)); setShowDataModal(true); }}>Data</button>
                  <p className="muted small">
                    {fields.filter((f) => f.enabled).length} of {fields.length} fields enabled.
                  </p>
                </div>
                <label>Timezone
                  <select value={timezone} onChange={(e) => setTimezone(e.target.value)} aria-label="Timezone">
                    {[...new Set([timezone, ...TIMEZONES])].map((t) => <option key={t}>{t}</option>)}
                  </select>
                </label>
                <label>Language
                  <select value={language} onChange={(e) => setLanguage(e.target.value)} aria-label="Language">
                    {LANGUAGES.map((l) => <option key={l}>{l}</option>)}
                  </select>
                </label>
                <label>LLM Model
                  <select value={llmModel} onChange={(e) => setLlmModel(resolveGeminiModel(e.target.value))} aria-label="LLM Model">
                    {LLM_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
                  </select>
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
              <p className="muted small">Preview uses your browser voice. Real {voiceProvider} voice: Setup pending.</p>
            </div>

            <div className="card wide">
              <h2>API Keys (seller's own)</h2>
              <p className="muted">Platform AI included. Own Gemini key: add in Settings — stored encrypted server-side, never shown in this browser. Voice keys: Setup pending.</p>
            </div>
          </>
        )}

        {studioTab === 'sms' && (
          <div className="card wide">
            <h2>Advanced Actions Configuration</h2>
            <p className="muted">Transfer to a human on request; SMS after a booking/order.</p>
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
                  <label>Phone number<input value={newTransferPhone} onChange={(e) => setNewTransferPhone(e.target.value)} placeholder="e.g. +44 20 7946 0958" /></label>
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
            <p className="muted small">Live transfer/SMS: Setup pending until telephony connects. Actions are saved and used in test calls.</p>
          </div>
        )}

        {studioTab === 'integrations' && (
          <div className="card wide">
            <h2>Connect your apps</h2>
            <p className="muted">Connect the tools the business already uses.</p>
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
                <button className="btn small" onClick={() => { setDataSnapshot(structuredClone(fields)); setShowDataModal(true); }}>Edit fields</button>
              </div>
              <div className="card">
                <h3>Your connections</h3>
                <p className="muted">No apps connected yet — real connections arrive in Phase 3.</p>
                <button className="btn small" onClick={() => setAppModal(true)}>+ Connect an app</button>
              </div>
            </div>
            <h3 style={{ marginTop: 18 }}>Give your agent access to your apps</h3>
            <p className="muted">Pick an app and describe the task — e.g. check Calendly slots, add leads to a Google Sheet.</p>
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
            <p className="muted small">Saved with the agent; active once the app connects (Phase 3).</p>
          </div>
        )}

        {studioTab === 'knowledge' && (
          <div className="card wide">
            <h2>Knowledge Base</h2>
            <p className="muted">Answers use base knowledge + enabled sources. Website URLs are read immediately.</p>
            {(() => {
              const training = trainingChecklist({
                knowledge,
                firstMessage,
                transferPhone,
                bookingFieldCount: fields.filter((f) => f.enabled).length,
              });
              return (
                <div className="card" style={{ margin: '14px 0' }}>
                  <h3>Agent training — {training.score}% ready</h3>
                  <p className="muted small">Call agent and chatbot share this brain — answers only from these facts, never inventing prices/timings.</p>
                  <ul className="list">
                    {training.checks.map((c) => (
                      <li key={c.label}>
                        {c.ok ? '✓' : '○'} {c.label}
                        {!c.ok && <span className="muted small"> — {c.hint}</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })()}
            <input
              value={kbSearch}
              onChange={(e) => setKbSearch(e.target.value)}
              placeholder="Search Knowledge Base..."
              aria-label="Search Knowledge Base"
            />
            <div className="grid2" style={{ marginTop: 14 }}>
              <button className="card kb-add-card" onClick={() => setKbMode('url')}>
                <h3>Add URL</h3>
                <p className="muted">Read a website page into knowledge.</p>
              </button>
              <button className="card kb-add-card" onClick={() => setKbMode('files')}>
                <h3>Add Files</h3>
                <p className="muted">Upload a .txt or .md file — menus, price lists, policies.</p>
              </button>
              <button className="card kb-add-card" onClick={() => setKbMode('text')}>
                <h3>Create Text</h3>
                <p className="muted">Write facts and Q&amp;A lines.</p>
              </button>
              <button className="card kb-add-card" onClick={() => setKbMode('library')}>
                <h3>Add from Library</h3>
                <p className="muted">Ready-made pack for this industry.</p>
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
                  <button className="btn small" disabled={readingUrl} onClick={readKbUrl}>{readingUrl ? 'Reading website…' : 'Read Website & Add Source'}</button>
                  <button className="btn small ghost" onClick={() => setKbMode('list')}>Cancel</button>
                </div>
                <p className="muted small">Read now; if blocked, a paste box appears.</p>
                {kbUrlError && (
                  <div className="kb-paste-fallback">
                    <p className="err">Could not read that page: {kbUrlError}</p>
                    <label className="block">Paste the website text here instead
                      <textarea rows={5} value={kbPaste} onChange={(e) => setKbPaste(e.target.value)} placeholder="Paste services, prices, opening hours…" aria-label="Paste website text" />
                    </label>
                    <div className="cta-row">
                      <button className="btn small" onClick={() => { if (!kbPaste.trim()) { setMsg('Paste some text first.'); return; } p.onAddSource({ agentId: a.id, kind: 'text', title: srcUrlTitle.trim() || 'Website (pasted)', content: kbPaste.trim(), url: srcUrl.trim(), enabled: true }); setKbPaste(''); setKbUrlError(''); setSrcUrl(''); setSrcUrlTitle(''); setKbMode('list'); setMsg('Pasted text added as knowledge.'); }}>Add Pasted Text as Knowledge</button>
                    </div>
                  </div>
                )}
              </div>
            )}
            {kbMode === 'files' && (
              <div className="card" style={{ marginTop: 14 }}>
                <h3>Add Files</h3>
                <p className="muted">Choose a .txt or .md file.</p>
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
                <p className="muted">Add a pack, then edit it.</p>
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

            <h3 style={{ marginTop: 18 }}>BASE KNOWLEDGE ITEMS</h3>
            <p className="muted small">Voice, chat, or both. Edit, then Save Studio Settings.</p>
            <ul className="list">
              {parseKnowledgeItems(knowledge).map((item, idx) => (
                <li key={idx} className="client-row">
                  <div className="client-main">
                    <input
                      value={item.question}
                      placeholder="Question (optional)"
                      aria-label={`Knowledge question ${idx + 1}`}
                      onChange={(e) => {
                        const items = parseKnowledgeItems(knowledge);
                        items[idx] = { ...items[idx], question: e.target.value };
                        setKnowledge(formatKnowledgeItems(items));
                      }}
                    />
                    <input
                      value={item.answer}
                      placeholder="Answer / fact"
                      aria-label={`Knowledge answer ${idx + 1}`}
                      onChange={(e) => {
                        const items = parseKnowledgeItems(knowledge);
                        items[idx] = { ...items[idx], answer: e.target.value };
                        setKnowledge(formatKnowledgeItems(items));
                      }}
                    />
                  </div>
                  <div className="row-actions">
                    <select
                      value={item.channel}
                      aria-label={`Knowledge channel ${idx + 1}`}
                      onChange={(e) => {
                        const items = parseKnowledgeItems(knowledge);
                        items[idx] = { ...items[idx], channel: e.target.value as KnowledgeChannel };
                        setKnowledge(formatKnowledgeItems(items));
                      }}
                    >
                      <option value="both">Voice + Chat</option>
                      <option value="voice">Voice only</option>
                      <option value="chat">Chat only</option>
                    </select>
                    <button className="btn small ghost" onClick={() => {
                      const items = parseKnowledgeItems(knowledge).filter((_, i) => i !== idx);
                      setKnowledge(formatKnowledgeItems(items));
                    }}>Remove</button>
                  </div>
                </li>
              ))}
              {parseKnowledgeItems(knowledge).length === 0 && (
                <li className="empty-state">No base knowledge yet — add Q&amp;A in Agent settings or a source below.</li>
              )}
            </ul>
            <button className="btn small" onClick={() => setKnowledge(knowledge ? `${knowledge}\nQ: New question A: Answer` : 'Q: New question A: Answer')}>Add knowledge item</button>

            <h3 style={{ marginTop: 18 }}>KNOWLEDGE BASE ITEMS</h3>
            <ul className="list">
              {mySources
                .filter((s) => !kbSearch.trim() || s.title.toLowerCase().includes(kbSearch.toLowerCase()) || s.content.toLowerCase().includes(kbSearch.toLowerCase()))
                .map((s) => (
                  <li key={s.id} className="client-row">
                    <div className="client-main">
                      <strong>{s.title}</strong> <span className="tag">{s.kind === 'text' ? 'Text' : s.kind === 'url' ? 'URL' : 'File'}</span> {s.demo && <span className="tag">Demo</span>}
                      <div className="muted">{s.kind === 'url' ? (s.content.trim() ? `${s.url} — ${s.content.split('\n').filter(Boolean).length} facts read, used in answers` : `${s.url} — not read yet`) : s.content.slice(0, 120)}</div>
                    </div>
                    <div className="row-actions">
                      <select
                        value={s.channel ?? 'both'}
                        aria-label={`Source channel ${s.title}`}
                        onChange={(e) => p.onUpdateSource?.({ ...s, channel: e.target.value as KnowledgeChannel })}
                      >
                        <option value="both">Voice + Chat</option>
                        <option value="voice">Voice only</option>
                        <option value="chat">Chat only</option>
                      </select>
                      <button className="btn small" onClick={() => { setKbEditId(s.id); setKbEditTitle(s.title); setKbEditContent(s.content); }}>Edit</button>
                      <button className="btn small" onClick={() => p.onToggleSource(s.id)}>{s.enabled ? 'ON — Turn Off' : 'OFF — Turn On'}</button>
                      <button className="btn small ghost" onClick={() => p.onDeleteSource(s.id)}>Delete</button>
                    </div>
                    {kbEditId === s.id && (
                      <div className="card" style={{ width: '100%', marginTop: 8 }}>
                        <label className="block">Title<input value={kbEditTitle} onChange={(e) => setKbEditTitle(e.target.value)} /></label>
                        <label className="block">Content<textarea rows={4} value={kbEditContent} onChange={(e) => setKbEditContent(e.target.value)} /></label>
                        <div className="cta-row">
                          <button className="btn small primary" onClick={() => { p.onUpdateSource?.({ ...s, title: kbEditTitle.trim() || s.title, content: kbEditContent }); setKbEditId(null); setMsg('Knowledge source updated.'); }}>Save source</button>
                          <button className="btn small ghost" onClick={() => setKbEditId(null)}>Cancel</button>
                        </div>
                      </div>
                    )}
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
            <p className="muted">Preview of the client site with your widget — open it and test. Bot Builder changes show immediately; Save to keep them.</p>
            <div className="cta-row" style={{ marginBottom: 10 }}>
              <button className="btn primary" onClick={() => {
                setBotSnapshot({
                  name, botBusinessName, botWebsite, botWaitTime, botAnswerStyle,
                  botLlmModel, botPersonality, botGoal, botAdditionalInfo,
                  firstMessage, botOfflineMessage, botLeadCapture,
                  widget: structuredClone(widget),
                });
                setBotOpen(true);
              }}>Bot Builder</button>
              <button className="btn" onClick={() => p.onOpenWidget(a.clientId, a.id)}>Widget demo</button>
              <button className="btn small ghost" onClick={() => { setPreviewMessages([]); setPreviewNote(''); }}>Reset preview chat</button>
            </div>
            <div className="preview-site-toggle" role="group" aria-label="Preview website">
              <button className={`btn small ${effectivePreviewSite === 'live' ? 'primary' : ''}`} onClick={() => setPreviewSite('live')} disabled={!hasLiveSite} title={hasLiveSite ? undefined : 'Add and save the business website in Bot Builder first — no website is guessed from the business name.'}>Live site</button>
              <button className={`btn small ${effectivePreviewSite === 'sample' ? 'primary' : ''}`} onClick={() => setPreviewSite('sample')}>Sample site</button>
              {!hasLiveSite && <span className="muted small">No saved business website yet, so the sample site is shown.</span>}
              <span className="muted small">Current widget: {WIDGET_THEMES.find((t) => t.name === widget.theme)?.name ?? 'Classic'} theme · {widget.size} size · {widget.icon} icon · {widget.position === 'left' ? 'bottom left' : 'bottom right'}.</span>
            </div>
            <div className="chat-preview-wrap">
              <div className="site-preview-bar">
                <span className="site-dot" aria-hidden="true" />
                <span className="site-dot" aria-hidden="true" />
                <span className="site-dot" aria-hidden="true" />
                <span className="site-url">{hasLiveSite ? previewSiteUrl : 'Sample site — add and save the business website in Bot Builder to preview the live site'}</span>
                {hasLiveSite && <a className="site-open-link" href={previewSiteUrl} target="_blank" rel="noreferrer">Open live site ↗</a>}
              </div>
              {effectivePreviewSite === 'live' && !siteBlocked ? (
                <iframe
                  className="chat-preview-frame"
                  title={`${previewBusinessName} website preview`}
                  src={previewSiteUrl}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
                  loading="lazy"
                  onLoad={() => { siteLoadedRef.current = true; setSiteLoaded(true); }}
                />
              ) : (
                <div className="preview-site">
                  {effectivePreviewSite === 'live' && siteBlocked && (
                    <p className="muted small" style={{ margin: '0 0 10px' }}>Site blocks embedding — sample preview shown; the widget is live.</p>
                  )}
                  <header className="preview-site-head">
                    <strong>{previewBusinessName}</strong>
                    <nav aria-hidden="true"><span>Home</span><span>Services</span><span>Book</span><span>Contact</span></nav>
                  </header>
                  <div className="preview-site-hero">
                    <h3>Welcome to {previewBusinessName}</h3>
                    <p className="muted">{p.client?.city || '—'}{p.client?.phone ? ` · ${p.client.phone}` : ''} · {a.industry}</p>
                    <span className="btn small">Book now</span>
                  </div>
                  <div className="preview-site-services">
                    {previewSiteFacts.length > 0 ? (
                      previewSiteFacts.map((f) => (
                        <div key={f} className="card"><p className="small">{f}</p></div>
                      ))
                    ) : (
                      <div className="card"><p className="muted small">Services, prices and hours appear once knowledge is added (Knowledge Base).</p></div>
                    )}
                  </div>
                  <footer className="preview-site-foot muted small">
                    {previewBusinessName}{p.client?.phone ? ` · ${p.client.phone}` : ''}{p.client?.city ? ` · ${p.client.city}` : ''}
                  </footer>
                </div>
              )}
              <ChatWidget
                preview
                demoMode={!p.realMode}
                agent={previewAgent}
                businessName={previewBusinessName}
                messages={previewMessages}
                sources={mySources}
                onMessages={setPreviewMessages}
                onLead={(leadName, leadPhone) => setPreviewNote(`Preview lead captured: ${leadName} — ${leadPhone}. (Preview only — no lead was saved.)`)}
                accent={widgetThemeColor(widget)}
              />
            </div>
            {previewNote && <p className="ok">{previewNote}</p>}
            <p className="muted small">Live widget: greets, answers from knowledge, takes bookings. Save, then open Widget demo for the full page.</p>
          </div>
        )}

        {studioTab === 'conversations' && (
          <div className="card wide">
            <h2>Conversations</h2>
            <p className="muted">Chats and test calls for {businessName}. Live recordings: Setup pending.</p>
            {p.chats.length === 0 && p.calls.length === 0 && (
              <p className="empty-state">No conversations yet.</p>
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
                        <div className="muted small">{formatAtDisplay(c.at)} · {c.durationSec}s · Test call</div>
                        {c.recordingUrl ? (
                          <audio controls src={c.recordingUrl} preload="none" style={{ width: '100%', marginTop: 6 }}>
                            Your browser cannot play this recording.
                          </audio>
                        ) : (
                          <div className="muted small">Recording: Setup pending (real phone calls).</div>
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
                <h3>Chat transcripts</h3>
                <p className="muted small">
                  {p.chats.length} saved message{p.chats.length === 1 ? '' : 's'} from website widget
                  chats{p.chats.length > 50 ? ' — showing the latest 50' : ''}.
                </p>
                <div className="transcript">
                  {p.chats.slice(-50).map((m, i) => (
                    <div key={i} className={`bubble ${m.role}`}>
                      <strong>{m.role === 'agent' ? 'Agent' : 'Visitor'}: </strong>{m.text}
                      {m.at && (
                        <div className="muted small">
                          {Number.isNaN(new Date(m.at).getTime()) ? m.at : new Date(m.at).toLocaleString('en-GB')}
                        </div>
                      )}
                    </div>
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
              <p className="muted small">Google reviews: add the client\u2019s review link in Clients → Edit.</p>
            )}
            {p.leads.length === 0 ? (
              <p className="empty-state">No leads yet.</p>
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
                        <td>{formatAtDisplay(l.at)}</td>
                        {p.client?.reviewUrl && (waDigits(l.phone).length >= 7 ? (
                          <td>
                            <a className="btn small" href={`https://wa.me/${waDigits(l.phone)}?text=${encodeURIComponent(`Hello ${l.name}, thank you for visiting ${businessName}! If you had a good experience, please leave us a Google review here: ${p.client.reviewUrl}`)}`} target="_blank" rel="noreferrer">Ask for review</a>
                          </td>
                        ) : <td className="muted small">No WhatsApp number</td>)}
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
            <p className="muted">Built from captured leads — one entry per phone.</p>
            <div className="card">
              <h3>{businessName}</h3>
              <p className="muted">
                {p.client?.contactName ? `${p.client.contactName} · ` : ''}{p.client?.contactPhone || p.client?.phone || '—'}{p.client?.contactEmail ? ` · ${p.client.contactEmail}` : ''}
              </p>
              <p className="muted small">Business contact (from the client record).</p>
            </div>
            <div className="card">
              <h3>Add contact manually</h3>
              <div className="form-grid">
                <label>Name<input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="e.g. Sarah Smith" /></label>
                <label>Phone<input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} placeholder="+1 555 000 0000" /></label>
                <label>Note<input value={contactNote} onChange={(e) => setContactNote(e.target.value)} placeholder="Optional" /></label>
              </div>
              <div className="cta-row">
                <button className="btn small primary" onClick={() => {
                  if (!contactName.trim() || contactPhone.replace(/\D/g, '').length < 7) {
                    setMsg('Enter a contact name and a valid phone number.');
                    return;
                  }
                  p.onAddContact?.(contactName.trim(), contactPhone.trim(), contactNote.trim() || 'Added manually');
                  setContactName(''); setContactPhone(''); setContactNote('');
                  setMsg('Contact added.');
                }}>Add contact</button>
                <button className="btn small" disabled={contacts.length === 0} onClick={() => {
                  const csv = contactsToCsv(contacts.map((l) => ({ name: l.name, phone: l.phone, note: l.note })));
                  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
                  const link = document.createElement('a');
                  link.href = url;
                  link.download = 'contacts.csv';
                  link.click();
                  URL.revokeObjectURL(url);
                }}>Export CSV</button>
                <label className="btn small file-btn">Import CSV
                  <input type="file" accept=".csv,text/csv" hidden onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    if (!file) return;
                    void file.text().then((text) => {
                      const { rows, skipped } = parseContactsCsv(text);
                      rows.forEach((r) => p.onAddContact?.(r.name, r.phone, r.note || 'Imported from CSV'));
                      setMsg(`Imported ${rows.length} contact${rows.length === 1 ? '' : 's'}${skipped ? `, skipped ${skipped} invalid row${skipped === 1 ? '' : 's'}` : ''}.`);
                    });
                  }} />
                </label>
              </div>
              <p className="muted small">CSV columns: name, phone, note.</p>
            </div>
            {contacts.length === 0 ? (
              <p className="empty-state">No contacts yet — add one above.</p>
            ) : (
              <ul className="list">
                {contacts.map((l) => (
                  <li key={l.id} className="client-row">
                    <div className="client-main">
                      <strong>{l.name}</strong>
                      <div className="muted">{l.phone} · {formatAtDisplay(l.at)}</div>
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
            <div className="stat-row">
              <div className="stat-card"><span className="stat-num">{a.callsCount}</span><span>Calls</span></div>
              <div className="stat-card"><span className="stat-num">{a.chatsCount}</span><span>Chats</span></div>
              <div className="stat-card"><span className="stat-num">{p.leads.length}</span><span>Leads captured</span></div>
              <div className="stat-card"><span className="stat-num">{contacts.length}</span><span>Contacts</span></div>
              <div className="stat-card"><span className="stat-num">{p.calls.length ? `${Math.round(p.calls.reduce((n, c) => n + c.durationSec, 0) / p.calls.length)}s` : '—'}</span><span>Avg call duration</span></div>
              <div className="stat-card"><span className="stat-num">{p.calls.length ? `${Math.round(p.calls.reduce((n, c) => n + c.durationSec, 0) / 60)} min` : '—'}</span><span>Total talk time</span></div>
            </div>
            <p className="muted small">Detailed analytics: Setup pending until telephony connects.</p>
          </div>
        )}

        {studioTab === 'connect' && (
          <div className="card wide">
            <h2>Connect Your AI Agent</h2>
            <TutorialVideo id="connect-widget" compact />
            <div className="cta-row" style={{ marginBottom: 14 }}>
              <button className="btn" onClick={() => { if (p.onOpenVideos) p.onOpenVideos(); else setMsg('Help videos open from the dashboard Help section.'); }}>Watch the video guide</button>
            </div>
            <div className="grid3">
              <div className="card">
                <h3>Connect with Phone Number</h3>
                <p className="muted">Real number: Setup pending. Test with the test call for now.</p>
                <button className="btn small" onClick={() => p.onOpenCall(a.clientId, a.id)}>Start Test Call</button>
              </div>
              <div className="card">
                <h3>Connect Chatbot</h3>
                <p className="muted">{p.realMode ? 'Snippet for the client website. Test via Widget demo.' : 'Sample demo link — opens in any browser. The real website embed snippet comes after signup, when the agent is published.'}</p>
                <textarea rows={4} readOnly value={embedSnippet} aria-label="Embed snippet" />
                <button className="btn small" onClick={() => doCopy('Embed snippet', embedSnippet)}>Copy Snippet</button>
                <button className="btn small" onClick={() => p.onOpenWidget(a.clientId, a.id)}>Widget demo</button>
              </div>
              <div className="card">
                <h3>Agent Access</h3>
                <p className="muted">Share the portal link with the client — there they can view chats, calls, and leads.</p>
                {a.status !== 'active' && (
                  <p className="err">This agent is {a.status === 'draft' ? 'a draft' : 'paused'} — publish it first so the client can open the portal and test the agent.</p>
                )}
                {p.client && !p.client.contactEmail && (
                  <p className="muted">Add the client's email in Clients first.</p>
                )}
                <div className="cta-row">
                  <button className="btn small" onClick={() => doCopy('Portal link', portalLinkFor(a.clientId))}>Copy Portal Link</button>
                  <button className="btn small" onClick={() => p.onOpenPortal(a.clientId)}>Open Portal</button>
                </div>
                {p.client && (p.client.contactEmail || waDigits(p.client.contactPhone || p.client.phone).length >= 7) && (
                  <div className="cta-row">
                    {waDigits(p.client.contactPhone || p.client.phone).length >= 7 && (
                      <a className="btn small" href={`https://wa.me/${waDigits(p.client.contactPhone || p.client.phone)}?text=${encodeURIComponent(portalInviteText(p.client, portalLinkFor(a.clientId)))}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>
                    )}
                    {p.client.contactEmail && (
                      <a className="btn small" href={`mailto:${p.client.contactEmail}?subject=${encodeURIComponent('Your AI agent portal is ready')}&body=${encodeURIComponent(portalInviteText(p.client, portalLinkFor(a.clientId)))}`}>Send by Email</a>
                    )}
                  </div>
                )}
                {p.client && waDigits(p.client.contactPhone || p.client.phone).length < 7 && (
                  <p className="muted small">Add the client&apos;s WhatsApp number in Clients to send the portal invite on WhatsApp.</p>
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
          <p className="muted small">Test call — no real number is used.</p>
          <button className="btn primary big" onClick={() => p.onOpenCall(a.clientId, a.id)}>Call Now</button>
          <p className="muted small">Browser voice preview. Real {voiceProvider} voice: Setup pending.</p>
          <button className="btn" onClick={talkToAgent}>▶ Hear the greeting</button>
        </div>
      </aside>

      {showDataModal && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-label="What to Collect During the Call">
          <div className="modal-card">
            <h2>What to Collect During the Call</h2>
            <p className="muted">ON fields are asked during bookings/orders and saved with the lead.</p>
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
              <button className="btn ghost" onClick={() => { if (dataSnapshot) setFields(dataSnapshot); setShowDataModal(false); setMsg('Data field changes cancelled.'); }}>Cancel</button>
              <button className="btn primary" onClick={() => { setDataSnapshot(null); setShowDataModal(false); setMsg('Data fields updated — Save Studio Settings to keep.'); }}>Save</button>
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
              placeholder="Search planned apps (Calendly, HubSpot, Shopify...)"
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
            <p className="muted small">Real connections arrive in Phase 3 — note the app on the Integrations tab.</p>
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
                  setMsg('Template filled — review before saving.');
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
                  <select value={botLlmModel} onChange={(e) => setBotLlmModel(resolveGeminiModel(e.target.value))} aria-label="Bot LLM Model">
                    {BOT_LLM_MODELS.map((m) => <option key={m.value} value={m.value}>{m.label}</option>)}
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
                    <input
                      type="number"
                      min={280}
                      max={480}
                      value={widget.customWidth ? widget.customWidth : ''}
                      placeholder="360"
                      onChange={(e) => setWidget({ ...widget, customWidth: e.target.value === '' ? 0 : Number(e.target.value) })}
                      onBlur={() => setWidget({ ...widget, customWidth: clampCustomWidth(widget.customWidth) })}
                      aria-label="Custom widget width"
                    />
                    <span className="muted small">280–480px. Leave blank for the 360px default.</span>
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
                      onChange={(e) => { onIconFile(e.target.files?.[0]); e.target.value = ''; }}
                    />
                    <span className="muted small">Keep the icon under 400KB.</span>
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
              <button className="btn ghost" onClick={() => {
                if (botSnapshot) {
                  setName(botSnapshot.name as string);
                  setBotBusinessName(botSnapshot.botBusinessName as string);
                  setBotWebsite(botSnapshot.botWebsite as string);
                  setBotWaitTime(botSnapshot.botWaitTime as string);
                  setBotAnswerStyle(botSnapshot.botAnswerStyle as string);
                  setBotLlmModel(resolveGeminiModel(botSnapshot.botLlmModel as string));
                  setBotPersonality(botSnapshot.botPersonality as string);
                  setBotGoal(botSnapshot.botGoal as string);
                  setBotAdditionalInfo(botSnapshot.botAdditionalInfo as string);
                  setFirstMessage(botSnapshot.firstMessage as string);
                  setBotOfflineMessage(botSnapshot.botOfflineMessage as string);
                  setBotLeadCapture(botSnapshot.botLeadCapture as boolean);
                  setWidget(botSnapshot.widget as typeof widget);
                }
                setBotOpen(false);
                setMsg('Bot Builder changes cancelled.');
              }}>Cancel</button>
              <button className="btn primary" onClick={() => { setBotSnapshot(null); void save(); setBotOpen(false); }}>Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
