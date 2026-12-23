// Simple, honest chatbot brain: keyword matching over the agent's knowledge
// lines plus enabled knowledge sources. Gemini (routed through the server)
// answers first when configured; the keyword matcher below is the fallback.

import type { Agent, DataField, KnowledgeSource } from './types';
import type { ChatTurn } from './gemini';
import {
  availabilityReply, buildBrainPrompt, changeReply, classifyIntent, detectLanguageStyle, directContactHint, emergencyReply, escalationReply,
  extractGivenDetails, guardUngroundedPriceReply, hasWordPhrase, isAbandonPhrase, isAvailabilityQuestion, isEmergencyPhrase, isInstructionLikeLine, isInterruption,
  redactUngroundedPrices,
  isSideQuestion, looksLikePromptLeak, unknownReply,
  type BrainChannel, type BrainIntent, type LanguageStyle,
} from './brain.ts';
import { knowledgeForChannel } from './knowledge.ts';
import { parseAppointmentDateTime } from './bookings.ts';

// Corrupt stored rows can hand these helpers numbers/objects/null
// where strings/arrays are typed; coerce at the boundary instead of
// throwing and taking the widget down (gap-hunt 2026-12-23ar).
const asText = (v: unknown): string => (typeof v === 'string' ? v : '');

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
  'aapki', 'chahiye', 'batao', 'bataein', 'aur', 'bhi',
]);

