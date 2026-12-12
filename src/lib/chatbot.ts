// Simple, honest chatbot brain: keyword matching over the agent's knowledge
// lines plus enabled knowledge sources. Batch 9: Gemini (the platform key
// only) answers first when a key is configured; the keyword matcher below
// is the fallback, never the AI.
//
// SECURITY (Batch 9 correction, Wasif's rule — hard security, not
// convenience): NO seller LLM/voice key is ever stored in this browser,
// in localStorage, in a Supabase table the frontend can read, or in any
// log. A seller's own key may only live in encrypted server-side storage
// behind a server proxy (Supabase Edge Function) that attaches the key
// server-side — that proxy does not exist yet, so seller-key storage is
// NOT shipped in this batch: it is OPEN / Phase 2. Until then every agent
// answers from the platform key (VITE_GEMINI_API_KEY) or the keyword
// matcher. The browser never sees a seller key, so there is nothing in
// localStorage, network traffic or devtools to steal.

import type { Agent, DataField, KnowledgeSource } from './types';
import type { ChatTurn } from './gemini';
import { getPlatformGeminiKey, isGeminiApiKey } from './gemini';
import {
  buildBrainPrompt, classifyIntent, escalationReply, unknownReply,
  type BrainChannel, type BrainIntent,
} from './brain';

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

const BOOKING_WORDS = [
  'book', 'booking', 'appointment', 'reserve', 'reservation', 'order',
  'slot', 'schedule', 'table', 'visit', 'enroll', 'enrol',
  // Roman Urdu aliases (extra matching only; UI text stays English)
  'book karna', 'appointment chahiye',
];

