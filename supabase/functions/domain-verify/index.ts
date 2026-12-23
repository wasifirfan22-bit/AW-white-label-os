// @ts-nocheck -- Deno Edge Function: Deno globals are not in the app tsconfig
// (which only includes src/ + vite.config.ts), so this file is type-checked
// separately with a Deno shim. Runtime is Supabase Edge Functions (Deno).
//
// domain-verify — server-side custom-domain activation.
//
// The browser DNS check (src/lib/domainVerify.ts) only proves control to
// the seller's own browser; it can never write domain_status='verified'
// (the delta14 guard resets any client-written 'verified' to 'pending').
// This function is the server-side step: it resolves the seller from the
// signed-in JWT, reads that seller's SAVED custom domain from
// seller_branding, re-checks the _aw-verify TXT record over
// DNS-over-HTTPS, and only on an exact token match updates
// domain_status to 'verified' with the service role (which the delta14
// guard deliberately lets through). No match, no write to the status —
// the domain stays 'pending'. Verified means DNS control is confirmed
// and saved; it does NOT route the domain to the seller's pages, and
// nothing here claims the domain serves traffic yet.
//
// Deploy (JWT verification ON — the gateway verifies the JWT, and this
// function additionally resolves it to a real signed-in user, rejecting
// the public anon key):
//   supabase functions deploy domain-verify
//
// Secrets: none to set. SUPABASE_URL / SUPABASE_ANON_KEY /
// SUPABASE_SERVICE_ROLE_KEY are injected by Supabase automatically; the
// service-role key is used only inside this function for the status
// write and must never ship to the browser.
//
// SQL: supabase/delta17c_domain.sql adds
// seller_branding.domain_last_checked_at, used for the durable
// minimum-interval guard below. The function also works before that
// delta runs (it retries without the column and relies on the in-memory
// limit), but run the delta so the guard survives cold starts.
//
// Contract (POST JSON, Authorization: Bearer <signed-in user JWT>):
//   {} or { action: 'verify' }
//   200 { state: 'verified' | 'already_verified' | 'not_found',
//         domain, host, expected, foundValues, domainStatus,
//         detail, checkedAt }
//   400 { error, code: 'bad_request' | 'no_domain' |
//         'invalid_saved_domain' }
//   401 { error, code: 'unauthorized' }     (missing/invalid/anon JWT)
//   403 { error, code: 'no_seller' }        (no active seller row)
//   405 { error, code: 'method_not_allowed' }
//   409 { error, code: 'domain_changed' }   (saved domain changed
//                                            mid-check; nothing written)
//   413 { error, code: 'payload_too_large' } (body over 2 KB)
//   429 { error, code: 'rate_limited' }      (+ Retry-After header)
//   502 { error, code: 'db_error' | 'auth_check_failed' | 'dns_error' }
//   503 { error, code: 'not_configured' }    (server env missing)
//
// Identity + target: the seller is resolved from the JWT user id only
// (sellers.user_id = auth uid, status active — mirrors my_seller_id()),
// and the domain checked is the one saved on that seller's
// seller_branding row. Any seller_id / domain in the request body is
// ignored on purpose, so one seller can never verify (or probe) another
// seller's domain, and a browser can never substitute a domain it
// controls for the saved one.
//
// SSRF: the only outbound requests are to two fixed DNS-over-HTTPS
// endpoints (dns.google, then cloudflare-dns.com as fallback) with the
// validated _aw-verify host as an encoded query parameter. No
// caller-supplied URL is ever fetched.

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', ...extraHeaders },
  });
}

// --- domain verification (pure helpers; tests extract this) ---
// Written without type annotations so the Node test can evaluate the exact
// source. Keep it that way. normalizeDomainValue mirrors
// src/lib/domainVerify.ts normalizeDomain (the client copy); the server
// re-validates the saved value instead of trusting that the client did.
const DOH_ENDPOINTS = [
  'https://dns.google/resolve',
  'https://cloudflare-dns.com/dns-query',
];
const MIN_CHECK_INTERVAL_MS = 30_000;
const RATE_LIMIT_MAX_REQUESTS = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_BODY_BYTES = 2 * 1024;
const MAX_TRACKED_IPS = 10_000;

function normalizeDomainValue(input) {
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
  // Client parity: real TLDs are letters only (or punycode xn--…);
  // reserved TLDs can never carry a public TXT record, so the saved
  // value is invalid, not a DNS not-found the seller chases.
  const reservedTlds = new Set(['local', 'test', 'invalid', 'example', 'internal', 'onion', 'localhost']);
  if (tld.length < 2 || (!/^[a-z]+$/.test(tld) && !tld.startsWith('xn--')) || reservedTlds.has(tld)) {
    return { ok: false, error: 'Enter a full public domain, e.g. example.com' };
  }
  return { ok: true, domain: s };
}

