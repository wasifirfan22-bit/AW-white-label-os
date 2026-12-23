/**
 * Escape a literal value for PostgREST ilike: % and _ in an email
 * (e.g. "a_b@x.com", "100%@x.com") are LIKE wildcards and would
 * match other sellers' emails. Backslash is the escape character.
 */
export function escapeIlikePattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/** Split TTS text into sentence chunks (long utterances get cut off
 * by some speech engines; chunking keeps Ava audible to the end). */
export function chunkSpeechText(text: string, max = 180): string[] {
  const limit = Number.isFinite(max) && max >= 20 ? Math.floor(max) : 180;
  // Sentence split that does not break "Rs. 500", "9 a.m. to 9 p.m."
  // or decimals into fragments Ava reads as separate sentences:
  // a '.' after a known abbreviation or a single letter, or between
  // digits, is not a sentence end.
  const abbreviations = new Set(['rs', 'mr', 'mrs', 'ms', 'dr', 'st', 'no', 'approx', 'etc', 'vs', 'pk']);
  const parts: string[] = [];
  let current = '';
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    current += ch;
    if (!'.!?؟۔'.includes(ch)) continue;
    const next = text[i + 1] ?? '';
    if (next && !/[\s"')\]]/.test(next)) continue;
    if (ch === '.') {
      const before = current.slice(0, -1);
      const word = (before.match(/([A-Za-z]+)$/)?.[1] ?? '').toLowerCase();
      if (word.length === 1 || abbreviations.has(word)) continue;
      if (/\d$/.test(before) && /^\s*\d/.test(text.slice(i + 1))) continue;
    }
    if (current.trim()) parts.push(current.trim());
    current = '';
  }
  if (current.trim()) parts.push(current.trim());
  if (!parts.length) parts.push(text);
  const chunks: string[] = [];
  for (const part of parts) {
    if (part.length <= limit) { chunks.push(part); continue; }
    let rest = part;
    while (rest.length > limit) {
      const cut = rest.lastIndexOf(' ', limit);
      let at = cut > 40 ? cut : limit;
      // Never split a surrogate pair (emoji) across chunks.
      const code = rest.charCodeAt(at - 1);
      if (code >= 0xd800 && code <= 0xdbff) at -= 1;
      chunks.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) chunks.push(rest);
  }
  return chunks.length ? chunks : [text];
}

/** Ava lead capture must trigger on an actual request, not on any
 *  question that merely mentions a demo/booking/contact ("What is a
 *  demo agent?" is a question to answer, not a name to collect). */
export function isAvaLeadIntent(text: string): boolean {
  const t = ` ${text.toLowerCase().trim()} `;
  // Information questions are answered, not captured: "I want to
  // know your prices", "How do I get started?", "rabta number kya
  // hai" used to arm name capture instead of answering.
  if (/\b(want|like) to (know|ask|understand|check)\b/.test(t)) return false;
  if (/^\s*(how|what|why|when|where|kya|kaise|kab)\b/.test(t)
    && !/\b(demo|appointment|table|trial|seller)\b/.test(t)) return false;
  if (/\b(rabta|contact) (number|no|details)\b/.test(t) && !/\b(karna|karein|karen|karo|chahiye|me)\b/.test(t)) return false;
  // Urdu-script requests (Ava has an Urdu mode; Roman-only matching
  // missed them entirely).
  if (/(ڈیمو چاہیے|بکنگ کرنی|بکنگ کرنا|رابطہ کریں|رابطہ کرنا|سیلر بننا|شروع کرنا چاہتا|شروع کرنا چاہتی|اپائنٹمنٹ چاہیے)/.test(text)) return true;
  return /\b(i want|i'd like|i would like|please book|book (a|an|me|my|appointment|table|demo|trial)|reserve (a|my|table)|sign ?up|register me|become a seller|get started|contact me|call me|arrange (a|my) demo|demo chahiye|(book|booking|demo) (karni|karna|kardo|kar do|chahiye)|rabta (karna|karein|karen|karo|chahiye)|seller banna|shuru karna)\b/.test(t);
}

/** True when a mic transcript is the agent's own TTS echoing back. */
export function isSelfEcho(transcript: string, lastAgentText: string): boolean {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF ]/g, ' ').replace(/\s+/g, ' ').trim();
  const t = norm(transcript);
  const a = norm(lastAgentText);
  if (!t || !a || t.length < 12) return false;
  if (a.includes(t) || t.includes(a)) return true;
  const aWords = new Set(a.split(' '));
  const tWords = t.split(' ').filter(Boolean);
  if (tWords.length < 4) return false;
  const overlap = tWords.filter((w) => aWords.has(w)).length / tWords.length;
  return overlap >= 0.85;
}