// Shared booking-intent check (test call + chatbot): does this message ask
// to book, reserve or place an order?
export function isBookingIntent(text: string): boolean {
  return classifyIntent(text) === 'booking';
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
export function buildKnowledge(agent: Agent, sources: KnowledgeSource[]): string {
  const extra = sources
    .filter((s) => s.agentId === agent.id && s.enabled && s.content.trim())
    .map((s) => s.content.trim())
    .join('\n');
  return extra ? `${agent.knowledge}\n${extra}` : agent.knowledge;
}

export function answerQuestion(
  question: string,
  knowledge: string,
  businessName: string,
): string {
  const q = question.toLowerCase();
  const entries = parseKnowledge(knowledge);

  // Escalation first, then booking — the money action for these businesses.
  if (classifyIntent(question) === 'escalation') return escalationReply(businessName);
  if (isBookingIntent(question)) {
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
    if (PRICE_WORDS.some((w) => q.includes(w)) && /\d/.test(entry.answer)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = entry;
    }
  }

  // Confident only: one shared common word is not an answer. A weak match
  // becomes an honest unknown + lead offer instead of a wrong reply.
  const qSize = Math.max(1, qTokens.size);
  if (best && (bestScore >= 2 || bestScore / qSize >= 0.6)) return best.answer;

  return unknownReply(businessName);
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
 * Which Gemini key answers this agent. Batch 9 (secure): the platform env
 * key ONLY. Seller keys are not read from anywhere in the browser — the
 * agent's llmKey field is always '' (never stored, see AgentStudio) and
 * there is no seller-key store. Returns null when no platform key is set.
 */
export function resolveLlmKey(
  _agent?: Agent | null,
  _sellerId?: string,
): { key: string; source: 'platform' } | null {
  const platformKey = getPlatformGeminiKey();
  if (isGeminiApiKey(platformKey)) return { key: platformKey, source: 'platform' };
  return null;
}

/** The agent's own builder settings as one system-prompt block for the LLM. */
export function buildAgentSystemPrompt(agent: Agent): string {
  const lines: string[] = [];
  if (agent.systemPrompt?.trim()) lines.push(`System prompt: ${agent.systemPrompt.trim()}`);
  const goals = [agent.voiceGoal, agent.chatbotGoal, agent.botGoal].map((g) => (g ?? '').trim()).filter(Boolean);
  if (goals.length) lines.push(`Primary objective: ${goals.join(' / ')}`);
  lines.push(agent.personalityDefault
    ? 'Personality: polite default personality.'
    : 'Personality: follow the system prompt only, no added default personality.');
  if (agent.language?.trim()) lines.push(`Language: ${agent.language.trim()}.`);
  if (agent.timezone?.trim()) lines.push(`Timezone: ${agent.timezone.trim()}.`);
  return lines.join('\n');
}

// One-time config note (visible in the AI Studio debug panel) so a test
// can tell at a glance whether this build has a Gemini key at all.
let loggedGeminiConfig: boolean | null = null;

export async function answerQuestionDetailed(
  question: string,
  knowledge: string,
  businessName: string,
  ctx: AnswerContext = {},
): Promise<AnswerResult> {
  const intent = classifyIntent(question);
  const agent = ctx.agent;
  // Upset visitor / human request: deterministic, instant, never argues —
  // the LLM is not needed to apologise and route to a person.
  if (intent === 'escalation') {
    return {
      text: escalationReply(businessName, agent?.transferPhone),
      source: 'keyword',
      intent,
      needsLead: true,
    };
  }
  // LLM first, trained by the brain prompt (grounded facts, booking rules,
  // escalation, dollar prices); keyword matcher is the honest fallback.
  try {
    const { askGeminiDetailed, isGeminiConfigured, isGeminiProxyConfigured, resolveGeminiModel } = await import('./gemini');
    const resolved = resolveLlmKey(agent, ctx.sellerId);
    // Phase 2: a configured server proxy is enough to attempt an AI answer
    // even with no browser key — askGeminiDetailed tries the proxy first
    // and only falls back to the direct key path if the proxy fails.
    const proxyConfigured = isGeminiProxyConfigured();
    const configured = Boolean(resolved) || isGeminiConfigured() || proxyConfigured;
    if (loggedGeminiConfig !== configured) {
      loggedGeminiConfig = configured;
      console.info(
        `[Gemini] AI configured (server proxy or platform key): ${configured} — ${configured ? 'AI answers enabled' : 'keyword answers will be used'}`,
      );
    }
    if (resolved || proxyConfigured) {
      const temperature = agent ? 0.1 + ((agent.responsiveness ?? 50) / 100) * 0.6 : undefined;
      const brainPrompt = buildBrainPrompt({
        businessName,
        agentName: agent?.name,
        knowledge,
        channel: ctx.channel ?? 'chat',
        builderSettings: agent ? buildAgentSystemPrompt(agent) : undefined,
        bookingFields: agent ? enabledFields(agent).map((f) => f.label) : undefined,
        transferPhone: agent?.transferPhone,
      });
      const ai = await askGeminiDetailed(question, knowledge, businessName, {
        apiKey: resolved?.key,
        model: resolveGeminiModel(agent?.botLlmModel || agent?.llmModel),
        brainPrompt,
        history: ctx.history,
        temperature,
      });
      if (ai) {
        return { text: ai.text, source: 'ai-platform', model: ai.model, intent, needsLead: false };
      }
      console.info('[Gemini] no AI answer — using keyword answers');
    }
  } catch {
    // Fall through to the keyword matcher below.
  }
  const text = answerQuestion(question, knowledge, businessName);
  return { text, source: 'keyword', intent, needsLead: text === unknownReply(businessName) };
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
export function validateField(field: DataField, value: string): string | null {
  const v = value.trim();
  if (!v) return 'This information is required. Please enter it again.';
  if (field.key === 'phone' && v.replace(/\D/g, '').length < 7) {
    return 'That number does not look right. Please enter your mobile number again, for example +44 20 7946 0958.';
  }
  if (field.key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
    return 'That email does not look right. Please enter it again, for example name@example.com.';
  }
  if (field.key === 'partySize' && !/\d/.test(v)) {
    return 'Please enter the number of guests as a number, for example 4.';
  }
  return null;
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
    case 'service': return 'I would like a haircut and a facial.';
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
    case 'service': return 'Haircut + Facial';
    case 'notes': return 'Window table';
    default: return 'Noted from test call';
  }
}
