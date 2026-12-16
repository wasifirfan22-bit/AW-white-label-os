// Simple, honest chatbot brain: keyword matching over the agent's knowledge
// lines plus enabled knowledge sources. Gemini (routed through the server)
// answers first when configured; the keyword matcher below is the fallback.

import type { Agent, DataField, KnowledgeSource } from './types';
import type { ChatTurn } from './gemini';
import {
  buildBrainPrompt, changeReply, classifyIntent, detectLanguageStyle, directContactHint, escalationReply,
  hasWordPhrase, isInstructionLikeLine, looksLikePromptLeak, unknownReply,
  type BrainChannel, type BrainIntent,
} from './brain.ts';
import { knowledgeForChannel } from './knowledge.ts';
import { parseAppointmentDateTime } from './bookings.ts';

const STOP = new Set([
  'the', 'a', 'an', 'is', 'are', 'what', 'how', 'much', 'do', 'does', 'did',
  'you', 'your', 'yours', 'i', 'me', 'my', 'to', 'of', 'in', 'on', 'at', 'for',
  'and', 'or', 'can', 'could', 'would', 'should', 'will', 'please', 'when',
  'which', 'who', 'whom', 'there', 'here', 'about', 'tell', 'give', 'get',
  'want', 'need', 'know', 'like', 'just', 'also', 'any', 'some', 'this',
  'that', 'with', 'from', 'have', 'has', 'had', 'been', 'were', 'was', 'am',
  'it', 'its', 'be', 'if', 'so', 'than', 'then', 'into', 'over', 'under',
  // Roman Urdu stop-word aliases (extra matching only; UI text stays English)
  'kya', 'hai', 'hain', 'ka', 'ki', 'ke', 'mein', 'mujhe', 'aap', 'aapka',
  'aapki', 'chahiye', 'batao', 'bataein',
]);

// Shared booking-intent check (test call + chatbot): does this message ask
// to book, reserve or place an order?
export function isBookingIntent(text: string): boolean {
  // classifyIntent checks change/escalation before booking, so
  // "cancel my booking" is never a new booking intent.
  return classifyIntent(text) === 'booking';
}

// Lead intent for the chat widget: the visitor wants to book / order / be
// contacted. Whole-word matching only — "facebook" is not "book", "border"
// is not "order", "contactless" is not "contact".
const LEAD_INTENT_WORDS = [
  'book', 'booking', 'bookings', 'appointment', 'appointments', 'reserve',
  'reservation', 'reservations', 'order', 'orders', 'contact',
  // Roman Urdu aliases (extra matching only; UI text stays English)
  'rabta', 'call karein', 'call karen', 'number dein',
  'book karna', 'appointment chahiye',
];

export function isLeadIntent(text: string): boolean {
  return LEAD_INTENT_WORDS.some((w) => hasWordPhrase(text || '', w));
}

// ---- Bot Builder settings as pure helpers (overnight chatbot batch) ----

/**
 * Reply wait from Bot Builder → "Wait Time Before Responding"
 * ('Instant' | '1 Second' | '2 Seconds' | '5 Seconds'). Accepts the agent,
 * a partial agent, the raw setting string, or a number of milliseconds.
 * Always clamped to 0–10000ms; anything unrecognised means Instant (0).
 */
export function waitTimeMs(
  agent?: { botWaitTime?: string | number } | string | number | null,
): number {
  const raw = agent && typeof agent === 'object' ? agent.botWaitTime : agent;
  if (raw === undefined || raw === null || raw === '') return 0;
  if (typeof raw === 'number') {
    return Number.isFinite(raw) ? Math.min(10000, Math.max(0, Math.round(raw))) : 0;
  }
  const text = String(raw).trim().toLowerCase();
  if (!text || text === 'instant' || text === 'none' || text === '0') return 0;
  const match = text.match(/^(\d+(?:\.\d+)?)\s*(ms|millisecond|milliseconds|s|sec|secs|second|seconds)?$/);
  if (!match) return 0;
  const value = Number(match[1]);
  if (!Number.isFinite(value)) return 0;
  const unit = match[2] || 's';
  const ms = unit.startsWith('ms') || unit.startsWith('millisecond') ? value : value * 1000;
  return Math.min(10000, Math.max(0, Math.round(ms)));
}

