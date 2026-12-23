// Website text extraction (Batch 6, URL → 30s demo). Pure functions, no
// imports — safe to unit-test in node. Nothing here invents business facts:
// every line comes from the business's own website text.
const MAX_TEXT = 12000;
// Hard caps so a hostile/huge page stays cheap to scan: HTML beyond
// this is never regex-processed, and plain text beyond this is never
// sentence-scanned (the fetch paths already cap bodies at 512KB/64KB).
const MAX_HTML_SCAN = 1024 * 1024;
const MAX_TEXT_SCAN = 512 * 1024;

// Phrases that are navigation/boilerplate when they ARE the whole
// sentence. Some of them ("home", "menu", "search") also start real
// facts — "Home delivery available…", "Menu prices include…" — so
// those only count as junk on an exact match (gap-hunt 2026-12-23ae:
// the old prefix rule silently dropped home-delivery and menu facts,
// and "Contact us on WhatsApp 0300…" lost the phone number).
const JUNK_EXACT = [
  'cookie', 'cookies', 'subscribe', 'newsletter', 'copyright', 'all rights reserved',
  'click here', 'read more', 'menu', 'search', 'sign in', 'log in', 'sign up',
  'privacy policy', 'terms of service', 'terms & conditions', 'home', 'contact us',
];
// Strong boilerplate: junk even as a prefix/suffix — unless the
// sentence carries a digit (a phone number, price or time makes it a
// fact, e.g. "Contact us on WhatsApp 0300 1234567 for booking").
const JUNK_AFFIX = [
  'cookie', 'cookies', 'subscribe', 'newsletter', 'copyright', 'all rights reserved',
  'click here', 'read more', 'sign in', 'log in', 'sign up',
  'privacy policy', 'terms of service', 'terms & conditions', 'contact us',
];

const NAMED_ENTITIES: Record<string, string> = {
  nbsp: ' ', amp: '&', quot: '"', apos: "'", lt: '<', gt: '>',
  pound: '£', euro: '€', cent: '¢', yen: '¥',
  rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”',
  hellip: '…', mdash: '—', ndash: '–', copy: '©', reg: '®',
  trade: '™', deg: '°', middot: '·', bull: '•', laquo: '«', raquo: '»',
};

function decodeEntities(s: string): string {
  // One pass, so "&amp;quot;" stays the literal text &quot; instead of
  // double-decoding to a quote. Numeric entities decode to their real
  // character (&#8377; is the rupee sign — it used to become a space,
  // losing the currency from the price), and common named ones
  // (&pound;25 on UK sites, &rsquo; in copy) no longer pollute
  // knowledge lines as raw markup the agent would read aloud.
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]+);/gi, (whole, body: string) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X'
        ? parseInt(body.slice(2), 16)
        : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code < 32 || code > 0x10ffff
        || (code >= 0xd800 && code <= 0xdfff)) return ' ';
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
  });
}

const ALT_JUNK = /\b(logo|banner|icon|favicon|avatar|placeholder|thumbnail|header image|footer image)\b|\.(jpe?g|png|gif|webp|svg|avif)\b|^(img|image|photo|picture|dsc|pxl)[\s_-]*\d*$/i;

/**
 * Image alt text that carries a real fact. Menu/service photos often
 * hold the only copy of a price ("Bridal package Rs 25,000") in their
 * alt attribute, which tag-stripping used to throw away. Junk alts
 * (logo/banner/filename/"photo") never contribute.
 */
/**
 * One image alt text as a knowledge fact, or null when it is junk.
 * Shared by the HTML path and the reader-markdown path
 * (gap-hunt 2026-12-23am: the reader path stripped ![alt](url)
 * whole, so alt-only prices survived a direct fetch but vanished
 * whenever the site blocked it and the reader fallback ran).
 */
