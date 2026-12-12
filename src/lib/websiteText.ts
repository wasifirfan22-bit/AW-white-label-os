// Website text extraction (Batch 6, URL → 30s demo). Pure functions, no
// imports — safe to unit-test in node. Nothing here invents business facts:
// every line comes from the business's own website text.
const MAX_TEXT = 12000;

const JUNK = [
  'cookie', 'cookies', 'subscribe', 'newsletter', 'copyright', 'all rights reserved',
  'click here', 'read more', 'menu', 'search', 'sign in', 'log in', 'sign up',
  'privacy policy', 'terms of service', 'terms & conditions', 'home', 'contact us',
];

function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#\d+;/g, ' ');
}

/** Visible text of a page: scripts, styles, nav and tags stripped. */
export function extractVisibleText(html: string): string {
  let s = html || '';
  s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ');
  s = s.replace(/<style[\s\S]*?<\/style>/gi, ' ');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(nav|header|footer|form|noscript)[\s\S]*?<\/(nav|header|footer|form|noscript)>/gi, ' ');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  s = s.replace(/[ \t\r]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
  return s.slice(0, MAX_TEXT);
}

function isJunkSentence(s: string): boolean {
  const t = s.toLowerCase();
  if (s.length < 20 || s.length > 240) return true;
  if (JUNK.some((j) => t === j || t.startsWith(`${j} `) || t.endsWith(` ${j}`))) return true;
  // Mostly numbers / symbols is not a business fact.
  const letters = (s.match(/[a-zA-Z]/g) || []).length;
  if (letters < s.length * 0.5) return true;
  return false;
}

/**
 * Knowledge lines from the site's own text: the business name first, then
 * the most informative sentences, de-duplicated. Used as the agent's
 * knowledge when Gemini is unavailable — the lines are the site's own
 * words, never invented facts.
 */
export function pickKnowledgeLines(text: string, businessName: string, maxLines = 12): string[] {
  const lines: string[] = [`Business: ${businessName}`];
  const seen = new Set<string>();
  // Protect abbreviations whose period is not a sentence end ("$800"
  // must stay one sentence, not split into "Rs." + "800 ...").
  const protectedText = (text || '')
    .replace(/\bRs\./g, 'Rs\u0001')
    .replace(/\be\.g\./gi, 'e\u0001g\u0001')
    .replace(/\bi\.e\./gi, 'i\u0001e\u0001');
  const sentences = protectedText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\u0001/g, '.').replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 0);
  // Train the brain on what callers actually ask: prices first, then
  // timings, then services, then everything else — not just page order.
  const rank = (t: string) =>
    /\$\s?\d|price|fee|charge/i.test(t) ? 0
    : /\b(mon|tue|wed|thu|fri|sat|sun|daily|am|pm|open|close|hours)\b/i.test(t) ? 1
    : /service|treatment|menu|offer|package|class|session/i.test(t) ? 2
    : 3;
  const ordered = [...sentences].sort((a, b) => rank(a) - rank(b));
  for (const s of ordered) {
    if (lines.length - 1 >= maxLines) break;
    if (isJunkSentence(s)) continue;
    const key = s.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(s);
  }
  return lines;
}
