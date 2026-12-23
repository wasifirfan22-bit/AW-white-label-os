import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Agent, AgentStatus, ChatMessage, Client, DataField, DemoCall, KnowledgeSource, Lead, SmsAction, TransferAction, VoiceProvider, WidgetIcon, WidgetSize, WidgetThemeName } from '../lib/types';
import { WIDGET_THEMES, widgetThemeColor } from '../lib/types';
import { INDUSTRIES, generateSystemPrompt, industryChangeUpdate, industryTemplate, suggestGoal } from '../lib/industries';
import { portalInviteText, waDigits } from '../lib/clientShare';
import ChatWidget, { WidgetIconMark, safeWidgetImageUrl } from './ChatWidget';
import { buildDemoFromUrl } from '../lib/websiteDemo';
import { TIMEZONES } from '../lib/config';
import { trainingChecklist } from '../lib/brain';
import { clampCustomWidth, escapeHtmlAttr, offlineState, safeWidgetColor, savedWebsiteUrl, widgetGreeting, widgetTextOnColor } from '../lib/chatbot';
import { clearStudioDraft, loadStudioDraft, loadTabDraft, pickStudioSubformDraft, saveStudioDraft, saveTabDraft, studioSubformDraftIsEmpty } from '../lib/drafts';
import { formatKnowledgeItems, parseKnowledgeItems, publishIssue } from '../lib/knowledge';
import { contactsToCsv, dedupeContactsByPhone, parseContactsCsv, phoneAlreadyKnown } from '../lib/contactsCsv';
import type { KnowledgeChannel } from '../lib/types';
import { TutorialVideo } from './TutorialVideo';
import { demoTestLinkFor } from '../lib/demoLinks';
import { buildEmbedSnippet, httpsImageUrl } from '../lib/embedSnippet';
import { useModalFocus } from '../lib/useModalFocus';
import { MAX_CONTACT_IMPORT_ROWS, callMatches, contactImportIssue, contactMatches, contactNoticeStorageKey, contactPhoneIssue, contactsExportFilename, contactWriteInFlightKind, contactWriteInFlightText, endContactWrite, formatDurationSec, isContactWriteInFlight, parseContactNotice, playableRecordingUrl, safeCount, safeDurationSec, saveContactsBounded, serializeContactNotice, sortNewestFirst, subscribeContactWrites, tryBeginContactWrite, updateContactWriteProgress, botLeadCaptureField, botTextField, normalizeWidgetSettings, selectOptionsWithSaved, STUDIO_CAPS, capStudioText, studioFieldIssue, transferPhoneIssue, customFieldLabelIssue } from '../lib/agentStudioGuard';

interface Props {
  agent: Agent;
  client: Client | undefined;
  sources: KnowledgeSource[];
  leads: Lead[];
  chats: ChatMessage[];
  calls: DemoCall[];
  onSave: (a: Agent) => Promise<boolean> | void;
  onSetStatus: (agentId: string, status: AgentStatus) => Promise<boolean> | void;
  onUpdateSource?: (s: KnowledgeSource) => Promise<boolean> | void;
  onAddContact?: (name: string, phone: string, note: string) => Promise<boolean> | void;
  onAddSource: (s: Omit<KnowledgeSource, 'id' | 'demo'>) => Promise<boolean> | void;
  onToggleSource: (id: string) => Promise<boolean> | void;
  onDeleteSource: (id: string) => Promise<boolean> | void;
  onOpenWidget: (clientId: string, agentId?: string) => void;
  onOpenCall: (clientId: string, agentId?: string) => void;
  onOpenPortal: (clientId: string) => void;
  onOpenDialer?: (clientId: string, agentId?: string) => void;
  onOpenAdvanced?: () => void;
  onConnectExistingNumber?: (agentId: string, number: string) => Promise<boolean> | void;
  onOpenVideos?: () => void;
  onUpdateClient?: (clientId: string, patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>>) => Promise<boolean> | void;
  onBack: () => void;
  // Explicit entry intent (gap-hunt 2026-12-23h): set only when the
  // seller deliberately opens the studio from a named entry point
  // (Agents list "Edit Agent" -> 'agent'; a future chatbot entry ->
  // 'chatbot'). Null/absent on reload and nav-return, where the
  // persisted sub-tab must restore instead.
  entryTab?: StudioTab | null;
  realMode?: boolean;
  sellerName?: string;
}

export type StudioTab =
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

type BotBuilderTab = 'setup' | 'goals' | 'settings' | 'appearance';

// WAI-ARIA tabs pattern, shared by the studio tablist and the Bot
// Builder tablist (gap-hunt 2026-12-23aa): ArrowRight/ArrowLeft move
// between tabs (wrapping), Home/End jump to first/last, and moving
// selects — matching click behaviour (automatic activation). Only the
// selected tab is in the Tab order (roving tabIndex on the buttons).
// Only the selected panel is rendered, so aria-controls is set on
// the selected tab alone (no dangling IDREF to an unrendered panel)
// and the panel points back with aria-labelledby.
function onTabListKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
  if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return;
  const tabs = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
  const idx = tabs.indexOf(document.activeElement as HTMLButtonElement);
  if (idx < 0 || tabs.length === 0) return;
  e.preventDefault();
  const next = e.key === 'Home' ? 0
    : e.key === 'End' ? tabs.length - 1
    : (idx + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length;
  tabs[next].focus();
  tabs[next].click();
}