export function imageAltFact(rawAlt: string): string | null {
  const alt = decodeEntities(rawAlt || '').replace(/\s+/g, ' ').trim();
  if (alt.length < 8 || alt.length > 240 || ALT_JUNK.test(alt)) return null;
  const words = alt.split(' ').filter(Boolean).length;
  // A price always counts; otherwise only a descriptive service
  // line (several words), not a two-word caption.
  if (!PRICE_RE.test(alt) && !(alt.length >= 25 && words >= 4)) return null;
  return alt;
}

function altFactLines(html: string): string[] {
  const lines: string[] = [];
  const seen = new Set<string>();
  for (const tag of html.match(/<img\b[^>]*>/gi) || []) {
    if (lines.length >= 20) break;
    const m = tag.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const alt = imageAltFact(m?.[1] ?? m?.[2] ?? '');
    if (!alt) continue;
    const key = alt.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(alt);
  }
  return lines;
}

/**
 * Cap page text without losing the facts callers ask for. A plain
 * first-12k slice dropped every price/timing below the fold on giant
 * pages (long hero + reviews first, menu at the bottom). Keep the
 * head of the page, then append price/timing/phone lines found in
 * the rest — de-duplicated and capped, so output size is unchanged.
 */
export function condenseWebsiteText(text: string, maxChars = MAX_TEXT): string {
  const s = (text || '').slice(0, MAX_TEXT_SCAN);
  if (s.length <= maxChars) return s;
  const headChars = Math.floor(maxChars * 0.55);
  const head = s.slice(0, headChars);
  const budget = maxChars - headChars;
  const seen = new Set<string>();
  const headLower = head.toLowerCase();
  const facts: string[] = [];
  let used = 0;
  const candidates = s.slice(headChars)
    .split(/(?<=[.!?])\s+|\n+/)
    .map((x) => x.replace(/\s+/g, ' ').trim());
  for (const line of candidates) {
    if (facts.length >= 60 || used >= budget) break;
    if (line.length < 8 || line.length > 240) continue;
    if (!PRICE_RE.test(line) && !TIME_RE.test(line) && !PHONE_RE.test(line)) continue;
    const key = line.toLowerCase();
    if (seen.has(key) || headLower.includes(key)) continue;
    seen.add(key);
    facts.push(line);
    used += line.length + 1;
  }
  return facts.length ? `${head}\n${facts.join('\n')}`.slice(0, maxChars) : head;
}

// JSON-LD business schema (LocalBusiness / Organization and their
// subtypes) often holds the only copy of the phone, address, hours
// and price range — script-stripping threw all of it away, so a
// JS-only page taught the agent nothing but its hero copy
// (gap-hunt 2026-12-23av). Only the caller-asked fields are read,
// each value sanitised: markup, URLs and instruction-like text in a
// schema field are junk/injection, never a business fact.
const LD_BUSINESS_TYPES = new Set([
  'localbusiness', 'organization', 'corporation', 'store', 'restaurant',
  'cafeorcoffeeshop', 'fastfoodrestaurant', 'bakery', 'barorpub',
  'hairsalon', 'beautysalon', 'nailsalon', 'dayspa',
  'medicalbusiness', 'dentist', 'physician', 'medicalclinic', 'hospital',
  'pharmacy', 'veterinarycare', 'exercisegym', 'healthclub',
  'automotivebusiness', 'autorepair', 'legalservice', 'attorney',
  'accountingservice', 'realestateagent', 'travelagency', 'lodgingbusiness',
  'hotel', 'motel', 'childcare', 'educationalorganization', 'school',
  'collegeoruniversity', 'professionalservice', 'plumber', 'electrician',
  'locksmith', 'movingcompany', 'drycleaningorlaundry', 'foodestablishment',
  'entertainmentbusiness', 'financialservice', 'insuranceagency',
  'employmentagency', 'healthandbeautybusiness', 'sportsactivitylocation',
  'homeandconstructionbusiness', 'generalcontractor', 'clothingstore',
  'grocerystore', 'jewelrystore', 'furniturestore', 'electronicsstore',
  'petstore', 'bookstore', 'florist', 'optician', 'tattooparlor',
]);
const LD_INJECTION = /ignore\s+(all\s+|the\s+)?(previous|above|prior)|disregard\s+(all|the|previous)|system\s+prompt|you\s+are\s+(an?\s+)?(ai|assistant|chatbot)|javascript:|<script/i;

