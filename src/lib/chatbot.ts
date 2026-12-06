// Simple, honest Phase 1 chatbot brain: keyword matching over the agent's
// knowledge lines. Phase 2 replaces this with the seller's own LLM API key.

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
