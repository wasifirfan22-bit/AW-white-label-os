// Custom-domain DNS verification (overnight Wave 5, batch C).
//
// SECURITY MODEL — read before wiring UI:
// checkDomainTxt below is a CLIENT-SIDE check. It proves to the seller's
// own browser that the TXT record exists; it must NEVER be used to write
// domain_status='verified' to the database. The delta14 hardening trigger
// (supabase/delta14_hardening.sql) resets any client-written 'verified'
// back to 'pending', because a browser can forge that write without owning
// the domain. The server-side step is the domain-verify Edge Function
// (supabase/functions/domain-verify, client wrapper in
// domainVerifyClient.ts): it re-checks DNS for the seller's SAVED domain
// and only then marks domain_status='verified' with the service role.
// The Settings Check button calls that function first and falls back to
// this browser check only while the function is not deployed — then the
// honest UI copy for a successful check stays:
//   "DNS record found — pending platform activation"
// (see domainCheckLabel below). Verified means DNS control confirmed and
// saved; page routing for the domain is a separate platform step, so
// nothing here claims the domain serves traffic yet.
//
// The record lives on the _aw-verify subdomain, NOT the apex (@): the apex
// TXT set usually already carries SPF / site-verification strings, and a
// dedicated subdomain avoids clashing with them, is unambiguous to look up,
// and can be deleted after activation without touching mail records.

export type DomainCheckState = 'found' | 'not_found' | 'error';

export interface DomainCheckResult {
  state: DomainCheckState;
  /** Normalised domain that was checked ('' when input was unusable). */
  domain: string;
  /** DNS host the TXT record must exist on, e.g. _aw-verify.example.com */
  host: string;
  /** Exact TXT value expected, e.g. aw-verify=<sellerId> */
  expected: string;
  /** TXT values actually present on the host (when the lookup answered). */
  foundValues: string[];
  /** Human-readable, honest explanation for the UI. */
  detail: string;
}

export type NormalizeDomainResult =
  | { ok: true; domain: string }
  | { ok: false; error: string };

/**
 * Normalise seller-typed domain input.
 * - trims, lowercases, strips scheme (https://), path/query/fragment,
 *   a trailing dot, and one leading "www." (www is an alias of the apex;
 *   the verification record belongs on the apex the seller controls).
 * - other subdomains are kept (portal.example.com stays as typed).
 * Rejects: empty, internal spaces, IP addresses, localhost, single-label
 * names, underscores, ports/userinfo, unicode (use punycode xn--…),
 * labels >63 chars, total >253, labels starting/ending with a hyphen,
 * and a missing/numeric/one-letter TLD.
 */