// Which sub-tab the studio opens on (gap-hunt 2026-12-23h).
// Precedence: explicit entry intent > unsaved-draft tab > persisted
// tab > 'agent'. Entry intent must beat the draft tab: the draft
// autosaves on mount whether or not anything was edited, so a draft
// (carrying the last-visited tab) exists after almost every visit —
// draft-first would make "Edit Agent" keep landing on the stale
// Chatbot/Connect tab. Only the landing tab changes; every draft
// field value still restores, and the unsaved-changes indicator
// still shows, so no unsaved work is hidden or lost. With no entry
// intent (reload, nav-return from widget/call/portal) the previous
// draft/persisted restore behaviour is unchanged.
export function resolveInitialStudioTab(
  entryTab: StudioTab | null | undefined,
  draftTab: unknown,
  persistedTab: unknown,
): StudioTab {
  const valid = (t: unknown): t is StudioTab => STUDIO_TABS.some((s) => s.tab === t);
  if (valid(entryTab)) return entryTab;
  if (draftTab !== undefined) return valid(draftTab) ? draftTab : 'agent';
  return valid(persistedTab) ? persistedTab : 'agent';
}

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
  // Date-only stamps carry no time: show the date alone instead of an
  // invented local time; impossible dates stay raw, never rolled over.
  const dateOnly = at.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (dateOnly) {
    const d = new Date(Number(dateOnly[1]), Number(dateOnly[2]) - 1, Number(dateOnly[3]));
    const valid = d.getFullYear() === Number(dateOnly[1])
      && d.getMonth() === Number(dateOnly[2]) - 1 && d.getDate() === Number(dateOnly[3]);
    return valid ? d.toLocaleDateString('en-GB') : at;
  }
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
  // KB / contact / action sub-forms live in their OWN draft scope
  // (2026-12-21): the main studio draft is cleared on Save, which must
  // not wipe a half-typed knowledge source or contact.
  const [sub] = useState(() => pickStudioSubformDraft(loadTabDraft<Record<string, unknown>>('studio-subforms', a.id)));
  const dv = <T,>(key: string, fallback: T): T =>
    savedDraft && savedDraft[key] !== undefined ? (savedDraft[key] as T) : fallback;
  // Draft-restored text is type-checked and cut to the field cap
  // (gap-hunt 2026-12-24bb): a corrupt draft (knowledge: 123) crashed
  // render on knowledge.split, and an oversized draft value bypassed
  // every input maxLength. Saved values pass through verbatim —
  // save validation reports an oversized legacy value instead of
  // silently truncating what is already stored.
  const dvt = (key: string, fallback: string, cap: number): string =>
    savedDraft && savedDraft[key] !== undefined
      ? capStudioText(savedDraft[key], fallback, cap)
      : botTextField(fallback, fallback);
  // Sub-tab survives leaving/returning even after Save: the studio
  // draft (which also carries studioTab) is cleared on Save, so the
  // tab alone is kept in its own per-agent tab-draft scope — saving
  // on Chatbot Builder, going back and returning used to land on the
  // Agent tab again. But an explicit entry intent ("Edit Agent" in
  // the Agents list) wins over both, so that button always lands on
  // the Agent tab instead of wherever the seller last was; reload /
  // nav-return carry no entry intent and restore as before. See
  // resolveInitialStudioTab for the full precedence.
  const [studioTab, setStudioTab] = useState<StudioTab>(() => resolveInitialStudioTab(
    p.entryTab,
    savedDraft?.studioTab,
    loadTabDraft<{ studioTab?: string }>('studio-tab', a.id)?.studioTab,
  ));
  // Land the persisted tab on the entry tab too, so a reload right
  // after opening (before the draft autosave flushes) restores the
  // tab actually on screen, not the stale one. Mount only: later
  // manual tab switches persist via selectStudioTab as before.
  useEffect(() => {
    if (p.entryTab && STUDIO_TABS.some((t) => t.tab === p.entryTab)) {
      saveTabDraft('studio-tab', a.id, { studioTab: p.entryTab }, false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const selectStudioTab = (tab: StudioTab) => {
    setStudioTab(tab);
    saveTabDraft('studio-tab', a.id, { studioTab: tab }, false);
  };
  // Stable tab/panel ids for aria-controls / aria-labelledby pairing.
  // useId keeps them unique if the studio is ever mounted twice;
  // colons are stripped so the ids stay plain tokens.
  const tabIdBase = useId().replace(/:/g, '');
  const studioTabId = (tab: StudioTab) => `${tabIdBase}-studio-tab-${tab}`;
  const studioPanelId = (tab: StudioTab) => `${tabIdBase}-studio-panel-${tab}`;
  const botTabId = (tab: BotBuilderTab) => `${tabIdBase}-bot-tab-${tab}`;
  const botPanelId = (tab: BotBuilderTab) => `${tabIdBase}-bot-panel-${tab}`;
  // Modal dialogs are labelled by their own heading (aria-labelledby),
  // which also receives initial focus — no duplicated aria-label text.
  const modalTitleId = (name: string) => `${tabIdBase}-modal-title-${name}`;
  const [expandedCall, setExpandedCall] = useState<string | null>(null);
  const [convSearch, setConvSearch] = useState('');
  const [contactSearch, setContactSearch] = useState('');
  const [name, setName] = useState(() => dvt('name', a.name, STUDIO_CAPS.name));
  const [industry, setIndustry] = useState(() => dvt('industry', a.industry, 80));
  const [agentType, setAgentType] = useState<Agent['agentType']>(() => { const v = dv('agentType', a.agentType); return v === 'voice' || v === 'chat' || v === 'both' ? v : 'both'; });
  const [voiceGoal, setVoiceGoal] = useState(() => dvt('voiceGoal', a.voiceGoal, STUDIO_CAPS.voiceGoal));
  const [chatbotGoal, setChatbotGoal] = useState(() => dvt('chatbotGoal', a.chatbotGoal, STUDIO_CAPS.chatbotGoal));
  const [firstMessage, setFirstMessage] = useState(() => dvt('firstMessage', a.firstMessage, STUDIO_CAPS.firstMessage));
  const [systemPrompt, setSystemPrompt] = useState(() => dvt('systemPrompt', a.systemPrompt, STUDIO_CAPS.systemPrompt));
  const [knowledge, setKnowledge] = useState(() => dvt('knowledge', a.knowledge, STUDIO_CAPS.knowledge));
  const [personalityDefault, setPersonalityDefault] = useState(() => botLeadCaptureField(dv('personalityDefault', a.personalityDefault)));
  const [timezone, setTimezone] = useState(() => dvt('timezone', a.timezone, 64));
  const [language, setLanguage] = useState(() => dvt('language', a.language, 40));
  const [llmModel, setLlmModel] = useState(() => resolveGeminiModel(dv('llmModel', a.llmModel)));
  const [responsiveness, setResponsiveness] = useState(() => { const v = Number(dv('responsiveness', a.responsiveness)); return Number.isFinite(v) ? Math.min(100, Math.max(0, v)) : 50; });
  const [voiceProvider, setVoiceProvider] = useState<VoiceProvider>(() => dv('voiceProvider', a.voiceProvider) === 'ElevenLabs' ? 'ElevenLabs' : 'OpenAI');
  const [voiceName, setVoiceName] = useState(() => dvt('voiceName', a.voiceName, 80));
  const [voiceSearch, setVoiceSearch] = useState('');
  const [fields, setFields] = useState<DataField[]>(() => {
    const raw = dv('fields', a.dataFields);
    const list = Array.isArray(raw) ? raw.filter((f) => f && typeof f.key === 'string' && typeof f.label === 'string') : a.dataFields;
    return structuredClone(list.length ? list : a.dataFields);
  });
  const [customLabel, setCustomLabel] = useState(() => capStudioText(sub.customLabel, '', STUDIO_CAPS.customLabel));
  // Normalised: a corrupt/legacy draft widget (missing avatarUrl,
  // junk size) used to crash Appearance on avatarUrl.startsWith.
  const [widget, setWidget] = useState(() => normalizeWidgetSettings(dv('widget', a.widget)));
  // SECURITY (Batch 9 correction): no API-key fields exist in this
  // studio. A seller's LLM/voice key must never be typed into, stored in,
  // or sent from this browser — keys live only in encrypted server-side
  // storage behind a server proxy (Phase 2, not built yet). llmKey and
  // voiceKey are always saved as '' below; old saved values are scrubbed
  // on load in store.ts. Only has_llm_key / has_voice_key booleans are
  // ever written to Supabase (data.ts), never a key value.
  const [transferPhone, setTransferPhone] = useState(() => dvt('transferPhone', a.transferPhone ?? '', STUDIO_CAPS.transferPhone));
  const [smsEnabled, setSmsEnabled] = useState(() => dv('smsEnabled', a.smsEnabled ?? false) === true);
  const [msg, setMsg] = useState('');
  const [srcTitle, setSrcTitle] = useState(() => capStudioText(sub.srcTitle, '', STUDIO_CAPS.kbTitle));
  const [srcBody, setSrcBody] = useState(() => capStudioText(sub.srcBody, '', STUDIO_CAPS.kbContent));
  const [srcUrl, setSrcUrl] = useState(() => capStudioText(sub.srcUrl, '', STUDIO_CAPS.kbUrl));
  const [srcUrlTitle, setSrcUrlTitle] = useState(() => capStudioText(sub.srcUrlTitle, '', STUDIO_CAPS.kbTitle));
  const [copied, setCopied] = useState('');
  const [showDataModal, setShowDataModal] = useState(false);
  // Call Transfer / SMS actions (kept on the agent; in real mode they are
  // not yet a DB column, so they live in memory for this session).
  const [transferActions, setTransferActions] = useState<TransferAction[]>(() => {
    const raw = dv('transferActions', a.transferActions || []);
    return Array.isArray(raw) ? raw.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.phone === 'string') : (a.transferActions || []);
  });
  const [smsActions, setSmsActions] = useState<SmsAction[]>(() => {
    const raw = dv('smsActions', a.smsActions || []);
    return Array.isArray(raw) ? raw.filter((x) => x && typeof x.id === 'string' && typeof x.name === 'string' && typeof x.message === 'string') : (a.smsActions || []);
  });
  const [newTransferName, setNewTransferName] = useState(() => capStudioText(sub.newTransferName, '', STUDIO_CAPS.actionName));
  const [newTransferPhone, setNewTransferPhone] = useState(() => capStudioText(sub.newTransferPhone, '', STUDIO_CAPS.transferPhone));
  const [newSmsName, setNewSmsName] = useState(() => capStudioText(sub.newSmsName, '', STUDIO_CAPS.actionName));
  const [newSmsMessage, setNewSmsMessage] = useState(() => capStudioText(sub.newSmsMessage, '', STUDIO_CAPS.smsMessage));
  const [sendConfirmation, setSendConfirmation] = useState(() => dv('smsEnabled', a.smsEnabled ?? false) === true);
  // Knowledge Base
  const [kbSearch, setKbSearch] = useState('');
  const [kbMode, setKbMode] = useState<'list' | 'url' | 'files' | 'text' | 'library'>(sub.kbMode);
  // Integrations
  const [appModal, setAppModal] = useState(false);
  const [showTransferForm, setShowTransferForm] = useState(false);
  const [showSmsForm, setShowSmsForm] = useState(false);
  const [showNumberModal, setShowNumberModal] = useState(false);
  const [existingNumber, setExistingNumber] = useState('');
  const [numberBusy, setNumberBusy] = useState(false);
  const [autofillBusy, setAutofillBusy] = useState(false);
  const [appSearch, setAppSearch] = useState('');
  const [integrationRequest, setIntegrationRequest] = useState(() => dvt('integrationRequest', a.integrationRequest || '', STUDIO_CAPS.integrationRequest));
  // Bot Builder (Chatbot Builder modal)
  const [botOpen, setBotOpen] = useState(false);
  const [botTab, setBotTab] = useState<BotBuilderTab>(() => {
    const saved = dv<string>('botTab', 'setup');
    return saved === 'goals' || saved === 'settings' || saved === 'appearance' ? saved : 'setup';
  });
  // Chatbot Builder live preview (Fix Batch 8): the real ChatWidget,
  // overlaid on the client's website, using the UNSAVED local edits
  // (name / greeting / widget) so Bot Builder changes show here at once.
  // Preview chat is local only — it never creates a real lead or chat.
  const [previewMessages, setPreviewMessages] = useState<ChatMessage[]>([]);
  const [previewNote, setPreviewNote] = useState('');
  // Online/Offline preview toggle (gap-hunt 2026-12-23e): the preview
  // agent used to be forced 'active', so the offline message the
  // seller edits in Bot Builder -> Chat Settings could never be seen
  // as a visitor sees it. Preview-only — the saved agent status is
  // never changed by this toggle. Switching clears the preview chat
  // so the first bubble is the one a fresh visitor gets.
  const [previewOffline, setPreviewOffline] = useState(false);
  const setPreviewOfflineMode = (offline: boolean) => {
    if (offline === previewOffline) return;
    setPreviewOffline(offline);
    setPreviewMessages([]);
    setPreviewNote('');
  };
  const [previewSite, setPreviewSite] = useState<'live' | 'sample'>('live');
  const [siteLoaded, setSiteLoaded] = useState(false);
  const [siteBlocked, setSiteBlocked] = useState(false);
  // Knowledge Base "Add URL" read state — the URL is actually read now
  // (Batch 8), not parked for later.
  const [readingUrl, setReadingUrl] = useState(false);
  const [kbUrlError, setKbUrlError] = useState('');
  const [kbPaste, setKbPaste] = useState(() => capStudioText(sub.kbPaste, '', STUDIO_CAPS.kbContent));
  const [botBusinessName, setBotBusinessName] = useState(() => dvt('botBusinessName', p.client?.businessName ?? 'Business', STUDIO_CAPS.businessName));
  const [botWebsite, setBotWebsite] = useState(() => dvt('botWebsite', p.client?.website || a.website || '', STUDIO_CAPS.website));
  const [botWaitTime, setBotWaitTime] = useState(() => dvt('botWaitTime', a.botWaitTime || 'Instant', 40));
  const [botAnswerStyle, setBotAnswerStyle] = useState(() => dvt('botAnswerStyle', a.botAnswerStyle || 'Friendly & concise', 60));
  const [botLlmModel, setBotLlmModel] = useState(() => resolveGeminiModel(dv('botLlmModel', a.botLlmModel || a.llmModel)));
  const [botPersonality, setBotPersonality] = useState(() => dvt('botPersonality', a.botPersonality || '', STUDIO_CAPS.botPersonality));
  const [botGoal, setBotGoal] = useState(() => dvt('botGoal', a.botGoal || a.chatbotGoal || '', STUDIO_CAPS.chatbotGoal));
  // One chatbot goal, one model — the Agent tab and Bot Builder show the
  // same fields, so editing either place updates both. Before this they
  // diverged silently and the brain received the goal twice.
  const updateChatbotGoal = (v: string) => { setChatbotGoal(v); setBotGoal(v); };
  const updateLlmModel = (v: string) => { const m = resolveGeminiModel(v); setLlmModel(m); setBotLlmModel(m); };
  const [botAdditionalInfo, setBotAdditionalInfo] = useState(() => dvt('botAdditionalInfo', a.botAdditionalInfo || '', STUDIO_CAPS.botAdditionalInfo));
  const [botOfflineMessage, setBotOfflineMessage] = useState(() => dvt('botOfflineMessage', a.botOfflineMessage || "We're away right now — leave a message and we'll get back to you.", STUDIO_CAPS.offlineMessage));
  const [botLeadCapture, setBotLeadCapture] = useState(() => botLeadCaptureField(dv('botLeadCapture', a.botLeadCapture ?? true)));
  // Modal cancel snapshots: Cancel must actually cancel.
  const [dataSnapshot, setDataSnapshot] = useState<DataField[] | null>(null);
  const [botSnapshot, setBotSnapshot] = useState<Record<string, unknown> | null>(null);
  // Escape closes each modal through its Cancel handler (snapshot
  // restore), never Save; focus is trapped inside and returned to the
  // opener on close.
  // Declared before the cancel handlers: Escape routes through them,
  // and Bot Builder Cancel is disabled while a save is in flight —
  // Escape must not bypass that and restore the snapshot under a
  // running save (gap-hunt 2026-12-23aa).
  const savingRef = useRef(false);
  const cancelDataModal = () => { if (dataSnapshot) setFields(dataSnapshot); setShowDataModal(false); setMsg('Data field changes cancelled.'); };
  const cancelBotBuilder = () => {
    if (savingRef.current) { setMsg('Save is already in progress — one moment.'); return; }
    if (botSnapshot) {
      setName(botSnapshot.name as string);
      setBotBusinessName(botSnapshot.botBusinessName as string);
      setBotWebsite(botSnapshot.botWebsite as string);
      setBotWaitTime(botSnapshot.botWaitTime as string);
      setBotAnswerStyle(botSnapshot.botAnswerStyle as string);
      setBotLlmModel(resolveGeminiModel(botSnapshot.botLlmModel as string));
      setLlmModel(resolveGeminiModel(botSnapshot.llmModel as string));
      setBotPersonality(botSnapshot.botPersonality as string);
      setBotGoal(botSnapshot.botGoal as string);
      setChatbotGoal(botSnapshot.chatbotGoal as string);
      setBotAdditionalInfo(botSnapshot.botAdditionalInfo as string);
      setFirstMessage(botSnapshot.firstMessage as string);
      setBotOfflineMessage(botSnapshot.botOfflineMessage as string);
      setBotLeadCapture(botSnapshot.botLeadCapture as boolean);
      setWidget(botSnapshot.widget as typeof widget);
    }
    setBotOpen(false);
    setMsg('Bot Builder changes cancelled.');
  };
  const dataModalRef = useModalFocus<HTMLDivElement>(showDataModal, cancelDataModal);
  const appModalRef = useModalFocus<HTMLDivElement>(appModal, () => setAppModal(false));
  const numberModalRef = useModalFocus<HTMLDivElement>(showNumberModal, () => setShowNumberModal(false));
  const botModalRef = useModalFocus<HTMLDivElement>(botOpen, cancelBotBuilder);
  // Restore an in-progress source edit only if that source still exists.
  const [kbEditId, setKbEditId] = useState<string | null>(sub.kbEditId && p.sources.some((x) => x.id === sub.kbEditId) ? sub.kbEditId : null);
  const [kbEditTitle, setKbEditTitle] = useState(() => capStudioText(sub.kbEditTitle, '', STUDIO_CAPS.kbTitle));
  const [kbEditContent, setKbEditContent] = useState(() => capStudioText(sub.kbEditContent, '', STUDIO_CAPS.kbContent));
  // In-flight guards: a double-click must not create duplicate
  // knowledge sources / contacts or run Save/Publish twice.
  const [kbSaving, setKbSaving] = useState(false);
  const [kbBusyId, setKbBusyId] = useState<string | null>(null);
  // Contact-write busy lives in a module-level per-agent registry:
  // leaving the studio mid-import and returning used to mount a fresh
  // component with busy=false while the first import was still saving,
  // so a second import/manual add ran in parallel and duplicated rows.
  const contactWriteKind = useSyncExternalStore(
    subscribeContactWrites,
    () => contactWriteInFlightKind(a.id),
  );
  const contactWriteText = useSyncExternalStore(
    subscribeContactWrites,
    () => contactWriteInFlightText(a.id),
  );
  const contactBusy = contactWriteKind !== null;
  const [savingStudio, setSavingStudio] = useState(false);
  const kbSavingRef = useRef(false);
  const [contactName, setContactName] = useState(() => capStudioText(sub.contactName, '', STUDIO_CAPS.contactName));
  const [contactPhone, setContactPhone] = useState(() => capStudioText(sub.contactPhone, '', STUDIO_CAPS.contactPhone));
  const [contactNote, setContactNote] = useState(() => capStudioText(sub.contactNote, '', STUDIO_CAPS.contactNote));
  // Contacts feedback is section-local (next to the form/buttons), not
  // only in the studio topbar, which is offscreen once the seller has
  // scrolled down to the form. The last result is kept per agent in
  // sessionStorage for a short window, so an import finishing after
  // leaving the studio / switching agent is still reported on return
  // instead of being set on an unmounted screen and lost. Other tabs
  // keep using the topbar msg exactly as before.
  const loadContactNotice = (agentId: string): string => {
    try { return parseContactNotice(window.sessionStorage.getItem(contactNoticeStorageKey(agentId)), Date.now()); }
    catch { return ''; }
  };
  const [contactNotice, setContactNotice] = useState<{ agentId: string; text: string }>(
    () => ({ agentId: a.id, text: loadContactNotice(a.id) }),
  );
  const mountedRef = useRef(true);
  const agentIdRef = useRef(a.id);
  agentIdRef.current = a.id;
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);
  // Switching agent while mounted: show that agent's own last result,
  // never the previous agent's.
  useEffect(() => {
    setContactNotice({ agentId: a.id, text: loadContactNotice(a.id) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [a.id]);
  const showContactMsg = (text: string, agentId: string = a.id, persist = true) => {
    if (persist) {
      try { window.sessionStorage.setItem(contactNoticeStorageKey(agentId), serializeContactNotice(text, Date.now())); }
      catch { /* storage unavailable: the on-screen notice still shows */ }
    }
    if (mountedRef.current && agentIdRef.current === agentId) {
      setContactNotice({ agentId, text });
    }
  };

  // Autosave unsaved edits (debounced) so navigation away / reload
  // restores them; Save clears the draft. The debounce alone lost the
  // last <300ms of typing when the seller clicked Back or closed the
  // tab right after editing (cleanup cleared the pending timer), so
  // the latest draft is also flushed on unmount / pagehide — but only
  // when there are unsaved changes or a draft already exists (a
  // just-cancelled Bot Builder edit must overwrite its autosaved
  // draft; a just-saved studio must not resurrect one).
  // gap-hunt 2026-12-22as.
  const studioDraftRef = useRef<Record<string, unknown> | null>(null);
  const hasUnsavedRef = useRef(false);
  useEffect(() => {
    const draft = {
      studioTab, name, industry, agentType, voiceGoal, chatbotGoal,
      firstMessage, systemPrompt, knowledge, personalityDefault,
      timezone, language, llmModel, responsiveness, voiceProvider,
      voiceName, fields, widget, transferPhone, smsEnabled,
      transferActions, smsActions, integrationRequest, botWaitTime,
      botAnswerStyle, botLlmModel, botPersonality, botGoal,
      botAdditionalInfo, botOfflineMessage, botLeadCapture,
      botBusinessName, botWebsite, botTab,
    };
    studioDraftRef.current = draft;
    const t = window.setTimeout(() => saveStudioDraft(a.id, draft), 300);
    return () => window.clearTimeout(t);
  }, [a.id, studioTab, name, industry, agentType, voiceGoal, chatbotGoal,
    firstMessage, systemPrompt, knowledge, personalityDefault, timezone,
    language, llmModel, responsiveness, voiceProvider, voiceName, fields,
    widget, transferPhone, smsEnabled, transferActions, smsActions,
    integrationRequest, botWaitTime, botAnswerStyle, botLlmModel,
    botPersonality, botGoal, botAdditionalInfo, botOfflineMessage, botLeadCapture,
    botBusinessName, botWebsite, botTab]);

  useEffect(() => {
    const flush = () => {
      if (studioDraftRef.current && (hasUnsavedRef.current || loadStudioDraft(a.id))) {
        saveStudioDraft(a.id, studioDraftRef.current);
      }
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, [a.id]);

  useEffect(() => {
    const d = pickStudioSubformDraft({
      srcTitle, srcBody, srcUrl, srcUrlTitle, kbPaste, kbMode,
      kbEditId, kbEditTitle, kbEditContent,
      contactName, contactPhone, contactNote,
      newTransferName, newTransferPhone, newSmsName, newSmsMessage, customLabel,
    });
    saveTabDraft('studio-subforms', a.id, d as unknown as Record<string, unknown>, studioSubformDraftIsEmpty(d));
  }, [a.id, srcTitle, srcBody, srcUrl, srcUrlTitle, kbPaste, kbMode,
    kbEditId, kbEditTitle, kbEditContent, contactName, contactPhone, contactNote,
    newTransferName, newTransferPhone, newSmsName, newSmsMessage, customLabel]);

  const businessName = p.client?.businessName ?? 'Business';
  const mySources = p.sources.filter((s) => s.agentId === a.id);
  const statusLabel = a.status === 'active' ? 'Active' : a.status === 'paused' ? 'Paused' : 'Draft';
  const initials = name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
  // One contact per phone number, format-insensitive (+92 300… and
  // 0300… are the same person). Display only — leads are untouched.
  const contacts = sortNewestFirst(dedupeContactsByPhone(p.leads));
  const visibleContacts = contacts.filter((c) => contactMatches(c, contactSearch));
  // Calls load newest-first in real mode but append oldest-first in
  // demo / after a test call — one order (newest first) everywhere.
  const sortedCalls = sortNewestFirst(p.calls);
  const visibleCalls = sortedCalls.filter((c) => callMatches(c, convSearch));
  const visibleChats = p.chats.filter((m) => !convSearch.trim() || m.text.toLowerCase().includes(convSearch.trim().toLowerCase()));

  // Live-preview agent: ALL unsaved local edits (agent + Bot Builder), so
  // the preview behaves exactly like the saved bot will — wait time,
  // offline message, lead capture, goals, personality, model, data
  // fields, prompt, language, timezone and transfer number included.
  const previewBusinessName = botBusinessName.trim() || businessName;
  const previewAgent: Agent = {
    ...a,
    // Preview is the seller testing their own draft — online unless
    // they switch the preview to Offline to check the away message.
    // Either way this object is preview-only; saving uses buildAgent
    // with the real saved status, never this one.
    status: previewOffline ? 'paused' : 'active',
    active: !previewOffline,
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
  // Exactly the first bubble a visitor gets while away (same rule as
  // ChatWidget): the unsaved offline message — or the default when it
  // is cleared — plus a direct-contact line only when lead capture
  // is off. Used by the Bot Builder modal's static preview.
  const offlinePreviewText = offlineState({ status: 'paused', botOfflineMessage }).message
    + (botLeadCapture
      ? ''
      : ` Please contact ${previewBusinessName} directly${previewAgent.transferPhone ? ` on ${previewAgent.transferPhone}` : ''}.`);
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
  // Knowledge writes: success is claimed (and the form cleared) only
  // after the server confirms. On failure the typed/pasted content
  // stays exactly where it is for a retry.
  async function addSourceConfirmed(
    src: Omit<KnowledgeSource, 'id' | 'demo'>,
    successMsg: string,
    onOk?: () => void,
  ): Promise<boolean> {
    // Same caps as the inputs, enforced at save: paste/text/edit had
    // no cap while the file route capped content at 20,000 chars.
    const kbIssue = studioFieldIssue([
      { label: 'Knowledge title', value: src.title, cap: STUDIO_CAPS.kbTitle, singleLine: true },
      { label: 'Knowledge content', value: src.content, cap: STUDIO_CAPS.kbContent },
      { label: 'Knowledge URL', value: src.url || '', cap: STUDIO_CAPS.kbUrl, singleLine: true },
    ]);
    if (kbIssue) { setMsg(kbIssue); return false; }
    if (kbSavingRef.current) return false;
    kbSavingRef.current = true;
    setKbSaving(true);
    setMsg('Saving knowledge…');
    try {
      const ok = await p.onAddSource(src);
      if (ok === false) {
        setMsg('Knowledge could NOT be saved — your content is still here. See the error above and add it again.');
        return false;
      }
      onOk?.();
      setMsg(successMsg);
      return true;
    } finally {
      kbSavingRef.current = false;
      setKbSaving(false);
    }
  }

  async function readKbUrl() {
    const url = srcUrl.trim();
    if (!url) { setMsg('A URL is required.'); return; }
    setReadingUrl(true);
    setKbUrlError('');
    setMsg('Reading the website…');
    const result = await buildDemoFromUrl(url, businessName);
    if (result.ok) {
      // readingUrl stays on until the save confirms — re-enabling the
      // button between read and save let a second click add the same
      // website twice.
      await addSourceConfirmed(
        { agentId: a.id, kind: 'url', title: srcUrlTitle.trim() || 'Website', content: result.lines.join('\n'), url: result.url, enabled: true },
        `${result.lines.length} facts read from the website — the chatbot can answer from them now.`,
        () => { setSrcUrl(''); setSrcUrlTitle(''); setKbMode('list'); },
      );
    } else {
      // Paste fallback stays right here under the URL box, with the reason.
      setKbUrlError(result.reason);
      setMsg(`${result.reason} Paste the site text in the box below instead.`);
    }
    setReadingUrl(false);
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
    // Shared with the agents-list menu Publish (lib/knowledge).
    return publishIssue({ firstMessage, knowledge, sources: mySources });
  }

  // Business Name / Website live on the client row, not the agent row,
  // so they save through onUpdateClient. That write MUST be awaited:
  // real mode returns the serialized-write promise (false = server
  // rejected it and the workspace was reloaded with the old values),
  // while demo/local handlers return void. Fire-and-forget here used
  // to clear the draft, mark the snapshot saved and show success even
  // when the server never stored the edit.
  async function applyClientEdits(): Promise<boolean> {
    if (!p.onUpdateClient || !p.client) return true;
    const businessName = botBusinessName.trim();
    const website = botWebsite.trim();
    const patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>> = {};
    if (businessName && businessName !== p.client.businessName) patch.businessName = businessName;
    // Store the normalised address, not the raw typing: validation
    // accepts "www.salon.com" (savedWebsiteUrl adds https://), but
    // saving it verbatim left a scheme-less value on the client row
    // that other surfaces read as a relative link. Clearing stays ''.
    const normalisedWebsite = website ? savedWebsiteUrl(website) : '';
    if (normalisedWebsite !== (p.client.website || '')) patch.website = normalisedWebsite || undefined;
    if (Object.keys(patch).length === 0) return true;
    try {
      const result = await p.onUpdateClient(p.client.id, patch);
      return result !== false;
    } catch {
      return false;
    }
  }

  // Bot Builder identity fields: a blank business name was silently
  // ignored on save (old name kept, field reverted on reload) and a
  // junk website was stored as-is, after which the live-site preview
  // just stayed disabled with no reason. Say so before saving instead.
  function validateStudioEdits(): string | null {
    if (!name.trim()) return 'Bot / agent name is required — add a name before saving.';
    if (!botBusinessName.trim()) return 'Business Name is required — add it in Bot Builder → Bot Setup before saving.';
    // Length + hidden-character checks for every editable field
    // (gap-hunt 2026-12-24bb). Unchanged legacy values over a cap
    // round-trip as saved; only a changed oversized value is refused,
    // with the field and limit named — never a silent truncation.
    const fieldIssue = studioFieldIssue([
      { label: 'Bot / agent name', value: name, cap: STUDIO_CAPS.name, singleLine: true, savedValue: a.name },
      { label: 'Business Name', value: botBusinessName, cap: STUDIO_CAPS.businessName, singleLine: true, savedValue: p.client?.businessName },
      { label: 'Business Website', value: botWebsite, cap: STUDIO_CAPS.website, singleLine: true, savedValue: p.client?.website || a.website || '' },
      { label: 'First Message / greeting', value: firstMessage, cap: STUDIO_CAPS.firstMessage, singleLine: true, savedValue: a.firstMessage },
      { label: 'Voice Goal', value: voiceGoal, cap: STUDIO_CAPS.voiceGoal, savedValue: a.voiceGoal },
      { label: 'Chatbot Goal', value: chatbotGoal, cap: STUDIO_CAPS.chatbotGoal, savedValue: a.chatbotGoal },
      { label: 'Bot Goal', value: botGoal, cap: STUDIO_CAPS.chatbotGoal, savedValue: a.botGoal || a.chatbotGoal || '' },
      { label: 'Bot Personality', value: botPersonality, cap: STUDIO_CAPS.botPersonality, savedValue: a.botPersonality || '' },
      { label: 'Additional Information', value: botAdditionalInfo, cap: STUDIO_CAPS.botAdditionalInfo, savedValue: a.botAdditionalInfo || '' },
      { label: 'Offline message', value: botOfflineMessage, cap: STUDIO_CAPS.offlineMessage, savedValue: a.botOfflineMessage || '' },
      { label: 'System Prompt', value: systemPrompt, cap: STUDIO_CAPS.systemPrompt, savedValue: a.systemPrompt },
      { label: 'Business Knowledge', value: knowledge, cap: STUDIO_CAPS.knowledge, savedValue: a.knowledge },
      { label: 'Integration request', value: integrationRequest, cap: STUDIO_CAPS.integrationRequest, savedValue: a.integrationRequest || '' },
      ...transferActions.flatMap((x) => [
        { label: 'Transfer action name', value: x.name, cap: STUDIO_CAPS.actionName, singleLine: true, savedValue: a.transferActions?.find((y) => y.id === x.id)?.name },
        { label: 'Transfer phone number', value: x.phone, cap: STUDIO_CAPS.transferPhone, singleLine: true, savedValue: a.transferActions?.find((y) => y.id === x.id)?.phone },
      ]),
      ...smsActions.flatMap((x) => [
        { label: 'SMS action name', value: x.name, cap: STUDIO_CAPS.actionName, singleLine: true, savedValue: a.smsActions?.find((y) => y.id === x.id)?.name },
        { label: 'SMS message', value: x.message, cap: STUDIO_CAPS.smsMessage, savedValue: a.smsActions?.find((y) => y.id === x.id)?.message },
      ]),
      ...fields.map((f) => ({
        label: 'Data field name', value: f.label, cap: STUDIO_CAPS.customLabel, singleLine: true,
        savedValue: a.dataFields.find((y) => y.key === f.key)?.label,
      })),
    ]);
    if (fieldIssue) return fieldIssue;
    if (botWebsite.trim() && !savedWebsiteUrl(botWebsite)) {
      return 'Business Website does not look like a website address — use a full address like https://yourwebsite.com, or clear it. Nothing was saved.';
    }
    return null;
  }

  // Unsaved-changes indicator: the draft autosaves locally, but the
  // published widget only changes on Save — sellers had no visible
  // signal which state they were in. Compare the editable state
  // (normalised the way buildAgent saves it) with the last saved
  // snapshot; a restored draft therefore shows as unsaved, honestly.
  const editableSnapshot = (v: Record<string, unknown>) => JSON.stringify(v);
  const savedSnapshotOf = () => editableSnapshot({
    name: a.name.trim(), industry: a.industry, agentType: a.agentType,
    voiceGoal: a.voiceGoal, chatbotGoal: a.chatbotGoal,
    firstMessage: a.firstMessage, systemPrompt: a.systemPrompt,
    knowledge: a.knowledge, personalityDefault: a.personalityDefault,
    timezone: a.timezone, language: a.language,
    llmModel: resolveGeminiModel(a.llmModel), responsiveness: a.responsiveness,
    voiceProvider: a.voiceProvider, voiceName: a.voiceName,
    fields: a.dataFields.map((f) => [f.key, f.label, f.enabled, Boolean(f.custom)]),
    widget: [a.widget.size, a.widget.icon, a.widget.avatarUrl, a.widget.shade, a.widget.theme ?? '', a.widget.customColor ?? '', clampCustomWidth(a.widget.customWidth), a.widget.iconUrl ?? '', a.widget.position ?? 'right'],
    transferPhone: (a.transferActions?.[0]?.phone || (a.transferPhone ?? '').trim()),
    smsEnabled: a.smsEnabled ?? false,
    transferActions: (a.transferActions || []).map((x) => [x.id, x.name, x.phone]),
    smsActions: (a.smsActions || []).map((x) => [x.id, x.name, x.message]),
    integrationRequest: a.integrationRequest || '',
    botWaitTime: a.botWaitTime || 'Instant',
    botAnswerStyle: a.botAnswerStyle || 'Friendly & concise',
    botLlmModel: resolveGeminiModel(a.botLlmModel || a.llmModel),
    botPersonality: a.botPersonality || '', botGoal: a.botGoal || a.chatbotGoal || '',
    botAdditionalInfo: a.botAdditionalInfo || '',
    botOfflineMessage: a.botOfflineMessage || "We're away right now — leave a message and we'll get back to you.",
    botLeadCapture: a.botLeadCapture ?? true,
    botBusinessName: (p.client?.businessName ?? 'Business').trim(),
    botWebsite: (p.client?.website || a.website || '').trim(),
  });
  const [lastSavedSnapshot, setLastSavedSnapshot] = useState<string>(() => savedSnapshotOf());
  const currentSnapshot = editableSnapshot({
    name: name.trim(), industry, agentType, voiceGoal, chatbotGoal,
    firstMessage, systemPrompt, knowledge, personalityDefault, timezone,
    language, llmModel, responsiveness, voiceProvider, voiceName,
    fields: fields.map((f) => [f.key, f.label, f.enabled, Boolean(f.custom)]),
    widget: [widget.size, widget.icon, widget.avatarUrl, widget.shade, widget.theme ?? '', widget.customColor ?? '', clampCustomWidth(widget.customWidth), widget.iconUrl ?? '', widget.position ?? 'right'],
    transferPhone: transferActions[0]?.phone || transferPhone.trim(),
    smsEnabled,
    transferActions: transferActions.map((x) => [x.id, x.name, x.phone]),
    smsActions: smsActions.map((x) => [x.id, x.name, x.message]),
    integrationRequest,
    botWaitTime, botAnswerStyle, botLlmModel, botPersonality, botGoal,
    botAdditionalInfo, botOfflineMessage, botLeadCapture,
    botBusinessName: botBusinessName.trim(), botWebsite: botWebsite.trim(),
  });
  const hasUnsavedChanges = currentSnapshot !== lastSavedSnapshot;
  hasUnsavedRef.current = hasUnsavedChanges;
  // Latest editable snapshot, readable from an in-flight save's
  // closure (gap-hunt 2026-12-23af): Bot Builder and studio inputs
  // stay editable while Save/Publish awaits the server, and the
  // save closure only sees the values from when it was pressed.
  // Comparing this ref on completion tells whether the seller typed
  // during the save — those edits were NOT in the saved payload.
  const currentSnapshotRef = useRef(currentSnapshot);
  currentSnapshotRef.current = currentSnapshot;

  async function save(): Promise<boolean> {
    if (savingRef.current) { setMsg('Save is already in progress — one moment.'); return false; }
    const invalid = validateStudioEdits();
    if (invalid) { setMsg(invalid); return false; }
    savingRef.current = true;
    setSavingStudio(true);
    try {
    const result = await p.onSave(buildAgent());
    if (result === false) {
      // Draft kept: the save did not confirm, so nothing is lost.
      setMsg('Save did not confirm — your draft is kept here. Check the error above and save again.');
      return false;
    }
    const clientOk = await applyClientEdits();
    if (!clientOk) {
      // Agent settings confirmed, but Business Name / Website did not.
      // Keep the draft, the typed values and the unsaved indicator, and
      // return false so the Bot Builder modal stays open on the error.
      setMsg('Studio settings saved, but the Business Name / Website change did not confirm — your typed values are kept here. Press Save again to retry that change.');
      return false;
    }
    clearStudioDraft(a.id);
    setLastSavedSnapshot(currentSnapshot);
    if (currentSnapshotRef.current !== currentSnapshot) {
      // Edited while the save was in flight: the server holds the
      // values from when Save was pressed, not what is on screen
      // now. Keep those newer edits as the draft (the clear above
      // must not wipe them), keep the unsaved indicator on, say so
      // plainly, and return false so the Bot Builder modal stays
      // open instead of closing as if everything saved.
      if (studioDraftRef.current) saveStudioDraft(a.id, studioDraftRef.current);
      setMsg('Saved the settings as they were when you pressed Save. Edits you made while saving are NOT saved yet — they are kept here, press Save again to save them.');
      return false;
    }
    setMsg(p.realMode ? 'Studio settings saved to your account.' : 'Studio settings saved. These settings will remain after you reload the page.');
    return true;
    } finally {
      savingRef.current = false;
      setSavingStudio(false);
    }
  }

  async function publish() {
    if (savingRef.current) { setMsg('Save is already in progress — one moment.'); return; }
    const problem = validateForPublish() || validateStudioEdits();
    if (problem) { setMsg(problem); return; }
    // Save first (with the published status), publish only after the
    // save confirms — never publish stale/unsaved edits.
    savingRef.current = true;
    setSavingStudio(true);
    try {
      const saved = await p.onSave(buildAgent('active'));
      if (saved === false) {
        setMsg('Publish stopped: the save did not confirm, so the agent was not published. Your draft is kept.');
        return;
      }
      const clientOk = await applyClientEdits();
      if (clientOk) {
        clearStudioDraft(a.id);
        setLastSavedSnapshot(currentSnapshot);
      }
      const statusResult = await p.onSetStatus(a.id, 'active');
      if (statusResult === false) {
        setMsg(clientOk
          ? 'Settings saved, but publishing did not confirm — try Publish again.'
          : 'Publishing did not confirm, and the Business Name / Website change did not confirm either — your typed values are kept here. Press Save to retry that change, then try Publish again.');
      } else if (!clientOk) {
        // The agent row already saved as active, so say exactly what
        // did and did not confirm; draft/snapshot stay unsaved.
        setMsg('Agent published (Active), but the Business Name / Website change did not confirm — your typed values are kept here. Press Save to retry that change.');
      } else {
        setMsg('Agent published (Active).');
      }
      if (currentSnapshotRef.current !== currentSnapshot) {
        // Same in-flight edit race as save(): what published is the
        // snapshot from when Publish was pressed. Restore the newer
        // edits as the draft (clientOk cleared it above) and say
        // they still need a Save — never claim they are live.
        if (studioDraftRef.current) saveStudioDraft(a.id, studioDraftRef.current);
        setMsg(statusResult === false
          ? 'Publishing did not confirm, and edits you made while publishing are NOT saved yet — they are kept here. Press Save, then try Publish again.'
          : 'Agent published (Active) with the settings from when you pressed Publish. Edits you made while publishing are NOT saved yet — they are kept here, press Save to save them.');
      }
    } finally {
      savingRef.current = false;
      setSavingStudio(false);
    }
  }

  function regenPrompt() {
    setSystemPrompt(generateSystemPrompt({ businessName, agentName: name, industry, voiceGoal, chatbotGoal, knowledge }));
    setMsg('System prompt regenerated from the business details. Click Save to make it permanent.');
  }

  function onIndustryChange(v: string) {
    const upd = industryChangeUpdate({ from: industry, to: v, businessName, voiceGoal, chatbotGoal });
    setIndustry(v);
    setVoiceGoal(upd.voiceGoal);
    updateChatbotGoal(upd.chatbotGoal);
    setMsg(upd.kept.length
      ? `Industry changed to "${v}". Your edited ${upd.kept.join(' and ')} was kept — only unedited templates were replaced. Use "Let AI Suggest" if you want the new template instead.`
      : `Goal templates for the "${v}" industry have been applied — you can edit them if needed.`);
  }

  function previewVoice(vName: string) {
    if (!('speechSynthesis' in window)) {
      setMsg('Voice preview is not available in this browser. Select a voice and save it.');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(`Hello! I am ${name}, the AI assistant for ${businessName}. I can help you with bookings and questions.`);
    const match = window.speechSynthesis.getVoices().find((v) => v.name.toLowerCase().includes(vName.toLowerCase()));
    if (match) u.voice = match;
    window.speechSynthesis.speak(u);
    setMsg(`Previewing "${vName}".`);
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
    const labelIssue = customFieldLabelIssue(label, fields.map((f) => f.label));
    if (labelIssue) { setMsg(labelIssue); return; }
    const key = `custom-${label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}-${fields.length}`;
    setFields([...fields, { key, label, enabled: true, custom: true }]);
    setCustomLabel('');
  }

  function widgetImageFileOk(file: File, label: string): boolean {
    const okType = /^image\/(png|jpe?g|gif|webp)$/i.test(file.type)
      || (!file.type && /\.(png|jpe?g|gif|webp)$/i.test(file.name));
    if (!okType) {
      setMsg(`Please use a PNG, JPG, GIF or WebP ${label} — SVG and other formats do not show in the chat widget, so nothing was applied.`);
      return false;
    }
    return true;
  }

  function onAvatarFile(file: File | undefined) {
    if (!file || !widgetImageFileOk(file, 'avatar')) return;
    if (file.size > 400 * 1024) {
      setMsg('Please keep the avatar under 400KB (in the demo, it is saved in your browser).');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setMsg('That avatar file could not be read — nothing was applied. Try another image.');
    reader.onload = () => {
      // Functional update: edits made while the file was reading
      // (theme/size) must not be reverted by a stale widget closure.
      setWidget((w) => ({ ...w, avatarUrl: String(reader.result) }));
      setMsg('Avatar applied. Click Save, then view it in the widget demo.');
    };
    reader.readAsDataURL(file);
  }

  function onIconFile(file: File | undefined) {
    if (!file || !widgetImageFileOk(file, 'icon')) return;
    if (file.size > 400 * 1024) {
      setMsg('Please keep the icon under 400KB (in the demo, it is saved in your browser).');
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setMsg('That icon file could not be read — nothing was applied. Try another image.');
    reader.onload = () => {
      setWidget((w) => ({ ...w, iconUrl: String(reader.result) }));
      setMsg('Icon applied. Click Save, then view it in the widget demo.');
    };
    reader.readAsDataURL(file);
  }

  function onKnowledgeFile(file: File | undefined) {
    if (!file) return;
    // The accept=".txt,.md" picker filter is bypassable ("All files"):
    // a PDF/image/empty file used to be saved as garbage or empty
    // knowledge with a success message, and long files were silently
    // cut at 20,000 characters.
    if (!/\.(txt|md)$/i.test(file.name)) {
      setMsg(`"${file.name}" is not a .txt or .md file — nothing was added. Save the text as .txt/.md, or use Create Text and paste it.`);
      return;
    }
    if (file.size === 0) {
      setMsg(`"${file.name}" is empty — nothing was added.`);
      return;
    }
    if (file.size > 1024 * 1024) {
      setMsg(`"${file.name}" is over 1MB — split it into smaller .txt/.md files (menus, prices, policies) and add each part.`);
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => setMsg(`"${file.name}" could not be read — nothing was added. Try again or paste the text with Create Text.`);
    reader.onload = () => {
      const text = String(reader.result ?? '');
      if (!text.trim() || text.includes('\u0000')) {
        setMsg(`"${file.name}" has no readable text — nothing was added.`);
        return;
      }
      const truncated = text.length > 20000;
      void addSourceConfirmed(
        { agentId: a.id, kind: 'file', title: capStudioText(file.name, 'Knowledge file', STUDIO_CAPS.kbTitle), content: text.slice(0, 20000), url: '', enabled: true },
        `File "${file.name}" has been added as a knowledge source.${truncated ? ' Note: only the first 20,000 characters were kept — add the rest as another file if it matters.' : ''} The chatbot will now answer using it as well.`,
        () => setKbMode('list'),
      );
    };
    reader.readAsText(file);
  }

  async function doCopy(label: string, text: string, note = '') {
    const ok = await copyText(text);
    setCopied(ok ? `${label} copied.${note}` : `${label} could not be copied — please select the text and copy it manually.`);
  }

  function openDialer() {
    if (p.onOpenDialer) p.onOpenDialer(a.clientId, a.id);
    else p.onOpenCall(a.clientId, a.id);
  }

  const embedBase = `${window.location.origin}${window.location.pathname.replace(/[^/]*$/, '')}`;
  // Demo sandbox: the agent exists only in this browser, so its test
  // link carries a sample snapshot and resolves anywhere; a real
  // website embed needs a real (signed-up, published) agent.
  // The Offline preview toggle is preview-only: it must never leak
  // into a shareable demo test link as a paused agent.
  const ownTestLink = p.realMode ? testLinkFor(a.id) : demoTestLinkFor({ ...previewAgent, status: 'active', active: true }, p.client);
  // The snippet must carry the SAVED appearance/business: the chat
  // inside the iframe reads saved settings from the database, so a
  // snippet built from unsaved edits would show one colour/size on
  // the launcher and another in the panel (and silently revert).
  const snippetUnsavedDrift = p.realMode && (
    JSON.stringify({ ...widget, customWidth: clampCustomWidth(widget.customWidth) })
      !== JSON.stringify({ ...a.widget, customWidth: clampCustomWidth(a.widget.customWidth) })
    || (botBusinessName.trim() && botBusinessName.trim() !== businessName)
  );
  const embedSnippet = p.realMode
    ? buildEmbedSnippet({ base: embedBase, agentId: a.id, businessName, widget: a.widget, testLink: ownTestLink })
    : `<!-- Sample demo link — opens this agent's test page in any browser. A real website embed snippet is created after signup, when the agent is published. -->\n<a href="${escapeHtmlAttr(ownTestLink)}">Chat with ${escapeHtmlAttr(name)} (sample demo)</a>`;
  const filteredVoices = VOICES[voiceProvider].filter(
    (v) => v.name.toLowerCase().includes(voiceSearch.toLowerCase()) || v.style.toLowerCase().includes(voiceSearch.toLowerCase()),
  );

  return (
    <div className={`studio-layout${studioTab === 'chatbot' ? ' studio-layout-chatbot' : ''}`}>
      <div className="studio-main">
        <div className="studio-topbar">
          <button className="btn small ghost studio-back" onClick={p.onBack} aria-label="Back to agents list">←</button>
          <div className="studio-top-left">
            <div>
              <div className="studio-name-row">
                <strong className="studio-agent-name">{name}</strong>
                <span className="tag">{statusLabel}</span>
              </div>
              <div className="muted small">{businessName}</div>
            </div>
          </div>
          <div className="studio-top-right">
            <button className="btn small" onClick={openDialer}>Dialer</button>
            {p.onOpenAdvanced && <button className="btn small" onClick={p.onOpenAdvanced}>Advanced</button>}
            <button className="btn small" onClick={() => void doCopy('Test link', ownTestLink, a.status !== 'active' ? ` Note: this agent is ${a.status} — the link shows a paused card until you Publish it.` : '')}>Test Link</button>
            <button className="btn small primary" disabled={a.status === 'active' || savingStudio} onClick={() => void publish()}>{a.status === 'active' ? 'Published' : savingStudio ? 'Saving…' : 'Publish'}</button>
            {(a.status === 'active' || a.status === 'paused') && (
              <details className="studio-more-menu">
                <summary className="btn small" aria-label="More agent actions">…</summary>
                <div className="studio-more-pop">
                  {a.status === 'active' && <button className="btn small" onClick={async () => { const ok = await p.onSetStatus(a.id, 'paused'); setMsg(ok === false ? 'Agent could not be paused — it may still be answering. See the error above and try again.' : 'Agent paused.'); }}>Pause</button>}
                  {a.status === 'paused' && <button className="btn small" onClick={async () => { const ok = await p.onSetStatus(a.id, 'draft'); setMsg(ok === false ? 'Agent could not be moved to Draft — see the error above and try again.' : 'Agent moved back to Draft.'); }}>Move to Draft</button>}
                </div>
              </details>
            )}
          </div>
        </div>
        {copied && <p className="ok">{copied}</p>}
        {msg && <p className="ok" role="status">{msg}</p>}

        <div className="tabs" role="tablist" aria-label="Agent Studio sections" onKeyDown={onTabListKeyDown}>
          {STUDIO_TABS.map((t) => (
            <button
              key={t.tab}
              type="button"
              role="tab"
              id={studioTabId(t.tab)}
              aria-controls={studioTab === t.tab ? studioPanelId(t.tab) : undefined}
              aria-selected={studioTab === t.tab}
              tabIndex={studioTab === t.tab ? 0 : -1}
              className={`tab ${studioTab === t.tab ? 'active' : ''}`}
              onClick={() => selectStudioTab(t.tab)}
            >
              {t.label}
            </button>
          ))}
        </div>

        {studioTab === 'agent' && (
          <div role="tabpanel" id={studioPanelId('agent')} aria-labelledby={studioTabId('agent')} tabIndex={0}>
            <div className="card wide">
              <h2>Agent settings</h2>
              <div className="form-grid">
                <label>Agent name<input value={name} maxLength={STUDIO_CAPS.name} onChange={(e) => setName(e.target.value)} /></label>
                <label>Industry
                  <select value={industry} onChange={(e) => onIndustryChange(e.target.value)} aria-label="Industry">
                    {selectOptionsWithSaved(INDUSTRIES.map((i) => i.name), industry).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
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
                <input value={firstMessage} maxLength={STUDIO_CAPS.firstMessage} onChange={(e) => setFirstMessage(e.target.value)} aria-label="First Message" />
              </label>
            </div>

            <div className="card wide">
              <h2>Prompt</h2>
              <label className="block">System Prompt (generated from business details; editable)
                <textarea rows={6} maxLength={STUDIO_CAPS.systemPrompt} value={systemPrompt} onChange={(e) => setSystemPrompt(e.target.value)} aria-label="System Prompt" />
              </label>
              <button className="btn small" onClick={regenPrompt}>Regenerate Prompt from Details</button>
              <label className="block">Business Knowledge — one fact per line, or "Q: question A: answer"
                <textarea rows={5} maxLength={STUDIO_CAPS.knowledge} value={knowledge} onChange={(e) => setKnowledge(e.target.value)} aria-label="Business knowledge" />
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
                    {selectOptionsWithSaved(LANGUAGES, language).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
              </div>
              <label className="block">Responsiveness: <strong>{responsivenessLabel(responsiveness)}</strong> (Fast ← → Thoughtful)
                <input type="range" min={0} max={100} value={responsiveness} onChange={(e) => setResponsiveness(Number(e.target.value))} aria-label="Responsiveness" />
              </label>
              <label className="block">Default personality (used only when Bot Builder personality is empty)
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
              <p className="muted small">Tap Preview to hear the voice.</p>
            </div>

          </div>
        )}

        {studioTab === 'sms' && (
          <div className="card wide" role="tabpanel" id={studioPanelId('sms')} aria-labelledby={studioTabId('sms')} tabIndex={0}>
            <h2>SMS &amp; Transfer</h2>
            <div className="grid2">
              <div className="card">
                <h3>Transfer to a human</h3>
                {transferActions.length === 0 ? (
                  <p className="empty-state">No transfer number yet.</p>
                ) : (
                  <ul className="list">
                    {transferActions.map((ta) => (
                      <li key={ta.id} className="client-row">
                        <div className="client-main">
                          <strong>{ta.name}</strong>
                          <div className="muted">{ta.phone}</div>
                        </div>
                        <button className="btn small ghost" onClick={() => { setTransferActions(transferActions.filter((x) => x.id !== ta.id)); setMsg('Transfer action removed. Click Save Studio Settings to keep the change.'); }}>Remove</button>
                      </li>
                    ))}
                  </ul>
                )}
                {!showTransferForm ? (
                  <button className="btn primary" onClick={() => setShowTransferForm(true)}>+ Add transfer number</button>
                ) : (<>
                <div className="form-grid">
                  <label>Action name<input value={newTransferName} maxLength={STUDIO_CAPS.actionName} onChange={(e) => setNewTransferName(e.target.value)} placeholder="e.g. Transfer to owner" /></label>
                  <label>Phone number<input value={newTransferPhone} maxLength={STUDIO_CAPS.transferPhone} inputMode="tel" autoComplete="tel" onChange={(e) => setNewTransferPhone(e.target.value)} placeholder="e.g. +44 20 7946 0958" /></label>
                </div>
                <button
                  className="btn small"
                  onClick={() => {
                    const phone = newTransferPhone.trim();
                    const phoneIssue = transferPhoneIssue(phone);
                    if (phoneIssue) { setMsg(phoneIssue); return; }
                    if (transferActions.some((x) => x.phone.replace(/\D/g, '') === phone.replace(/\D/g, ''))) {
                      setMsg('That number is already a transfer action — not added again.');
                      return;
                    }
                    setTransferActions([...transferActions, { id: `ta-${Date.now()}`, name: newTransferName.trim() || 'Transfer to human', phone }]);
                    setNewTransferName('');
                    setNewTransferPhone('');
                    setMsg('Transfer action added. Click Save Studio Settings to keep it.');
                  }}
                >
                  + Add Transfer Action
                </button>
                </>)}
              </div>
              <div className="card">
                <h3>Text follow-ups</h3>
                {smsActions.length === 0 ? (
                  <p className="empty-state">No text follow-up yet.</p>
                ) : (
                  <ul className="list">
                    {smsActions.map((sa) => (
                      <li key={sa.id} className="client-row">
                        <div className="client-main">
                          <strong>{sa.name}</strong>
                          <div className="muted">{sa.message}</div>
                        </div>
                        <button className="btn small ghost" onClick={() => { setSmsActions(smsActions.filter((x) => x.id !== sa.id)); setMsg('SMS action removed. Click Save Studio Settings to keep the change.'); }}>Remove</button>
                      </li>
                    ))}
                  </ul>
                )}
                {!showSmsForm ? (
                  <button className="btn primary" onClick={() => setShowSmsForm(true)}>+ Add text follow-up</button>
                ) : (<>
                <div className="form-grid">
                  <label>Action name<input value={newSmsName} maxLength={STUDIO_CAPS.actionName} onChange={(e) => setNewSmsName(e.target.value)} placeholder="e.g. Booking confirmation" /></label>
                  <label>Message<input value={newSmsMessage} maxLength={STUDIO_CAPS.smsMessage} onChange={(e) => setNewSmsMessage(e.target.value)} placeholder="e.g. Your booking is confirmed. See you soon!" /></label>
                </div>
                <button
                  className="btn small"
                  onClick={() => {
                    if (!newSmsMessage.trim()) { setMsg('A message is required for an SMS action.'); return; }
                    if (smsActions.some((x) => x.message.trim().toLowerCase() === newSmsMessage.trim().toLowerCase())) {
                      setMsg('That SMS message is already saved — not added again.');
                      return;
                    }
                    setSmsActions([...smsActions, { id: `sa-${Date.now()}`, name: newSmsName.trim() || 'SMS confirmation', message: newSmsMessage.trim() }]);
                    setNewSmsName('');
                    setNewSmsMessage('');
                    setMsg('SMS action added. Click Save Studio Settings to keep it.');
                  }}
                >
                  + Add SMS Action
                </button>
                </>)}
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
            <p className="muted small">The first transfer number is shown to chat visitors who ask for a human. Click Save Studio Settings to keep changes.</p>
          </div>
        )}

        {studioTab === 'integrations' && (
          <div className="card wide" role="tabpanel" id={studioPanelId('integrations')} aria-labelledby={studioTabId('integrations')} tabIndex={0}>
            <h2>Integrations</h2>
            <div className="card integration-card">
              <h3>Connect your apps</h3>
              <p className="muted">Browse the app list, or describe what you want in your own words.</p>
              <div className="cta-row">
                <button className="btn primary" onClick={() => setAppModal(true)}>+ Browse all apps</button>
                <button className="btn small ghost" onClick={() => { if (p.onOpenVideos) p.onOpenVideos(); else setMsg('Help videos open from the account menu.'); }}>Watch the video guide</button>
              </div>
              <label className="block" style={{ marginTop: 14 }}>What should your agent do?
                <textarea rows={3} maxLength={STUDIO_CAPS.integrationRequest} value={integrationRequest}
                  onChange={(e) => setIntegrationRequest(e.target.value)}
                  placeholder="e.g. When a caller books, check the calendar for the date and add the booking to Google Sheets."
                  aria-label="What should your agent do?" />
              </label>
              <p className="muted small">Click Save Studio Settings below to save this with the agent.</p>
            </div>
          </div>
        )}

        {studioTab === 'knowledge' && (
          <div className="card wide" role="tabpanel" id={studioPanelId('knowledge')} aria-labelledby={studioTabId('knowledge')} tabIndex={0}>
            <h2>Knowledge Base</h2>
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
                  <label>URL title<input value={srcUrlTitle} maxLength={STUDIO_CAPS.kbTitle} onChange={(e) => setSrcUrlTitle(e.target.value)} placeholder="e.g. Website Menu Page" /></label>
                  <label>URL<input value={srcUrl} maxLength={STUDIO_CAPS.kbUrl} inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setSrcUrl(e.target.value)} placeholder="https://…" /></label>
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
                      <textarea rows={5} maxLength={STUDIO_CAPS.kbContent} value={kbPaste} onChange={(e) => setKbPaste(e.target.value)} placeholder="Paste services, prices, opening hours…" aria-label="Paste website text" />
                    </label>
                    <div className="cta-row">
                      <button className="btn small" disabled={kbSaving} onClick={() => { if (!kbPaste.trim()) { setMsg('Paste some text first.'); return; } void addSourceConfirmed({ agentId: a.id, kind: 'text', title: srcUrlTitle.trim() || 'Website (pasted)', content: kbPaste.trim(), url: srcUrl.trim(), enabled: true }, 'Pasted text added as knowledge.', () => { setKbPaste(''); setKbUrlError(''); setSrcUrl(''); setSrcUrlTitle(''); setKbMode('list'); }); }}>Add Pasted Text as Knowledge</button>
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
                  <input type="file" accept=".txt,.md" hidden disabled={kbSaving} onChange={(e) => { onKnowledgeFile(e.target.files?.[0]); e.target.value = ''; }} />
                </label>
                <button className="btn small ghost" onClick={() => setKbMode('list')}>Cancel</button>
              </div>
            )}
            {kbMode === 'text' && (
              <div className="card" style={{ marginTop: 14 }}>
                <h3>Create Text</h3>
                <label className="block">Title
                  <input value={srcTitle} maxLength={STUDIO_CAPS.kbTitle} onChange={(e) => setSrcTitle(e.target.value)} placeholder="e.g. Eid Offer" />
                </label>
                <label className="block">Content — "Q: question A: answer" lines
                  <textarea rows={3} maxLength={STUDIO_CAPS.kbContent} value={srcBody} onChange={(e) => setSrcBody(e.target.value)} placeholder={'Q: What is the Eid offer? A: …'} />
                </label>
                <div className="cta-row">
                  <button className="btn small" disabled={kbSaving} onClick={() => { if (!srcBody.trim()) { setMsg('Content is required for a text source.'); return; } void addSourceConfirmed({ agentId: a.id, kind: 'text', title: srcTitle.trim() || 'Text source', content: srcBody.trim(), url: '', enabled: true }, 'Text source added.', () => { setSrcTitle(''); setSrcBody(''); setKbMode('list'); }); }}>Add Text Source</button>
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
                    disabled={kbSaving}
                    onClick={() => {
                      const t = industryTemplate(industry);
                      void addSourceConfirmed(
                        { agentId: a.id, kind: 'text', title: capStudioText(`${industry} knowledge pack`, 'Knowledge pack', STUDIO_CAPS.kbTitle), content: t.knowledge.join('\n'), url: '', enabled: true },
                        'Industry knowledge pack added from the library.',
                        () => setKbMode('list'),
                      );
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
            <button className="btn small" onClick={() => {
              if (parseKnowledgeItems(knowledge).some((i) => !i.answer.trim())) {
                setMsg('Fill in the empty knowledge item first — an empty row teaches the agent nothing.');
                return;
              }
              setKnowledge(knowledge ? `${knowledge}\nQ:  A:` : 'Q:  A:');
            }}>Add knowledge item</button>

            <h3 style={{ marginTop: 18 }}>KNOWLEDGE BASE ITEMS</h3>
            <ul className="list">
              {mySources
                .filter((s) => !kbSearch.trim() || s.title.toLowerCase().includes(kbSearch.toLowerCase()) || s.content.toLowerCase().includes(kbSearch.toLowerCase()) || (s.url || '').toLowerCase().includes(kbSearch.toLowerCase()))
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
                        disabled={kbBusyId === s.id}
                        onChange={async (e) => {
                          if (!p.onUpdateSource) { setMsg(`Channel for "${s.title}" could not be saved here.`); return; }
                          setKbBusyId(s.id);
                          try {
                            const ok = await p.onUpdateSource({ ...s, channel: e.target.value as KnowledgeChannel });
                            if (ok === false) setMsg(`Channel for "${s.title}" was NOT saved — see the error above.`);
                          } finally { setKbBusyId(null); }
                        }}
                      >
                        <option value="both">Voice + Chat</option>
                        <option value="voice">Voice only</option>
                        <option value="chat">Chat only</option>
                      </select>
                      <button className="btn small" disabled={kbBusyId === s.id} onClick={() => { setKbEditId(s.id); setKbEditTitle(s.title); setKbEditContent(s.content); }}>Edit</button>
                      <button className="btn small" disabled={kbBusyId === s.id} onClick={async () => { setKbBusyId(s.id); try { const ok = await p.onToggleSource(s.id); setMsg(ok === false ? `"${s.title}" could not be turned ${s.enabled ? 'off' : 'on'} — it is still ${s.enabled ? 'ON' : 'OFF'}. See the error above.` : `"${s.title}" turned ${s.enabled ? 'off' : 'on'}.`); } finally { setKbBusyId(null); } }}>{s.enabled ? 'ON — Turn Off' : 'OFF — Turn On'}</button>
                      <button className="btn small ghost" disabled={kbBusyId === s.id} onClick={async () => { setKbBusyId(s.id); try { const ok = await p.onDeleteSource(s.id); setMsg(ok === false ? `"${s.title}" could NOT be deleted — it is still in the knowledge base. See the error above.` : `"${s.title}" deleted.`); } finally { setKbBusyId(null); } }}>Delete</button>
                    </div>
                    {kbEditId === s.id && (
                      <div className="card" style={{ width: '100%', marginTop: 8 }}>
                        <label className="block">Title<input value={kbEditTitle} maxLength={STUDIO_CAPS.kbTitle} onChange={(e) => setKbEditTitle(e.target.value)} /></label>
                        <label className="block">Content<textarea rows={4} maxLength={STUDIO_CAPS.kbContent} value={kbEditContent} onChange={(e) => setKbEditContent(e.target.value)} /></label>
                        <div className="cta-row">
                          <button className="btn small primary" disabled={kbBusyId === s.id} onClick={async () => {
                            if (!kbEditContent.trim()) { setMsg('Content is empty — an empty source teaches the agent nothing. Add the facts, or Delete the source instead. Your edits are still here.'); return; }
                            const editIssue = studioFieldIssue([
                              { label: 'Knowledge title', value: kbEditTitle, cap: STUDIO_CAPS.kbTitle, singleLine: true, savedValue: s.title },
                              { label: 'Knowledge content', value: kbEditContent, cap: STUDIO_CAPS.kbContent, savedValue: s.content },
                            ]);
                            if (editIssue) { setMsg(`${editIssue} Your edits are still here.`); return; }
                            if (!p.onUpdateSource) { setMsg('This source could not be saved here — your edits are still here.'); return; }
                            setKbBusyId(s.id);
                            try {
                              const ok = await p.onUpdateSource({ ...s, title: kbEditTitle.trim() || s.title, content: kbEditContent });
                              if (ok === false) { setMsg('Knowledge source could NOT be saved — your edits are still here. See the error above and save again.'); return; }
                              setKbEditId(null); setMsg('Knowledge source updated.');
                            } finally { setKbBusyId(null); }
                          }}>Save source</button>
                          <button className="btn small ghost" onClick={() => setKbEditId(null)}>Cancel</button>
                        </div>
                      </div>
                    )}
                  </li>
                ))}
              {mySources.length === 0 && (
                <li className="empty-state">No knowledge base items yet. Add a URL, file, text, or a pack from the library above.</li>
              )}
              {mySources.length > 0 && mySources.filter((s) => !kbSearch.trim() || s.title.toLowerCase().includes(kbSearch.toLowerCase()) || s.content.toLowerCase().includes(kbSearch.toLowerCase()) || (s.url || '').toLowerCase().includes(kbSearch.toLowerCase())).length === 0 && (
                <li className="muted">No items match &ldquo;{kbSearch}&rdquo;.</li>
              )}
            </ul>
          </div>
        )}

        {studioTab === 'chatbot' && (
          <div className="chatbot-builder" role="tabpanel" id={studioPanelId('chatbot')} aria-labelledby={studioTabId('chatbot')} tabIndex={0}>
            <div className="chatbot-left card">
              <h2>Chatbot Builder</h2>
              <label className="checkline">
                <input type="checkbox" checked={a.status === 'active'} disabled={savingStudio}
                  onChange={async (e) => {
                    const ok = await p.onSetStatus(a.id, e.target.checked ? 'active' : 'paused');
                    setMsg(ok === false ? 'Chatbot could not be switched — see the error above and try again.' : e.target.checked ? 'Chatbot enabled.' : 'Chatbot disabled.');
                  }} />
                <span>Chatbot enabled</span>
              </label>
              <label className="block">Website
                <input value={botWebsite} maxLength={STUDIO_CAPS.website} placeholder="https://yourwebsite.com"
                  aria-label="Website" inputMode="url" autoComplete="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                  onChange={(e) => setBotWebsite(e.target.value)} />
              </label>
              <button className="btn small" disabled={savingStudio || autofillBusy} onClick={async () => {
                const site = botWebsite.trim();
                if (!site) { setMsg('Add the business website first, then autofill.'); return; }
                setAutofillBusy(true);
                const result = await buildDemoFromUrl(site, previewBusinessName);
                setAutofillBusy(false);
                if (result.ok) {
                  await addSourceConfirmed(
                    { agentId: a.id, kind: 'url', title: 'Website', content: result.lines.join('\n'), url: result.url, enabled: true },
                    `${result.lines.length} facts read from the website — the chatbot can answer from them now.`,
                  );
                } else setMsg(result.reason);
              }}>{autofillBusy ? 'Reading website…' : 'Autofill from website'}</button>
              <div className="chatbot-pick">
                <span className="muted small">Theme</span>
                <div className="theme-grid" role="group" aria-label="Widget theme">
                  {WIDGET_THEMES.map((t) => (
                    <button key={t.name} type="button" aria-pressed={widget.theme === t.name}
                      className={`theme-swatch ${widget.theme === t.name ? 'selected' : ''}`}
                      onClick={() => setWidget({ ...widget, theme: t.name, shade: t.color })}>
                      <span className="swatch-dot" style={{ background: t.color }} aria-hidden="true" />
                      {t.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="chatbot-pick">
                <span className="muted small">Size</span>
                <div className="mode-toggle" role="group" aria-label="Widget size">
                  {(['compact', 'normal', 'large'] as WidgetSize[]).map((sz) => (
                    <button key={sz} type="button" aria-pressed={widget.size === sz}
                      className={`btn small ${widget.size === sz ? 'primary' : ''}`}
                      onClick={() => setWidget({ ...widget, size: sz })}>{sz === 'compact' ? 'Compact' : sz === 'normal' ? 'Normal' : 'Large'}</button>
                  ))}
                </div>
              </div>
              <div className="chatbot-pick">
                <span className="muted small">Icon</span>
                <div className="mode-toggle" role="group" aria-label="Widget icon">
                  {(['doodle', 'bubbles', 'dots', 'stack', 'phone'] as WidgetIcon[]).map((ic) => (
                    <button key={ic} type="button" aria-pressed={widget.icon === ic}
                      className={`btn small ${widget.icon === ic ? 'primary' : ''}`}
                      onClick={() => setWidget({ ...widget, icon: ic })}>{ic === 'doodle' ? 'Doodle' : ic === 'bubbles' ? 'Bubbles' : ic === 'dots' ? 'Dots' : ic === 'stack' ? 'Stack' : 'Phone'}</button>
                  ))}
                </div>
              </div>
              <label className="checkline">
                <input type="checkbox" checked={!previewOffline} onChange={(e) => setPreviewOfflineMode(!e.target.checked)} />
                <span>Online preview</span>
              </label>
              <div className="cta-row">
                <button className="btn small" onClick={() => { setPreviewMessages([]); setPreviewNote(''); }}>Reset preview</button>
                <button className="btn small" onClick={() => {
                  setBotSnapshot({
                    name, botBusinessName, botWebsite, botWaitTime, botAnswerStyle,
                    botLlmModel, botPersonality, botGoal, botAdditionalInfo,
                    chatbotGoal, llmModel,
                    firstMessage, botOfflineMessage, botLeadCapture,
                    widget: structuredClone(widget),
                  });
                  setBotTab('setup');
                  setBotOpen(true);
                }}>Bot settings</button>
              </div>
              <button className="btn primary" disabled={savingStudio} onClick={() => void save()}>{savingStudio ? 'Saving…' : 'Save'}</button>
            </div>
            <div className="chatbot-site chat-preview-wrap">
              {hasLiveSite && !siteBlocked ? (
                <iframe className="chat-preview-frame chatbot-site-frame" title={`${previewBusinessName} website`}
                  src={previewSiteUrl}
                  sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
                  loading="lazy"
                  onLoad={() => { siteLoadedRef.current = true; setSiteLoaded(true); }} />
              ) : (
                <p className="empty-state chatbot-site-empty">{hasLiveSite
                  ? 'This website blocks embedding, so it cannot open here — the chat widget on the right still works exactly as your visitors will see it.'
                  : 'Add and save the business website on the left — it opens here with the chat widget live on it.'}</p>
              )}
              <ChatWidget
                preview
                livePreview
                demoMode={!p.realMode}
                agent={previewAgent}
                businessName={previewBusinessName}
                messages={previewMessages}
                sources={mySources}
                onMessages={setPreviewMessages}
                onLead={(leadName, leadPhone) => setPreviewNote(`Preview lead captured: ${leadName} — ${leadPhone}. (Preview only — no lead was saved.)`)}
                accent={safeWidgetColor(widgetThemeColor(widget))}
              />
              {previewNote && <p className="ok chatbot-preview-note">{previewNote}</p>}
            </div>
          </div>
        )}

        {studioTab === 'conversations' && (
          <div className="card wide" role="tabpanel" id={studioPanelId('conversations')} aria-labelledby={studioTabId('conversations')} tabIndex={0}>
            <h2>Conversations</h2>
            <p className="muted">Chats and test calls for {businessName}, newest first.</p>
            {p.chats.length === 0 && p.calls.length === 0 ? (
              <>
                <p className="empty-state">No conversations yet.</p>
                <div className="cta-row">
                  <button className="btn small" onClick={() => p.onOpenCall(a.clientId, a.id)}>Start Test Call</button>
                  <button className="btn small" onClick={() => p.onOpenWidget(a.clientId, a.id)}>Widget demo</button>
                </div>
              </>
            ) : (
              <>
                <div className="cta-row">
                  <input value={convSearch} onChange={(e) => setConvSearch(e.target.value)} placeholder="Search caller, summary or message text…" aria-label="Search conversations" style={{ flex: '1 1 220px' }} />
                  {convSearch && <button className="btn small" onClick={() => setConvSearch('')}>Clear search</button>}
                </div>
                {convSearch.trim() && visibleCalls.length === 0 && visibleChats.length === 0 && (
                  <p className="empty-state">No conversations match “{convSearch.trim()}”. Clear the search to see all {p.calls.length} call{p.calls.length === 1 ? '' : 's'} and {p.chats.length} chat message{p.chats.length === 1 ? '' : 's'}.</p>
                )}
              </>
            )}
            {visibleCalls.length > 0 && (
              <>
                <h3>Calls ({visibleCalls.length}{convSearch.trim() ? ` of ${p.calls.length}` : ''})</h3>
                {visibleCalls.length > 50 && <p className="muted small">Showing the latest 50 calls — search to find an older one.</p>}
                <ul className="list">
                  {visibleCalls.slice(0, 50).map((c) => (
                    <li key={c.id} className="client-row">
                      <div className="client-main">
                        <strong>{c.caller?.trim() || 'Unknown caller'}</strong>
                        <div className="muted">{c.summary?.trim() || 'No summary recorded for this call.'}</div>
                        <div className="muted small">{formatAtDisplay(c.at)} · {formatDurationSec(c.durationSec)} · Test call</div>
                        {playableRecordingUrl(c.recordingUrl) ? (
                          <audio controls src={playableRecordingUrl(c.recordingUrl)} preload="none" style={{ width: '100%', marginTop: 6 }}>
                            Your browser cannot play this recording.
                          </audio>
                        ) : (
                          <div className="muted small">No recording for this call.</div>
                        )}
                        {c.transcript && c.transcript.some((t) => t.text?.trim()) && (
                          <>
                            <button className="btn small" aria-expanded={expandedCall === c.id} onClick={() => setExpandedCall(expandedCall === c.id ? null : c.id)}>
                              {expandedCall === c.id ? 'Hide transcript' : 'Show transcript'}
                            </button>
                            {expandedCall === c.id && (
                              <div className="transcript">
                                {c.transcript.filter((t) => t.text?.trim()).map((t, i) => (
                                  <div key={i} className={`bubble ${t.who === 'agent' ? 'agent' : 'user'}`} style={{ whiteSpace: 'pre-wrap' }}>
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
            {visibleChats.length > 0 && (
              <>
                <h3>Chat transcripts</h3>
                <p className="muted small">
                  {convSearch.trim()
                    ? `${visibleChats.length} matching message${visibleChats.length === 1 ? '' : 's'} of ${p.chats.length} saved`
                    : `${p.chats.length} saved message${p.chats.length === 1 ? '' : 's'} from website widget chats`}
                  {visibleChats.length > 50 ? ' — showing the latest 50' : ''}.
                </p>
                <div className="transcript">
                  {visibleChats.slice(-50).map((m, i) => (
                    <div key={i} className={`bubble ${m.role === 'agent' ? 'agent' : 'user'}`} style={{ whiteSpace: 'pre-wrap' }}>
                      <strong>{m.role === 'agent' ? 'Agent' : 'Visitor'}: </strong>{m.text}
                      {m.at && <div className="muted small">{formatAtDisplay(m.at)}</div>}
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {studioTab === 'leads' && (
          <div className="card wide" role="tabpanel" id={studioPanelId('leads')} aria-labelledby={studioTabId('leads')} tabIndex={0}>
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
          <div className="card wide" role="tabpanel" id={studioPanelId('contacts')} aria-labelledby={studioTabId('contacts')} tabIndex={0}>
            <h2>Contacts ({contacts.length})</h2>
            <p className="muted">Built from captured leads — one entry per phone, newest first. Contacts added or imported here belong to {businessName} (this agent).</p>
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
                <label>Name<input value={contactName} maxLength={STUDIO_CAPS.contactName} onChange={(e) => setContactName(e.target.value)} placeholder="e.g. Sarah Smith" /></label>
                <label>Phone<input value={contactPhone} maxLength={STUDIO_CAPS.contactPhone} inputMode="tel" autoComplete="tel" onChange={(e) => setContactPhone(e.target.value)} placeholder="+1 555 000 0000" /></label>
                <label>Note<input value={contactNote} maxLength={STUDIO_CAPS.contactNote} onChange={(e) => setContactNote(e.target.value)} placeholder="Optional" /></label>
              </div>
              <div className="cta-row">
                <button className="btn small primary" disabled={contactBusy} onClick={async () => {
                  const forAgentId = a.id;
                  if (isContactWriteInFlight(forAgentId)) {
                    showContactMsg('A contact import is already in progress for this agent — wait for it to finish, then add this contact. Nothing was added yet.', forAgentId, false);
                    return;
                  }
                  const phoneIssue = contactPhoneIssue(contactPhone);
                  if (!contactName.trim() || phoneIssue) {
                    showContactMsg(!contactName.trim() ? 'Enter a contact name and a valid phone number.' : (phoneIssue as string));
                    return;
                  }
                  if (phoneAlreadyKnown(contactPhone, contacts.map((c) => c.phone))) {
                    showContactMsg('That phone number is already in contacts — not added again.');
                    return;
                  }
                  if (!p.onAddContact) { showContactMsg('Contacts cannot be added here — the details are still here.'); return; }
                  if (!tryBeginContactWrite(forAgentId, 'manual', 'Adding contact…')) {
                    showContactMsg('A contact import is already in progress for this agent — wait for it to finish, then add this contact. Nothing was added yet.', forAgentId, false);
                    return;
                  }
                  try {
                    const ok = await p.onAddContact(contactName.trim(), contactPhone.trim(), contactNote.trim() || 'Added manually');
                    if (ok === false) { showContactMsg('Contact could NOT be saved — the details are still here. See the error above and add again.', forAgentId); return; }
                    if (mountedRef.current && agentIdRef.current === forAgentId) {
                      setContactName(''); setContactPhone(''); setContactNote('');
                    }
                    showContactMsg('Contact added.', forAgentId);
                  } catch {
                    // A rejected save used to fail silently (unhandled
                    // rejection, no feedback at all).
                    showContactMsg('Contact could NOT be saved — the details are still here. See the error above and add again.', forAgentId);
                  } finally {
                    endContactWrite(forAgentId);
                  }
                }}>{contactWriteKind === 'manual' ? 'Adding…' : contactWriteKind === 'import' ? 'Import in progress…' : 'Add contact'}</button>
                <button className="btn small" disabled={contacts.length === 0 || contactBusy} onClick={() => {
                  try {
                    const csv = contactsToCsv(contacts.map((l) => ({ name: l.name, phone: l.phone, note: l.note })));
                    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv' }));
                    const link = document.createElement('a');
                    link.href = url;
                    link.download = contactsExportFilename(businessName);
                    document.body.appendChild(link);
                    link.click();
                    link.remove();
                    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
                    showContactMsg(`Exported all ${contacts.length} contact${contacts.length === 1 ? '' : 's'} to ${contactsExportFilename(businessName)}${contactSearch.trim() ? ' (the search filter does not limit the export)' : ''}.`);
                  } catch {
                    showContactMsg('Contacts could NOT be exported — try again, or copy the numbers from the list below.');
                  }
                }}>Export CSV (all {contacts.length})</button>
                <label className="btn small file-btn">{contactWriteKind === 'import' ? 'Importing…' : 'Import CSV'}
                  <input type="file" accept=".csv,text/csv" hidden disabled={contactBusy} onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = '';
                    const forAgentId = a.id;
                    if (!file) return;
                    if (isContactWriteInFlight(forAgentId)) {
                      showContactMsg('A contact import is already in progress for this agent — wait for it to finish, then import again. This file was not imported.', forAgentId, false);
                      return;
                    }
                    if (!p.onAddContact) { showContactMsg('Contacts cannot be imported here.'); return; }
                    const importIssue = contactImportIssue(file.name, file.size);
                    if (importIssue) { showContactMsg(importIssue); return; }
                    if (!tryBeginContactWrite(forAgentId, 'import', 'Importing contacts… already in progress — another import cannot start until this one finishes.')) {
                      showContactMsg('A contact import is already in progress for this agent — wait for it to finish, then import again. This file was not imported.', forAgentId, false);
                      return;
                    }
                    void file.text().then(async (text) => {
                      const parsed = parseContactsCsv(text);
                      if (parsed.rows.length > MAX_CONTACT_IMPORT_ROWS) {
                        showContactMsg(`"${file.name}" has ${parsed.rows.length} contacts — import up to ${MAX_CONTACT_IMPORT_ROWS} at a time. Split the file and import each part; nothing was imported.`, forAgentId);
                        return;
                      }
                      const rows = parsed.rows.filter((r) => !contactPhoneIssue(r.phone));
                      const skipped = parsed.skipped + (parsed.rows.length - rows.length);
                      if (rows.length === 0) {
                        showContactMsg(`No contacts were imported from "${file.name}"${skipped ? ` — ${skipped} row${skipped === 1 ? '' : 's'} had a missing name or invalid phone` : ''}. Use columns: name, phone, note.`, forAgentId);
                        return;
                      }
                      // Skip numbers already in contacts and repeats
                      // inside the file itself, in any format
                      // (+92 300… vs 0300… is one contact).
                      const known = contacts.map((c) => c.phone);
                      const fresh = rows.filter((r) => {
                        if (phoneAlreadyKnown(r.phone, known)) return false;
                        known.push(r.phone);
                        return true;
                      });
                      const duplicates = rows.length - fresh.length;
                      // Bounded concurrency (was Promise.all: up to 500
                      // parallel saves, and one rejection failed the
                      // whole import as "file could not be read" even
                      // when most rows had saved). A failed/rejected
                      // row counts as failed; the rest continue.
                      const { imported, failed } = await saveContactsBounded(
                        fresh,
                        (r) => p.onAddContact?.(r.name, r.phone, r.note || 'Imported from CSV'),
                        3,
                        (done, total) => {
                          if (done % 10 === 0 || done === total) {
                            updateContactWriteProgress(forAgentId, `Importing contacts… ${done} of ${total} processed. Already in progress — another import cannot start until this one finishes.`);
                          }
                        },
                      );
                      showContactMsg(`Imported ${imported} contact${imported === 1 ? '' : 's'}${duplicates ? `, skipped ${duplicates} duplicate${duplicates === 1 ? '' : 's'} already in contacts` : ''}${skipped ? `, skipped ${skipped} invalid row${skipped === 1 ? '' : 's'}` : ''}${failed ? `, ${failed} could NOT be saved — see the error above` : ''}.`, forAgentId);
                    }).catch(() => {
                      showContactMsg(`"${file.name}" could not be read — no contacts were imported. Check it is a CSV file and try again.`, forAgentId);
                    }).finally(() => {
                      endContactWrite(forAgentId);
                    });
                  }} />
                </label>
              </div>
              {contactWriteKind && contactWriteText ? (
                <p className="ok" role="status">{contactWriteText}</p>
              ) : contactNotice.agentId === a.id && contactNotice.text && (
                <p className="ok" role="status">{contactNotice.text}</p>
              )}
              <p className="muted small">CSV columns: name, phone, note.</p>
            </div>
            {contacts.length > 0 && (
              <div className="cta-row">
                <input value={contactSearch} onChange={(e) => setContactSearch(e.target.value)} placeholder="Search name, phone or note…" aria-label="Search contacts" style={{ flex: '1 1 220px' }} />
                {contactSearch && <button className="btn small" onClick={() => setContactSearch('')}>Clear search</button>}
              </div>
            )}
            {contacts.length === 0 ? (
              <p className="empty-state">No contacts yet — add one above, import a CSV, or share the widget/test link so captured leads appear here automatically.</p>
            ) : visibleContacts.length === 0 ? (
              <p className="empty-state">No contacts match “{contactSearch.trim()}” — clear the search to see all {contacts.length} contacts.</p>
            ) : (
              <>
              {contactSearch.trim() && <p className="muted small">Showing {visibleContacts.length} of {contacts.length} contacts.</p>}
              <ul className="list">
                {visibleContacts.map((l) => (
                  <li key={l.id} className="client-row">
                    <div className="client-main">
                      <strong>{l.name}</strong>
                      <div className="muted">{l.phone} · {formatAtDisplay(l.at)}</div>
                      {l.note && <div className="muted small">{l.note}</div>}
                    </div>
                  </li>
                ))}
              </ul>
              </>
            )}
          </div>
        )}

        {studioTab === 'analysis' && (
          <div className="card wide" role="tabpanel" id={studioPanelId('analysis')} aria-labelledby={studioTabId('analysis')} tabIndex={0}>
            <h2>Analysis</h2>
            <div className="stat-row">
              <div className="stat-card"><span className="stat-num">{safeCount(a.callsCount)}</span><span>Calls (total)</span></div>
              <div className="stat-card"><span className="stat-num">{safeCount(a.chatsCount)}</span><span>Chats (total)</span></div>
              <div className="stat-card"><span className="stat-num">{p.leads.length}</span><span>Leads captured</span></div>
              <div className="stat-card"><span className="stat-num">{contacts.length}</span><span>Contacts</span></div>
              <div className="stat-card"><span className="stat-num">{p.calls.length ? formatDurationSec(p.calls.reduce((n, c) => n + safeDurationSec(c.durationSec), 0) / p.calls.length) : '—'}</span><span>Avg duration (recorded calls)</span></div>
              <div className="stat-card"><span className="stat-num">{p.calls.length ? formatDurationSec(p.calls.reduce((n, c) => n + safeDurationSec(c.durationSec), 0)) : '—'}</span><span>Total talk time (recorded calls)</span></div>
            </div>
            <p className="muted small">
              Leads and contacts match their tabs. Calls/Chats totals count every session (including public test-link and widget sessions), so they can be higher than the {p.calls.length} recorded call{p.calls.length === 1 ? '' : 's'} and {p.chats.length} saved chat message{p.chats.length === 1 ? '' : 's'} listed under Conversations. Call duration uses recorded test calls.
            </p>
            {safeCount(a.callsCount) === 0 && safeCount(a.chatsCount) === 0 && p.leads.length === 0 && (
              <>
                <p className="empty-state">Nothing to analyse yet. Publish the agent, then share its test link or website widget — or run a test call / widget demo yourself and the numbers will appear here.</p>
                <div className="cta-row">
                  <button className="btn small" onClick={() => p.onOpenCall(a.clientId, a.id)}>Start Test Call</button>
                  <button className="btn small" onClick={() => p.onOpenWidget(a.clientId, a.id)}>Widget demo</button>
                  <button className="btn small" onClick={() => selectStudioTab('conversations')}>Open Conversations</button>
                </div>
              </>
            )}
          </div>
        )}

        {studioTab === 'connect' && (
          <div className="card wide" role="tabpanel" id={studioPanelId('connect')} aria-labelledby={studioTabId('connect')} tabIndex={0}>
            <h2>Connect</h2>
            <div className="connect-grid">
              <div className="card">
                <h3>Phone Number</h3>
                <p className="muted">Connect the business number you already use.</p>
                <div className="cta-row">
                  <button className="btn small primary" onClick={() => setShowNumberModal(true)}>Connect existing number</button>
                  <button className="btn small" onClick={() => p.onOpenCall(a.clientId, a.id)}>Start Test Call</button>
                </div>
              </div>
              <div className="card">
                <h3>Connect Chatbot</h3>
                <p className="muted">{p.realMode ? 'Snippet for the client website — it carries your saved colour, size, icon and position. After changing appearance, Save, then copy and paste the snippet again. Test via Widget demo.' : 'Sample demo link — opens in any browser. The real website embed snippet comes after signup, when the agent is published.'}</p>
                {snippetUnsavedDrift && (
                  <p className="err">You have unsaved appearance/business changes — this snippet uses the saved settings. Click Save Studio Settings, then copy the snippet again.</p>
                )}
                {p.realMode && a.status !== 'active' && (
                  <p className="err">This agent is {a.status === 'draft' ? 'a draft' : 'paused'} — the widget on the client website will show as away until you Publish it.</p>
                )}
                <textarea rows={4} readOnly value={embedSnippet} aria-label="Embed snippet" />
                <button className="btn small" onClick={() => doCopy('Embed snippet', embedSnippet)}>Copy Snippet</button>
                <button className="btn small" onClick={() => p.onOpenWidget(a.clientId, a.id)}>Widget demo</button>
                {copied && <p className="ok" role="status">{copied}</p>}
              </div>
              <div className="card">
                <h3>Share / Demo Link</h3>
                <p className="muted">Send this link to anyone who wants to try the agent.</p>
                {a.status !== 'active' && (
                  <p className="err">This agent is {a.status === 'draft' ? 'a draft' : 'paused'} — the link shows a paused card until you Publish it.</p>
                )}
                <div className="cta-row">
                  <button className="btn small" onClick={() => void doCopy('Test link', ownTestLink)}>Copy Test Link</button>
                  <a className="btn small" href={ownTestLink} target="_blank" rel="noreferrer">Open Test Link</a>
                </div>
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
            {showNumberModal && (
              <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby={modalTitleId('number')} ref={numberModalRef} tabIndex={-1}>
                <div className="modal-card">
                  <h2 id={modalTitleId('number')} tabIndex={-1}>Connect existing number</h2>
                  <label className="block">Business phone number
                    <input value={existingNumber} maxLength={24} inputMode="tel" autoComplete="tel"
                      placeholder="+1 555 000 1234" aria-label="Business phone number"
                      onChange={(e) => setExistingNumber(e.target.value)} />
                  </label>
                  <div className="modal-actions">
                    <button className="btn ghost" disabled={numberBusy} onClick={() => setShowNumberModal(false)}>Cancel</button>
                    <button className="btn primary" disabled={numberBusy} onClick={async () => {
                      const digits = existingNumber.replace(/\D/g, '');
                      if (digits.length < 7 || digits.length > 15) { setMsg('Enter a valid phone number with country code.'); return; }
                      if (!p.onConnectExistingNumber) { setMsg('Number connection could not be saved here — use Phone Numbers in the dashboard.'); return; }
                      setNumberBusy(true);
                      try {
                        const ok = await p.onConnectExistingNumber(a.id, existingNumber.trim());
                        if (ok === false) { setMsg('Number could NOT be saved — see the error above and try again.'); return; }
                        setShowNumberModal(false);
                        setExistingNumber('');
                        setMsg('Number saved. It connects once telephony is live and a test call passes.');
                      } finally { setNumberBusy(false); }
                    }}>{numberBusy ? 'Saving…' : 'Connect number'}</button>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="cta-row">
          <button className="btn primary big" disabled={savingStudio} onClick={() => void save()}>{savingStudio ? 'Saving…' : 'Save Studio Settings'}</button>
          {hasUnsavedChanges && <p className="err" role="status">Unsaved changes — the live widget still uses the saved settings. Click Save Studio Settings to apply them.</p>}
          {msg && <p className="ok">{msg}</p>}
        </div>
      </div>

      {studioTab !== 'chatbot' && (
      <aside className="studio-side" aria-label="Talk to your agent">
        <div className="card talk-panel">
          <h2>Talk to Your Agent</h2>
          <p className="talk-ready"><span className="ready-dot" aria-hidden="true" /> {a.status === 'active' ? 'READY — LIVE' : a.status === 'paused' ? 'PAUSED — publish to go live again' : 'DRAFT — publish to go live'}</p>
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
          <p className="muted small">Tap Call Now to test your agent.</p>
          <button className="btn" onClick={talkToAgent}>▶ Hear the greeting</button>
        </div>
      </aside>
      )}

      {showDataModal && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby={modalTitleId('data')} ref={dataModalRef} tabIndex={-1}>
          <div className="modal-card">
            <h2 id={modalTitleId('data')} tabIndex={-1}>What to Collect During the Call</h2>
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
              <input value={customLabel} maxLength={STUDIO_CAPS.customLabel} onChange={(e) => setCustomLabel(e.target.value)} placeholder="Add custom field..." aria-label="Add custom field" />
              <button onClick={addCustomField}>Add Custom Field</button>
            </div>
            <div className="modal-actions">
              <button className="btn ghost" onClick={cancelDataModal}>Cancel</button>
              <button className="btn primary" onClick={() => { setDataSnapshot(null); setShowDataModal(false); setMsg('Data fields updated — Save Studio Settings to keep.'); }}>Save</button>
            </div>
          </div>
        </div>
      )}

      {appModal && (
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby={modalTitleId('app')} ref={appModalRef} tabIndex={-1}>
          <div className="modal-card">
            <h2 id={modalTitleId('app')} tabIndex={-1}>Choose an app</h2>
            <input
              value={appSearch}
              onChange={(e) => setAppSearch(e.target.value)}
              placeholder="Search planned apps (Calendly, HubSpot, Shopify...)"
              aria-label="Search apps"
              data-modal-initial-focus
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
        <div className="modal-overlay" role="dialog" aria-modal="true" aria-labelledby={modalTitleId('bot')} ref={botModalRef} tabIndex={-1}>
          <div className="modal-card wide-modal bot-builder-modal">
            <div className="modal-head">
              <h2 id={modalTitleId('bot')} tabIndex={-1}>Bot Builder</h2>
              <button
                className="btn small"
                disabled={savingStudio || autofillBusy}
                onClick={async () => {
                  const site = botWebsite.trim();
                  if (site) {
                    setAutofillBusy(true);
                    const result = await buildDemoFromUrl(site, previewBusinessName);
                    setAutofillBusy(false);
                    if (result.ok) {
                      await addSourceConfirmed(
                        { agentId: a.id, kind: 'url', title: 'Website', content: result.lines.join('\n'), url: result.url, enabled: true },
                        `${result.lines.length} facts read from the website — the chatbot can answer from them now.`,
                      );
                      return;
                    }
                    setMsg(result.reason);
                    return;
                  }
                  const fillGoal = !botGoal.trim();
                  const fillPersonality = !botPersonality.trim();
                  if (!fillGoal && !fillPersonality) {
                    setMsg('Add the business website above to autofill from it.');
                    return;
                  }
                  if (fillGoal) updateChatbotGoal(suggestGoal(industry, previewBusinessName, 'chat'));
                  if (fillPersonality) setBotPersonality(`A friendly, helpful assistant for ${previewBusinessName}. Polite, concise, and always helpful.`);
                  setMsg('Template filled — review before saving.');
                }}
              >
                Autofill from website
              </button>
            </div>
            <div
              className="tabs"
              role="tablist"
              aria-label="Bot Builder sections"
              onKeyDown={onTabListKeyDown}
            >
              {([
                ['setup', 'Setup'],
                ['appearance', 'Appearance'],
                ['goals', 'Behaviour'],
                ['settings', 'Chat Settings'],
              ] as const).map(([tab, label]) => (
                <button
                  key={tab}
                  type="button"
                  role="tab"
                  id={botTabId(tab)}
                  aria-controls={botTab === tab ? botPanelId(tab) : undefined}
                  aria-selected={botTab === tab}
                  tabIndex={botTab === tab ? 0 : -1}
                  className={`tab ${botTab === tab ? 'active' : ''}`}
                  onClick={() => setBotTab(tab)}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="bot-builder-layout">
            <div className="bot-builder-form">
            {botTab === 'setup' && (
              <div className="form-grid" role="tabpanel" id={botPanelId('setup')} aria-labelledby={botTabId('setup')} tabIndex={0}>
                <label>Bot Name
                  <input value={name} maxLength={STUDIO_CAPS.name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Sarah" />
                </label>
                <label>Business Name
                  <input value={botBusinessName} maxLength={STUDIO_CAPS.businessName} onChange={(e) => setBotBusinessName(e.target.value)} />
                </label>
                <label>Business Website
                  <input value={botWebsite} maxLength={STUDIO_CAPS.website} inputMode="url" autoComplete="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={(e) => setBotWebsite(e.target.value)} placeholder="https://yourwebsite.com" />
                </label>
                <label>Wait Time Before Responding
                  <select value={botWaitTime} onChange={(e) => setBotWaitTime(e.target.value)} aria-label="Wait Time Before Responding">
                    {selectOptionsWithSaved(WAIT_TIMES, botWaitTime).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
                <label>Response Settings
                  <select value={botAnswerStyle} onChange={(e) => setBotAnswerStyle(e.target.value)} aria-label="Response Settings">
                    {selectOptionsWithSaved(ANSWER_STYLES, botAnswerStyle).map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
              </div>
            )}

            {botTab === 'goals' && (
              <div role="tabpanel" id={botPanelId('goals')} aria-labelledby={botTabId('goals')} tabIndex={0}>
                <label className="block">Personality (overrides the Agent tab default personality)
                  <textarea rows={3} maxLength={STUDIO_CAPS.botPersonality} value={botPersonality} onChange={(e) => setBotPersonality(e.target.value)} placeholder="e.g. Friendly, warm, and professional — like the best receptionist." aria-label="Bot personality" />
                </label>
                <label className="block">Additional Information
                  <textarea rows={3} maxLength={STUDIO_CAPS.botAdditionalInfo} value={botAdditionalInfo} onChange={(e) => setBotAdditionalInfo(e.target.value)} placeholder="Anything else the chatbot should know." aria-label="Additional information" />
                </label>
              </div>
            )}

            {botTab === 'settings' && (
              <div role="tabpanel" id={botPanelId('settings')} aria-labelledby={botTabId('settings')} tabIndex={0}>
                <label className="block">Greeting (first message visitors see)
                  <input value={firstMessage} maxLength={STUDIO_CAPS.firstMessage} onChange={(e) => setFirstMessage(e.target.value)} aria-label="Chat greeting" />
                </label>
                <label className="block">Offline message (shown when the business is closed)
                  <textarea rows={2} maxLength={STUDIO_CAPS.offlineMessage} value={botOfflineMessage} onChange={(e) => setBotOfflineMessage(e.target.value)} aria-label="Offline message" />
                </label>
                {!firstMessage.trim() && (
                  <p className="muted small">Greeting is empty — visitors will see the default: &ldquo;Hi! How can I help you today?&rdquo;</p>
                )}
                {!botOfflineMessage.trim() && (
                  <p className="muted small">Offline message is empty — visitors will see the default away message.</p>
                )}
                <p className="muted small">Check it with the Offline preview toggle beside this form — unsaved edits show there at once, and your saved agent status does not change.</p>
                <label className="check-item">
                  <input type="checkbox" checked={botLeadCapture} onChange={(e) => setBotLeadCapture(e.target.checked)} aria-label="Capture leads from chat" />
                  Capture leads from chat (ask for name and phone during a booking)
                </label>
              </div>
            )}

            {botTab === 'appearance' && (
              <div role="tabpanel" id={botPanelId('appearance')} aria-labelledby={botTabId('appearance')} tabIndex={0}>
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
                    <input type="color" value={/^#[0-9a-f]{6}$/i.test(widget.customColor || '') ? widget.customColor : '#111111'} onChange={(e) => setWidget({ ...widget, customColor: e.target.value, shade: e.target.value })} aria-label="Custom theme color" />
                  </label>
                )}
                <h3 style={{ marginTop: 16 }}>Widget Size</h3>
                <div className="mode-toggle">
                  {(['compact', 'normal', 'large', 'custom'] as WidgetSize[]).map((s) => (
                    <button key={s} type="button" className={`btn small ${widget.size === s ? 'primary' : ''}`} aria-pressed={widget.size === s} onClick={() => setWidget({ ...widget, size: s })}>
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
                  {(['doodle', 'bubbles', 'dots', 'stack', 'phone', 'upload'] as WidgetIcon[]).map((ic) => (
                    <button key={ic} className={`btn small ${widget.icon === ic ? 'primary' : ''}`} aria-pressed={widget.icon === ic} onClick={() => setWidget({ ...widget, icon: ic })}>
                      {ic === 'doodle' ? 'Doodle' : ic === 'bubbles' ? 'Bubbles' : ic === 'dots' ? 'Dots' : ic === 'stack' ? 'Stack' : ic === 'phone' ? 'Phone' : 'Upload'}
                    </button>
                  ))}
                </div>
                {widget.icon === 'upload' && (
                  <label className="block">Upload your icon
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/gif,image/webp"
                      onChange={(e) => { onIconFile(e.target.files?.[0]); e.target.value = ''; }}
                    />
                    <span className="muted small">PNG, JPG, GIF or WebP, under 400KB. SVG does not show in the widget.</span>
                  </label>
                )}
                {widget.icon === 'upload' && (
                  <>
                    <label className="block">…or icon image URL (https)
                      <input
                        value={(widget.iconUrl || '').startsWith('data:') ? '' : widget.iconUrl || ''}
                        maxLength={2048}
                        inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                        placeholder="https://yourwebsite.com/icon.png"
                        aria-label="Icon image URL"
                        onChange={(e) => setWidget({ ...widget, iconUrl: e.target.value })}
                      />
                      <span className="muted small">An uploaded file shows in this preview and the chat, but only an https URL can travel in the website embed snippet.</span>
                    </label>
                    {(widget.iconUrl || '').trim() && !(widget.iconUrl || '').startsWith('data:') && !httpsImageUrl(widget.iconUrl) && (
                      <p className="err">That icon URL will not show on the client website — use a plain https image URL.</p>
                    )}
                    {widget.iconUrl && (
                      <button type="button" className="btn small ghost" onClick={() => setWidget({ ...widget, iconUrl: '' })}>Remove uploaded icon</button>
                    )}
                  </>
                )}
                <h3 style={{ marginTop: 16 }}>Position</h3>
                <div className="mode-toggle">
                  <button type="button" className={`btn small ${widget.position !== 'left' ? 'primary' : ''}`} aria-pressed={widget.position !== 'left'} onClick={() => setWidget({ ...widget, position: 'right' })}>Bottom Right</button>
                  <button type="button" className={`btn small ${widget.position === 'left' ? 'primary' : ''}`} aria-pressed={widget.position === 'left'} onClick={() => setWidget({ ...widget, position: 'left' })}>Bottom Left</button>
                </div>
                <label className="block" style={{ marginTop: 14 }}>Avatar image
                  <input type="file" accept="image/png,image/jpeg,image/gif,image/webp" onChange={(e) => { onAvatarFile(e.target.files?.[0]); e.target.value = ''; }} />
                  <span className="muted small">PNG, JPG, GIF or WebP, under 400KB.</span>
                </label>
                <label className="block">…or avatar image URL (https)
                  <input
                    value={widget.avatarUrl.startsWith('data:') ? '' : widget.avatarUrl}
                    maxLength={2048}
                    inputMode="url" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                    placeholder="https://yourwebsite.com/logo.png"
                    aria-label="Avatar image URL"
                    onChange={(e) => setWidget({ ...widget, avatarUrl: e.target.value })}
                  />
                  <span className="muted small">An uploaded file shows in this preview and the chat header, but only an https URL can travel in the website embed snippet.</span>
                </label>
                {widget.avatarUrl.trim() && !widget.avatarUrl.startsWith('data:') && !httpsImageUrl(widget.avatarUrl) && (
                  <p className="err">That avatar URL will not show on the client website — use a plain https image URL.</p>
                )}
                {widget.avatarUrl && (
                  <button type="button" className="btn small ghost" onClick={() => setWidget({ ...widget, avatarUrl: '' })}>Remove avatar</button>
                )}
              </div>
            )}

            </div>
            <aside className="bot-builder-preview" aria-label="Live preview of unsaved Bot Builder changes">
              <div className="bot-preview-head">
                <strong>Live preview</strong>
                <span className="muted small">Unsaved changes show here at once — Save to keep them.</span>
              </div>
              <div className="preview-site-toggle" role="group" aria-label="Preview online or offline" style={{ margin: '0 0 10px' }}>
                <button type="button" className={`btn small ${!previewOffline ? 'primary' : ''}`} aria-pressed={!previewOffline} onClick={() => setPreviewOfflineMode(false)}>Online</button>
                <button type="button" className={`btn small ${previewOffline ? 'primary' : ''}`} aria-pressed={previewOffline} onClick={() => setPreviewOfflineMode(true)}>Offline</button>
                {previewOffline && <span className="muted small">Preview only — saved status unchanged.</span>}
              </div>
              <div className="bot-preview-site">
                <div className="bot-preview-site-name">{botBusinessName.trim() || businessName}</div>
                <div className="bot-preview-site-lines" aria-hidden="true"><span /><span /><span /></div>
                <div
                  className={`bot-preview-chat ${widget.position === 'left' ? 'pos-left' : 'pos-right'}`}
                  style={{ width: widget.size === 'compact' ? 218 : widget.size === 'large' ? 300 : widget.size === 'custom' ? Math.round(218 + ((clampCustomWidth(widget.customWidth) - 280) / 200) * 82) : 258 }}
                >
                  <div className="bot-preview-chat-head" style={{ background: safeWidgetColor(widgetThemeColor(widget)), color: widgetTextOnColor(widgetThemeColor(widget)) }}>
                    {safeWidgetImageUrl(widget.avatarUrl) ? (
                      <img src={safeWidgetImageUrl(widget.avatarUrl)} alt="" referrerPolicy="no-referrer" className="bot-preview-avatar" />
                    ) : (
                      <span className="bot-preview-avatar bot-preview-avatar-fallback" aria-hidden="true">{(name.trim() || 'A').slice(0, 1).toUpperCase()}</span>
                    )}
                    <span className="bot-preview-chat-title">
                      <strong>{name.trim() || 'Your assistant'}</strong>
                      <small>{previewOffline ? `${botBusinessName.trim() || businessName} · Away` : (botBusinessName.trim() || businessName)}</small>
                    </span>
                  </div>
                  {/* Unsaved greeting only: buildAgent saves greeting = firstMessage,
                      so clearing it must preview the default visitors will see —
                      not the old saved greeting (gap-hunt 2026-12-22as). */}
                  <div className="bot-preview-bubble">{previewOffline ? offlinePreviewText : widgetGreeting({ firstMessage })}</div>
                  {previewOffline
                    ? <div className="bot-preview-note">Away — visitors cannot chat or leave details while offline.</div>
                    : botLeadCapture && <div className="bot-preview-note">Lead capture on — booking asks name and phone.</div>}
                  <div className="bot-preview-input" aria-hidden="true">{previewOffline ? 'Away — chat is unavailable right now' : 'Type a message…'}</div>
                </div>
                <div
                  className={`bot-preview-launcher ${widget.position === 'left' ? 'pos-left' : 'pos-right'}`}
                  style={{ background: safeWidgetColor(widgetThemeColor(widget)), color: widgetTextOnColor(widgetThemeColor(widget)) }}
                  aria-hidden="true"
                >
                  {safeWidgetImageUrl(widget.avatarUrl) ? (
                    <img src={safeWidgetImageUrl(widget.avatarUrl)} alt="" referrerPolicy="no-referrer" className="bot-preview-launcher-img" />
                  ) : (
                    <WidgetIconMark icon={widget.icon} iconUrl={widget.iconUrl} size={16} />
                  )}
                  Chat with us
                </div>
              </div>
              <p className="muted small bot-preview-meta">
                {WIDGET_THEMES.find((t) => t.name === widget.theme)?.name ?? 'Classic'} theme · {widget.size} size · {widget.icon} icon · {widget.position === 'left' ? 'bottom left' : 'bottom right'}
              </p>
            </aside>
            </div>

            {msg && <p className="ok" role="status">{msg}</p>}
            <div className="modal-actions">
              <button className="btn ghost" disabled={savingStudio} onClick={cancelBotBuilder}>Cancel</button>
              <button className="btn primary" disabled={savingStudio} onClick={async () => {
                // Close only after the save confirms — a failed save
                // keeps the modal (and the seller's edits) open with
                // the error visible inside it.
                const saved = await save();
                if (saved) { setBotSnapshot(null); setBotOpen(false); }
              }}>{savingStudio ? 'Saving…' : 'Save'}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
