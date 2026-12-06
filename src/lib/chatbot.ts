// Simple, honest chatbot brain: keyword matching over the agent's knowledge
// lines plus enabled knowledge sources. Phase 2 replaces this with the
// seller's own LLM API key.

import type { Agent, DataField, KnowledgeSource } from './types';

const STOP = new Set([
  'the', 'a', 'an', 'is', 'are', 'what', 'how', 'much', 'do', 'you', 'your',
  'i', 'me', 'my', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'can', 'please',
  'kya', 'hai', 'hain', 'ka', 'ki', 'ke', 'mein', 'mujhe', 'aap', 'aapka',
  'aapki', 'chahiye', 'batao', 'bataein',
]);

const BOOKING_WORDS = [
  'book', 'booking', 'appointment', 'reserve', 'reservation', 'order',
  'slot', 'time', 'schedule', 'book karna', 'appointment chahiye',
];

const PRICE_WORDS = ['price', 'cost', 'charges', 'rate', 'fee', 'kitna', 'kitne', 'paisa', 'rupees', 'rs'];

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

// Base knowledge + enabled text/file sources (URL sources join in Phase 2).
export function buildKnowledge(agent: Agent, sources: KnowledgeSource[]): string {
  const extra = sources
    .filter((s) => s.agentId === agent.id && s.enabled && s.kind !== 'url' && s.content.trim())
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

  // Booking intent first — it is the money action for these businesses.
  if (BOOKING_WORDS.some((w) => q.includes(w))) {
    return `Zaroor! ${businessName} par booking ke liye apna naam, phone number aur pasandeeda time bata dein — main abhi note kar leta hoon. (Demo: asal booking Phase 2 mein calendar se connect hogi.)`;
  }

  const qTokens = new Set(tokens(question));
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

  if (best && bestScore >= 1) return best.answer;

  return `Is sawal ka jawab mere paas abhi nahi hai. Aap ${businessName} ko call kar sakte hain, ya booking ke liye apna naam aur number chhod dein — team jald rabta karegi.`;
}

// ---- Data-collection schema helpers (Phase 1.1) ----

const FIELD_PROMPTS: Record<string, string> = {
  name: 'Pehle apna naam bata dein.',
  email: 'Apna email address bata dein.',
  address: 'Apna address bata dein.',
  company: 'Apni company / business ka naam bata dein.',
  order: 'Apna order bata dein — kya mangwana hai?',
  appointment: 'Appointment ke liye pasandeeda date aur time bata dein. Masalan: kal 4 baje.',
  reservation: 'Reservation ke liye date aur time bata dein. Masalan: Friday 8 baje.',
  phone: 'Apna phone number bata dein taake team confirm kar sake.',
  partySize: 'Kitne log honge? (party size)',
  service: 'Kaunsi service chahiye?',
  notes: 'Koi khaas note ya special request hai to bata dein.',
};

export function fieldPrompt(field: DataField): string {
  return FIELD_PROMPTS[field.key] ?? `${field.label} bata dein.`;
}

export function fieldPlaceholder(field: DataField): string {
  switch (field.key) {
    case 'name': return 'Apna naam likhein…';
    case 'phone': return 'Apna phone number likhein…';
    case 'email': return 'Apna email likhein…';
    case 'appointment': return 'Masalan: kal 4 baje…';
    case 'reservation': return 'Masalan: Friday 8 baje…';
    case 'partySize': return 'Masalan: 4 log…';
    default: return `${field.label} likhein…`;
  }
}

// Returns an error message when the answer does not look valid, else null.
export function validateField(field: DataField, value: string): string | null {
  const v = value.trim();
  if (!v) return 'Ye maloomat lazmi hai, dobara likhein.';
  if (field.key === 'phone' && v.replace(/\D/g, '').length < 7) {
    return 'Ye number theek nahi lag raha. Apna mobile number dobara likhein, masalan 0300-1234567.';
  }
  if (field.key === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) {
    return 'Ye email theek nahi lag raha. Dobara likhein, masalan name@example.com.';
  }
  if (field.key === 'partySize' && !/\d/.test(v)) {
    return 'Mehmanon ki tadaad number mein bata dein, masalan 4.';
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
    case 'name': return 'Mera naam Ahmed hai.';
    case 'phone': return 'Mera number 0300-1234567 hai.';
    case 'email': return 'ahmed@example.com';
    case 'address': return 'House 12, Gulshan Block 5, Karachi.';
    case 'company': return 'Ahmed Traders.';
    case 'order': return 'Ek chicken karahi aur 4 naan.';
    case 'appointment': return 'Kal 4 baje theek rahega.';
    case 'reservation': return 'Friday raat 8 baje.';
    case 'partySize': return '4 log honge.';
    case 'service': return 'Haircut aur facial chahiye.';
    case 'notes': return 'Window wali table pasand hai.';
    default: return 'Theek hai, note kar dein.';
  }
}

export function demoCallerValue(field: DataField): string {
  switch (field.key) {
    case 'name': return 'Ahmed (Test Call)';
    case 'phone': return '0300-1234567';
    case 'email': return 'ahmed@example.com';
    case 'address': return 'House 12, Gulshan Block 5, Karachi';
    case 'company': return 'Ahmed Traders';
    case 'order': return '1x Chicken Karahi, 4x Naan';
    case 'appointment': return 'Kal 4 baje';
    case 'reservation': return 'Friday 8 baje';
    case 'partySize': return '4';
    case 'service': return 'Haircut + Facial';
    case 'notes': return 'Window wali table';
    default: return 'Test call se note';
  }
}