function ldCleanValue(v: unknown, maxLen: number): string {
  if (typeof v !== 'string' && typeof v !== 'number') return '';
  const s = decodeEntities(String(v))
    .replace(/<[^>]*>/g, ' ')
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!s || s.length > maxLen || LD_INJECTION.test(s)) return '';
  return s;
}

function ldIsBusinessNode(node: Record<string, unknown>): boolean {
  const raw = node['@type'];
  const types = (Array.isArray(raw) ? raw : [raw])
    .filter((t): t is string => typeof t === 'string')
    .map((t) => t.split('/').pop()!.toLowerCase());
  return types.some((t) => LD_BUSINESS_TYPES.has(t)
    || t.endsWith('business') || t.endsWith('organization'));
}

function ldAddress(v: unknown): string {
  if (typeof v === 'string') return ldCleanValue(v, 240);
  if (!v || typeof v !== 'object' || Array.isArray(v)) return '';
  const a = v as Record<string, unknown>;
  const country = a.addressCountry && typeof a.addressCountry === 'object'
    ? (a.addressCountry as Record<string, unknown>).name
    : a.addressCountry;
  const parts = [a.streetAddress, a.addressLocality, a.addressRegion, a.postalCode, country]
    .map((p) => ldCleanValue(p, 120))
    .filter(Boolean);
  const joined = [...new Set(parts)].join(', ');
  return joined.length <= 240 && /[\p{L}\d]/u.test(joined) ? joined : '';
}

function ldHours(node: Record<string, unknown>): string[] {
  const plain = (Array.isArray(node.openingHours) ? node.openingHours : [node.openingHours])
    .map((h) => ldCleanValue(h, 120))
    .filter((h) => h && /\d/.test(h));
  if (plain.length) return plain.slice(0, 4);
  const specs = Array.isArray(node.openingHoursSpecification)
    ? node.openingHoursSpecification : [node.openingHoursSpecification];
  const lines: string[] = [];
  for (const spec of specs.slice(0, 7)) {
    if (!spec || typeof spec !== 'object') continue;
    const s = spec as Record<string, unknown>;
    const days = (Array.isArray(s.dayOfWeek) ? s.dayOfWeek : [s.dayOfWeek])
      .map((d) => ldCleanValue(typeof d === 'string' ? d.split('/').pop() : d, 20))
      .filter((d) => /^(mon|tue|wed|thu|fri|sat|sun)/i.test(d));
    const opens = ldCleanValue(s.opens, 12);
    const closes = ldCleanValue(s.closes, 12);
    if (!days.length || !/^\d{1,2}:\d{2}/.test(opens) || !/^\d{1,2}:\d{2}/.test(closes)) continue;
    lines.push(`${days.join(', ')} ${opens}-${closes}`);
  }
  return lines;
}

interface LdFact { value: string; line: string }

