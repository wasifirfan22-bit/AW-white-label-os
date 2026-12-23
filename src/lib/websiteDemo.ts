// URL → 30s demo (Batch 6, Step 2): the seller pastes a business website
// URL and the agent learns the business from it. The site is fetched,
// its visible text extracted, and Gemini turns it into knowledge lines
// (services, prices, timings, contact). When the fetch is blocked (many
// sites block cross-origin fetch) or Gemini is unavailable, the flow falls
// back honestly: the seller pastes the site text instead, and the local
// extractor (pickKnowledgeLines) is used. Nothing is ever invented — a
// demo built from a URL only knows what the site actually said.

import { condenseWebsiteText, extractVisibleText, imageAltFact, pickKnowledgeLines } from './websiteText.ts';
import { askGemini } from './gemini.ts';

export type WebsiteFetchResult =
  | { ok: true; url: string; text: string; lines: string[] }
  | { ok: false; url: string; reason: string; loginWall?: boolean };

export const LOGIN_WALL_REASON =
  'That page is a login/sign-in page, so no business content could be read from it. Paste the public website text instead — the agent learns the same facts from it.';

/**
 * True when the fetched page is a login wall, not business content.
 * Saving its text taught the agent "Forgot your password?" as a fact.
 * Strong signals only, so a real homepage with a login button/modal
 * (and real prices/hours) is never rejected: a redirect onto a
 * login path, or a password field / sign-in heading together with
 * login copy and no price/timing facts of its own. Pure — tested.
 */
export function isLoginWallPage(input: {
  text: string;
  html?: string;
  finalUrl?: string;
}): boolean {
  const text = input.text || '';
  if (input.finalUrl) {
    try {
      if (/\/(log-?in|sign-?in|auth\/log-?in|auth\/sign-?in)\/?$/i.test(new URL(input.finalUrl).pathname)) return true;
    } catch { /* unparseable final URL: fall through to content checks */ }
  }
  const hasPasswordField = /<input[^>]+type\s*=\s*["']?password/i.test(input.html || '');
  const loginPhrases = [
    /\bsign in to\b/i, /\blog in to\b/i, /\bforgot (your )?password\b/i,
    /\benter your password\b/i, /^\s*(sign in|log in|login)\b/i,
  ].filter((re) => re.test(text)).length;
  if (!hasPasswordField && loginPhrases === 0) return false;
  // A page that also carries its own prices/hours is a business page
  // with a login form on it, not a wall.
  const hasBusinessFacts = /[$£€₹]\s?\d|\bRs\.?\s?\d|\d{1,2}(:\d{2})?\s*(am|pm)\b/i.test(text);
  if (hasBusinessFacts) return false;
  if (hasPasswordField) return loginPhrases > 0;
  return loginPhrases >= 2 || text.length < 2000;
}

const FETCH_TIMEOUT_MS = 15000;
// Response bodies are read with a hard cap: a hostile/huge page must
// not be buffered whole in the seller's browser.
export const MAX_WEBSITE_BODY_BYTES = 512 * 1024;
export const MAX_READER_BODY_BYTES = 64 * 1024;

function isPrivateIpv4(host: string): boolean {
  const parts = host.split('.');
  if (parts.length !== 4 || parts.some((x) => !/^\d{1,3}$/.test(x))) return false;
  const [a, b] = parts.map(Number);
  if (parts.some((x) => Number(x) > 255)) return true; // malformed = blocked
  const c = parts.map(Number)[2];
  return a === 0 || a === 10 || a === 127
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 198 && (b === 18 || b === 19))
    // Documentation / special ranges the webhook guard already
    // refuses (gap-hunt 2026-12-23at: this copy let them through).
    || (a === 192 && b === 0 && (c === 0 || c === 2))
    || (a === 198 && b === 51 && c === 100)
    || (a === 203 && b === 0 && c === 113)
    || a >= 224;
}

/** True for localhost / private / intranet hosts that a pasted
 *  "business website" must never point at (SSRF-style targets and
 *  the seller's own machine/network). Pure — unit-tested. */