/** Lead capture is ON unless the seller explicitly turned it off. */
export function leadCaptureEnabled(
  agent?: { botLeadCapture?: boolean } | null,
): boolean {
  return agent?.botLeadCapture !== false;
}

export interface OfflineState {
  offline: boolean;
  status: string;
  /** Message to show as the first bubble while offline. */
  message: string;
}

export const DEFAULT_OFFLINE_MESSAGE = "We're away right now — please try again later.";

/** Escape a value for safe use inside a double-quoted HTML attribute. */
export function escapeHtmlAttr(value: string): string {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&#39;');
}

/** Custom widget width: 0 / blank / junk means the 360px default. */
export function clampCustomWidth(value: number | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return 360;
  return Math.min(480, Math.max(280, Math.round(value)));
}

/**
 * A real saved website URL, normalised — or '' when there is none.
 * Never guesses a domain from the business name.
 */
export function savedWebsiteUrl(raw: string | undefined): string {
  const text = (raw || '').trim();
  if (!text) return '';
  const candidate = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(candidate);
    if (!url.hostname.includes('.') && url.hostname !== 'localhost') return '';
    return url.toString();
  } catch {
    return '';
  }
}

/**
 * Honest offline state: the bot is offline whenever the agent is not
 * 'active' (draft or paused). No business-hours parsing is faked — there
 * is no hours setting on the agent, so `now` is accepted for callers but
 * never used to invent an open/closed schedule.
 */
export function offlineState(
  agent?: { status?: string; active?: boolean; botOfflineMessage?: string } | null,
  _now?: Date,
): OfflineState {
  const status = agent?.status ?? (agent?.active ? 'active' : 'paused');
  const offline = status !== 'active';
  const message = agent?.botOfflineMessage?.trim() || DEFAULT_OFFLINE_MESSAGE;
  return { offline, status, message };
}

export function isEscalationIntent(text: string): boolean {
  return classifyIntent(text) === 'escalation';
}

const PRICE_WORDS = [
  'price', 'prices', 'cost', 'costs', 'charges', 'charge', 'rate', 'rates',
  'fee', 'fees', 'pricing', 'amount', 'rupees', 'rs', 'pkr',
  // Roman Urdu aliases (extra matching only; UI text stays English)
  'kitna', 'kitne', 'paisa',
];

// English topic synonyms: a visitor may ask about "hours" while the
// knowledge says "timings", or ask to "sign up" while it says "become a
// seller". Expanding the question tokens keeps those matches working.
const TOPIC_SYNONYMS: string[][] = [
  ['fee', 'fees', 'price', 'prices', 'cost', 'costs', 'charges', 'charge', 'rate', 'rates', 'pricing', 'amount'],
  ['timing', 'timings', 'hours', 'hour', 'open', 'opening', 'closing', 'closes', 'schedule', 'time'],
  ['service', 'services', 'treatment', 'treatments', 'menu', 'offer', 'offers', 'offering', 'package', 'packages', 'facilities'],
  ['location', 'address', 'located', 'where', 'directions', 'area', 'branch', 'map'],
  ['demo', 'trial', 'test', 'sample', 'preview', 'tour'],
  ['signup', 'sign', 'register', 'registration', 'join', 'become', 'seller', 'account', 'start', 'started', 'onboard', 'admission'],
  ['book', 'booking', 'appointment', 'reserve', 'reservation', 'slot', 'schedule', 'order', 'visit'],
  ['contact', 'call', 'phone', 'number', 'whatsapp', 'reach'],
  ['delivery', 'deliver', 'shipping', 'ship'],
  ['payment', 'pay', 'paid', 'cash', 'online'],
];

function expandTokens(base: Set<string>): Set<string> {
  const expanded = new Set(base);
  for (const group of TOPIC_SYNONYMS) {
    if (group.some((w) => base.has(w))) {
      for (const w of group) expanded.add(w);
    }
  }
  return expanded;
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t));
}

interface KnowledgeEntry {
  question: string;
  answer: string;
}

