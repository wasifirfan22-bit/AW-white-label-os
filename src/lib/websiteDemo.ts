// URL → 30s demo (Batch 6, Step 2): the seller pastes a business website
// URL and the agent learns the business from it. The site is fetched,
// its visible text extracted, and Gemini turns it into knowledge lines
// (services, prices, timings, contact). When the fetch is blocked (many
// sites block cross-origin fetch) or Gemini is unavailable, the flow falls
// back honestly: the seller pastes the site text instead, and the local
// extractor (pickKnowledgeLines) is used. Nothing is ever invented — a
// demo built from a URL only knows what the site actually said.

import { extractVisibleText, pickKnowledgeLines } from './websiteText.ts';
import { askGemini } from './gemini.ts';

export type WebsiteFetchResult =
  | { ok: true; url: string; text: string; lines: string[] }
  | { ok: false; url: string; reason: string };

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
  return a === 0 || a === 10 || a === 127
    || (a === 169 && b === 254)
    || (a === 172 && b >= 16 && b <= 31)
    || (a === 192 && b === 168)
    || (a === 100 && b >= 64 && b <= 127)
    || (a === 198 && (b === 18 || b === 19))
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

/** Plain-text reader fallback: returns the page as readable text, not HTML,
 *  so no HTML extraction is needed — the text is used as written. */
async function fetchViaReader(url: string): Promise<WebsiteFetchResult> {
  const controller = new AbortController();
  const timer = globalThis.setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  try {
    const res = await fetch(`https://r.jina.ai/${url}`, { signal: controller.signal, credentials: 'omit' });
    if (!res.ok) return { ok: false, url, reason: `Reader answered ${res.status}.` };
    const text = (await readBodyCapped(res, MAX_READER_BODY_BYTES)).trim().slice(0, 12000);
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
      text.slice(0, 8000),
      businessName,
    );
    const geminiLines = (answer || '')
      .split('\n')
      .map((l) => l.replace(/^[-•\d.)\s]+/, '').trim())
      .filter((l) => l.length > 8 && l.length < 200 && !/^(business|note|i |as an ai)/i.test(l));
    if (geminiLines.length >= 2) {
      const merged = [`Business: ${businessName}`, ...geminiLines];
      const seen = new Set<string>();
      const deduped = merged.filter((l) => {
        const key = l.toLowerCase();
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      });
      return { lines: deduped.slice(0, 14), usedGemini: true };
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