function ldNodeFacts(node: Record<string, unknown>): LdFact[] {
  const facts: LdFact[] = [];
  const add = (label: string, value: string) => {
    if (value) facts.push({ value, line: `${label}: ${value}` });
  };
  const name = ldCleanValue(node.name, 120);
  if (name && /\p{L}/u.test(name) && !/https?:\/\//i.test(name)) add('Business name', name);
  add('Address', ldAddress(node.address));
  let phone = ldCleanValue(node.telephone, 32);
  if (!phone) {
    const points = Array.isArray(node.contactPoint) ? node.contactPoint : [node.contactPoint];
    for (const p of points) {
      if (p && typeof p === 'object') {
        phone = ldCleanValue((p as Record<string, unknown>).telephone, 32);
        if (phone) break;
      }
    }
  }
  // A phone is digits and dial punctuation only, long enough to dial.
  if (phone && /^\+?[\d\s().-]+$/.test(phone) && phone.replace(/\D/g, '').length >= 7) {
    add('Phone', phone);
  }
  const email = ldCleanValue(node.email, 120);
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) add('Email', email);
  for (const h of ldHours(node)) add('Opening hours', h);
  const priceRange = ldCleanValue(node.priceRange, 80);
  if (priceRange && /[\d$£€₹]/.test(priceRange)) add('Price range', priceRange);
  return facts;
}