export function isBlockedWebsiteHost(hostname: string): boolean {
  let host = (hostname || '').trim().toLowerCase();
  if (host.startsWith('[') && host.endsWith(']')) host = host.slice(1, -1);
  if (host.endsWith('.')) host = host.slice(0, -1);
  if (!host || host === 'localhost') return true;
  if (['.localhost', '.local', '.internal', '.intranet', '.home', '.corp', '.lan', '.onion']
    .some((suffix) => host.endsWith(suffix))) return true;
  if (host.includes(':')) {
    // IPv6 literal: loopback, unspecified, link-local, unique-local,
    // multicast, and IPv4-mapped private addresses are blocked.
    if (host === '::1' || host === '::') return true;
    if (/^fe[89ab]/.test(host) || /^f[cd]/.test(host) || /^ff/.test(host)) return true;
    // Documentation, Teredo (embeds an IPv4) — webhook guard parity.
    if (/^2001:db8(?::|$)/.test(host) || /^2001:0(?::|$)/.test(host)) return true;
    // 6to4 2002:<ipv4>:: and NAT64 64:ff9b::<ipv4> embed the real
    // target in hex groups; a private embedded address is blocked.
    const embedded = host.match(/^(?:2002|64:ff9b(?::1)?(?::0{1,4}){0,3}):([0-9a-f]{1,4}):([0-9a-f]{1,4})(?::|$)/)
      || host.match(/^64:ff9b::([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (embedded) {
      const hi = parseInt(embedded[1], 16);
      const lo = parseInt(embedded[2], 16);
      if (isPrivateIpv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`)) return true;
    }
    const mapped = host.match(/::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/);
    if (mapped) return isPrivateIpv4(mapped[1]);
    const mappedHex = host.match(/::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (mappedHex) {
      const hi = parseInt(mappedHex[1], 16);
      const lo = parseInt(mappedHex[2], 16);
      return isPrivateIpv4(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    return false;
  }
  if (isPrivateIpv4(host)) return true;
  // Single-label hosts are intranet names, never public websites.
  if (!host.includes('.')) return true;
  return false;
}

/** Read a response body as text with a byte cap (streaming when
 *  available, so an endless/huge body is cut off, not buffered). */
export async function readBodyCapped(res: Response, maxBytes: number): Promise<string> {
  const reader = res.body?.getReader?.();
  if (!reader) {
    return (await res.text()).slice(0, maxBytes);
  }
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;
    total += value.byteLength;
    if (total > maxBytes) {
      chunks.push(value.slice(0, value.byteLength - (total - maxBytes)));
      await reader.cancel().catch(() => {});
      break;
    }
    chunks.push(value);
  }
  const merged = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(merged);
}

export function normaliseUrl(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) throw new Error('Please paste a website URL first.');
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    throw new Error('That does not look like a website URL. Check it and try again.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only http:// and https:// websites can be fetched.');
  }
  // Strip embedded credentials: they must never be sent to the site,
  // the text reader, or stored with the demo.
  parsed.username = '';
  parsed.password = '';
  if (isBlockedWebsiteHost(parsed.hostname)) {
    throw new Error('That address is a private or local address, not a public business website. Paste the public website URL instead.');
  }
  return parsed.toString();
}

/** Fetch a site's HTML and return its visible text. Fails honestly when
 *  the site blocks the request (CORS / bot protection) or times out.
 *  Fix Batch 8: a direct browser fetch is blocked by most real business
 *  sites (no CORS headers), which is why "Read website" kept failing.
 *  So after the direct fetch fails, retry through a public text reader
 *  (r.jina.ai) which returns the page as plain text — no key needed.
 *  Only when both fail do we ask the seller to paste the text. */
export async function fetchWebsiteText(rawUrl: string): Promise<WebsiteFetchResult> {
  let url: string;
  try {
    url = normaliseUrl(rawUrl);
  } catch (e) {
    return { ok: false, url: rawUrl, reason: e instanceof Error ? e.message : 'Invalid URL.' };
  }
  const direct = await fetchDirect(url);
  if (direct.ok) return direct;
  // The site blocked the direct fetch (the usual case for real business
  // sites). Retry through the public reader before giving up.
  const viaReader = await fetchViaReader(url);
  if (viaReader.ok) return viaReader;
  // A login wall is the honest reason — do not bury it under the
  // generic "could not be read" message.
  if (!direct.ok && direct.loginWall) return direct;
  if (!viaReader.ok && viaReader.loginWall) return viaReader;
  return {
    ok: false,
    url,
    reason:
      'The site could not be read directly or through the text reader (it may block automated reading). Paste the site text instead — the agent learns the same facts from it.',
  };
}

async function fetchDirect(url: string): Promise<WebsiteFetchResult> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: controller.signal, credentials: 'omit' });
    if (!res.ok) {
      return { ok: false, url, reason: `The site answered ${res.status} — it could not be read. Paste the site text instead.` };
    }
    // A PDF/image/video URL returns binary that "extracts" to garbage
    // text long enough to pass the length check and be saved as
    // knowledge. Fail honestly so the reader fallback gets its turn.
    const contentType = (res.headers?.get?.('content-type') || '').toLowerCase();
    if (/^(image|video|audio|font)\//.test(contentType)
      || contentType.includes('application/pdf')
      || contentType.includes('application/zip')) {
      return { ok: false, url, reason: 'That link is a file (PDF/image), not a readable web page. Paste the site text instead.' };
    }
    // A redirect must not bounce the fetch onto a private/local host.
    if (res.url) {
      try {
        if (isBlockedWebsiteHost(new URL(res.url).hostname)) {
          return { ok: false, url, reason: 'The site redirected to a private or local address, so it was not read. Paste the site text instead.' };
        }
      } catch {
        return { ok: false, url, reason: 'The site redirected somewhere unreadable. Paste the site text instead.' };
      }
    }
    const html = await readBodyCapped(res, MAX_WEBSITE_BODY_BYTES);
    const text = extractVisibleText(html);
    if (isLoginWallPage({ text, html, finalUrl: res.url || url })) {
      return { ok: false, url, reason: LOGIN_WALL_REASON, loginWall: true };
    }
    if (text.length < 80) {
      return { ok: false, url, reason: 'The site loaded but almost no readable text was found (it may be image-only or JavaScript-only). Paste the site text instead.' };
    }
    return { ok: true, url, text, lines: pickKnowledgeLines(text, '') };
  } catch (e) {
    if (e instanceof DOMException && e.name === 'AbortError') {
      return { ok: false, url, reason: 'The site took too long to answer (15s). Paste the site text instead.' };
    }
    return { ok: false, url, reason: 'The site could not be fetched from the browser (it may block direct fetching). Paste the site text instead.' };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * The reader returns markdown with its own header block ("Title:",
 * "URL Source:", "Markdown Content:") and markdown link/image syntax.
 * Used as written, those lines were saved into the Knowledge Base as
 * facts ("URL Source: https://…", "![photo](…)"). Strip the header
 * and the markup, keep the words. Pure — unit-tested.
 */
export function cleanReaderText(raw: string): string {
  const lines = (raw || '').split('\n');
  let start = 0;
  while (start < lines.length) {
    const line = lines[start].trim();
    if (!line || /^(title|url source|published time|markdown content):/i.test(line)) {
      start += 1;
      continue;
    }
    break;
  }
  // Markdown images: the alt text can hold the only copy of a price
  // ("![Bridal package Rs 25,000](…)"), exactly like an HTML alt
  // attribute — keep it as its own line under the same junk rules,
  // strip junk alts (logo/banner/filename) with the markup.
  const seenAlts = new Set<string>();
  let altCount = 0;
  return lines.slice(start).join('\n')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, (_whole, rawAlt: string) => {
      const fact = altCount < 20 ? imageAltFact(rawAlt) : null;
      if (!fact || seenAlts.has(fact.toLowerCase())) return ' ';
      seenAlts.add(fact.toLowerCase());
      altCount += 1;
      return `\n${fact}\n`;
    })
    // Struck-through markdown is a superseded price, not a fact.
    .replace(/~~[^~\n]+~~/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    // Reference-style links: keep the words, drop the definition lines
    // (they were saved as knowledge: "[1]: https://…").
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, '$1')
    .replace(/^\s*\[[^\]]+\]:\s*\S+.*$/gm, '')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^\*\n]+)\*/g, '$1')
    .replace(/(?<![\w])_([^_\n]+)_(?![\w])/g, '$1')
    .split('\n')
    .map((line) => {
      // Markdown table rows are menu/price facts: "| Haircut | Rs 800 |"
      // becomes "Haircut — Rs 800"; the |---| separator row is dropped.
      const t = line.trim();
      if (!t.startsWith('|')) return line;
      const cells = t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim()).filter(Boolean);
      if (cells.length === 0 || cells.every((c) => /^:?-{2,}:?$/.test(c))) return '';
      return cells.join(' — ');
    })
    .join('\n')
    .trim();
}

/** Plain-text reader fallback: returns the page as readable text, not HTML,
 *  so no HTML extraction is needed — the text is used as written. */
async function fetchViaReader(url: string): Promise<WebsiteFetchResult> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`https://r.jina.ai/${url}`, { signal: controller.signal, credentials: 'omit' });
    if (!res.ok) return { ok: false, url, reason: `Reader answered ${res.status}.` };
    const raw = await readBodyCapped(res, MAX_READER_BODY_BYTES);
    // Same giant-page rule as the direct path: keep the head plus
    // price/timing lines from deeper in the page, not a blind slice.
    const text = condenseWebsiteText(cleanReaderText(raw));
    if (isLoginWallPage({ text })) {
      return { ok: false, url, reason: LOGIN_WALL_REASON, loginWall: true };
    }
    if (text.length < 80) {
      return { ok: false, url, reason: 'The reader returned almost no text.' };
    }
    return { ok: true, url, text, lines: pickKnowledgeLines(text, '') };
  } catch {
    return { ok: false, url, reason: 'The text reader could not be reached.' };
  } finally {
    globalThis.clearTimeout(timer);
  }
}

/**
 * Gemini's fact lines, cleaned. Strip a list marker only ("- ",
 * "1. ", "2) ") — the old character-class strip ate the leading
 * digits of facts themselves: "9am-9pm open daily" became
 * "am-9pm open daily" and "24/7 support" became "/7 support".
 * Pure — unit-tested.
 */
export function cleanGeminiLines(answer: string): string[] {
  return (answer || '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-•*]\s+|\d{1,2}[.)]\s+)/, '').trim())
    .filter((l) => l.length > 8 && l.length < 200 && !/^(business|note|i |as an ai)/i.test(l));
}

/**
 * Turn fetched site text into agent knowledge. Gemini first (it pulls
 * services, prices, timings and contact details into clean lines); the
 * local extractor is the fallback when Gemini is missing or fails. The
 * business name is always line one so the agent knows who it speaks for.
 */
export async function buildDemoKnowledge(
  text: string,
  businessName: string,
): Promise<{ lines: string[]; usedGemini: boolean }> {
  const local = pickKnowledgeLines(text, businessName);
  try {
    const answer = await askGemini(
      'List the key facts about this business as short lines, one fact per line: services offered, prices, opening hours, location, contact number or email. Use only facts written in the business knowledge. If a fact is not written, do not write it.',
      // Condense, not a blind slice: on a giant page/paste the prices
      // sit below the first 8k and Gemini never saw them.
      condenseWebsiteText(text, 8000),
      businessName,
    );
    const geminiLines = cleanGeminiLines(answer || '');
    if (geminiLines.length >= 2) {
      const merged = [`Business: ${businessName}`, ...geminiLines];
      const seen = new Set<string>();
      const deduped = merged.filter((l) => {
        const key = l.toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      const capped = deduped.slice(0, 14);
      // Gemini may silently keep one of two conflicting site prices;
      // every local conflict flag must survive alongside its lines.
      for (const conflict of local.filter((l) => l.startsWith('Price conflict on the website:'))) {
        if (!capped.includes(conflict)) capped.push(conflict);
      }
      return { lines: capped, usedGemini: true };
    }
  } catch {
    // Gemini unavailable — local extraction below is the honest fallback.
  }
  return { lines: local, usedGemini: false };
}

/** One-call helper for the builder: fetch → knowledge. Returns the
 *  fallback reason when the fetch fails so the UI can offer paste-in. */
export async function buildDemoFromUrl(
  rawUrl: string,
  businessName: string,
): Promise<
  | { ok: true; url: string; lines: string[]; usedGemini: boolean; source: 'fetched' }
  | { ok: false; url: string; reason: string }
> {
  const fetched = await fetchWebsiteText(rawUrl);
  if (!fetched.ok) return fetched;
  const built = await buildDemoKnowledge(fetched.text, businessName || 'This business');
  return { ok: true, url: fetched.url, lines: built.lines, usedGemini: built.usedGemini, source: 'fetched' };
}