// Lead / booking intent needs ACTION phrasing, not a bare topic word.
// "What is your contact number?", "Do you take orders on Sunday?" and
// "What is the minimum order?" are information questions: the brain /
// keyword matcher must answer them first, never hijack them into
// name+phone collection. Only a visitor actually asking to book, order
// or be contacted starts collection. (If the brain honestly cannot
// answer an information question, its unknown reply still offers a
// callback and collection follows from there.)
//
// Explicit first-person / imperative action requests. These win even
// inside a question ("Can I book an appointment for tomorrow?").
const STRONG_BOOKING_ACTION: RegExp[] = [
  /\b(i|we)\s+(want|would like|'d like|need|wish)\s+to\s+(book|order|reserve|schedule|place)\b/,
  /\b(i|we)\s+(want|would like|'d like|need)\s+(a|an|the)?\s*(booking|appointment|reservation|table)\b/,
  /\b(can|could|may)\s+i\s+(book|order|reserve|schedule)\b/,
  /\b(can|could)\s+you\s+(book|reserve|schedule)\s+(me|us|a|an|the|my)\b/,
  /\b(book|reserve|schedule)\s+(a|an|the|my|me|us|for)\b/,
  /\b(make|place)\s+(a|an|the|my)\s+(booking|appointment|reservation|order)\b/,
  /^(please\s+)?place\s+(an?\s+)?order\b/,
  /\bplace\s+(an?\s+)?order\s+(please|now)\b/,
  /\b(book|booking|order|reserve|reservation|appointment|table)\s+(please|now)\b/,
  /\btable\s+for\s+\d+\b/,
  // Roman Urdu action phrasing (extra matching only; UI stays English)
  /\b(book|booking|order|appointment|table|reserve|reservation)\s+(karna|karni|karne|kar do|kar dein|kar den|kardo|kardein|chahiye)\b/,
  /\b(book|booking|order|appointment)\s+(karna|karni)\s+hai\b/,
  /\bmujhe\s+(appointment|booking|table|order)\s+chahiye\b/,
  /\bappointment\s+chahiye\b/,
  // "mujhe kal shaam 4 baje haircut chahiye" — day + baje time +
  // chahiye is a booking request even without the word appointment.
  /^(?=.*\b(kal|aaj|parson)\b)(?=.*\bbaje\b)(?=.*\bchahiye\b)/,
];

const STRONG_CONTACT_ACTION: RegExp[] = [
  /\b(contact|call|phone|ring)\s+me\b/,
  /\bcall\s+me\s+back\b/,
  /\bcallback\b/,
  /\bplease\s+contact\b/,
  /\bget\s+in\s+touch\s+with\s+me\b/,
  /\breach\s+out\s+to\s+me\b/,
  // Roman Urdu: "mujhe call karo", "mujh se rabta karein"
  /\bmujhe\s+call\s+(karo|karein|karen|kar dein|kar do|karna)\b/,
  /\bcall\s+(karo|karein|karen|kar dein|kar do)\b/,
  /\b(mujh\s+se|mujhse)\s+rabta\s+(karein|karen|karo|kar dein|karna)\b/,
  /\brabta\s+(karein|karen|karo|kar dein)\b/,
];

// Question-form information queries: what / do you / how / when /
// kitna / kahan … about price, timing, contact or order policy. These
// go to the brain first unless a strong action phrase above fired.
const INFO_QUESTION: RegExp[] = [
  /^(what|how|when|where|which|who|why)\b/,
  /^(do|does|did|are|is|can|could|will|would)\s+you\b/,
  /^(is|are)\s+there\b/,
  /\b(minimum|minimum order|delivery (charge|charges|fee|time|area)|order (status|policy|timing|timings|time)|opening hours|contact (number|details|info)|phone number)\b/,
  /\b(kitna|kitne|kitni|kahan|kab|kya hai|lete hain|lete ho|milta hai|hota hai)\b/,
  /\bmy\s+(booking|appointment|order|reservation)\s+(is|was|status)\b/,
  /\border\s+status\b/,
  // "What is your booking policy?" asks for information — the word
  // booking alone must not hijack it into name+phone collection
  // (gap-hunt 2026-12-23x, multi-part free+policy probe).
  /\b(booking|cancellation|refund|appointment)\s+(policy|policies)\b/,
];

function isInfoQuestion(t: string): boolean {
  return INFO_QUESTION.some((re) => re.test(t));
}

function hasBookingAction(t: string): boolean {
  // Availability questions are booking intent (gap-hunt
  // 2026-12-23s): "Is tomorrow 4pm available?", "Kal shaam 4 baje
  // free hai?", "any free slots?" start field-by-field collection
  // for that time — the team confirms, nobody invents a free slot.
  // Policy/hours/person/amenity questions are excluded inside
  // isAvailabilityQuestion and stay information questions.
  if (isAvailabilityQuestion(t)) return true;
  // A wh-question frame ("When can I book?", "How do I order?") asks
  // for information first — only an explicit first-person request
  // inside it ("…I want to book…") still starts collection.
  if (/^(what|how|when|where|which|who|why)\b/.test(t)) {
    return /\b(i|we)\s+(want|would like|'d like|need)\s+to\s+(book|order|reserve|schedule|place)\b/.test(t)
      || /\b(book|booking|order|appointment)\s+(karna|karni)\s+hai\b/.test(t);
  }
  if (STRONG_BOOKING_ACTION.some((re) => re.test(t))) return true;
  if (isInfoQuestion(t)) return false;
  // Bare short request: "booking", "appointment please", "order".
  if (/^(book|booking|appointment|order|reserve|reservation)(\s+please)?[.!]?$/.test(t)) return true;
  // Statement-form requests without a question frame: "appointment
  // tomorrow", "booking for Friday", "order pizza", "reserve table".
  // A possessive ("my booking …") is about an existing booking, not a
  // new one, so it never starts fresh collection.
  if (/\bmy\s+(booking|appointment|order|reservation)\b/.test(t)) return false;
  return /\b(booking|bookings|appointment|appointments|reservation|reservations)\b/.test(t)
    || /\breserve\b/.test(t)
    || /(?<!\b(a|the|this|that)\s)\bbook\b/.test(t)
    || /\border\s+(a|an|the|some|for|pizza|food)\b/.test(t)
    || /^order\b/.test(t);
}

/**
 * Shared booking-intent check (test call + chatbot): does this message
 * ask to book, reserve or place an order — as an action, not as an
 * information question about bookings/orders?
 */
// A visitor refusing the action is not requesting it (2026-12-23ar):
// "I don't want to book, just asking the price", "booking nahi
// karni, sirf price batao" and "please don't call me" all started
// name+phone collection. Narrow patterns only — "I'm not sure
// about the time, but book a haircut" still books.
const NEGATED_BOOKING: RegExp[] = [
  /\b(don'?t|do not|dont|never|won'?t|will not)\s+(want|need|wish)\s+(to\s+)?(book|order|reserve|schedule)\b/,
  /\b(don'?t|do not|dont|never|won'?t|will not)\s+(want|need)\s+(a|an|the)?\s*(booking|appointment|reservation|table|order)\b/,
  /\b(don'?t|do not|dont|never)\s+(book|order|reserve)\b/,
  /\bno\s+(booking|appointment|reservation|table|order)\s+(please|needed|required|thanks|thank you)\b/,
  /\b(booking|appointment|reservation|table|order)\s+(nahi|nahin)\s+(karni|karna|chahiye|hai|karne)\b/,
  /\bmujhe\s+(booking|appointment|table|order)\s+(nahi|nahin)\s+chahiye\b/,
  /\b(book|booking|appointment|order)\s+(mat|na)\s+(karo|karein|karna|karni)\b/,
];
const NEGATED_CONTACT: RegExp[] = [
  /\b(don'?t|do not|dont|never|won'?t|will not)\s+(call|contact|phone|ring|message)\s+(me|us)\b/,
  /\b(don'?t|do not|dont|never)\s+(want|need)\s+(a\s+)?(call|callback)\b/,
  /\b(call|contact|rabta)\s+(mat|na)\s+(karo|karein|karna|kar dein)\b/,
  /\bmujhe\s+call\s+(mat|na)\s+(karo|karein|karna)\b/,
];
const negatesBooking = (t: string) => NEGATED_BOOKING.some((re) => re.test(t));
const negatesContact = (t: string) => NEGATED_CONTACT.some((re) => re.test(t));

export function isBookingIntent(text: string): boolean {
  const t = asText(text).trim().toLowerCase();
  if (!t) return false;
  // Change/escalation first: "cancel my booking" is never a new booking.
  const intent = classifyIntent(t);
  if (intent === 'change' || intent === 'escalation') return false;
  if (negatesBooking(t)) return false;
  return hasBookingAction(t);
}

/**
 * Lead intent for the chat widget: the visitor wants to book / order /
 * be contacted. Bare "contact" / "order" / "orders" topic words inside
 * an information question no longer fire.
 */
export function isLeadIntent(text: string): boolean {
  const t = asText(text).trim().toLowerCase();
  if (!t) return false;
  const intent = classifyIntent(t);
  if (intent === 'change' || intent === 'escalation') return false;
  // Refused contact/booking never starts collection; a refused
  // call beside a real booking request still books (and vice versa).
  if (negatesContact(t) && !hasBookingAction(t)) return false;
  if (negatesBooking(t) && !STRONG_CONTACT_ACTION.some((re) => re.test(t))) return false;
  // "When will you contact me?" is a timing question, not a callback
  // request — wh-frame goes to the brain first.
  if (/^(what|how|when|where|which|who|why)\b/.test(t)
    && !/\b(i|we)\s+(want|need)\s+you\s+to\s+(contact|call)\b/.test(t)) {
    return !negatesBooking(t) && hasBookingAction(t);
  }
  if (STRONG_CONTACT_ACTION.some((re) => re.test(t)) && !negatesContact(t)) return true;
  return !negatesBooking(t) && hasBookingAction(t);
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

export const DEFAULT_GREETING = 'Hi! How can I help you today?';

/**
 * The greeting a visitor actually sees. An agent whose greeting was
 * cleared after publishing must not open with an empty bubble, and
 * the Bot Builder preview must show the same text the widget will —
 * both go through here (gap-hunt 2026-12-22b).
 */
export function widgetGreeting(
  agent?: { firstMessage?: string; greeting?: string } | null,
): string {
  return asText(agent?.firstMessage).trim() || asText(agent?.greeting).trim() || DEFAULT_GREETING;
}

/**
 * Sticky conversation language for collection prompts. Per-message
 * detection flips to English on short field answers ("Ali",
 * "03001234567"), so a Roman Urdu booking turned English halfway
 * through. The newest message with a definite non-English style
 * wins; English only when the visitor never wrote otherwise.
 */
export function conversationLanguage(userTexts: string[]): LanguageStyle {
  const texts = Array.isArray(userTexts) ? userTexts : [];
  for (let i = texts.length - 1; i >= 0; i -= 1) {
    const style = detectLanguageStyle(asText(texts[i]));
    if (style !== 'english') return style;
  }
  return 'english';
}

/** Escape a value for safe use inside a double-quoted HTML attribute. */
export function escapeHtmlAttr(value: string): string {
  return asText(value)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/'/g, '&#39;');
}

/**
 * A widget colour that is safe to paint with. Saved settings can carry
 * junk (hand-edited row, old draft): widgetThemeColor returns it raw,
 * so the in-app widget header/launcher painted transparent with white
 * text while the client-site loader (public/widget.js) fell back to
 * #111111 — preview and published widget diverged. Only plain hex
 * (3/6/8 digits, the same rule widget.js uses) passes.
 */
export function safeWidgetColor(value: string | undefined, fallback = '#111111'): string {
  const text = asText(value).trim();
  const safeFallback = /^#[0-9a-f]{3}([0-9a-f]{3}([0-9a-f]{2})?)?$/i.test(asText(fallback).trim())
    ? asText(fallback).trim() : '#111111';
  return /^#[0-9a-f]{3}([0-9a-f]{3}([0-9a-f]{2})?)?$/i.test(text) ? text : safeFallback;
}

/**
 * Readable text colour on a widget colour: a seller's light custom
 * colour (white/yellow/pastel) made the white header/launcher text
 * unreadable in the app widget, while the client-site loader already
 * picked dark text by luminance. Same rule, both surfaces.
 */
export function widgetTextOnColor(value: string | undefined): string {
  const hex = safeWidgetColor(value).slice(1);
  const full = hex.length === 3 ? hex.split('').map((c) => c + c).join('') : hex;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) > 160 ? '#111111' : '#ffffff';
}

/** Custom widget width: 0 / blank / junk means the 360px default. */
export function clampCustomWidth(value: number | string | undefined): number {
  // A width saved as a numeric string ("420") is still the seller's
  // width — honour it instead of silently resetting to 360.
  const n = typeof value === 'number' ? value
    : typeof value === 'string' && value.trim() ? Number(value) : NaN;
  if (!Number.isFinite(n) || n <= 0) return 360;
  return Math.min(480, Math.max(280, Math.round(n)));
}

/**
 * A real saved website URL, normalised — or '' when there is none.
 * Never guesses a domain from the business name.
 */
export function savedWebsiteUrl(raw: string | undefined): string {
  const text = asText(raw).trim();
  if (!text) return '';
  const candidate = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const url = new URL(candidate);
    // Same host rules as the client-form website guard
    // (sellerFlowGuard.normalizeWebsiteUrl): this value is saved as
    // the client's website and iframed/linked as the live site, so a
    // credentialed URL must never carry its password into storage or
    // the preview, and junk hosts that parse but can never resolve
    // (example..com, _bad_.com, salon.c, port 0) must be refused at
    // Bot Builder save instead of leaving a dead live-site preview.
    if (url.username || url.password || url.port === '0') return '';
    // A trailing dot is a valid fully-qualified domain — normalise it
    // away instead of rejecting a real site.
    const host = url.hostname.replace(/\.$/, '');
    if (host === 'localhost') {
      url.hostname = host;
      return url.toString();
    }
    const labels = host.split('.');
    const isIpv4 = labels.length === 4
      && labels.every((l) => /^\d{1,3}$/.test(l) && Number(l) <= 255);
    if (labels.length < 2
      || labels.some((l) => l.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(l))
      || (!isIpv4 && !/^[a-z]{2,}$/i.test(labels[labels.length - 1]))) {
      return '';
    }
    if (host !== url.hostname) url.hostname = host;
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
  const status = asText(agent?.status) || (agent?.active ? 'active' : 'paused');
  const offline = status !== 'active';
  const message = asText(agent?.botOfflineMessage).trim() || DEFAULT_OFFLINE_MESSAGE;
  return { offline, status, message };
}

/**
 * Whether the chat widget may accept visitor messages at all. A
 * draft/paused (offline) agent must not chat, book or capture leads
 * behind an "Away" label — the visitor only sees the offline
 * message. The one exception is the seller's own Builder live
 * preview (livePreview), where the seller tests their draft; that
 * preview agent is also forced active, so this never opens a real
 * visitor chat. Public embed/test-link pages already block
 * non-active agents before the widget mounts — this is the widget-
 * level guard for every other surface (e.g. the widget demo page).
 */
export function chatAcceptsMessages(
  agent?: { status?: string; active?: boolean } | null,
  opts?: { livePreview?: boolean },
): boolean {
  if (opts?.livePreview) return true;
  return !offlineState(agent).offline;
}

export function isEscalationIntent(text: string): boolean {
  return classifyIntent(text) === 'escalation';
}

const PRICE_WORDS = [
  'price', 'prices', 'cost', 'costs', 'charges', 'charge', 'rate', 'rates',
  'fee', 'fees', 'pricing', 'amount', 'rupees', 'rs', 'pkr',
  // Roman Urdu aliases (extra matching only; UI text stays English)
  'kitna', 'kitne', 'kitni', 'paisa', 'how much',
  // Urdu script aliases
  'قیمت', 'کتنا', 'کتنے',
];

// English topic synonyms: a visitor may ask about "hours" while the
// knowledge says "timings", or ask to "sign up" while it says "become a
// seller". Expanding the question tokens keeps those matches working.
const TOPIC_SYNONYMS: string[][] = [
  ['fee', 'fees', 'price', 'prices', 'cost', 'costs', 'charges', 'charge', 'rate', 'rates', 'pricing', 'amount', 'list'],
  ['timing', 'timings', 'hours', 'hour', 'open', 'opens', 'opening', 'close', 'closed', 'closing', 'closes', 'schedule', 'time'],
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

// Day abbreviations visitors actually type ("open on sat?") fold to
// the full day name knowledge lines usually carry — and knowledge
// written "Mon-Sat" folds the same way, so both directions match.
const DAY_ABBREV: Record<string, string> = {
  mon: 'monday', tue: 'tuesday', tues: 'tuesday', wed: 'wednesday',
  thu: 'thursday', thur: 'thursday', thurs: 'thursday', fri: 'friday',
  sat: 'saturday', sun: 'sunday',
};

/**
 * Light plural fold so "haircuts / prices / timings / facials" match
 * singular knowledge lines. Deliberately conservative: short words
 * and -ss/-us/-is endings (business, status, this) never fold, so an
 * unknown service stays unknown — this widens spelling, never the
 * confidence rule in answerQuestion.
 */
function foldToken(t: string): string {
  if (DAY_ABBREV[t]) return DAY_ABBREV[t];
  if (t.length <= 3 || /(ss|us|is)$/.test(t)) return t;
  if (/ies$/.test(t) && t.length > 4) return `${t.slice(0, -3)}y`;
  if (/(ses|xes|ches|shes)$/.test(t)) return t.slice(0, -2);
  if (/s$/.test(t)) return t.slice(0, -1);
  return t;
}

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 1 && !STOP.has(t))
    .map(foldToken)
    .filter((t) => !STOP.has(t));
}

interface KnowledgeEntry {
  question: string;
  answer: string;
}

export function parseKnowledge(knowledge: string): KnowledgeEntry[] {
  const entries: KnowledgeEntry[] = [];
  // Exact duplicate lines (website import + manual add) listed the
  // same price twice in answers (2026-12-23ar) — keep one.
  const seen = new Set<string>();
  for (const raw of asText(knowledge).split('\n')) {
    const line = raw.trim();
    if (!line || seen.has(line.toLowerCase())) continue;
    seen.add(line.toLowerCase());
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
  const base = knowledgeForChannel(asText(agent?.knowledge), channel);
  const extra = (Array.isArray(sources) ? sources : [])
    .filter(
      (s) =>
        s && s.agentId === agent?.id &&
        s.enabled &&
        asText(s.content).trim() &&
        (!s.channel || s.channel === 'both' || s.channel === channel),
    )
    .map((s) => knowledgeForChannel(asText(s.content).trim(), channel))
    .filter(Boolean)
    .join('\n');
  return extra ? `${base}\n${extra}` : base;
}

const GREETINGS = new Set(['hi', 'hello', 'hey', 'hi there', 'hello there', 'hey there', 'salam', 'salam bhai', 'aoa', 'assalam o alaikum', 'assalamualaikum', 'assalamu alaikum', 'good morning', 'good afternoon', 'good evening', 'السلام علیکم']);
const THANKS = new Set(['thanks', 'thank you', 'thank you so much', 'thank you very much', 'thanks a lot', 'thanks so much', 'ok thanks', 'okay thanks', 'great thanks', 'ok thank you', 'okay thank you', 'shukriya', 'bohat shukriya', 'bahut shukriya', 'theek hai shukriya', 'شکریہ']);
// gap-hunt 2026-12-23i: a bare goodbye / "how are you" got the
// honest-unknown + leave-your-number reply, like a receptionist
// demanding a phone number from someone saying bye.
const BYES = new Set(['bye', 'goodbye', 'good bye', 'good night', 'see you', 'see you later', 'take care', 'allah hafiz', 'khuda hafiz', 'اللہ حافظ']);
const HOW_ARE_YOU = new Set(['how are you', 'how are you doing', 'kya haal hai', 'kaise ho', 'kaise hain aap']);
const ACKS = new Set(['ok', 'okay', 'theek hai', 'acha', 'accha', 'great', 'perfect', 'alright', 'ji', 'haan', 'han']);

/** Whole-message greeting/thanks/ack/emoji reply, or null. */
function smallTalkReply(question: string, businessName: string): string | null {
  const raw = (question || '').trim();
  if (!raw) return null;
  // Emoji / punctuation only: a friendly nudge, not a lead ask.
  if (!/[\p{L}\d]/u.test(raw)) {
    return `Hello! How can I help you at ${businessName} today — services, prices, timings, or a booking?`;
  }
  const norm = raw.toLowerCase().replace(/[!.,?؟]+$/g, '').replace(/\s+/g, ' ').trim();
  if (GREETINGS.has(norm)) {
    if (norm.includes('assalam') || norm.startsWith('salam') || norm === 'aoa' || norm === 'السلام علیکم') {
      return `Walaikum assalam! ${businessName} mein khush amdeed. Services, prices, timings ya booking — kya help kar sakta hoon?`;
    }
    return `Hello! Welcome to ${businessName}. How can I help — services, prices, timings, or a booking?`;
  }
  if (BYES.has(norm)) {
    return norm.includes('hafiz') || norm === 'اللہ حافظ'
      ? 'Allah hafiz! Kuch aur help chahiye ho to bata dein.'
      : `Goodbye! Thanks for visiting ${businessName} — let me know if you need anything else.`;
  }
  if (HOW_ARE_YOU.has(norm)) {
    return detectLanguageStyle(raw) === 'roman-urdu'
      ? `Main theek hoon, shukriya! ${businessName} mein kya help kar sakta hoon — services, prices, timings ya booking?`
      : `I'm doing well, thank you! How can I help you at ${businessName} — services, prices, timings, or a booking?`;
  }
  if (THANKS.has(norm)) {
    return detectLanguageStyle(raw) === 'roman-urdu' || norm.includes('shukriya')
      ? 'Khush amdeed! Kuch aur chahiye ho to bata dein.'
      : "You're welcome! Let me know if there's anything else I can help with.";
  }
  if (ACKS.has(norm)) {
    return ['theek hai', 'acha', 'accha', 'ji', 'haan', 'han'].includes(norm)
      ? 'Theek hai! Kuch aur help chahiye ho to bata dein.'
      : 'Great! Let me know if you need anything else.';
  }
  return null;
}

/**
 * Priced line for one named token, preferring the line that covers
 * the most of the question's content tokens: "kids haircut" tokens
 * must both resolve to "Kids haircut Rs 500", not kid->variant line
 * plus haircut->base line quoted side by side (2026-12-23m).
 */
function bestPricedLine(
  entries: KnowledgeEntry[],
  priceLike: (line: string) => boolean,
  token: string,
  contentTokens: Set<string>,
): KnowledgeEntry | undefined {
  let best: KnowledgeEntry | undefined;
  let bestOverlap = -1;
  let bestExtra = Infinity;
  for (const e of entries) {
    if (e.question !== e.answer || !priceLike(e.answer)) continue;
    const lineTokens = new Set(tokens(e.answer));
    if (!lineTokens.has(token)) continue;
    const overlap = [...contentTokens].filter((t) => lineTokens.has(t)).length;
    // Tie-break on fewest unasked words: "facial" must resolve to
    // "Facial Rs 1500", never "Bridal facial Rs 5000".
    const extra = [...lineTokens].filter((t) => !contentTokens.has(t)).length;
    if (overlap > bestOverlap || (overlap === bestOverlap && extra < bestExtra)) {
      best = e; bestOverlap = overlap; bestExtra = extra;
    }
  }
  return best;
}

export function answerQuestion(
  question: string,
  knowledge: string,
  businessName: string,
  opts: { leadCapture?: boolean; transferPhone?: string; history?: ChatTurn[] } = {},
): string {
  opts = opts ?? {};
  question = asText(question);
  businessName = asText(businessName) || 'the business';
  opts = { ...opts, transferPhone: asText(opts.transferPhone).trim() || undefined,
    history: Array.isArray(opts.history) ? opts.history : undefined };
  const leadCapture = opts.leadCapture !== false;
  const entries = parseKnowledge(knowledge);

  // Urgency first: never the honest-unknown + lead ask for an emergency.
  if (isEmergencyPhrase(question)) {
    return emergencyReply(businessName, opts.transferPhone, leadCapture, detectLanguageStyle(question));
  }
  // A bare greeting / thanks / acknowledgement / emoji is conversation,
  // not an unanswerable question — reply like a receptionist, never
  // with "I don't have that information, leave your number".
  const smallTalk = smallTalkReply(question, businessName);
  if (smallTalk) return smallTalk;

  // Escalation first, then booking — the money action for these businesses.
  if (classifyIntent(question) === 'escalation') {
    return escalationReply(businessName, opts.transferPhone, leadCapture, detectLanguageStyle(question));
  }
  if (classifyIntent(question) === 'change') return changeReply(businessName, detectLanguageStyle(question), leadCapture);
  const baseTokens = new Set(tokens(question));
  const qTokens = expandTokens(baseTokens);
  // Topic words (price / hours / services / ...) only say WHAT KIND of
  // fact is wanted — they never prove WHICH service the visitor means.
  // Confidence must come from content tokens: "price of a facial" must
  // not return the haircut price just because both lines say "price"
  // (price-invent guard; synonyms widen ranking, never the threshold).
  const topicWords = new Set([...TOPIC_SYNONYMS.flat(), ...PRICE_WORDS]);
  const contentTokens = new Set([...baseTokens].filter((t) => !topicWords.has(t)));
  const asksPrice = PRICE_WORDS.some((w) => hasWordPhrase(question, w));
  const asksServices = [...baseTokens].some((t) =>
    ['service', 'services', 'treatment', 'treatments', 'menu', 'offer', 'offers', 'package', 'packages'].includes(t));

  const priceLike = (line: string) =>
    /[$£€₹₨]\s?\d|\brs\.?\s?\d|\b\d[\d,]*\s?(dollars|usd|rupees|pkr|pounds|gbp)\b|\b(price|fee|charges?|cost|rates?)\b[^.]*\d|\d[^.]*\b(price|fee|charges?|cost|rates?)\b/i.test(line)
    || /^[a-z][a-z &'-]{2,40}\s+\d[\d,]*$/i.test(line.trim());

  // Variant/modifier grounding (gap-hunt 2026-12-23m): "kids haircut
  // price?" answered with the base "Haircut Rs 800" line — 1 of 2
  // content tokens matched, so the base price was presented as the
  // kids price (same bridal/senior/student/ladies...). A variant
  // price is answered only from a priced line naming that variant
  // (any alias, so "bachon ka haircut" finds "Kids haircut Rs 500");
  // otherwise honest unknown + team route, never the base price.
  // Token form is tokens()/foldToken output (kids->kid, ladies->lady).
  const MODIFIER_GROUPS: string[][] = [
    ['kid', 'child', 'children', 'baby', 'bacha', 'bachay', 'bachon', 'bachcha', 'bachchon'],
    ['bridal', 'bride', 'dulhan'],
    ['senior', 'buzurg'],
    ['student'],
    ['lady', 'women', 'woman', 'female', 'khawateen'],
    ['gent', 'men', 'male', 'mard'],
    ['premium', 'deluxe', 'vip'],
    ['home'],
    ['couple', 'family', 'group'],
    ['express'],
  ];
  const askedModifiers = MODIFIER_GROUPS
    .filter((g) => g.some((w) => baseTokens.has(w)));

  // Service-availability / "is X free" info-matching (gap-hunt
  // 2026-12-23w), extended to multi-part messages (2026-12-23x):
  // "Is facial available and what are your opening hours?" quoted
  // only "Facial Rs 1500" (no yes, no hours), "Is consultation free
  // and what are your timings?" quoted "Parking is free" again, and
  // "Facial price kya hai aur kya ye available hai?" got the honest
  // unknown — the hours/price exclusion dropped the whole question
  // to the generic matcher. Now every part (availability, free,
  // price, hours/location/contact) is answered from its OWN fact
  // line, a part with no fact gets an honest not-confirmed note
  // beside the known parts, and a booking request in the same
  // message still starts field-by-field collection after the info
  // part. Slot availability ("tomorrow 4pm") is unchanged: with no
  // named service/price/topic part this returns null and the
  // availability reply below runs exactly as before.
  const multiPartInfo = (forBooking: boolean): string | null => {
    const asksFree = (/\bfree\b|\bmuft\b|مفت/i.test(question))
      && !/\bfree\s+(slots?|appointments?|tables?|openings?|time)\b/i.test(question)
      && !/\bfeel\s+free\b/i.test(question);
    const asksServiceAvail = /\bavailable\b/i.test(question)
      || /\bmil(ta|ti|te)?\s+(hai|hain|sakta|sakti|sakte|jayega|jayegi)\b/i.test(question)
      || /\bpaas\b[^.?!]*\bhai\b|\bhai\b[^.?!]*\bpaas\b/i.test(question)
      || /\b(do|does)\s+you\s+(offer|provide|have)\b/i.test(question)
      || /\boffer\s+(karte|karti)\b/i.test(question)
      || /دستیاب|ملتا ہے|ملتی ہے|ملتے ہیں/.test(question);
    // Topic parts (hours / location / contact), English + Urdu script.
    const topicGroups: Array<[string[], string[], RegExp | null]> = [
      [['timing', 'timings', 'hours', 'hour', 'open', 'opens', 'opening', 'close', 'closes', 'closing'], ['timing', 'timings', 'hours', 'open', 'opens', 'close', 'closes', 'am', 'pm'], /اوقات|ٹائمنگ|کھلتا|کھلتی|کھلتے/],
      [['location', 'address', 'located', 'where', 'directions'], ['located', 'location', 'address', 'street', 'road', 'avenue'], /پتہ|لوکیشن|کہاں/],
      [['contact', 'phone', 'number', 'whatsapp'], ['call', 'phone', 'whatsapp', 'contact'], /فون|نمبر|رابطہ|واٹس ایپ/],
    ];
    const askedTopics = topicGroups.filter(([askWords, , urduAsk]) =>
      askWords.some((w) => baseTokens.has(foldToken(w))) || (urduAsk !== null && urduAsk.test(question)));
    // Urdu-script service names fold to the English token(s) knowledge
    // lines carry (tokens() strips Urdu script entirely). Visitors
    // type these while facts say "Biryani Rs 350" / "X-ray Rs 1000" —
    // before 2026-12-23x only a dozen salon words mapped, the rest
    // honest-unknowned (or dumped the whole price list on a price
    // question). Longest phrase wins ("ہوم ڈیلیوری" over "ڈیلیوری").
    const URDU_SUBJECT: Array<[string, string[]]> = [
      ['خون کا ٹیسٹ', ['blood', 'test']], ['دانتوں کی صفائی', ['dental', 'cleaning']],
      ['ہوم ڈیلیوری', ['home', 'delivery']], ['بالوں کا رنگ', ['hair', 'color']],
      ['بال کٹوانا', ['haircut']], ['بال کٹائی', ['haircut']], ['ہیئر کلر', ['hair', 'color']],
      ['ہیئر کٹ', ['haircut']], ['روٹ کینال', ['root', 'canal']], ['بلڈ ٹیسٹ', ['blood', 'test']],
      ['آئس کریم', ['ice', 'cream']], ['فیشل', ['facial']], ['کنسلٹیشن', ['consultation']],
      ['مشورہ', ['consultation']], ['پارکنگ', ['parking']], ['وائی فائی', ['wifi']],
      ['تھریڈنگ', ['threading']], ['مہندی', ['mehndi']], ['ویکسنگ', ['waxing']],
      ['مساج', ['massage']], ['مینیکیور', ['manicure']], ['پیڈیکیور', ['pedicure']],
      ['مینی کیور', ['manicure']], ['پیڈی کیور', ['pedicure']], ['داڑھی', ['beard']],
      ['شیمپو', ['shampoo']], ['اسٹریٹننگ', ['straightening']], ['ریبونڈنگ', ['rebonding']],
      ['ایکسرے', ['ray']], ['الٹراساؤنڈ', ['ultrasound']], ['بریانی', ['biryani']],
      ['پیزا', ['pizza']], ['برگر', ['burger']], ['کڑاہی', ['karahi']], ['چکن', ['chicken']],
      ['کباب', ['kabab']], ['تکہ', ['tikka']], ['سینڈوچ', ['sandwich']], ['فرائز', ['fries']],
      ['چائے', ['tea']], ['کافی', ['coffee']], ['جوس', ['juice']], ['ڈیلیوری', ['delivery']],
      ['ناشتہ', ['breakfast']],
    ];
    const urduHits = URDU_SUBJECT
      .filter(([ur]) => question.includes(ur))
      .filter(([ur], _i, all) => !all.some(([other]) => other !== ur && other.includes(ur)));
    const FRAME = new Set(['available', 'availability', 'free', 'muft', 'milta', 'milti', 'milte', 'mil',
      'sakta', 'sakti', 'sakte', 'jayega', 'jayegi', 'paas', 'paa', 'pas', 'offer', 'provide', 'provides',
      'karte', 'karti', 'slot', 'appointment', 'table', 'opening', 'policy', 'policies',
      // pronouns / day-time words are never the service subject:
      // "kya ye available hai" and "haircut available hai kal?"
      'ye', 'yeh', 'wo', 'woh', 'iska', 'iski', 'uska', 'uski', 'today', 'tomorrow',
      'tonight', 'kal', 'aaj', 'parson', 'subah', 'dopahar', 'shaam', 'sham', 'raat',
      'kar', 'karna', 'karni', 'karne', 'kardo', 'kardein', 'dein', 'dena',
      'kitna', 'kitne', 'kitni', 'wala', 'wali', 'walay', 'one', 'ones',
      'morning', 'afternoon', 'evening', 'night', 'monday', 'tuesday', 'wednesday',
      'thursday', 'friday', 'saturday', 'sunday', 'weekend', 'baje']);
    const subject = [...contentTokens].filter((t) => !FRAME.has(t) && !/^\d/.test(t));
    // "delivery" is a topic word for expansion, but here it IS the
    // subject ("Delivery free hai?" honest-unknowned before).
    if (baseTokens.has('delivery') && !subject.includes('delivery')) subject.push('delivery');
    for (const [, toks] of urduHits) {
      for (const t of toks) if (!subject.includes(t)) subject.push(t);
    }
    // Contextless follow-up (gap-hunt 2026-12-23ac): "Is it free?",
    // "Aur price?", "Kitne ka hai?", "Is it available?" after a
    // service was just discussed honest-unknowned (or dumped the
    // whole price list) because the keyword matcher never saw the
    // conversation. History IS available — ChatWidget/TestCall pass
    // the last turns to answerQuestionDetailed — it just was not
    // forwarded to this matcher. Resolve the subject from the most
    // recent service mentioned in history (user or agent turn);
    // history only picks WHICH service, the answer still comes from
    // that service's own fact line below, so a forged history turn
    // quoting a fake price/free claim can never be repeated. A
    // variant named in that turn (kids/bridal/...) stays part of
    // the subject, so the variant guard below still refuses to
    // borrow the base price. Slot availability ("Kal available
    // hai?") never resolves here — that path is unchanged.
    let followUpSubject = false;
    let followUpUrduDisplay = '';
    if (!subject.length && (asksFree || asksServiceAvail || asksPrice)
      && !isAvailabilityQuestion(question) && opts.history?.length) {
      const GENERIC = new Set([...FRAME, ...topicWords,
        'only', 'yes', 'no', 'nahi', 'nahin', 'not', 'per', 'session',
        'take', 'minute', 'min', 'duration', 'long', 'start', 'from',
        'include', 'including', 'complimentary', 'chargeable', 'apply',
        'applies', 'road', 'street', 'avenue', ...tokens(businessName)]);
      GENERIC.delete('delivery'); // delivery IS a subject (see above)
      const candidates = entries.map((e) => {
        const raw = e.question === e.answer ? e.answer : e.question;
        const subj = [...new Set(tokens(raw))]
          .filter((t) => !GENERIC.has(t) && !/^\d/.test(t));
        const relevant = priceLike(e.answer)
          || /\b(free|muft|complimentary|no charge|not available|unavailable|do not offer|don't offer|not offered|only)\b/i.test(e.answer);
        return { subj, relevant };
      }).filter((c) => c.subj.length > 0 && c.subj.length <= 4);
      const turns = opts.history
        .filter((t) => t && typeof t.text === 'string' && t.text.trim())
        .slice(-6);
      // The landing demo's history includes the current question as
      // its last user turn — that turn names no service, drop it.
      if (turns.length && turns[turns.length - 1].role === 'user'
        && turns[turns.length - 1].text.trim() === question.trim()) turns.pop();
      for (let i = turns.length - 1; i >= 0 && !followUpSubject; i -= 1) {
        const seq = tokens(turns[i].text);
        const aliasHits = URDU_SUBJECT
          .filter(([ur]) => turns[i].text.includes(ur))
          .filter(([ur], _j, all) => !all.some(([o]) => o !== ur && o.includes(ur)));
        for (const [, toks] of aliasHits) {
          for (const t of toks) if (!seq.includes(t)) seq.push(t);
        }
        const seqSet = new Set(seq);
        const mentions: Array<{
          subj: string[]; relevant: boolean; present: string[];
          full: boolean; position: number;
        }> = [];
        for (const c of candidates) {
          const present = c.subj.filter((t) => seqSet.has(t));
          if (!present.length) continue;
          mentions.push({
            ...c, present,
            full: present.length === c.subj.length,
            position: Math.max(...present.map((t) => seq.indexOf(t))),
          });
        }
        if (!mentions.length) continue;
        // Most recent mention in the turn wins; a priced/free fact
        // beats a plain info line about the same service, and the
        // longer (variant) subject beats the base subject.
        mentions.sort((a, b) => b.position - a.position
          || Number(b.full) - Number(a.full)
          || Number(b.relevant) - Number(a.relevant)
          || b.subj.length - a.subj.length);
        const top = mentions[0];
        const second = mentions[1];
        // Equally good mentions of two different services (a bare
        // "chicken" with karahi and biryani facts) are ambiguous —
        // never guess; an older turn may still clarify.
        if (second && second.position === top.position
          && second.full === top.full && second.relevant === top.relevant
          && second.subj.length === top.subj.length
          && second.subj.join(' ') !== top.subj.join(' ')) continue;
        const positions = top.present.map((t) => seq.indexOf(t));
        const lo = Math.min(...positions) - 2;
        const hi = Math.max(...positions) + 2;
        const pre: string[] = [];
        const post: string[] = [];
        seq.forEach((t, idx) => {
          if (idx < lo || idx > hi || top.subj.includes(t)) return;
          const group = MODIFIER_GROUPS.find((g) => g.includes(t));
          if (!group || top.subj.some((s) => group.includes(s))) return;
          if (pre.includes(t) || post.includes(t)) return;
          (idx < Math.min(...positions) ? pre : post).push(t);
        });
        subject.push(...pre, ...top.subj, ...post);
        followUpSubject = true;
        const urduParts = aliasHits
          .filter(([, toks]) => toks.every((t) => subject.includes(t)))
          .map(([ur]) => ur);
        if (urduParts.length) followUpUrduDisplay = urduParts.join(' ');
      }
    }
    const personSubject = /\b(manager|owner|doctor|staff|therapist|stylist|barber|consultant)\b/i.test(question);
    const asksPolicy = /\bpolicy\b/i.test(question);
    const explicitFrame = asksFree || /\bavailable\b/i.test(question)
      || /\bmil(ta|ti|te)?\s+(hai|hain|sakta|sakti|sakte|jayega|jayegi)\b/i.test(question)
      || /\bpaas\b/i.test(question) || /دستیاب|ملتا ہے|ملتی ہے|ملتے ہیں|مفت/.test(question);
    // A bare "Do you offer haircut and facial?" keeps the existing
    // multi-service priced-lines answer; only an explicit
    // availability/free frame (or one named subject) lands here.
    // A named person's availability stays with the generic matcher
    // unless another part (hours/price) can still be answered.
    const engaged = ((asksFree || asksServiceAvail) && (explicitFrame || subject.length === 1)
        && !(personSubject && !askedTopics.length && !asksPrice))
      || (asksPrice && urduHits.length > 0)
      || (asksPrice && followUpSubject)
      || (forBooking && ((asksPrice && subject.length > 0) || askedTopics.length > 0));
    if (!engaged) return null;
    const detectedLang = detectLanguageStyle(question);
    // "Aur price?" / "Iska price?" are Roman Urdu even though the
    // short follow-up alone does not trip the language detector.
    const lang = detectedLang === 'english' && followUpSubject
      && /\b(aur|iska|iski|uska|uski|ye|yeh|wala|wali)\b/i.test(question)
      ? 'roman-urdu' : detectedLang;
    const parts: string[] = [];
    let unknownService = false;
    let unknownPart = false;
    const pushPart = (part: string) => {
      const trimmed = part.trim();
      if (trimmed && !parts.includes(trimmed)) parts.push(trimmed);
    };
    const tokenCovered = (tok: string, lineTokens: Set<string>) =>
      lineTokens.has(tok)
      || MODIFIER_GROUPS.some((g) => g.includes(tok) && g.some((w) => lineTokens.has(w)))
      // spelling variants of the same dish/service, never a new fact
      || [['kabab', 'kebab'], ['karahi', 'karai'], ['biryani', 'biriyani'],
        ['mehndi', 'mehendi', 'henna'], ['color', 'colour'], ['ray', 'xray']]
        .some((g) => g.includes(tok) && g.some((w) => lineTokens.has(w)));
    const matchedFor = (subj: string[]) => entries.filter((e) => {
      const lineTokens = new Set(tokens(`${e.question} ${e.answer}`));
      return subj.every((t) => tokenCovered(t, lineTokens));
    });
    const urduDisplay = new Map<string, string>();
    for (const [ur, toks] of urduHits) urduDisplay.set(toks.join(' '), ur);
    if (followUpUrduDisplay) urduDisplay.set(subject.join(' '), followUpUrduDisplay);
    const displayFor = (subj: string[]) => {
      if (lang === 'urdu-script') {
        const hit = urduDisplay.get(subj.join(' '));
        if (hit) return hit;
      }
      return subj.map((t) => (t === 'ray' && /x-?ray/i.test(question) ? 'x-ray' : t)).join(' ')
        + (subj.includes('home') && baseTokens.has('service') ? ' service' : '');
    };
    const display = displayFor(subject);

    // "Is X free" part — from X's own clause/line only (2026-12-23w).
    let freeAnswered = false;
    if (asksFree && subject.length) {
      const freeAnswer = (subj: string[]): string | null => {
        const matched = matchedFor(subj);
        const freeLine = matched.find((e) => {
          if (!/\b(free|muft|complimentary|no charge|on the house)\b/i.test(e.answer)) return false;
          if (/\b(not|never|isn'?t|aren'?t)\s+(completely\s+|totally\s+)?free\b|\bfree\s+nahi\b/i.test(e.answer)) return false;
          if (e.question !== e.answer) return true;
          return e.answer.split(/[,;\u2022]|\band\b/i).some((seg) => {
            const segTokens = new Set(tokens(seg));
            return /\b(free|muft|complimentary|no charge|on the house)\b/i.test(seg)
              && subj.every((t) => tokenCovered(t, segTokens));
          });
        });
        if (freeLine) return freeLine.answer.trim();
        const pricedLine = matched.find((e) => priceLike(e.answer));
        if (pricedLine) {
          const name = displayFor(subj);
          if (lang === 'roman-urdu') return `Nahi, ${name} free nahi hai — ${pricedLine.answer.trim()}.`;
          if (lang === 'urdu-script') return `نہیں، ${name} مفت نہیں ہے — ${pricedLine.answer.trim()}۔`;
          return `No, ${name} is not free — ${pricedLine.answer.trim()}.`;
        }
        const denied = matched.find((e) =>
          /\b(not free|charges apply|chargeable|fee applies)\b/i.test(e.answer));
        return denied ? denied.answer.trim() : null;
      };
      const whole = freeAnswer(subject)
        // "home delivery" free-ness lives on the delivery-charges
        // line, which never repeats the word home (same exception
        // the price part already makes for home+delivery).
        ?? (subject.includes('home') && subject.includes('delivery')
          ? freeAnswer(['delivery']) : null);
      if (whole) { pushPart(whole); freeAnswered = true; }
      else if (subject.length >= 2 && /\b(and|aur)\b|اور/.test(question)) {
        const perToken = subject.map((t) => freeAnswer([t]));
        if (perToken.every(Boolean)) {
          perToken.forEach((part) => pushPart(part as string));
          freeAnswered = true;
        }
      }
      if (!freeAnswered) unknownService = true;
    } else if (asksFree) {
      unknownService = true;
    }

    // Service-availability part. Skipped when the free part already
    // answered for the same subject (a priced/free line names it).
    if (asksServiceAvail && !freeAnswered) {
      if (!subject.length || personSubject) {
        if (personSubject) unknownPart = true; else unknownService = true;
      } else {
        const availNegation = (line: string) =>
          /\b(not available|unavailable|do not offer|don'?t offer|does not offer|not offered|no longer (offer|available)|nahi milta|nahi milti|in-salon only|in-store only)\b/i.test(line)
          || /^\s*(no|nahi|nahin)\b(?!\s+charge)/i.test(line);
        const yesReply = (name: string, line?: KnowledgeEntry) => {
          // A qualifier on the fact line (weekends only, by
          // appointment...) is part of the answer — never a bare yes
          // that drops it, and never the price line unasked.
          const qualifier = line && line.question === line.answer && !priceLike(line.answer)
            && /\b(only|weekends?|sundays?|saturdays?|by appointment|on request|advance)\b/i.test(line.answer)
            ? ` \u2022 ${line.answer.trim()}` : '';
          if (lang === 'roman-urdu') return `Ji haan, ${name} available hai ${businessName} mein.${qualifier}`;
          if (lang === 'urdu-script') return `جی ہاں، ${name} دستیاب ہے۔${qualifier}`;
          return `Yes, ${name} is available at ${businessName}.${qualifier}`;
        };
        const matched = matchedFor(subject);
        const denied = matched.find((e) => availNegation(e.answer));
        if (denied) {
          pushPart(denied.answer);
        } else if (matched.length) {
          const qualified = matched.find((e) => e.question === e.answer && !priceLike(e.answer)
            && /\b(only|weekends?|sundays?|saturdays?|by appointment|on request|advance)\b/i.test(e.answer));
          pushPart(yesReply(display, qualified || matched[0]));
        } else if (subject.length >= 2 && /\b(and|aur)\b|اور/.test(question)) {
          // One named service known, the other not: yes for the known
          // one (in the visitor's script where they named it), honest
          // note for the rest — never a borrowed yes.
          const known = subject.filter((t) => matchedFor([t]).length
            && !matchedFor([t]).some((e) => availNegation(e.answer)));
          if (known.length === subject.length) {
            const name = lang === 'urdu-script' && urduHits.length
              ? urduHits.map(([ur]) => ur).join(' اور ')
              : known.join(' and ');
            pushPart(yesReply(name));
          } else if (known.length) {
            const name = lang === 'urdu-script'
              ? known.map((t) => urduDisplay.get(t) || t).join(' اور ')
              : known.join(' and ');
            pushPart(yesReply(name));
            unknownService = true;
          } else {
            unknownService = true;
          }
        } else {
          unknownService = true;
        }
      }
    }

    // Price part — each named service from its own priced line. A
    // variant (kids/bridal/...) price is never borrowed from the
    // base line; "home delivery charges" is the service's own name,
    // not a variant, so it prices from the delivery-charges line.
    if (asksPrice && subject.length && !asksFree) {
      // A variant carried in from history ("kids haircut" discussed,
      // then "Kitne ka hai?") guards exactly like a named variant.
      const subjectModifiers = MODIFIER_GROUPS.filter((g) => g.some((w) =>
        baseTokens.has(w) || (followUpSubject && subject.includes(w))));
      const variantGroups = subjectModifiers.filter((g) => !g.includes('home') || !subject.includes('delivery'));
      const variantLine = variantGroups.length
        ? entries.find((e) => {
            if (e.question !== e.answer || !priceLike(e.answer)) return false;
            const lineTokens = new Set(tokens(e.answer));
            return variantGroups.every((g) => g.some((w) => lineTokens.has(w)))
              && subject.some((t) => lineTokens.has(t));
          })
        : undefined;
      if (variantGroups.length && !variantLine) {
        unknownService = true;
      } else {
        if (variantLine) pushPart(variantLine.answer);
        for (const t of subject) {
          if (variantGroups.some((g) => g.includes(t))) continue;
          if (t === 'home' && subject.includes('delivery')) continue;
          const hit = bestPricedLine(entries, priceLike, t, new Set(subject));
          if (hit) pushPart(hit.answer);
          else if (!variantLine) unknownService = true;
        }
      }
    } else if (asksPrice && !subject.length && urduHits.length) {
      unknownService = true;
    }

    // Hours / location / contact parts.
    for (const [, factWords] of askedTopics) {
      const hit = entries.find((e) => e.question === e.answer
        && factWords.some((w) => new Set(tokens(e.answer)).has(w))
        && !parts.includes(e.answer.trim()));
      if (hit) pushPart(hit.answer);
      else unknownPart = true;
    }
    if (asksPolicy) unknownPart = true;

    if (!parts.length) {
      // Engaged but nothing grounded (absent service, contextless
      // "Is it free?", Urdu-named price with no such fact): honest
      // unknown standalone — never the generic matcher's borrowed
      // line or the whole price list. Before a booking reply it
      // simply adds nothing.
      return forBooking ? null : unknownReply(businessName, {
        transferPhone: opts.transferPhone, leadCapture, lang,
      });
    }
    if (unknownService || unknownPart) {
      pushPart(unknownService
        ? (lang === 'roman-urdu'
          ? 'Doosri service ki confirm maloomat mere paas abhi nahi hai — team confirm karke bata degi.'
          : lang === 'urdu-script'
            ? 'دوسری سروس کی تصدیق شدہ معلومات میرے پاس ابھی نہیں ہے — ٹیم تصدیق کر کے بتائے گی۔'
            : "I don't have confirmed information about the other service yet — the team will confirm it.")
        : (lang === 'roman-urdu'
          ? 'Doosri baat ki confirm maloomat mere paas abhi nahi hai — team confirm karke bata degi.'
          : lang === 'urdu-script'
            ? 'دوسری بات کی تصدیق شدہ معلومات میرے پاس ابھی نہیں ہے — ٹیم تصدیق کر کے بتائے گی۔'
            : "I don't have confirmed information about the other part yet — the team will confirm it."));
    }
    return parts.reduce((acc, part) =>
      !acc ? part : /[.!؟۔]$/.test(acc) ? `${acc} ${part}` : `${acc} \u2022 ${part}`, '');
  };

  // Availability: acknowledge the requested time, never invent a
  // free/booked slot, take details and let the team confirm
  // (gap-hunt 2026-12-23s). Before the generic booking reply, which
  // ignored the availability question entirely.
  if (isAvailabilityQuestion(question)) {
    const infoPart = multiPartInfo(true);
    const slotReply = availabilityReply(businessName, {
      lang: detectLanguageStyle(question),
      leadCapture,
      transferPhone: opts.transferPhone,
      requestedTime: extractGivenDetails(question).appointment,
    });
    return infoPart ? `${infoPart}${/[.!؟۔]$/.test(infoPart) ? ' ' : ' \u2022 '}${slotReply}` : slotReply;
  }
  if (isBookingIntent(question)) {
    const lang = detectLanguageStyle(question);
    // A free/price/hours part in the same message is answered first,
    // then booking collection starts as before (2026-12-23x).
    const infoPart = multiPartInfo(true);
    const withInfo = (reply: string) => (infoPart ? `${infoPart}${/[.!؟۔]$/.test(infoPart) ? ' ' : ' \u2022 '}${reply}` : reply);
    if (!leadCapture) {
      // Lead capture OFF: never ask for name/phone, never promise the
      // booking will be noted here — route to the business directly.
      if (lang === 'roman-urdu') return withInfo(`Booking ki details main is chat mein nahi le sakta. ${businessName} se seedha rabta kar lein${opts.transferPhone ? ` ${opts.transferPhone} par` : ''}.`);
      if (lang === 'urdu-script') return withInfo(`بکنگ کی تفصیلات میں اس چیٹ میں نہیں لے سکتا۔ براہ کرم ${businessName} سے براہ راست رابطہ کریں۔`);
      return withInfo(`I can't take booking details in this chat. ${directContactHint(businessName, opts.transferPhone)}`);
    }
    if (lang === 'roman-urdu') return withInfo(`Zaroor! ${businessName} mein booking ke liye apna naam, phone number aur pasandeeda time bata dein — main abhi note kar deta hoon aur team jald confirm kar degi.`);
    if (lang === 'urdu-script') return withInfo(`ضرور! ${businessName} میں بکنگ کے لیے اپنا نام، فون نمبر اور پسندیدہ وقت بتا دیں — میں ابھی نوٹ کر دیتا ہوں اور ٹیم جلد تصدیق کر دے گی۔`);
    return withInfo(`Of course! To book with ${businessName}, please share your name, phone number and preferred time — I will note it right away and the team will confirm shortly.`);
  }

  // Standalone multi-part / availability / free / Urdu-named price
  // question: composed answer, or the honest unknown when no part
  // is grounded in the facts.
  const standaloneInfo = multiPartInfo(false);
  if (standaloneInfo) return standaloneInfo;
  if ((/\bfree\b|\bmuft\b|مفت/i.test(question)
      && !/\bfree\s+(slots?|appointments?|tables?|openings?|time)\b/i.test(question))
    || /\bavailable\b/i.test(question)
    || /\bmil(ta|ti|te)?\s+(hai|hain|sakta|sakti|sakte|jayega|jayegi)\b/i.test(question)
    || /دستیاب|ملتا ہے|ملتی ہے|ملتے ہیں/.test(question)) {
    // An explicit availability/free frame with nothing grounded
    // (absent service, contextless "Is it free?") is an honest
    // unknown — never the generic matcher's borrowed line. A named
    // person's availability keeps the generic path below.
    if (!/\b(manager|owner|doctor|staff|therapist|stylist|barber|consultant)\b/i.test(question)) {
      return unknownReply(businessName, {
        transferPhone: opts.transferPhone, leadCapture,
        lang: detectLanguageStyle(question),
      });
    }
  }

  if ((asksPrice || asksServices) && askedModifiers.length) {
    const variantLine = entries.find((e) => {
      if (e.question !== e.answer || !priceLike(e.answer)) return false;
      const lineTokens = new Set(tokens(e.answer));
      if (!askedModifiers.every((g) => g.some((w) => lineTokens.has(w)))) return false;
      // The variant line must also name the service asked about —
      // "Kids Rs 500" does not price a kids haircut.
      const serviceTokens = [...contentTokens]
        .filter((t) => !askedModifiers.some((g) => g.includes(t)));
      return serviceTokens.length === 0
        || serviceTokens.some((t) => lineTokens.has(t));
    });
    if (variantLine) {
      // Multi-part question with a variant ("kids haircut and facial
      // price?"): only fall through when another named service also
      // has its own priced line; the multi-service matcher below
      // then answers each part from its best-overlap line.
      const otherServices = [...contentTokens].filter((t) =>
        !askedModifiers.some((g) => g.includes(t))
        && !new Set(tokens(variantLine.answer)).has(t));
      const othersPriced = otherServices.length > 0 && otherServices.every((t) =>
        entries.some((e) => e.question === e.answer && priceLike(e.answer)
          && new Set(tokens(e.answer)).has(t)));
      // A topic part too ("kids haircut price and opening hours?")
      // falls through to the multi-part matcher below.
      const asksTopic = ['timing', 'timings', 'hours', 'hour', 'open', 'opening',
        'close', 'closing', 'location', 'address', 'located', 'where',
        'contact', 'phone', 'number', 'whatsapp']
        .some((w) => baseTokens.has(foldToken(w)));
      if (!othersPriced && !asksTopic) {
        if (otherServices.length === 0) return variantLine.answer.trim();
        // Variant priced, other named service not: answer the known
        // part and say the rest is unconfirmed — never drop it
        // silently, never borrow a price for it.
        const lang = detectLanguageStyle(question);
        const note = lang === 'roman-urdu'
          ? 'Doosri service ki confirm price mere paas abhi nahi hai — team confirm karke bata degi.'
          : lang === 'urdu-script'
            ? 'دوسری سروس کی تصدیق شدہ قیمت میرے پاس ابھی نہیں ہے — ٹیم تصدیق کر کے بتائے گی۔'
            : "I don't have a confirmed price for the other service yet — the team will confirm it.";
        return `${variantLine.answer.trim()} \u2022 ${note}`;
      }
    } else {
      // An explicit Q&A about this variant still wins over the
      // honest-unknown: "Do you offer home service? A: No, in-salon
      // only." must answer that, not claim no information (parent
      // fix, full-suite regression 2026-12-23). Only when the Q&A
      // question names the variant + overlaps the asked content and
      // its answer carries a price or a clear denial — a bare
      // "Yes, we do kids haircuts" does not answer a price question.
      const qaHit = entries.find((e) => {
        if (e.question === e.answer) return false;
        const qTokens = new Set(tokens(e.question));
        if (!askedModifiers.every((g) => g.some((w) => qTokens.has(w)))) return false;
        // baseTokens, not contentTokens: "service" is a topic word
        // excluded from content, yet it is half the Q&A match here.
        const overlap = [...baseTokens].filter((t) => qTokens.has(t)).length;
        if (overlap < 2) return false;
        return priceLike(e.answer)
          || /^\s*(no|nahi|nahin|not)\b/i.test(e.answer)
          || /\bonly\b/i.test(e.answer);
      });
      if (qaHit) return qaHit.answer.trim();
      return unknownReply(businessName, {
        transferPhone: opts.transferPhone, leadCapture,
        lang: detectLanguageStyle(question),
      });
    }
  }

  // Service price + topic in one message ("haircut price and opening
  // hours?", "where are you located and haircut price?"): answer
  // BOTH parts instead of only the priced line (gap-hunt
  // 2026-12-23i). Only when every named service has a priced line
  // and the topic has a fact line — otherwise fall through honestly.
  if (asksPrice && contentTokens.size >= 1 && /\b(and|aur)\b|,|\?[^?]*\?/i.test(question)) {
    const topicGroups: Array<[string[], string[]]> = [
      [['timing', 'timings', 'hours', 'hour', 'open', 'opens', 'opening', 'close', 'closes', 'closing'], ['timing', 'timings', 'hours', 'open', 'opens', 'close', 'closes', 'am', 'pm']],
      [['location', 'address', 'located', 'where', 'directions'], ['located', 'location', 'address', 'street', 'road', 'avenue']],
      [['contact', 'phone', 'number', 'whatsapp'], ['call', 'phone', 'whatsapp', 'contact']],
    ];
    const asked = topicGroups.filter(([askWords]) => askWords.some((w) => baseTokens.has(foldToken(w))));
    if (asked.length >= 1) {
      const lines: string[] = [];
      let allMatched = true;
      for (const t of contentTokens) {
        const hit = bestPricedLine(entries, priceLike, t, contentTokens);
        if (!hit) { allMatched = false; break; }
        if (!lines.includes(hit.answer.trim())) lines.push(hit.answer.trim());
      }
      if (allMatched) {
        for (const [, factWords] of asked) {
          const hit = entries.find((e) => e.question === e.answer
            && factWords.some((w) => new Set(tokens(e.answer)).has(w))
            && !lines.includes(e.answer.trim()));
          if (hit) lines.push(hit.answer.trim());
        }
        if (lines.length >= 2) return lines.slice(0, 5).join(' \u2022 ');
      }
    }
  }

  // Multi-service price question ("haircut and facial price?"): answer
  // each part from its own priced line instead of quoting only the
  // first. Only when EVERY named service has a priced line — an
  // unknown service in the mix falls through, never gets a price.
  // Same for "do you offer haircut and facial?" (asksServices).
  if ((asksPrice || asksServices) && contentTokens.size >= 2) {
    const lines: string[] = [];
    let allMatched = true;
    for (const t of contentTokens) {
      const hit = bestPricedLine(entries, priceLike, t, contentTokens);
      if (!hit) { allMatched = false; break; }
      if (!lines.includes(hit.answer.trim())) lines.push(hit.answer.trim());
    }
    if (allMatched && lines.length >= 2) return lines.slice(0, 4).join(' \u2022 ');
  }

  // Multi-topic question ("hours and where are you located?"): one
  // line per asked topic, instead of a single weak match or unknown.
  if (contentTokens.size === 0) {
    const topicGroups: Array<[string[], string[]]> = [
      [['timing', 'timings', 'hours', 'hour', 'open', 'opens', 'opening', 'close', 'closes', 'closing'], ['timing', 'timings', 'hours', 'open', 'opens', 'close', 'closes', 'am', 'pm']],
      [['location', 'address', 'located', 'where', 'directions'], ['located', 'location', 'address', 'street', 'road', 'avenue']],
      [['contact', 'call', 'phone', 'number', 'whatsapp'], ['call', 'phone', 'whatsapp', 'contact']],
    ];
    const asked = topicGroups.filter(([askWords]) => askWords.some((w) => baseTokens.has(foldToken(w))));
    if (asked.length >= 2) {
      const lines: string[] = [];
      for (const [, factWords] of asked) {
        const hit = entries.find((e) => e.question === e.answer
          && factWords.some((w) => new Set(tokens(e.answer)).has(w))
          && !lines.includes(e.answer.trim()));
        if (hit) lines.push(hit.answer.trim());
      }
      if (lines.length >= 2) return lines.slice(0, 3).join(' \u2022 ');
    }
  }

  // A bare "price?" / "what services do you offer?" has no content token
  // to match one line against — list the priced service lines instead
  // of attributing the first price to an unnamed service.
  if (contentTokens.size === 0 && (asksPrice || asksServices)) {
    // Priced lines only: a line with a bare digit ("Haircut takes 30
    // minutes", "Open 10am-9pm") is not a price and must not be
    // listed as one. A currency/price word near a number, or a menu
    // line ending in a bare amount ("Chicken Karahi 1200"), counts.
    const priced = entries
      .filter((e) => e.question === e.answer && priceLike(e.answer)
        && !/^(open|located|business|call|phone|whatsapp)\b/i.test(e.answer.trim()))
      .map((e) => e.answer.trim());
    if (priced.length >= 2) {
      const lang = detectLanguageStyle(question);
      const head = lang === 'roman-urdu'
        ? 'Hamari services aur prices ye hain: '
        : lang === 'urdu-script'
          ? 'ہماری سروسز اور قیمتیں یہ ہیں: '
          : 'Here are our services and prices: ';
      return head + priced.slice(0, 8).join(' \u2022 ');
    }
    if (priced.length === 1 && asksServices) return priced[0];
  }

  let best: KnowledgeEntry | null = null;
  let bestScore = 0;
  let bestContentHits = 0;
  let bestTopicHits = 0;
  for (const entry of entries) {
    const entryTokenSet = new Set(tokens(`${entry.question} ${entry.answer}`));
    const contentHits = [...contentTokens].filter((t) => entryTokenSet.has(t)).length;
    const topicHits = [...qTokens].filter((t) => !contentTokens.has(t) && entryTokenSet.has(t)).length;
    let score = contentHits * 3 + topicHits;
    // Small boost when the visitor asks about price and the entry has a
    // number — only once a content token already ties the entry to the
    // service asked about (or the question named no service at all).
    if (asksPrice && /\d/.test(entry.answer) && (contentHits > 0 || contentTokens.size === 0)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = entry;
      bestContentHits = contentHits;
      bestTopicHits = topicHits;
    }
  }

  // Confident only: with content tokens present, at least one must hit
  // and cover half of them (or two hit) — topic words alone never make
  // an answer. Topic-only questions ("what time do you close?") need a
  // real topic hit. Anything weaker is an honest unknown + lead offer.
  if (best) {
    if (contentTokens.size > 0) {
      if (bestContentHits >= 2 || (bestContentHits >= 1 && bestContentHits / contentTokens.size >= 0.5)) {
        return best.answer;
      }
    } else if (bestTopicHits >= 1 && bestScore >= 2) {
      return best.answer;
    } else if (bestTopicHits >= 1 && baseTokens.size <= 2) {
      return best.answer;
    }
  }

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
  /**
   * Chatbot Builder live preview only: the agent object carries UNSAVED
   * edits, so the answer must come from this local object (its greeting,
   * knowledge, personality, goal), not from the saved DB row the server
   * binds by agent id. Never set on visitor-facing widgets — there the
   * server-bound saved agent is the only trusted brain.
   */
  unsavedPreview?: boolean;
}

/**
 * Which agent id (if any) the server should bind this answer to.
 * Real saved agents bind server-side; demo/local agents have no DB row;
 * a builder preview with unsaved edits must NOT bind, or the seller's
 * edits are silently ignored (and a draft/paused agent's preview AI
 * fails outright, because the server only binds active agents).
 */
export function boundAgentIdFor(agent: Agent | undefined, ctx: AnswerContext = {}): string | undefined {
  if (!agent || ctx.unsavedPreview) return undefined;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(asText(agent.id)) ? agent.id : undefined;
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
  agent = agent ?? ({} as Agent);
  const lines: string[] = [];
  if (asText(agent.systemPrompt).trim()) lines.push(`System prompt: ${asText(agent.systemPrompt).trim()}`);
  // chatbotGoal and botGoal are the same field shown in two places, and
  // the generated system prompt already carries the goals — send each
  // distinct goal once, never twice.
  const promptText = asText(agent.systemPrompt).toLowerCase();
  const seen = new Set<string>();
  const goals = [agent.voiceGoal, agent.chatbotGoal, agent.botGoal]
    .map((g) => asText(g).trim())
    .filter((g) => {
      if (!g) return false;
      const k = g.toLowerCase();
      if (seen.has(k) || promptText.includes(k)) return false;
      seen.add(k);
      return true;
    });
  if (goals.length) lines.push(`Primary objective: ${goals.join(' / ')}`);
  if (asText(agent.botPersonality).trim()) lines.push(`Chatbot personality: ${asText(agent.botPersonality).trim()}`);
  if (asText(agent.botAdditionalInfo).trim()) lines.push(`Additional business information: ${asText(agent.botAdditionalInfo).trim()}`);
  if (asText(agent.botAnswerStyle).trim()) lines.push(`Answer style: ${asText(agent.botAnswerStyle).trim()}.`);
  // A custom Bot Builder personality replaces the default — do not send
  // both, they contradict each other.
  if (!asText(agent.botPersonality).trim()) {
    lines.push(agent.personalityDefault
      ? 'Personality: polite default personality.'
      : 'Personality: follow the system prompt only, no added default personality.');
  }
  if (asText(agent.language).trim()) lines.push(`Language: ${asText(agent.language).trim()}.`);
  if (asText(agent.timezone).trim()) lines.push(`Timezone: ${asText(agent.timezone).trim()}.`);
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
// Phrases where the AI answer asks the VISITOR for their details or
// promises a callback — collection must follow or the lead is lost.
// Deliberately anchored on "your/apna" + an ask verb (share / provide /
// leave / give / dein) or a we/team-will-call-you promise, so an
// informational answer that merely mentions the business's own phone
// number ("Our contact number is …", "call us on …", "hamara number ye
// hai") never false-fires into collection.
const LEAD_ASK_PATTERNS: RegExp[] = [
  /\bleave (your|a|us your) (name|number|phone|details|contact)/,
  /\b(share|provide|give|send|drop|enter) ((us|me) )?(your|a) (name|phone|number|contact|details|email)/,
  /\bkindly (share|provide|give|leave)\b[^.?!]*\b(name|phone|number|contact|details)\b/,
  /\bmay i (have|take|get) your (name|number|phone|details|contact)/,
  /\b(can|could) i (have|take|get) your (name|number|phone|details|contact)/,
  /\bwhat(?:'s| is) your name and (phone|number|contact)/,
  // Ask-shaped only (2026-12-23ar): a statement like "Your name and
  // number will appear on the invoice" restarted collection.
  /\byour name and (phone|number|contact)\b[^.?!]*(\?|please)/,
  /\b(we|our team|the team) (will|'ll|shall) call (you|back)\b/,
  /\bcall you back\b/,
  /don't have that information|do not have that information/,
  // Roman Urdu asks / callback promises
  /\b(apna|apni) (naam|number|phone|details|maloomat)\b[^.?!]*\b(dein|bata dein|share karein|bhej dein|likh dein)\b/,
  /\b(naam|number) bata dein\b/,
  /\bnaam aur (phone|number)\b/,
  /\b(number|details|maloomat) (dein|bata dein|share karein)\b[^.?!]*\b(call|rabta)\b/,
  /\b(hum|hamari team|team) (aap ko |aapko )?(call|rabta) (karenge|karegi|karega|kar dein ge)\b/,
  /maloomat mere paas (abhi )?nahi/,
];

export function needsLeadForAiAnswer(intent: BrainIntent, aiText: string, leadCapture: boolean): boolean {
  if (!leadCapture) return false;
  if (intent === 'change' || intent === 'escalation') return true;
  const t = asText(aiText).toLowerCase();
  // Already-collected details being read back are not a new ask:
  // "We will call you back on the number you provided" must not
  // restart collection.
  if (/\b(number|details) you (provided|gave|shared)\b/.test(t)
    || /\balready have your (name|number|details)\b/.test(t)) return false;
  // Details directed elsewhere (reception desk, WhatsApp, walk-in)
  // are not an ask to collect them in this chat.
  if (/\b(at the reception|reception desk|on whatsapp|via whatsapp|when you visit|in person)\b/.test(t)
    && !/\b(call you back|we will call|team will call)\b/.test(t)) return false;
  return LEAD_ASK_PATTERNS.some((re) => re.test(t));
}

export async function answerQuestionDetailed(
  question: string,
  knowledge: string,
  businessName: string,
  ctx: AnswerContext = {},
): Promise<AnswerResult> {
  question = asText(question);
  knowledge = asText(knowledge);
  businessName = asText(businessName) || 'the business';
  ctx = ctx ?? {};
  const intent = classifyIntent(question);
  const agent = ctx.agent;
  const leadCapture = ctx.leadCapture ?? leadCaptureEnabled(agent);
  if (isEmergencyPhrase(question)) {
    return {
      text: emergencyReply(businessName, agent?.transferPhone, leadCapture, detectLanguageStyle(question)),
      source: 'keyword',
      intent,
      needsLead: leadCapture,
    };
  }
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
      const temperature = agent ? 0.1 + (((typeof agent.responsiveness === 'number' && Number.isFinite(agent.responsiveness)) ? agent.responsiveness : 50) / 100) * 0.6 : undefined;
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
      // Price grounding (gap-hunt 2026-12-21y): forged history turns
      // quoting a fake price are redacted before the model sees them,
      // and the reply is verified against the facts before a visitor
      // sees it. Facts = knowledge + builder additional info.
      const guardFacts = [knowledge, asText(agent?.botAdditionalInfo)].join('\n');
      const safeHistory = (Array.isArray(ctx.history) ? ctx.history : [])
        .filter((t) => t && typeof t.text === 'string')
        .map((t) => (t.role === 'agent'
          ? { ...t, text: redactUngroundedPrices(t.text, guardFacts) }
          : t));
      const ai = await askGeminiDetailed(question, knowledge, businessName, {
        model: resolveGeminiModel(agent?.botLlmModel || agent?.llmModel),
        brainPrompt,
        history: safeHistory,
        temperature,
        forceAnon: ctx.forceAnon,
        agentId: boundAgentIdFor(agent, ctx),
        channel: ctx.channel ?? 'chat',
      });
      if (ai && !looksLikePromptLeak(ai.text)) {
        const guarded = guardUngroundedPriceReply(ai.text, guardFacts, {
          businessName, lang: detectLanguageStyle(question),
          leadCapture, transferPhone: agent?.transferPhone,
        });
        if (guarded.guarded) console.info('[Gemini] reply claimed a price not in the business facts — honest fallback shown');
        // Availability question: collection follows even when the AI
        // reply honestly deferred to the team without asking for
        // details itself (gap-hunt 2026-12-23s).
        return { text: guarded.text, source: 'ai-platform', model: ai.model, intent, needsLead: leadCapture && (guarded.guarded || isAvailabilityQuestion(question) || needsLeadForAiAnswer(intent, guarded.text, leadCapture)) };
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
    // Keyword fallback gets the same conversation the LLM path got,
    // so a contextless follow-up ("Is it free?") can resolve its
    // subject from the service just discussed (2026-12-23ac).
    history: ctx.history,
  });
  const unknown = unknownReply(businessName, { transferPhone: agent?.transferPhone, leadCapture, lang: detectLanguageStyle(question) });
  return { text, source: 'keyword', intent, needsLead: leadCapture && (text === unknown || intent === 'change' || isAvailabilityQuestion(question)) };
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

const FIELD_PROMPTS_RU: Record<string, string> = {
  name: 'Apna naam bata dein.',
  email: 'Apna email address bata dein.',
  address: 'Apna address bata dein.',
  company: 'Apni company / business ka naam bata dein.',
  order: 'Apna order bata dein — kya order karna hai?',
  appointment: 'Appointment ke liye din aur time bata dein. Misal: kal shaam 4 baje.',
  reservation: 'Reservation ke liye din aur time bata dein. Misal: Friday shaam 8 baje.',
  phone: 'Apna phone number bata dein taake team confirm kar sake.',
  partySize: 'Kitne guests honge?',
  service: 'Kaunsi service chahiye?',
  notes: 'Koi khaas note ya request bata dein.',
};

const FIELD_PROMPTS_UR: Record<string, string> = {
  name: 'اپنا نام بتا دیں۔',
  email: 'اپنا ای میل ایڈریس بتا دیں۔',
  address: 'اپنا پتہ بتا دیں۔',
  company: 'اپنی کمپنی / کاروبار کا نام بتا دیں۔',
  order: 'اپنا آرڈر بتا دیں — کیا آرڈر کرنا ہے؟',
  appointment: 'اپائنٹمنٹ کے لیے دن اور وقت بتا دیں۔ مثال: کل شام 4 بجے۔',
  reservation: 'ریزرویشن کے لیے دن اور وقت بتا دیں۔ مثال: جمعہ شام 8 بجے۔',
  phone: 'اپنا فون نمبر بتا دیں تاکہ ٹیم تصدیق کر سکے۔',
  partySize: 'کتنے مہمان ہوں گے؟',
  service: 'کون سی سروس چاہیے؟',
  notes: 'کوئی خاص نوٹ یا درخواست بتا دیں۔',
};

/**
 * Collection prompt mirrored to the visitor's language. English is
 * the default and unchanged; callers that know the conversation
 * language pass it (detectLanguageStyle).
 */
export function fieldPrompt(field: DataField, lang: LanguageStyle = 'english'): string {
  const key = asText(field?.key);
  const label = asText(field?.label) || 'details';
  if (lang === 'roman-urdu') return FIELD_PROMPTS_RU[key] ?? `${label} bata dein.`;
  if (lang === 'urdu-script') return FIELD_PROMPTS_UR[key] ?? `${label} بتا دیں۔`;
  return FIELD_PROMPTS[key] ?? `Please share: ${label}.`;
}

export function fieldPlaceholder(field: DataField, lang: LanguageStyle = 'english'): string {
  field = { key: asText(field?.key), label: asText(field?.label) || 'details', enabled: true };
  if (lang === 'urdu-script') {
    switch (field.key) {
      case 'name': return 'اپنا نام لکھیں…';
      case 'phone': return 'اپنا فون نمبر لکھیں…';
      case 'email': return 'اپنا ای میل لکھیں…';
      case 'appointment': return 'مثال: کل شام 4 بجے…';
      case 'reservation': return 'مثال: جمعہ شام 8 بجے…';
      case 'partySize': return 'مثال: 4 مہمان…';
      default: return `${field.label} لکھیں…`;
    }
  }
  if (lang === 'roman-urdu') {
    switch (field.key) {
      case 'name': return 'Apna naam likhein…';
      case 'phone': return 'Apna phone number likhein…';
      case 'email': return 'Apna email likhein…';
      case 'appointment': return 'Misal: kal shaam 4 baje…';
      case 'reservation': return 'Misal: Friday shaam 8 baje…';
      case 'partySize': return 'Misal: 4 guests…';
      default: return `${field.label} likhein…`;
    }
  }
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

// Control / placeholder words that are never a field value. A visitor
// typing "cancel" or "ok" at the name step is steering the chat, not
// giving a name — saving it creates a junk lead the team cannot use.
const CONTROL_VALUES = new Set([
  'cancel', 'ok', 'okay', 'yes', 'no', 'stop', 'test', 'testing', 'none',
  'na', 'n/a', 'unknown', 'visitor', 'guest', 'name', 'xyz', 'abc',
  'asdf', 'hello', 'hi', 'thanks', 'thank you', 'please', 'wait',
  'actually', 'sorry', 'never mind', 'rehne do', 'choro', 'band karo',
  'skip', 'later', 'whatever', 'same', 'done',
]);

function isControlValue(v: string): boolean {
  const norm = v.toLowerCase().replace(/[.!?]+$/, '').trim();
  if (CONTROL_VALUES.has(norm)) return true;
  const words = norm.split(/\s+/).filter(Boolean);
  return words.length > 0 && words.every((w) => CONTROL_VALUES.has(w));
}

/**
 * Deliverable-shaped email (gap-hunt 2026-12-22ac): the old
 * `x@y.z` check saved "ali@x..com", ".ali@example.com",
 * "ali@example.c" and "ali@exam_ple.com" as confirmation addresses
 * that bounce. Same shape rule the brain's prefill already uses,
 * plus a plain local-part character set. Not a mailbox check.
 */
function isDeliverableEmail(v: string): boolean {
  if (v.length > 254) return false;
  const parts = v.split('@');
  if (parts.length !== 2) return false;
  const [local, domain] = parts;
  if (!local || local.length > 64 || !domain) return false;
  if (!/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/i.test(local)) return false;
  if (local.startsWith('.') || local.endsWith('.') || local.includes('..')) return false;
  const labels = domain.split('.');
  return labels.length >= 2
    && labels.every((l) => /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/i.test(l))
    && /^[a-z]{2,}$/i.test(labels[labels.length - 1]);
}

// Returns an error message when the answer does not look valid, else null.
// The re-ask mirrors the visitor's language: opts.lang when the caller
// knows the conversation language, else detected from the answer
// itself ("kal 4 baje" re-asks in Roman Urdu). English stays default.
export function validateField(
  field: DataField,
  value: string,
  opts: { timezone?: string; now?: Date; lang?: LanguageStyle } = {},
): string | null {
  field = { key: asText(field?.key), label: asText(field?.label) || 'details', enabled: true };
  opts = opts ?? {};
  const v = asText(value).trim();
  const lang = opts.lang ?? detectLanguageStyle(v);
  const say = (en: string, ru: string, ur: string) =>
    lang === 'roman-urdu' ? ru : lang === 'urdu-script' ? ur : en;
  if (!v) return say(
    'This information is required. Please enter it again.',
    'Ye maloomat zaroori hai. Dobara likh dein.',
    'یہ معلومات ضروری ہے۔ دوبارہ لکھ دیں۔',
  );
  // Pure punctuation ("?", "---") is never a real answer for any field.
  if (!/[\p{L}\d]/u.test(v)) {
    return field.key === 'service' || field.key === 'order'
      ? say(
        `Please share your ${field.label.toLowerCase()} so the team knows what to prepare.`,
        `Apni ${field.label.toLowerCase()} bata dein taake team ko pata ho kya tayyar karna hai.`,
        `اپنی ${field.label} بتا دیں تاکہ ٹیم کو پتا ہو کیا تیار کرنا ہے۔`,
      )
      : say(
        'This information is required. Please enter it again.',
        'Ye maloomat zaroori hai. Dobara likh dein.',
        'یہ معلومات ضروری ہے۔ دوبارہ لکھ دیں۔',
      );
  }
  if (field.key === 'phone') {
    // Phone characters only — "call me 1234567" is a sentence, not a
    // number the team can dial (extraction handles natural phrasing
    // with an explicit number marker before this point).
    const digits = v.replace(/\D/g, '');
    const phoneShaped = /^\+?\(?\d[\d\s().-]*\d$/.test(v)
      && (v.match(/\(/g) || []).length === (v.match(/\)/g) || []).length
      && !/--|\.\./.test(v)
      // A date typed at the phone step is not a phone number.
      && !/^\d{4}[-/]\d{1,2}[-/]\d{1,2}$/.test(v)
      && !/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(v);
    // Length by the form typed (gap-hunt 2026-12-22ac): a short
    // "0300 123456" (PK mobile missing a digit) or "+92 300 123456"
    // used to save as a lead the team cannot dial. Known forms are
    // checked exactly; a bare local number (7+ digits, no trunk/country
    // marker) keeps the old loose rule so existing formats still pass.
    const intl = v.startsWith('+') ? digits : digits.startsWith('00') ? digits.slice(2) : null;
    let lengthOk: boolean;
    if (intl !== null) {
      // A trunk 0 typed after the country code ("+92 0300 …") is the
      // same number — drop it before the length check.
      const d = intl.replace(/^(92|44|91|971|1)0(?=\d)/, '$1');
      if (d.startsWith('923')) lengthOk = d.length === 12; // PK mobile
      else if (d.startsWith('92')) lengthOk = d.length >= 11 && d.length <= 12; // PK landline
      else if (d.startsWith('44') || d.startsWith('91') || d.startsWith('971')) lengthOk = d.length === 12;
      else if (d.startsWith('1')) lengthOk = d.length === 11;
      else lengthOk = d.length >= 8 && d.length <= 15;
    } else if (digits.startsWith('03') || digits.startsWith('07')) {
      lengthOk = digits.length === 11; // PK 03… / UK 07… mobile national form
    } else if (digits.startsWith('0')) {
      lengthOk = digits.length >= 10 && digits.length <= 11; // national with trunk
    } else if (/^92[3]/.test(digits)) {
      lengthOk = digits.length === 12; // PK mobile, country code, no +
    } else {
      lengthOk = digits.length >= 7 && digits.length <= 15;
    }
    if (!phoneShaped || !lengthOk || /^(\d)\1+$/.test(digits)) {
      return say(
        'That number does not look right. Please enter your mobile number again, for example +44 20 7946 0958.',
        'Ye number theek nahi lag raha. Apna mobile number dobara likh dein, misal 0300 1234567.',
        'یہ نمبر درست نہیں لگ رہا۔ اپنا موبائل نمبر دوبارہ لکھ دیں، مثال 0300 1234567۔',
      );
    }
  }
  if (field.key === 'email' && !isDeliverableEmail(v)) {
    return say(
      'That email does not look right. Please enter it again, for example name@example.com.',
      'Ye email theek nahi lag raha. Dobara likh dein, misal name@example.com.',
      'یہ ای میل درست نہیں لگ رہا۔ دوبارہ لکھ دیں، مثال name@example.com۔',
    );
  }
  if (field.key === 'partySize') {
    // One whole number, optionally with a guest word. "4.5" and
    // "2 adults 3 kids" are re-asked, never guessed or summed.
    const m = v.match(/^(\d{1,3})\s*(guests?|people|persons?|log|banday|bande)?$/i);
    const n = m ? Number(m[1]) : NaN;
    if (!m || n < 1 || n > 100) {
      return say(
        'Please enter the number of guests as a number, for example 4.',
        'Guests ki tadaad number mein likh dein, misal 4.',
        'مہمانوں کی تعداد نمبر میں لکھ دیں، مثال 4۔',
      );
    }
  }
  if (field.key === 'name') {
    const letters = (v.match(/\p{L}/gu) || []).length;
    if (
      v.length < 2 || letters < 2 || /\d/.test(v) || /[?@/\\]/.test(v)
      || v.split(/\s+/).length > 6 || isControlValue(v)
    ) {
      return say(
        'Please share your name so the team knows who to ask for.',
        'Apna naam bata dein taake team ko pata ho kis se poochna hai.',
        'اپنا نام بتا دیں تاکہ ٹیم کو پتا ہو کس سے پوچھنا ہے۔',
      );
    }
  }
  if ((field.key === 'service' || field.key === 'order') && isControlValue(v)) {
    return say(
      `Please share your ${field.label.toLowerCase()} so the team knows what to prepare.`,
      `Apni ${field.label.toLowerCase()} bata dein taake team ko pata ho kya tayyar karna hai.`,
      `اپنی ${field.label} بتا دیں تاکہ ٹیم کو پتا ہو کیا تیار کرنا ہے۔`,
    );
  }
  if (field.key === 'appointment' || field.key === 'reservation') {
    // A parsed appointment in the past is never a booking: reject it
    // here so the visitor picks a future day/time instead of the team
    // receiving a booking for yesterday.
    const parsed = parseAppointmentDateTime(v, { timezone: opts.timezone, now: opts.now });
    const now = opts.now ?? new Date();
    if (!parsed) {
      // "kal 4 baje" (no subah/shaam) is am-or-pm ambiguous: never
      // silently assume, never flatly reject — clarify subah ya
      // shaam with a full example they can copy back.
      const bareBaje = v.match(/\b(\d{1,2}(?::\d{2})?|ek|aik|do|teen|chaar|char|paanch|panch|chhe|chhay|chay|saat|aath|nau|das|gyarah|gyara|baarah|bara)\s*baje\b/i);
      if (bareBaje && !/\b(subah|dopahar|shaam|sham|raat)\b/i.test(v)) {
        return say(
          `${bareBaje[1]} baje — subah ya shaam? Please write the full day and time, for example "kal shaam ${bareBaje[1]} baje".`,
          `${bareBaje[1]} baje — subah ya shaam? Poora din aur time likh dein, misal "kal shaam ${bareBaje[1]} baje".`,
          `${bareBaje[1]} بجے — صبح یا شام؟ پورا دن اور وقت لکھ دیں، مثال "کل شام ${bareBaje[1]} بجے"۔`,
        );
      }
      // A bare day-part reply ("shaam") still needs the day + hour.
      if (/^(subah|dopahar|shaam|sham|raat|صبح|دوپہر|شام|رات)[.!]?$/i.test(v)) {
        return /[\u0600-\u06FF]/.test(v)
          ? 'پورا دن اور وقت لکھ دیں، مثال "کل شام 4 بجے"۔'
          : 'Poora din aur time likh dein, misal "kal shaam 4 baje".';
      }
      // Bare spelled English time ("tomorrow at four", "four
      // thirty") is am-or-pm ambiguous too — clarify, never guess.
      if (/\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(\s+(five|ten|fifteen|twenty|thirty|forty|fifty))?\b/i.test(v)
        && !/\b(am|pm|noon|midnight)\b/i.test(v)
        && /\b(at|tomorrow|today|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(v)) {
        return say(
          'Is that am or pm? Please share an exact day and time, for example tomorrow at 4 pm.',
          'Subah ya shaam? Din aur time saaf likh dein, misal kal shaam 4 baje.',
          'صبح یا شام؟ دن اور وقت صاف لکھ دیں، مثال کل شام 4 بجے۔',
        );
      }
      // Bare English hour ("tomorrow 4") is am-or-pm ambiguous too.
      if (/\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b[^.]*\b\d{1,2}(:\d{2})?\s*$/i.test(v)
        && !/\b(am|pm)\b/i.test(v)) {
        return say(
          'Is that am or pm? Please share an exact day and time, for example tomorrow at 4 pm.',
          'Subah ya shaam? Din aur time saaf likh dein, misal kal shaam 4 baje.',
          'صبح یا شام؟ دن اور وقت صاف لکھ دیں، مثال کل شام 4 بجے۔',
        );
      }
      // Vague times ("whenever", "tomorrow evening", "next week") are
      // not bookings the team can act on — ask for an exact day and
      // clock time instead of saving a note and implying it is booked.
      return say(
        'Please share an exact day and time, for example tomorrow at 4 pm or Friday at 8 pm.',
        'Din aur time saaf bata dein, misal kal shaam 4 baje ya Friday shaam 8 baje.',
        'دن اور وقت صاف بتا دیں، مثال کل شام 4 بجے یا جمعہ شام 8 بجے۔',
      );
    }
    if (new Date(parsed.appointmentAt).getTime() <= now.getTime()) {
      return say(
        'That day and time has already passed. Please share a future day and time, for example tomorrow at 4 pm.',
        'Ye din aur time guzar chuka hai. Aane wala din aur time bata dein, misal kal shaam 4 baje.',
        'یہ دن اور وقت گزر چکا ہے۔ آنے والا دن اور وقت بتا دیں، مثال کل شام 4 بجے۔',
      );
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
  opts: { timezone?: string; now?: Date; lang?: LanguageStyle } = {},
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const f of Array.isArray(fields) ? fields : []) {
    if (!f || typeof f.key !== 'string') continue;
    const v = given?.[f.key];
    if (typeof v === 'string' && v && !validateField(f, v, opts)) out[f.key] = v;
  }
  return out;
}

export interface CollectionTurn {
  kind: 'abandon' | 'question' | 'merged' | 'single' | 'invalid' | 'pause';
  /** Collected data after this turn (unchanged on abandon/invalid/pause). */
  data: Record<string, string>;
  /** Field keys whose values were applied from this message. */
  applied: string[];
  /** Index of the next field still missing, or -1 when complete. */
  nextIndex: number;
  error?: string;
}

/**
 * One visitor message during booking/lead collection, shared by the
 * chat widget and the test call so both behave identically:
 * - abandon phrases exit without saving anything as a field value;
 * - corrections ("actually my name is Ali", "sorry, number is 0300…")
 *   and multi-field answers ("Ali, 03001234567, tomorrow 4 pm") merge
 *   every valid detail given and resume at the next missing field —
 *   the combined text is never stored polluted as one field;
 * - a real side question is answered by the caller first (kind
 *   'question'), with any correction in it already merged;
 * - a pause ("wait") stores nothing and resumes the same field;
 * - otherwise the message is the current field's plain answer.
 */
export function applyCollectionAnswer(
  fields: DataField[],
  collected: Record<string, string>,
  currentIndex: number,
  text: string,
  opts: { timezone?: string; now?: Date; lang?: LanguageStyle } = {},
): CollectionTurn {
  fields = (Array.isArray(fields) ? fields : [])
    .filter((f) => f && typeof f.key === 'string');
  collected = collected && typeof collected === 'object' ? collected : {};
  text = asText(text);
  // Re-asks mirror the visitor: caller-supplied conversation
  // language, else detected from this message.
  opts = { ...(opts ?? {}), lang: opts?.lang ?? detectLanguageStyle(text) };
  const current = fields[currentIndex];
  const firstMissing = (data: Record<string, string>) => fields.findIndex((f) => !data[f.key]);
  if (isAbandonPhrase(text)) {
    return { kind: 'abandon', data: collected, applied: [], nextIndex: currentIndex };
  }

  const extracted = validPrefilled(fields, extractGivenDetails(text), opts);
  const segments = text.split(/[,;]/).map((s) => s.trim()).filter(Boolean);
  if (segments.length > 1 && current) {
    const first = segments[0];
    // At the name step, a bare first segment is the name they were
    // asked for ("Ali, 03001234567, tomorrow 4 pm").
    if (current.key === 'name' && !extracted.name
      && first.split(/\s+/).length <= 3 && !validateField(current, first, opts)) {
      extracted.name = first;
    }
    // Free-text field + other details in one message: the first
    // segment is that field's value ("haircut, tomorrow at 4 pm"),
    // unless it is a steering word ("sorry, number is 0300…").
    if (['service', 'order', 'address', 'company', 'notes'].includes(current.key)
      && !extracted[current.key] && Object.keys(extracted).length > 0
      && !isControlValue(first) && !validateField(current, first, opts)
      && !/[@\d]{7,}/.test(first)) {
      extracted[current.key] = first;
    }
  }
  // A phone buried in a sentence is only rescued with an explicit
  // number marker or correction — "call me 1234567" at the phone step
  // is re-asked, "sorry, number is 0300…" is applied.
  if (current?.key === 'phone' && extracted.phone && validateField(current, text, opts)
    && segments.length === 1
    && !/(number|phone|mobile|whatsapp|mera number|call me on|reach me|actually|sorry)/i.test(text)) {
    delete extracted.phone;
  }

  const applied = Object.keys(extracted);
  const data = applied.length ? { ...collected, ...extracted } : collected;

  if (isSideQuestion(text)) {
    return { kind: 'question', data, applied, nextIndex: firstMissing(data) };
  }
  if (applied.length) {
    return { kind: 'merged', data, applied, nextIndex: firstMissing(data) };
  }
  if (isInterruption(text)) {
    return { kind: 'pause', data: collected, applied: [], nextIndex: currentIndex };
  }
  if (!current) return { kind: 'invalid', data: collected, applied: [], nextIndex: -1, error: opts.lang === 'roman-urdu' ? 'Ye maloomat zaroori hai. Dobara likh dein.' : opts.lang === 'urdu-script' ? 'یہ معلومات ضروری ہے۔ دوبارہ لکھ دیں۔' : 'This information is required. Please enter it again.' };
  const error = validateField(current, text, opts);
  if (error) return { kind: 'invalid', data: collected, applied: [], nextIndex: currentIndex, error };
  const single = { ...collected, [current.key]: text.trim() };
  return { kind: 'single', data: single, applied: [current.key], nextIndex: firstMissing(single) };
}

// Enabled fields in a sensible asking order (name first, phone near the end).
export function enabledFields(agent: Agent): DataField[] {
  const order = ['name', 'service', 'order', 'appointment', 'reservation', 'partySize', 'company', 'address', 'email', 'notes', 'phone'];
  const enabled = (Array.isArray(agent?.dataFields) ? agent.dataFields : [])
    .filter((f) => f && typeof f.key === 'string' && f.key && f.enabled)
    .map((f) => ({ ...f, label: asText(f.label) || f.key }))
    // Duplicate keys (corrupt/duplicated builder rows) asked the
    // same detail twice — first definition wins.
    .filter((f, i, all) => all.findIndex((g) => g.key === f.key) === i);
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
  switch (asText(field?.key)) {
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
  switch (asText(field?.key)) {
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