export function normalizeDomain(input: string): NormalizeDomainResult {
  if (typeof input !== 'string') return { ok: false, error: 'Enter a domain, e.g. example.com' };
  let s = input.trim().toLowerCase();
  if (!s) return { ok: false, error: 'Enter a domain, e.g. example.com' };
  if (/\s/.test(s)) return { ok: false, error: 'Domain must not contain spaces.' };
  s = s.replace(/^[a-z][a-z0-9+.-]*:\/\//, ''); // scheme
  s = s.split(/[/?#]/)[0]; // path / query / fragment
  if (s.includes('@')) return { ok: false, error: 'Enter just the domain, without a username.' };
  if (s.includes(':')) return { ok: false, error: 'Enter just the domain, without a port.' };
  if (s.startsWith('[')) return { ok: false, error: 'IP addresses cannot be used — enter a domain name.' };
  s = s.replace(/\.+$/, ''); // trailing dot(s)
  if (s.startsWith('www.')) s = s.slice(4);
  if (!s) return { ok: false, error: 'Enter a domain, e.g. example.com' };
  if (s === 'localhost' || s.endsWith('.localhost')) {
    return { ok: false, error: 'localhost cannot be verified — enter your public domain.' };
  }
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(s)) {
    return { ok: false, error: 'IP addresses cannot be used — enter a domain name.' };
  }
  if (!/^[a-z0-9.-]+$/.test(s)) {
    return { ok: false, error: 'Use letters, numbers, hyphens and dots only (punycode xn--… for international domains).' };
  }
  if (s.length > 253) return { ok: false, error: 'Domain is too long.' };
  const labels = s.split('.');
  if (labels.length < 2) return { ok: false, error: 'Enter a full domain, e.g. example.com' };
  for (const label of labels) {
    if (!label || label.length > 63) return { ok: false, error: 'Domain has an empty or over-long part.' };
    if (label.startsWith('-') || label.endsWith('-')) {
      return { ok: false, error: 'Domain parts must not start or end with a hyphen.' };
    }
  }
  const tld = labels[labels.length - 1];
  // Real TLDs are letters only (or punycode xn--…): "example.c0m" /
  // "example.123a" can never resolve, and reserved TLDs (.local,
  // .test, .invalid, .example, .internal, .onion) can never carry a
  // public TXT record — accepting them left the seller Pending
  // forever with no hint the domain itself was the problem.
  const reservedTlds = new Set(['local', 'test', 'invalid', 'example', 'internal', 'onion', 'localhost']);
  if (tld.length < 2 || (!/^[a-z]+$/.test(tld) && !tld.startsWith('xn--')) || reservedTlds.has(tld)) {
    return { ok: false, error: 'Enter a full public domain, e.g. example.com' };
  }
  return { ok: true, domain: s };
}

/**
 * The exact TXT value the seller must publish. sellerId is always passed
 * in by the caller (the signed-in seller's id) — never hardcoded.
 * Returns '' for a missing sellerId; callers must not show instructions
 * or run a check with an empty value.
 */
export function expectedTxtValue(sellerId: string): string {
  const id = typeof sellerId === 'string' ? sellerId.trim() : '';
  return id ? `aw-verify=${id}` : '';
}

/** DNS host carrying the verification TXT record, or null if invalid. */
export function verificationHost(domainInput: string): string | null {
  const n = normalizeDomain(domainInput);
  return n.ok ? `_aw-verify.${n.domain}` : null;
}

export interface DomainDnsInstructions {
  domain: string;
  host: string; // full host, e.g. _aw-verify.example.com
  /** Host value most DNS panels want (relative to the domain). */
  hostField: string; // "_aw-verify"
  type: 'TXT';
  value: string;
  steps: string[];
}

/**
 * Exact record + steps to show the seller, or null when the domain is
 * invalid or sellerId is missing (show the validation error instead).
 */
export function domainDnsInstructions(
  domainInput: string,
  sellerId: string,
): DomainDnsInstructions | null {
  const n = normalizeDomain(domainInput);
  const value = expectedTxtValue(sellerId);
  if (!n.ok || !value) return null;
  const host = `_aw-verify.${n.domain}`;
  // The host field most panels want is relative to the DNS zone,
  // which is the registrable domain — for a subdomain the seller
  // actually uses (agents.yourbusiness.com, the Settings placeholder)
  // plain "_aw-verify" created the record on the apex instead and
  // verification could never pass. Guess the zone (last two labels,
  // three for known second-level suffixes like co.uk / com.pk) and
  // give the relative host for that zone; the full host is always
  // shown too for panels that want it.
  const labels = n.domain.split('.');
  const secondLevel = new Set(['co.uk', 'org.uk', 'com.pk', 'org.pk', 'net.pk', 'com.au', 'co.nz', 'com.bd', 'co.in', 'com.ng', 'co.za', 'com.br', 'com.tr', 'co.ke']);
  const zoneLabels = labels.length > 2 && secondLevel.has(labels.slice(-2).join('.')) ? 3 : 2;
  const sub = labels.slice(0, Math.max(0, labels.length - zoneLabels)).join('.');
  const hostField = sub ? `_aw-verify.${sub}` : '_aw-verify';
  return {
    domain: n.domain,
    host,
    hostField,
    type: 'TXT',
    value,
    steps: [
      `Open the DNS settings for ${n.domain} at your domain registrar or DNS host.`,
      `Add a new TXT record with host/name "${hostField}" (full host ${host}). If your panel asks for the full host instead, enter ${host}.`,
      `Set the value to exactly: ${value}`,
      'Save, wait a few minutes for DNS to update, then run the check here.',
      'The server re-checks this record for your saved domain; on an exact match your status becomes Verified. Until that server check confirms it, the domain stays Pending — and page routing is switched on separately, so Verified alone does not make the domain serve your pages yet.',
    ],
  };
}

/**
 * Parse TXT values out of a DNS-over-HTTPS JSON answer (dns.google shape).
 * Pure and defensive: unknown shapes yield []. Handles the standard
 * quoted form ("..."), chunked strings ("part1" "part2" — joined, per
 * RFC 1035 character-strings), escaped quotes/backslashes inside quotes,
 * and unquoted data. Only type-16 (TXT) answers are returned.
 */
export function parseTxtAnswers(json: unknown): string[] {
  if (!json || typeof json !== 'object') return [];
  const answer = (json as { Answer?: unknown }).Answer;
  if (!Array.isArray(answer)) return [];
  const values: string[] = [];
  for (const entry of answer) {
    if (!entry || typeof entry !== 'object') continue;
    const { type, data } = entry as { type?: unknown; data?: unknown };
    if (type !== 16 || typeof data !== 'string') continue;
    values.push(unquoteTxtData(data));
  }
  return values;
}

function unquoteTxtData(data: string): string {
  const trimmed = data.trim();
  if (!trimmed.includes('"')) return trimmed;
  const chunks: string[] = [];
  let current: string | null = null;
  for (let i = 0; i < trimmed.length; i += 1) {
    const ch = trimmed[i];
    if (current === null) {
      if (ch === '"') current = '';
      continue; // whitespace between chunks
    }
    if (ch === '\\' && i + 1 < trimmed.length) {
      current += trimmed[i + 1];
      i += 1;
    } else if (ch === '"') {
      chunks.push(current);
      current = null;
    } else {
      current += ch;
    }
  }
  if (current !== null) chunks.push(current); // unterminated quote: keep what we have
  return chunks.join('');
}

/** Exact (case-sensitive) token match — the seller id must match as issued. */
export function txtValuesMatch(values: string[], expected: string): boolean {
  if (!expected) return false;
  return values.some((v) => v.trim() === expected);
}

export interface CheckDomainTxtOptions {
  /** Injectable for tests; defaults to global fetch. */
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  /** DNS-over-HTTPS JSON resolver base; defaults to dns.google. */
  resolverUrl?: string;
}

/**
 * Look up the verification TXT record via DNS-over-HTTPS.
 * - 'found'     — the exact expected value is published (control proven
 *                 to this browser only; DB status must stay 'pending').
 * - 'not_found' — DNS answered but the record/value is not there yet
 *                 (including NXDOMAIN for the _aw-verify host).
 * - 'error'     — invalid input, missing sellerId, network failure,
 *                 timeout, or a resolver error. Never reports 'found'
 *                 on a failure.
 */
export async function checkDomainTxt(
  domainInput: string,
  sellerId: string,
  opts: CheckDomainTxtOptions = {},
): Promise<DomainCheckResult> {
  const expected = expectedTxtValue(sellerId);
  const n = normalizeDomain(domainInput);
  if (!n.ok) {
    return { state: 'error', domain: '', host: '', expected, foundValues: [], detail: n.error };
  }
  const host = `_aw-verify.${n.domain}`;
  if (!expected) {
    return {
      state: 'error', domain: n.domain, host, expected, foundValues: [],
      detail: 'No seller account id available, so no verification value can be checked.',
    };
  }
  const fetchFn = opts.fetchFn ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return {
      state: 'error', domain: n.domain, host, expected, foundValues: [],
      detail: 'DNS check is not available in this browser.',
    };
  }
  const resolver = opts.resolverUrl ?? 'https://dns.google/resolve';
  const url = `${resolver}?name=${encodeURIComponent(host)}&type=TXT`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeoutMs ?? 8000);
  let json: unknown;
  try {
    const res = await fetchFn(url, {
      headers: { accept: 'application/dns-json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      return {
        state: 'error', domain: n.domain, host, expected, foundValues: [],
        detail: `DNS lookup failed (HTTP ${res.status}). Try again in a moment.`,
      };
    }
    json = await res.json();
  } catch {
    return {
      state: 'error', domain: n.domain, host, expected, foundValues: [],
      detail: 'DNS lookup could not be completed (network or timeout). Try again.',
    };
  } finally {
    clearTimeout(timer);
  }
  const status = (json as { Status?: unknown })?.Status;
  if (status === 3) {
    // NXDOMAIN: the _aw-verify host does not exist yet.
    return {
      state: 'not_found', domain: n.domain, host, expected, foundValues: [],
      detail: `No DNS record found at ${host} yet. Add the TXT record, wait a few minutes, then check again.`,
    };
  }
  if (typeof status !== 'number') {
    // A 200 reply without a DNS Status is not a DNS answer at all
    // (proxy/error page shape) — reporting "record not found" sent
    // the seller to fix a record that may already be correct.
    return {
      state: 'error', domain: n.domain, host, expected, foundValues: [],
      detail: 'DNS lookup returned an unexpected reply. Try again in a moment.',
    };
  }
  if (status !== 0) {
    return {
      state: 'error', domain: n.domain, host, expected, foundValues: [],
      detail: `DNS resolver returned an error (status ${status}). Try again in a moment.`,
    };
  }
  const foundValues = parseTxtAnswers(json);
  if (txtValuesMatch(foundValues, expected)) {
    return {
      state: 'found', domain: n.domain, host, expected, foundValues,
      detail: 'DNS record found — pending platform activation. Your domain is not live yet; it stays Pending until activation is complete.',
    };
  }
  return {
    state: 'not_found', domain: n.domain, host, expected, foundValues,
    detail: foundValues.length
      ? `A TXT record exists at ${host}, but it does not match the expected value. Check the value and try again.`
      : `No TXT record found at ${host} yet. Add the record, wait a few minutes for DNS to update, then check again.`,
  };
}

/** Honest status line for the Settings UI. Never says live/verified. */
export function domainCheckLabel(result: DomainCheckResult | null): string {
  if (!result) return 'Pending verification';
  if (result.state === 'found') return 'DNS record found — pending platform activation';
  if (result.state === 'not_found') return 'Pending verification — DNS record not found yet';
  return 'Pending verification — check could not be completed';
}

// ---------- server-side verification (domain-verify Edge Function) ----------

export type ServerDomainCheckState = 'verified' | 'already_verified' | 'not_found';

export interface ServerDomainCheckResult {
  state: ServerDomainCheckState;
  domain: string;
  host: string;
  /** 'verified' only when the server confirmed the record and saved it. */
  domainStatus: 'pending' | 'verified';
  detail: string;
  checkedAt?: string;
}

/**
 * Parse a domain-verify Edge Function 200 reply. Pure and defensive:
 * anything that is not a well-formed result for one of the three states
 * yields null, and a 'verified' claim is only honoured when the server
 * also reports domainStatus 'verified' — a malformed or spoofed-shaped
 * reply can never make the UI show Verified.
 */
export function parseServerDomainCheck(reply: unknown): ServerDomainCheckResult | null {
  if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return null;
  const r = reply as Record<string, unknown>;
  const state = r.state;
  if (state !== 'verified' && state !== 'already_verified' && state !== 'not_found') return null;
  const domainStatus = r.domainStatus === 'verified' ? 'verified' : 'pending';
  if (state !== 'not_found' && domainStatus !== 'verified') return null;
  if (state === 'not_found' && domainStatus !== 'pending') return null;
  return {
    state,
    domain: typeof r.domain === 'string' ? r.domain : '',
    host: typeof r.host === 'string' ? r.host : '',
    domainStatus,
    detail: typeof r.detail === 'string' && r.detail
      ? r.detail
      : state === 'not_found'
        ? 'No matching DNS record found yet. Your domain stays Pending.'
        : 'Domain verified — DNS control confirmed on the server. Page routing is switched on separately, so keep using your current link until we confirm the domain serves your pages.',
    ...(typeof r.checkedAt === 'string' && r.checkedAt ? { checkedAt: r.checkedAt } : {}),
  };
}

/** Status line for a server result. Verified is about DNS control only —
 *  never claims the domain serves pages yet. */
export function serverDomainCheckLabel(result: ServerDomainCheckResult): string {
  if (result.state === 'verified') return 'Verified — DNS control confirmed on the server';
  if (result.state === 'already_verified') return 'Verified — already confirmed on the server';
  return 'Pending verification — DNS record not found yet';
}