function expectedTxtValue(sellerId) {
  const id = typeof sellerId === 'string' ? sellerId.trim() : '';
  return id ? `aw-verify=${id}` : '';
}

// Fixed endpoints only — the host is data in an encoded query parameter,
// never part of the authority, so a saved domain cannot redirect this
// request anywhere (no SSRF surface).
function dohUrlsForHost(host) {
  return DOH_ENDPOINTS.map(
    (base) => `${base}?name=${encodeURIComponent(host)}&type=TXT`,
  );
}

function unquoteTxtData(data) {
  const trimmed = data.trim();
  if (!trimmed.includes('"')) return trimmed;
  const chunks = [];
  let current = null;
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

// TXT values from a DNS-over-HTTPS JSON answer (dns.google / Cloudflare
// shape). Only type-16 (TXT) answers; unknown shapes yield [].
function parseTxtAnswers(json) {
  if (!json || typeof json !== 'object') return [];
  const answer = json.Answer;
  if (!Array.isArray(answer)) return [];
  const values = [];
  for (const entry of answer) {
    if (!entry || typeof entry !== 'object') continue;
    if (entry.type !== 16 || typeof entry.data !== 'string') continue;
    values.push(unquoteTxtData(entry.data).slice(0, 1000));
    if (values.length >= 20) break;
  }
  return values;
}

// Exact (case-sensitive) token match — the seller id must match as issued.
function txtValuesMatch(values, expected) {
  if (!expected) return false;
  return values.some((v) => typeof v === 'string' && v.trim() === expected);
}

// Classify one resolver answer. 'error' means the resolver itself failed
// (SERVFAIL etc.) and the caller may try the fallback endpoint;
// NXDOMAIN / empty / wrong value are a real 'not_found' answer.
function classifyDohAnswer(json, expected) {
  const status = json && typeof json === 'object' ? json.Status : undefined;
  if (status === 3) return { state: 'not_found', foundValues: [] }; // NXDOMAIN
  // A 200 reply without a numeric DNS Status is not a DNS answer
  // (proxy/error-page shape): 'error' tries the fallback resolver
  // instead of telling the seller their record is missing.
  if (typeof status !== 'number' || status !== 0) {
    return { state: 'error', foundValues: [] };
  }
  const foundValues = parseTxtAnswers(json);
  return {
    state: txtValuesMatch(foundValues, expected) ? 'found' : 'not_found',
    foundValues,
  };
}

// Durable minimum interval between checks for one seller, from
// seller_branding.domain_last_checked_at (delta17c). Missing/invalid
// timestamps never block — the in-memory limit below still applies.
function minIntervalDecision(lastCheckedAt, now) {
  const last = typeof lastCheckedAt === 'string' ? Date.parse(lastCheckedAt) : NaN;
  if (!Number.isFinite(last)) return { allowed: true, retryAfterSeconds: 0 };
  const elapsed = now - last;
  if (elapsed >= MIN_CHECK_INTERVAL_MS) return { allowed: true, retryAfterSeconds: 0 };
  return {
    allowed: false,
    // Cap: a future/skewed stamp must not lock checks for hours.
    retryAfterSeconds: Math.min(30, Math.max(1, Math.ceil((MIN_CHECK_INTERVAL_MS - elapsed) / 1000))),
  };
}

// Per-isolate, best-effort IP limit — same pattern as seller-keys /
// gemini-proxy: counters live in memory, reset on cold start, and are
// NOT a distributed limit. The durable guard is minIntervalDecision.
function clientIp(headers) {
  const raw = headers.get('cf-connecting-ip') || headers.get('x-forwarded-for') || '';
  let ip = String(raw).split(',')[0].trim().toLowerCase();
  const v4WithPort = ip.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
  if (v4WithPort) ip = v4WithPort[1];
  if (!ip || ip.length > 45 || !/^[0-9a-f:.]+$/.test(ip)) return 'unknown';
  return ip;
}

let lastRatePruneAt = 0;
function checkRateLimit(store, ip, now) {
  const cutoff = now - RATE_LIMIT_WINDOW_MS;
  let stamps = store.get(ip);
  if (stamps) {
    stamps = stamps.filter((t) => t > cutoff);
    if (stamps.length === 0) store.delete(ip);
    else store.set(ip, stamps);
  }
  if (!stamps || stamps.length === 0) {
    if (store.size >= MAX_TRACKED_IPS) {
      if (now - lastRatePruneAt >= 1000) {
        lastRatePruneAt = now;
        for (const [key, list] of store) {
          const fresh = list.filter((t) => t > cutoff);
          if (fresh.length === 0) store.delete(key);
          else store.set(key, fresh);
        }
      }
      // Still full of active buckets: fail closed for new IPs instead
      // of growing the store past its cap under a distinct-IP flood.
      if (store.size >= MAX_TRACKED_IPS) {
        return { allowed: false, retryAfterSeconds: 60 };
      }
    }
    stamps = [];
    store.set(ip, stamps);
  }
  if (stamps.length >= RATE_LIMIT_MAX_REQUESTS) {
    const retryAfterSeconds = Math.max(1, Math.ceil((stamps[0] + RATE_LIMIT_WINDOW_MS - now) / 1000));
    return { allowed: false, retryAfterSeconds };
  }
  stamps.push(now);
  return { allowed: true, retryAfterSeconds: 0 };
}

function payloadTooLarge(contentLengthRaw, byteLength) {
  const declared = Number.parseInt(String(contentLengthRaw ?? ''), 10);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return true;
  if (typeof byteLength === 'number' && byteLength > MAX_BODY_BYTES) return true;
  return false;
}
// --- end domain verification ---

const rateLimitStore = new Map();
// One in-flight check per seller per isolate, so a double-click (or two
// tabs) cannot race two DNS checks / two status writes.
const inFlightSellers = new Set();

// ---------- database (service role, REST — same pattern as the other
// Phase 2 functions; no imports so the file deploys via the dashboard) ---

interface DbConfig {
  url: string;
  serviceKey: string;
  anonKey: string;
}

function dbConfig(): DbConfig | null {
  const url = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey, anonKey };
}