export function parseKnowledge(knowledge: string): KnowledgeEntry[] {
  const entries: KnowledgeEntry[] = [];
  for (const raw of knowledge.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    // Instructions (goal / system prompt) are never visitor answers.
    if (isInstructionLikeLine(line)) continue;
    const qa = line.match(/^Q:\s*(.+?)\s*A:\s*(.+)$/i);
    if (qa) {
      entries.push({ question: qa[1], answer: qa[2] });
    } else {
      entries.push({ question: line, answer: line });
    }
  }
  return entries;
}

// Base knowledge + enabled text/file sources, plus URL sources that have
// actually been read (their fetched facts live in `content`). A URL source
// with empty content was never read, so it still contributes nothing.
export function buildKnowledge(
  agent: Agent,
  sources: KnowledgeSource[],
  channel: 'voice' | 'chat' = 'chat',
): string {
  const base = knowledgeForChannel(agent.knowledge, channel);
  const extra = sources
    .filter(
      (s) =>
        s.agentId === agent.id &&
        s.enabled &&
        s.content.trim() &&
        (!s.channel || s.channel === 'both' || s.channel === channel),
    )
    .map((s) => knowledgeForChannel(s.content.trim(), channel))
    .filter(Boolean)
    .join('\n');
  return extra ? `${base}\n${extra}` : base;
}