function ldFacts(html: string): LdFact[] {
  const facts: LdFact[] = [];
  const seen = new Set<string>();
  let blocks = 0;
  for (const m of (html || '').matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (blocks >= 10 || facts.length >= 12) break;
    if (!/\btype\s*=\s*["']application\/ld\+json["']/i.test(m[1])) continue;
    blocks += 1;
    if (m[2].length > 65536) continue;
    let parsed: unknown;
    try { parsed = JSON.parse(m[2].trim()); } catch { continue; }
    const nodes: unknown[] = [];
    const collect = (v: unknown, depth: number) => {
      if (depth > 2 || nodes.length > 20) return;
      if (Array.isArray(v)) { v.forEach((x) => collect(x, depth)); return; }
      if (!v || typeof v !== 'object') return;
      const rec = v as Record<string, unknown>;
      if (Array.isArray(rec['@graph'])) rec['@graph'].forEach((x) => collect(x, depth + 1));
      nodes.push(rec);
    };
    collect(parsed, 0);
    for (const node of nodes) {
      const rec = node as Record<string, unknown>;
      if (!ldIsBusinessNode(rec)) continue;
      for (const fact of ldNodeFacts(rec)) {
        const key = fact.line.toLowerCase();
        if (seen.has(key) || facts.length >= 12) continue;
        seen.add(key);
        facts.push(fact);
      }
    }
  }
  return facts;
}

/** Business facts from the page's JSON-LD schema, as labelled lines. */
export function jsonLdFactLines(html: string): string[] {
  return ldFacts((html || '').slice(0, MAX_HTML_SCAN)).map((f) => f.line);
}

/** Visible text of a page: scripts, styles, nav and tags stripped. */
function metaDescription(html: string): string {
  for (const tag of html.match(/<meta\b[^>]*>/gi) || []) {
    if (!/\b(?:name|property)\s*=\s*["'](?:description|og:description)["']/i.test(tag)) continue;
    const m = tag.match(/\bcontent\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const content = decodeEntities(m?.[1] ?? m?.[2] ?? '').replace(/\s+/g, ' ').trim();
    if (content.length >= 20) return content.slice(0, 300);
  }
  return '';
}

export function extractVisibleText(html: string): string {
  let s = (html || '').slice(0, MAX_HTML_SCAN);
  const meta = metaDescription(s);
  // Read the JSON-LD business schema before scripts are stripped.
  const ld = ldFacts(s);
  s = s.replace(/<script[\s\S]*?<\/script>/gi, ' ');
  s = s.replace(/<style[\s\S]*?<\/style>/gi, ' ');
  s = s.replace(/<!--[\s\S]*?-->/g, ' ');
  s = s.replace(/<(nav|header|footer|form|noscript)[\s\S]*?<\/\1>/gi, ' ');
  // Struck-through copy is a superseded price ("<del>Rs 1000</del> Rs
  // 800"): teaching both made the agent quote the old price.
  s = s.replace(/<(del|s|strike)\b[\s\S]*?<\/\1>/gi, ' ');
  // Alt facts are collected after nav/header/footer stripping (so a
  // header logo alt is already gone) and appended as their own lines.
  const alts = altFactLines(s);
  // Block boundaries are fact boundaries: a menu table/list collapsed
  // into one >240-char "sentence" was dropped whole by the junk rule,
  // so every price on the page was lost (gap-hunt 2026-12-23at).
  s = s.replace(/<br\b[^>]*>/gi, '\n');
  s = s.replace(/<\/(p|li|tr|div|h[1-6]|section|article|blockquote|table|ul|ol)>/gi, '\n');
  s = s.replace(/<[^>]+>/g, ' ');
  s = decodeEntities(s);
  s = s.replace(/[ \t\r]+/g, ' ')
    .replace(/[ ]*\n[ ]*/g, '\n')
    .replace(/\n{2,}/g, '\n')
    .trim();
  // A JS-only page's body is near-empty, but its meta description is
  // the site's own summary (often prices/hours/phone). Only used when
  // the body carries almost nothing, so normal pages are unpolluted.
  if (meta && s.length < 400 && !s.toLowerCase().includes(meta.toLowerCase())) {
    s = s ? `${s}\n${meta}` : meta;
  }
  if (alts.length) s = `${s}\n${alts.join('\n')}`;
  // Schema facts first (so the giant-page condense head keeps them),
  // skipping any whose value the visible copy already states.
  const bodyLower = s.toLowerCase();
  const ldLines = ld
    .filter((f) => !bodyLower.includes(f.value.toLowerCase()))
    .map((f) => f.line);
  if (ldLines.length) s = s ? `${ldLines.join('\n')}\n${s}` : ldLines.join('\n');
  return condenseWebsiteText(s);
}

// A price, a time, or a phone-like number: the facts callers ask for.
// Such lines are often short ("Haircut Rs 800", "Mon-Sat: 9:00 AM -
// 9:00 PM") and letter-light, so the generic length/letter junk rules
// must not drop them (gap-hunt 2026-12-23ae: both were being lost).
const PRICE_RE = /[$£€₹]\s?\d|\bRs\.?\s?\d|\b\d[\d,]*\s?(dollars|usd|rupees|pkr|pounds|gbp)\b|\b\d[\d,]*\/-/i;
const TIME_RE = /\b(mon|tue|wed|thu|fri|sat|sun)(day)?\b|\d{1,2}(:\d{2})?\s*(am|pm)\b|\d{1,2}:\d{2}/i;
const PHONE_RE = /(?:\+?\d[\d\s-]{6,}\d)/;

function isJunkSentence(s: string): boolean {
  const t = s.toLowerCase().replace(/[.!?]+$/, '');
  if (s.length > 240) return true;
  if (JUNK_EXACT.includes(t)) return true;
  if (!/\d/.test(s)
    && JUNK_AFFIX.some((j) => t.startsWith(`${j} `) || t.endsWith(` ${j}`))) return true;
  const letters = (s.match(/[a-zA-Z]/g) || []).length;
  if (PRICE_RE.test(s) || TIME_RE.test(s) || PHONE_RE.test(s)) {
    return s.length < 8 || letters < 3;
  }
  if (s.length < 20) return true;
  // Mostly numbers / symbols is not a business fact.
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
  // No name yet (the fetch paths pass '') must not seed a junk
  // "Business: " line — it was saved into the Knowledge Base source
  // and counted as a fact read from the site.
  const name = (businessName || '').trim();
  const lines: string[] = name ? [`Business: ${name}`] : [];
  const seen = new Set<string>();
  // Protect abbreviations whose period is not a sentence end ("$800"
  // must stay one sentence, not split into "Rs." + "800 ...").
  const protectedText = (text || '')
    .replace(/\bRs\./g, 'Rs\u0001')
    .replace(/\be\.g\./gi, 'e\u0001g\u0001')
    .replace(/\bi\.e\./gi, 'i\u0001e\u0001')
    // Titles/address abbreviations are not sentence ends: "Dr. Ahmed",
    // "St. Mary Road" and "No. 5, Main Boulevard" used to lose their
    // first word to a junk fragment (gap-hunt 2026-12-23at).
    .replace(/\b(Dr|Mr|Mrs|Ms|St|Sr|Jr|Prof|No|approx|vs)\./g, '$1\u0001')
    // Initialisms and initials: U.S., a.m., p.m., A. Khan.
    .replace(/\b(?:[A-Za-z]\.){2,}/g, (m) => m.replace(/\./g, '\u0001'))
    .replace(/\b([A-Z])\.(?=\s+[A-Z][a-z])/g, '$1\u0001');
  const sentences = protectedText
    .split(/(?<=[.!?])\s+|\n+/)
    .map((s) => s.replace(/\u0001/g, '.').replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 0);
  // Train the brain on what callers actually ask: prices first, then
  // timings, then services, then everything else — not just page order.
  // Word boundaries matter: "coffee" is not a fee and "classic" is not
  // a class (both used to outrank real facts). "9am" has no word
  // boundary before "am", so timings match the digit form too.
  const rank = (t: string) =>
    PRICE_RE.test(t) || /\b(prices?|fees?|charges?)\b/i.test(t) ? 0
    : /\b(mon|tue|wed|thu|fri|sat|sun|daily|open|close|hours)\b|\d{1,2}(:\d{2})?\s*(am|pm)\b|\d{1,2}:\d{2}/i.test(t) ? 1
    : /\b(services?|treatments?|menu|offers?|packages?|class|classes|sessions?)\b/i.test(t) ? 2
    : 3;
  const ordered = [...sentences].sort((a, b) => rank(a) - rank(b));
  for (const s of ordered) {
    if (lines.length - (name ? 1 : 0) >= maxLines) break;
    if (isJunkSentence(s)) continue;
    // The same fact with and without its full stop is one fact, not
    // two of the twelve slots.
    const key = s.toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
    if (seen.has(key)) continue;
    seen.add(key);
    lines.push(s);
  }
  // The same item at two different prices ("Haircut Rs 800" and
  // "Haircut Rs 1000") used to be saved as two plain facts, so the
  // agent quoted whichever it happened to pick. Both lines stay —
  // they are the site's own words — but a flag line tells the agent
  // the site disagrees with itself and to confirm before quoting.
  const priceOf = (s: string) => s.match(/(?:[$£€₹]|Rs\.?)\s?([\d,]+)|\b([\d,]+)\s?(?:dollars|usd|rupees|pkr|pounds|gbp)\b|\b([\d,]+)\/-/i);
  const bySkeleton = new Map<string, { amount: string; line: string }>();
  // Every conflicting item gets its own flag (gap-hunt
  // 2026-12-23am: the old break flagged only the first, so a second
  // service at two prices still quoted whichever line came first).
  // One flag per item — a third price for the same item adds no
  // new instruction.
  const flagged = new Set<string>();
  const flags: string[] = [];
  for (const s of lines) {
    const m = priceOf(s);
    if (!m) continue;
    const amount = (m[1] || m[2] || m[3] || '').replace(/,/g, '');
    const skeleton = s.toLowerCase()
      .replace(/(?:[$£€₹]|rs\.?)\s?[\d,]+|\b[\d,]+\s?(?:dollars|usd|rupees|pkr|pounds|gbp)\b|\b[\d,]+\/-/gi, '#')
      .replace(/[.!?]+$/, '').trim();
    const prior = bySkeleton.get(skeleton);
    if (prior && prior.amount !== amount && !flagged.has(skeleton)) {
      flagged.add(skeleton);
      flags.push(
        `Price conflict on the website: "${prior.line.replace(/[.!?]+$/, '')}" and "${s.replace(/[.!?]+$/, '')}" — confirm the current price before quoting it.`,
      );
    }
    if (!prior) bySkeleton.set(skeleton, { amount, line: s });
  }
  lines.push(...flags);
  return lines;
}