async function dbFetch(
  db: DbConfig,
  path: string,
  init: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<{ ok: boolean; status: number; data: unknown }> {
  try {
    const headers: Record<string, string> = {
      apikey: db.serviceKey,
      Authorization: `Bearer ${db.serviceKey}`,
      'Content-Type': 'application/json',
    };
    if (init.prefer) headers.Prefer = init.prefer;
    const res = await fetch(`${db.url}/rest/v1/${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(8000),
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

// One DoH lookup against the fixed endpoints: primary first, fallback
// only when the primary itself errors (network / HTTP / resolver error).
// A real answer (found, NXDOMAIN, wrong value) is final.
async function lookupTxt(
  host: string,
  expected: string,
): Promise<{ state: 'found' | 'not_found' | 'error'; foundValues: string[] }> {
  for (const url of dohUrlsForHost(host)) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const res = await fetch(url, {
        headers: { accept: 'application/dns-json' },
        signal: controller.signal,
      });
      if (!res.ok) continue;
      const dohText = await res.text();
      if (dohText.length > 256 * 1024) continue;
      const classified = classifyDohAnswer(JSON.parse(dohText), expected);
      if (classified.state !== 'error') return classified;
    } catch {
      // Network/timeout on this endpoint — try the next fixed endpoint.
    } finally {
      clearTimeout(timer);
    }
  }
  return { state: 'error', foundValues: [] };
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed. Use POST.', code: 'method_not_allowed' }, 405);
  }

  // Auth: a Bearer JWT is required; it is resolved to a real signed-in
  // user below, which rejects the public anon key. Never log the header.
  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.toLowerCase().startsWith('bearer ') || authorization.trim().length <= 7) {
    return json({ error: 'Authorization header required.', code: 'unauthorized' }, 401);
  }

  if (payloadTooLarge(req.headers.get('Content-Length'), null)) {
    return json({ error: `Request body is too large (max ${MAX_BODY_BYTES} bytes).`, code: 'payload_too_large' }, 413);
  }

  const rate = checkRateLimit(rateLimitStore, clientIp(req.headers), Date.now());
  if (!rate.allowed) {
    return json(
      { error: 'Too many requests. Please wait and try again.', code: 'rate_limited' },
      429,
      { 'Retry-After': String(rate.retryAfterSeconds) },
    );
  }

  const db = dbConfig();
  if (!db) {
    return json(
      { error: 'Domain verification is not configured on the server yet.', code: 'not_configured' },
      503,
    );
  }

  // Body is optional and carries no authority: only an optional
  // action:'verify' is read. seller_id / domain fields are ignored —
  // identity comes from the JWT and the domain from the saved row.
  try {
    const rawText = await req.text();
    if (payloadTooLarge(null, new TextEncoder().encode(rawText).length)) {
      return json({ error: `Request body is too large (max ${MAX_BODY_BYTES} bytes).`, code: 'payload_too_large' }, 413);
    }
    if (rawText.trim()) {
      const body = JSON.parse(rawText) as Record<string, unknown>;
      if (!body || typeof body !== 'object' || Array.isArray(body)) {
        return json({ error: 'Request body must be a JSON object.', code: 'bad_request' }, 400);
      }
      const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
      if (action && action !== 'verify') {
        return json({ error: "action must be 'verify'.", code: 'bad_request' }, 400);
      }
    }
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
  }

  // Resolve the JWT to a real signed-in user (anon key has no user id).
  let userId = '';
  try {
    const userRes = await fetch(`${db.url}/auth/v1/user`, {
      headers: { apikey: db.anonKey || db.serviceKey, Authorization: authorization },
      signal: AbortSignal.timeout(8000),
    });
    if (!userRes.ok) return json({ error: 'Invalid or expired session.', code: 'unauthorized' }, 401);
    const user = (await userRes.json()) as { id?: string; role?: string };
    if (!user.id || user.role === 'anon') {
      return json({ error: 'A signed-in seller session is required.', code: 'unauthorized' }, 401);
    }
    userId = user.id;
  } catch {
    return json({ error: 'Could not verify the session. Please try again.', code: 'auth_check_failed' }, 502);
  }

  // The caller's own active seller row (mirrors public.my_seller_id()).
  const sellerRes = await dbFetch(
    db,
    `sellers?select=id,expires_at&user_id=eq.${encodeURIComponent(userId)}&status=eq.active&limit=1`,
  );
  if (!sellerRes.ok) {
    console.warn('[domain-verify] seller lookup failed with status', sellerRes.status);
    return json({ error: 'Could not load your seller account. Please try again.', code: 'db_error' }, 502);
  }
  const seller = Array.isArray(sellerRes.data)
    ? (sellerRes.data[0] as { id?: string; expires_at?: string | null } | undefined)
    : undefined;
  if (!seller?.id) {
    return json({ error: 'No active seller account for this session.', code: 'no_seller' }, 403);
  }
  // Expiry is enforced server-side too (mirrors public.seller_is_live):
  // an expired seller gets an honest 403, not working features.
  if (seller.expires_at && new Date(seller.expires_at).getTime() <= Date.now()) {
    return json({ error: 'Your seller account has expired. Please renew to continue.', code: 'seller_expired' }, 403);
  }
  const sellerId = seller.id;

  if (inFlightSellers.has(sellerId)) {
    return json(
      { error: 'A domain check is already running for your account. Please wait a few seconds.', code: 'rate_limited' },
      429,
      { 'Retry-After': '5' },
    );
  }
  inFlightSellers.add(sellerId);
  try {
    // The seller's SAVED domain + status. domain_last_checked_at comes
    // from delta17c; before that delta runs the select fails, so retry
    // without it and rely on the in-memory limit (documented above).
    interface BrandingRow {
      custom_domain?: string | null;
      domain_status?: string | null;
      domain_last_checked_at?: string | null;
    }
    let hasCheckedAtColumn = true;
    let brandingRes = await dbFetch(
      db,
      `seller_branding?select=custom_domain,domain_status,domain_last_checked_at&seller_id=eq.${encodeURIComponent(sellerId)}&limit=1`,
    );
    if (!brandingRes.ok) {
      hasCheckedAtColumn = false;
      brandingRes = await dbFetch(
        db,
        `seller_branding?select=custom_domain,domain_status&seller_id=eq.${encodeURIComponent(sellerId)}&limit=1`,
      );
    }
    if (!brandingRes.ok) {
      console.warn('[domain-verify] branding lookup failed with status', brandingRes.status);
      return json({ error: 'Could not load your saved domain. Please try again.', code: 'db_error' }, 502);
    }
    const branding = Array.isArray(brandingRes.data)
      ? (brandingRes.data[0] as BrandingRow | undefined)
      : undefined;
    const savedDomainRaw = typeof branding?.custom_domain === 'string' ? branding.custom_domain : '';
    if (!savedDomainRaw.trim()) {
      return json(
        { error: 'No custom domain is saved yet. Save your domain in Settings first, then check it.', code: 'no_domain' },
        400,
      );
    }
    const normalized = normalizeDomainValue(savedDomainRaw);
    if (!normalized.ok) {
      return json(
        { error: `Your saved domain cannot be verified (${normalized.error}) Save a valid domain in Settings, then check again.`, code: 'invalid_saved_domain' },
        400,
      );
    }
    const domain = normalized.domain;
    const host = `_aw-verify.${domain}`;
    const expected = expectedTxtValue(sellerId);
    const currentStatus = branding?.domain_status === 'verified' ? 'verified' : 'pending';
    const checkedAt = new Date().toISOString();

    // Already verified for this saved domain (the delta14 guard resets
    // the status to 'pending' if the seller changes the domain, so a
    // 'verified' row always belongs to the domain now saved). The TXT
    // record may legitimately be deleted after verification, so do not
    // re-check DNS or downgrade here.
    if (currentStatus === 'verified') {
      return json({
        state: 'already_verified',
        domain,
        host,
        expected,
        foundValues: [],
        domainStatus: 'verified',
        detail: 'This domain is already Verified — DNS control was confirmed on the server. Page routing for the domain is still being switched on, so keep using your current link until we confirm the domain serves your pages.',
        checkedAt,
      });
    }

    // Durable minimum interval between checks (delta17c timestamp).
    const interval = minIntervalDecision(
      hasCheckedAtColumn ? branding?.domain_last_checked_at : null,
      Date.now(),
    );
    if (!interval.allowed) {
      return json(
        {
          error: `Please wait ${interval.retryAfterSeconds} seconds before checking again — DNS changes need a little time to spread.`,
          code: 'rate_limited',
          retryAfterSeconds: interval.retryAfterSeconds,
        },
        429,
        { 'Retry-After': String(interval.retryAfterSeconds) },
      );
    }

    const lookup = await lookupTxt(host, expected);

    // Stamp the attempt (best effort) so the interval guard also covers
    // not-found and resolver-error checks. Guarded on the exact saved
    // domain value, so a domain changed mid-check is never stamped or
    // verified by this request.
    const stampAttempt = async (): Promise<boolean> => {
      if (!hasCheckedAtColumn) return true;
      const res = await dbFetch(
        db,
        `seller_branding?seller_id=eq.${encodeURIComponent(sellerId)}&custom_domain=eq.${encodeURIComponent(savedDomainRaw)}`,
        {
          method: 'PATCH',
          prefer: 'return=representation',
          body: { domain_last_checked_at: checkedAt },
        },
      );
      return res.ok && Array.isArray(res.data) && res.data.length > 0;
    };

    if (lookup.state === 'error') {
      await stampAttempt();
      return json(
        { error: 'The DNS lookup could not be completed right now. Your domain stays Pending — please try again in a moment.', code: 'dns_error' },
        502,
      );
    }

    if (lookup.state === 'not_found') {
      await stampAttempt();
      return json({
        state: 'not_found',
        domain,
        host,
        expected,
        foundValues: lookup.foundValues,
        domainStatus: 'pending',
        detail: lookup.foundValues.length
          ? `A TXT record exists at ${host}, but it does not match the expected value. Check the value, wait a few minutes for DNS to update, then check again. Your domain stays Pending.`
          : `No TXT record found at ${host} yet. Add the record, wait a few minutes for DNS to update, then check again. Your domain stays Pending.`,
        checkedAt,
      });
    }

    // Exact match — the only path that writes 'verified'. Service-role
    // write (delta14 guard lets the server through), guarded on the
    // exact saved domain so a mid-check domain change cannot inherit
    // this verification. custom_domain is canonicalised to the
    // normalised form the record was proven on.
    const verifyBody: Record<string, string> = {
      custom_domain: domain,
      domain_status: 'verified',
      updated_at: checkedAt,
    };
    if (hasCheckedAtColumn) verifyBody.domain_last_checked_at = checkedAt;
    const verifyRes = await dbFetch(
      db,
      `seller_branding?seller_id=eq.${encodeURIComponent(sellerId)}&custom_domain=eq.${encodeURIComponent(savedDomainRaw)}`,
      { method: 'PATCH', prefer: 'return=representation', body: verifyBody },
    );
    if (!verifyRes.ok) {
      console.warn('[domain-verify] status write failed with status', verifyRes.status);
      return json(
        { error: 'The DNS record was found, but saving the Verified status failed. Your domain stays Pending — please try again.', code: 'db_error' },
        502,
      );
    }
    if (!Array.isArray(verifyRes.data) || verifyRes.data.length === 0) {
      return json(
        { error: 'Your saved domain changed while the check was running, so nothing was verified. Check the new domain again.', code: 'domain_changed' },
        409,
      );
    }
    return json({
      state: 'verified',
      domain,
      host,
      expected,
      foundValues: lookup.foundValues,
      domainStatus: 'verified',
      detail: 'Domain verified — the server confirmed your DNS record and saved the status as Verified. Page routing for the domain is still being switched on, so keep using your current link until we confirm the domain serves your pages.',
      checkedAt,
    });
  } finally {
    inFlightSellers.delete(sellerId);
  }
});