export function answerQuestion(
  question: string,
  knowledge: string,
  businessName: string,
  opts: { leadCapture?: boolean; transferPhone?: string } = {},
): string {
  const leadCapture = opts.leadCapture !== false;
  const entries = parseKnowledge(knowledge);

  // Escalation first, then booking — the money action for these businesses.
  if (classifyIntent(question) === 'escalation') {
    return escalationReply(businessName, opts.transferPhone, leadCapture, detectLanguageStyle(question));
  }
  if (classifyIntent(question) === 'change') return changeReply(businessName, detectLanguageStyle(question), leadCapture);
  if (isBookingIntent(question)) {
    if (!leadCapture) {
      // Lead capture OFF: never ask for name/phone, never promise the
      // booking will be noted here — route to the business directly.
      return `I can't take booking details in this chat. ${directContactHint(businessName, opts.transferPhone)}`;
    }
    return `Of course! To book with ${businessName}, please share your name, phone number and preferred time — I will note it right away and the team will confirm shortly.`;
  }

  const qTokens = expandTokens(new Set(tokens(question)));
  let best: KnowledgeEntry | null = null;
  let bestScore = 0;
  for (const entry of entries) {
    const entryTokens = tokens(`${entry.question} ${entry.answer}`);
    let score = 0;
    for (const t of entryTokens) {
      if (qTokens.has(t)) score += 1;
    }
    // Small boost when the visitor asks about price and the entry has a number.
    // Whole-word only: "rs" must not fire inside "first".
    if (PRICE_WORDS.some((w) => hasWordPhrase(question, w)) && /\d/.test(entry.answer)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  // Confident only: one shared common word is not an answer. A weak match
  // becomes an honest unknown + lead offer instead of a wrong reply.
  const qSize = Math.max(1, qTokens.size);
  if (best && (bestScore >= 2 || bestScore / qSize >= 0.6)) return best.answer;

  return unknownReply(businessName, { transferPhone: opts.transferPhone, leadCapture, lang: detectLanguageStyle(question) });
}

// ---- LLM key precedence + agent prompt (Batch 9, LLM A–Z gaps 4, 5) ----
// SECURITY: only the platform key exists in this batch (see header). A
// seller's own key must arrive through a server proxy in Phase 2 — never
// from the browser, never from localStorage, never from a table row.

export type AnswerSource = 'ai-platform' | 'keyword';

export interface AnswerContext {
  agent?: Agent;
  /** Same brain, speaking style only: voice call or website chat. */
  channel?: BrainChannel;
  /** Reserved for the Phase 2 server proxy (seller id, never a key). */
  sellerId?: string;
  /** Last turns of this conversation, oldest first. */
  history?: ChatTurn[];
  /** Override for the agent's botLeadCapture setting (default: from agent). */
  leadCapture?: boolean;
  /** Demo sandbox: anon platform-key AI path, ignore any session. */
  forceAnon?: boolean;
}

export interface AnswerResult {
  text: string;
  source: AnswerSource;
  intent: BrainIntent;
  /** True when the caller should collect name + phone (unknown/escalation). */
  needsLead: boolean;
  /** Gemini model actually called, when the answer came from the LLM. */
  model?: string;
}

export function answerSourceLabel(source: AnswerSource): string {
  if (source === 'ai-platform') return 'AI answer — platform key';
  return 'Keyword answer (no AI key, or AI unavailable)';
}

/**
 * Keys stay on the server — the browser never inspects or holds an API key.
 */
export function resolveLlmKey(
  _agent?: Agent | null,
  _sellerId?: string,
): { key: string; source: 'platform' } | null {
  return null;
}

/** The agent's own builder settings as one system-prompt block for the LLM. */
export function buildAgentSystemPrompt(agent: Agent): string {
  const lines: string[] = [];
  if (agent.systemPrompt?.trim()) lines.push(`System prompt: ${agent.systemPrompt.trim()}`);
  const goals = [agent.voiceGoal, agent.chatbotGoal, agent.botGoal].map((g) => (g ?? '').trim()).filter(Boolean);
  if (goals.length) lines.push(`Primary objective: ${goals.join(' / ')}`);
  if (agent.botPersonality?.trim()) lines.push(`Chatbot personality: ${agent.botPersonality.trim()}`);
  if (agent.botAdditionalInfo?.trim()) lines.push(`Additional business information: ${agent.botAdditionalInfo.trim()}`);
  if (agent.botAnswerStyle?.trim()) lines.push(`Answer style: ${agent.botAnswerStyle.trim()}.`);
  lines.push(agent.personalityDefault
    ? 'Personality: polite default personality.'
    : 'Personality: follow the system prompt only, no added default personality.');
  if (agent.language?.trim()) lines.push(`Language: ${agent.language.trim()}.`);
  if (agent.timezone?.trim()) lines.push(`Timezone: ${agent.timezone.trim()}.`);
  if (!leadCaptureEnabled(agent)) {
    lines.push('Lead capture is OFF: never ask for a name or phone number, never promise a callback or captured booking — route the visitor to contact the business directly.');
  }
  return lines.join('\n');
}

// One-time config note (visible in the AI Studio debug panel) so a test
// can tell at a glance whether this build has a Gemini key at all.
let loggedGeminiConfig: boolean | null = null;

/**
 * Should the caller start name+phone collection after an AI answer?
 * Gemini answers used to always return needsLead:false, so a change /
 * cancel request (or an honest "I don't have that — leave your number")
 * never collected anything and the lead was lost. Booking intent is
 * collected by the call/chat flows themselves before the brain runs.
 */
export function needsLeadForAiAnswer(intent: BrainIntent, aiText: string, leadCapture: boolean): boolean {
  if (!leadCapture) return false;
  if (intent === 'change' || intent === 'escalation') return true;
  const t = (aiText || '').toLowerCase();
  return /leave (your|a) (name|number|phone)|share your (name|phone|number)|your name and (phone|number)|naam aur (phone|number)|don't have that information|do not have that information|maloomat mere paas (abhi )?nahi/.test(t);
}

export async function answerQuestionDetailed(
  question: string,
  knowledge: string,
  businessName: string,
  ctx: AnswerContext = {},
): Promise<AnswerResult> {
  const intent = classifyIntent(question);
  const agent = ctx.agent;
  const leadCapture = ctx.leadCapture ?? leadCaptureEnabled(agent);
  // Upset visitor / human request: deterministic, instant, never argues —
  // the LLM is not needed to apologise and route to a person.
  if (intent === 'escalation') {
    return {
      text: escalationReply(businessName, agent?.transferPhone, leadCapture, detectLanguageStyle(question)),
      source: 'keyword',
      intent,
      needsLead: leadCapture,
    };
  }
  // LLM first, trained by the brain prompt (grounded facts, booking rules,
  // escalation, dollar prices); keyword matcher is the honest fallback.
  try {
    const { askGeminiDetailed, initGeminiStatus, isGeminiConfigured, isGeminiProxyConfigured, resolveGeminiModel } = await import('./gemini');
    if (!isGeminiConfigured()) {
      await initGeminiStatus();
    }
    const proxyConfigured = isGeminiProxyConfigured();
    const configured = isGeminiConfigured() || proxyConfigured;
    if (loggedGeminiConfig !== configured) {
      loggedGeminiConfig = configured;
      console.info(
        `[Gemini] AI configured (server): ${configured} — ${configured ? 'AI answers enabled' : 'keyword answers will be used'}`,
      );
    }
    if (configured) {
      const temperature = agent ? 0.1 + ((agent.responsiveness ?? 50) / 100) * 0.6 : undefined;
      const brainPrompt = buildBrainPrompt({
        businessName,
        agentName: agent?.name,
        knowledge,
        channel: ctx.channel ?? 'chat',
        builderSettings: agent ? buildAgentSystemPrompt(agent) : undefined,
        bookingFields: leadCapture && agent ? enabledFields(agent).map((f) => f.label) : undefined,
        transferPhone: agent?.transferPhone,
        leadCapture,
      });
      const ai = await askGeminiDetailed(question, knowledge, businessName, {
        model: resolveGeminiModel(agent?.botLlmModel || agent?.llmModel),
        brainPrompt,
        history: ctx.history,
        temperature,
        forceAnon: ctx.forceAnon,
        // Real (uuid) agents bind server-side; demo/local agents have
        // no DB row, so the caller prompt path stays for them.
        agentId: agent && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(agent.id) ? agent.id : undefined,
        channel: ctx.channel ?? 'chat',
      });
      if (ai && !looksLikePromptLeak(ai.text)) {
        return { text: ai.text, source: 'ai-platform', model: ai.model, intent, needsLead: needsLeadForAiAnswer(intent, ai.text, leadCapture) };
      }
      if (ai) console.info('[Gemini] answer looked like an instruction leak — using keyword answers');
      console.info('[Gemini] no AI answer — using keyword answers');
    }
  } catch {
    // Fall through to the keyword matcher below.
  }
  const text = answerQuestion(question, knowledge, businessName, {
    leadCapture,
    transferPhone: agent?.transferPhone,
  });
  const unknown = unknownReply(businessName, { transferPhone: agent?.transferPhone, leadCapture, lang: detectLanguageStyle(question) });
  return { text, source: 'keyword', intent, needsLead: leadCapture && (text === unknown || intent === 'change') };
}

export async function answerQuestionAsync(
  question: string,
  knowledge: string,
  businessName: string,
  ctx: AnswerContext = {},
): Promise<string> {
  return (await answerQuestionDetailed(question, knowledge, businessName, ctx)).text;
}

// ---- Data-collection schema helpers (Phase 1.1) ----

const FIELD_PROMPTS: Record<string, string> = {
  name: 'Please share your name.',
  email: 'Please share your email address.',
  address: 'Please share your address.',
  company: 'Please share your company / business name.',
  order: 'Please share your order — what would you like to order?',
  appointment: 'Please share your preferred date and time for the appointment. For example: tomorrow at 4 pm.',
  reservation: 'Please share the date and time for your reservation. For example: Friday at 8 pm.',
  phone: 'Please share your phone number so the team can confirm.',
  partySize: 'How many guests will there be? (party size)',
  service: 'Which service would you like?',
  notes: 'Please share any special note or request.',
};

export function fieldPrompt(field: DataField): string {
  return FIELD_PROMPTS[field.key] ?? `Please share: ${field.label}.`;
}

export function fieldPlaceholder(field: DataField): string {
  switch (field.key) {
    case 'name': return 'Enter your name…';
    case 'phone': return 'Enter your phone number…';
    case 'email': return 'Enter your email…';
    case 'appointment': return 'For example: tomorrow at 4 pm…';
    case 'reservation': return 'For example: Friday at 8 pm…';
    case 'partySize': return 'For example: 4 guests…';
    default: return `Enter ${field.label}…`;
  }
}

// Returns an error message when the answer does not look valid, else null.
export function validateField(
  field: DataField,
  value: string,
  opts: { timezone?: string; now?: Date } = {},
): string | null {
  const v = value.trim();
  if (!v) return 'This information is required. Please enter it again.';
  if (field.key === 'phone') {
    const digits = v.replace(/\D/g, '').length;
    if (digits < 7 || digits > 15) {
      return 'That number does not look right. Please enter your mobile number again, for example +44 20 7946 0958.';
    }
  }
  if (field.key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
    return 'That email does not look right. Please enter it again, for example name@example.com.';
  }
  if (field.key === 'partySize') {
    const n = Number(v.replace(/[^\d]/g, ''));
    if (!Number.isFinite(n) || n < 1 || n > 100) {
      return 'Please enter the number of guests as a number, for example 4.';
    }
  }
  if (field.key === 'name' && (v.length < 2 || /\d/.test(v) || /\?/.test(v))) {
    return 'Please share your name so the team knows who to ask for.';
  }
  if (field.key === 'appointment' || field.key === 'reservation') {
    // A parsed appointment in the past is never a booking: reject it
    // here so the visitor picks a future day/time instead of the team
    // receiving a booking for yesterday.
    const parsed = parseAppointmentDateTime(v, { timezone: opts.timezone, now: opts.now });
    const now = opts.now ?? new Date();
    if (parsed && new Date(parsed.appointmentAt).getTime() <= now.getTime()) {
      return 'That day and time has already passed. Please share a future day and time, for example tomorrow at 4 pm.';
    }
  }
  return null;
}

/**
 * Prefilled details (extracted from the visitor's first message) that
 * actually pass the same validation as typed answers. Extraction is
 * fuzzy — a date's digits can look like a phone, a greeting like a
 * name — so an invalid prefill is dropped and asked for properly
 * instead of being saved as-is.
 */
export function validPrefilled(
  fields: DataField[],
  given: Record<string, string>,
  opts: { timezone?: string; now?: Date } = {},
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of fields) {
    const v = given[f.key];
    if (v && !validateField(f, v, opts)) out[f.key] = v;
  }
  return out;
}

// Enabled fields in a sensible asking order (name first, phone near the end).
export function enabledFields(agent: Agent): DataField[] {
  const order = ['name', 'service', 'order', 'appointment', 'reservation', 'partySize', 'company', 'address', 'email', 'notes', 'phone'];
  const enabled = agent.dataFields.filter((f) => f.enabled);
  const sorted = [...enabled].sort((a, b) => {
    const ia = order.indexOf(a.key);
    const ib = order.indexOf(b.key);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  // A lead always needs a name and a phone to be useful.
  const has = (k: string) => sorted.some((f) => f.key === k);
  const fallback = (k: string, label: string) => ({ key: k, label, enabled: true });
  if (!has('name')) sorted.unshift(fallback('name', 'Name'));
  if (!has('phone')) sorted.push(fallback('phone', 'Phone Number'));
  return sorted;
}

// Sample caller answers used by the test-call simulation.
export function demoCallerAnswer(field: DataField): string {
  switch (field.key) {
    case 'name': return 'My name is Ahmed.';
    case 'phone': return 'My number is +44 20 7946 0958.';
    case 'email': return 'ahmed@example.com';
    case 'address': return '12 Mayfair Street, London.';
    case 'company': return 'Ahmed Traders.';
    case 'order': return 'One chicken karahi and 4 naan.';
    case 'appointment': return 'Tomorrow at 4 pm works for me.';
    case 'reservation': return 'Friday at 8 pm.';
    case 'partySize': return 'There will be 4 guests.';
    case 'service': return 'I would like to book the main service.';
    case 'notes': return 'I prefer a window table.';
    default: return 'Okay, please note that down.';
  }
}

export function demoCallerValue(field: DataField): string {
  switch (field.key) {
    case 'name': return 'Ahmed (Test Call)';
    case 'phone': return '+44 20 7946 0958';
    case 'email': return 'ahmed@example.com';
    case 'address': return '12 Mayfair Street, London';
    case 'company': return 'Ahmed Traders';
    case 'order': return '1x Chicken Karahi, 4x Naan';
    case 'appointment': return 'Tomorrow at 4 pm';
    case 'reservation': return 'Friday 8 pm';
    case 'partySize': return '4';
    case 'service': return 'Main service';
    case 'notes': return 'Window table';
    default: return 'Noted from test call';
  }
}
