// @ts-nocheck -- Deno Edge Function: Deno globals are not in the app tsconfig
// (which only includes src/ + vite.config.ts), so this file is type-checked
// separately with a Deno shim. Runtime is Supabase Edge Functions (Deno).
//
// webhook-deliver — live delivery of seller webhook events (n8n / HTTP).
//
// The seller saves webhook URLs + chosen events in public.webhooks
// (Dashboard → Settings). This function is the server-side sender: the
// browser only says WHICH event happened, never where to send it. The
// destination list is loaded from the database with the service role,
// scoped to the signed-in seller, so a tampered client cannot make the
// server POST to an arbitrary URL (no client-supplied URL is ever read).
//
// Deploy (JWT verification ON — the Supabase gateway verifies the JWT, and
// this function additionally resolves it to a real signed-in user and an
// active seller row before sending anything; an anon key is not enough):
//   supabase functions deploy webhook-deliver
//
// Contract:
//   POST { event, data, test? }   event ∈ call_ended | lead_captured |
//                          booking_created | payment_paid
//                          data = plain object, ≤ 16 KB of JSON
//                          test=true marks the delivery as a test in
//                          the payload, X-AW-Test header and summary,
//                          so receivers never treat it as a real event
//   200  { event, attempted, delivered, failed,
//          results: [{ webhook_id, delivered, status, error? }] }
//        attempted = 0 means the seller has no active webhook subscribed
//        to this event — reported honestly, never as a delivery.
//   400  { error, code: 'bad_request' | 'unknown_event' | 'data_too_large' }
//   401  { error, code: 'unauthorized' }   (no / invalid / anon session)
//   403  { error, code: 'no_seller' }      (signed in, but not an active seller)
//   405  { error, code: 'method_not_allowed' }
//   502  { error, code: 'auth_check_failed' | 'db_error' }
//   503  { error, code: 'not_configured' } (SUPABASE_URL /
//                                           SUPABASE_SERVICE_ROLE_KEY unset)
//
// Each subscribed endpoint receives:
//   POST <seller's saved URL>
//   Content-Type: application/json
//   X-AW-Event: <event>
//   X-AW-Delivery: <uuid for this delivery batch>
//   X-AW-Signature: sha256=<hex>   (only when WEBHOOK_SIGNING_SECRET is set;
//                                   HMAC-SHA256 of the exact raw body —
//                                   receivers verify by recomputing it)
//   Body: { "event": ..., "created_at": <ISO time>, "data": { ... } }
//
// Safety:
//   - SSRF guard: https only, no URL credentials, public hostnames only —
//     localhost, *.local / *.internal and friends, single-label hosts and
//     every private / loopback / link-local / CGNAT / documentation /
//     multicast IP range (IPv4 and IPv6, including IPv4-mapped IPv6) are
//     refused before any request is made. Redirects are not followed, so
//     a public URL cannot bounce the POST into an internal address.
//     (Residual risk: a public hostname whose DNS answer is a private IP
//     — DNS rebinding — is not resolved/checked here; the literal-host
//     guard plus no-redirect covers the stored-URL cases.)
//   - The platform's own Supabase host is refused as a target, so a
//     webhook can never loop back into these Edge Functions.
//   - Secret-looking keys (password, api key, token, …) are stripped from
//     `data` recursively before sending; the signing secret and the
//     service-role key never appear in any response or log line, and
//     result rows carry only the webhook id — never the URL, which can
//     itself contain a secret path segment.
//   - Per-endpoint timeout 8s; at most 20 endpoints per event (the
//     event filter runs in the query, before the limit, so subscribed
//     endpoints are never crowded out by unsubscribed rows).
//   - Per-seller rate limit 30 deliveries/minute (in-memory,
//     per-isolate, best-effort — not a durable quota) and a 64 KB cap
//     on reading each endpoint's response body.
//   - A best-effort audit row (provider 'seller_webhook', summary only —
//     no customer data) is written to public.webhook_events when that
//     table exists; delivery results never depend on it.

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// Must stay in sync with src/lib/webhooks.ts WEBHOOK_DELIVERY_EVENTS and
// the Dashboard event picker. booking_created is newer than the original
// three — rows only match it once the picker offers it.
const ALLOWED_EVENTS = ['call_ended', 'lead_captured', 'booking_created', 'payment_paid'];

const MAX_DATA_JSON_CHARS = 16384;
const MAX_WEBHOOKS_PER_EVENT = 20;
const MAX_RESPONSE_BYTES = 64 * 1024;
const RATE_LIMIT_PER_MINUTE = 30;
const rateStore = new Map<string, number[]>();

function checkSellerRate(sellerId: string): boolean {
  const now = Date.now();
  const stamps = (rateStore.get(sellerId) ?? []).filter((t) => t > now - 60_000);
  if (stamps.length >= RATE_LIMIT_PER_MINUTE) {
    rateStore.set(sellerId, stamps);
    return false;
  }
  if (!rateStore.has(sellerId) && rateStore.size >= 10000) {
    for (const [k, v] of rateStore) {
      if (v.every((t) => t <= now - 60_000)) rateStore.delete(k);
    }
    if (rateStore.size >= 10000) return false;
  }
  stamps.push(now);
  rateStore.set(sellerId, stamps);
  return true;
}
const DELIVERY_TIMEOUT_MS = 8000;

// Keys that must never leave in a webhook payload, however the caller
// built `data`. Matched case-insensitively against the whole key name
// after removing _ and - (so api_key, apiKey-style variants and
// access-token all match).
const SECRET_KEY_NAMES = new Set([
  'password', 'passwd', 'secret', 'apikey', 'accesstoken', 'refreshtoken',
  'authorization', 'servicerolekey', 'signingsecret', 'token', 'privatekey',
  // Exact names only (substring would kill author/authority): auth
  // headers, session ids and payment secrets never leave in a payload
  // (client scrub parity, gap-hunt 2026-12-23at).
  'auth', 'bearer', 'session', 'sessionid', 'otp', 'pin', 'cvv', 'cvc',
  'cardnumber', 'creditcard', 'cardno',
]);
// Substring match too: seller_api_key_backup, xAuthToken, clientSecret
// and friends must not slip past an exact-name list.
const SECRET_KEY_SUBSTRINGS = [
  'password', 'passwd', 'secret', 'apikey', 'accesstoken', 'refreshtoken',
  'authorization', 'servicerole', 'signingsecret', 'privatekey',
  'credential', 'cookie', 'sessiontoken', 'bearertoken', 'accesskey',
];

function isSecretKey(normalised: string): boolean {
  return SECRET_KEY_NAMES.has(normalised)
    || SECRET_KEY_SUBSTRINGS.some((part) => normalised.includes(part))
    || normalised.endsWith('token');
}

// Secret-looking string VALUES are redacted wherever they hide
// (a note field quoting a key must not leave either).
function scrubSecretValue(value: string): string {
  return value
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/AQ\.[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/sk_(live|test)_[0-9A-Za-z]{8,}/g, '[redacted]')
    .replace(/(rk|whsec)_(live|test)?_?[0-9A-Za-z]{8,}/g, '[redacted]')
    .replace(/eyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{5,}/g, '[redacted]')
    .replace(/Bearer\s+[0-9A-Za-z._-]{10,}/gi, 'Bearer [redacted]')
    // Other providers' key shapes quoted in a note field, and secret
    // query params in a URL value (client scrub parity, 2026-12-23at).
    .replace(/\bsk-[0-9A-Za-z_-]{16,}/g, '[redacted]')
    .replace(/\bgh[pousr]_[0-9A-Za-z]{16,}/g, '[redacted]')
    .replace(/\bgithub_pat_[0-9A-Za-z_]{16,}/g, '[redacted]')
    .replace(/\bxox[baprs]-[0-9A-Za-z-]{10,}/g, '[redacted]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[redacted]')
    .replace(/\bBasic\s+[0-9A-Za-z+/]{8,}={0,2}(?![0-9A-Za-z+/=])/g, 'Basic [redacted]')
    .replace(/([?&](?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password)=)[^&\s]+/gi, '$1[redacted]');
}

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', ...extra },
  });
}

function notConfigured(what: string): Response {
  return json({ error: `${what} is not configured on the server yet.`, code: 'not_configured' }, 503);
}

// ---------- SSRF guard (mirrored in src/lib/webhooks.ts) ----------

function isPrivateIpv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 "this host"
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 IETF special
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast + reserved + 255.255.255.255
  return false;
}

function parseIpv4(host: string): number[] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    octets.push(n);
  }
  return octets;
}

/** Expand an IPv6 literal (brackets already stripped) to 8 groups, or null. */
function parseIpv6(host: string): number[] | null {
  let text = host.toLowerCase();
  // Embedded IPv4 tail, e.g. ::ffff:127.0.0.1 (URL parser usually rewrites
  // this to hex groups, but handle both shapes).
  const v4Tail = text.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4Tail) {
    const octets = parseIpv4(v4Tail[1]);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    text = `${text.slice(0, text.length - v4Tail[1].length)}${hi}:${lo}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (side === '') return [];
    const groups: number[] = [];
    for (const part of side.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
    return groups;
  };
  const left = parseSide(halves[0]);
  const right = halves.length === 2 ? parseSide(halves[1]) : [];
  if (left === null || right === null) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array(missing).fill(0), ...right];
}

function isPrivateIpv6(groups: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  const head = [g0, g1, g2, g3, g4, g5];
  if (groups.every((g) => g === 0)) return true; // :: unspecified
  if (head.every((g) => g === 0) && g6 === 0 && g7 === 1) return true; // ::1 loopback
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 unique-local
  if ((g0 & 0xff00) === 0xff00) return true; // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentation
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // 100::/64 discard
  // IPv4-mapped / NAT64-embedded IPv4: judge the embedded address.
  // Covers ::ffff:a.b.c.d, deprecated IPv4-compatible ::a.b.c.d,
  // NAT64 well-known 64:ff9b::/96 and local-use 64:ff9b:1::/48, and
  // 6to4 2002:<ipv4>:: — all can otherwise smuggle a private target.
  const mapped = head.slice(0, 5).every((g) => g === 0) && g5 === 0xffff;
  // Deprecated IPv4-compatible ::a.b.c.d — never a legitimate public
  // webhook target, whatever the embedded address claims.
  if (head.every((g) => g === 0)) return true;
  const nat64WellKnown = g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (mapped || nat64WellKnown) {
    return isPrivateIpv4([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  }
  // NAT64 local-use 64:ff9b:1::/48 embeds the IPv4 in the next groups.
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) {
    return isPrivateIpv4([g3 >> 8, g3 & 0xff, g4 >> 8, g4 & 0xff]);
  }
  if (g0 === 0x2002) {
    return isPrivateIpv4([g1 >> 8, g1 & 0xff, g2 >> 8, g2 & 0xff]);
  }
  return false;
}

const BLOCKED_HOST_SUFFIXES = [
  '.localhost', '.local', '.internal', '.intranet', '.home', '.corp',
  '.lan', '.onion',
];

/**
 * True only for a public https URL that is safe to POST to server-side.
 * The URL parser normalises exotic IPv4 spellings (0x7f000001, 2130706433,
 * 0177.0.0.1, 127.1) to dotted quads before we check them.
 */
function isSafeWebhookUrl(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  let host = url.hostname.toLowerCase();
  host = host.replace(/\.+$/, '');
  if (!host || host === 'localhost') return false;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return false;
  if (host.startsWith('[') && host.endsWith(']')) {
    const groups = parseIpv6(host.slice(1, -1));
    return groups !== null && !isPrivateIpv6(groups);
  }
  const ipv4 = parseIpv4(host);
  if (ipv4) return !isPrivateIpv4(ipv4);
  // A public endpoint needs a real domain name — single-label hosts are
  // intranet names (e.g. "metadata", "instance-data"), never public.
  if (!host.includes('.')) return false;
  return true;
}

// ---------- payload hygiene ----------

function scrubSecrets(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') return scrubSecretValue(value);
  // Deeply nested JSON (still under the size cap) must not blow the
  // stack and 500 the delivery.
  if (depth > 20) return '[truncated]';
  if (Array.isArray(value)) return value.map((v) => scrubSecrets(v, depth + 1));
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      const normalised = key.toLowerCase().replace(/[^a-z0-9]/g, '');
      if (isSecretKey(normalised)) continue;
      out[key] = scrubSecrets(v, depth + 1);
    }
    return out;
  }
  return value;
}

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(signature))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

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
  init: { method?: string; body?: unknown } = {},
): Promise<{ ok: boolean; status: number; data: unknown }> {
  try {
    const res = await fetch(`${db.url}/rest/v1/${path}`, {
      method: init.method ?? 'GET',
      headers: {
        apikey: db.serviceKey,
        Authorization: `Bearer ${db.serviceKey}`,
        'Content-Type': 'application/json',
      },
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

interface WebhookRow {
  id: string;
  url: string;
  events: string[] | null;
  active: boolean;
}

interface DeliveryResult {
  webhook_id: string;
  delivered: boolean;
  status: number | null;
  error?: 'blocked_url' | 'timeout' | 'network' | 'http_error';
}

async function deliverOne(
  webhook: WebhookRow,
  bodyText: string,
  headers: Record<string, string>,
  ownHost: string,
): Promise<DeliveryResult> {
  if (!isSafeWebhookUrl(webhook.url)) {
    return { webhook_id: webhook.id, delivered: false, status: null, error: 'blocked_url' };
  }
  // Never POST back into this platform's own Supabase project (loop /
  // amplification through another Edge Function).
  try {
    if (ownHost && new URL(webhook.url).hostname.toLowerCase() === ownHost) {
      return { webhook_id: webhook.id, delivered: false, status: null, error: 'blocked_url' };
    }
  } catch {
    return { webhook_id: webhook.id, delivered: false, status: null, error: 'blocked_url' };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), DELIVERY_TIMEOUT_MS);
  try {
    const res = await fetch(webhook.url, {
      method: 'POST',
      headers,
      body: bodyText,
      // A 3xx is reported, not followed — following it could bounce the
      // POST to an internal address the guard already refused.
      redirect: 'manual',
      signal: controller.signal,
    });
    // Drain the body (capped) so the connection can close; contents
    // are never echoed back. An endpoint streaming forever is cut
    // off at MAX_RESPONSE_BYTES instead of being read without bound.
    try {
      const reader = res.body?.getReader();
      if (reader) {
        let read = 0;
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          read += value?.byteLength ?? 0;
          if (read > MAX_RESPONSE_BYTES) {
            await reader.cancel().catch(() => {});
            break;
          }
        }
      }
    } catch {
      // Body read failure never changes the delivery verdict.
    }
    if (res.status >= 200 && res.status < 300) {
      return { webhook_id: webhook.id, delivered: true, status: res.status };
    }
    return { webhook_id: webhook.id, delivered: false, status: res.status, error: 'http_error' };
  } catch (err) {
    const timedOut = err instanceof Error && err.name === 'AbortError';
    return {
      webhook_id: webhook.id,
      delivered: false,
      status: null,
      error: timedOut ? 'timeout' : 'network',
    };
  } finally {
    clearTimeout(timeout);
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed. Use POST.', code: 'method_not_allowed' }, 405);
  }

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.toLowerCase().startsWith('bearer ') || authorization.trim().length <= 7) {
    return json({ error: 'Authorization header required.', code: 'unauthorized' }, 401);
  }

  const db = dbConfig();
  if (!db) return notConfigured('Webhook delivery database access (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)');

  // Resolve the JWT to a real signed-in user. The gateway verified the
  // signature; this step rejects the anon key (role 'anon', no user id),
  // which must never be able to fire a seller's webhooks.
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

  let body: Record<string, unknown>;
  try {
    const declared = Number.parseInt(req.headers.get('Content-Length') ?? '', 10);
    if (Number.isFinite(declared) && declared > 64 * 1024) {
      return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
    }
    const rawText = await req.text();
    if (new TextEncoder().encode(rawText).length > 64 * 1024) {
      return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
    }
    body = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
  }

  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Request body must be a JSON object.', code: 'bad_request' }, 400);
  }
  const event = typeof body.event === 'string' ? body.event.trim() : '';
  if (!ALLOWED_EVENTS.includes(event)) {
    return json(
      { error: `event must be one of: ${ALLOWED_EVENTS.join(', ')}.`, code: 'unknown_event' },
      400,
    );
  }
  const rawData = body.data === undefined ? {} : body.data;
  if (!rawData || typeof rawData !== 'object' || Array.isArray(rawData)) {
    return json({ error: 'data must be a JSON object.', code: 'bad_request' }, 400);
  }
  const isTest = body.test === true;
  const data = scrubSecrets(rawData) as Record<string, unknown>;
  if (JSON.stringify(data).length > MAX_DATA_JSON_CHARS) {
    return json(
      { error: `data is too large (max ${MAX_DATA_JSON_CHARS} characters of JSON).`, code: 'data_too_large' },
      400,
    );
  }
  // NOTE: any url/urls/webhooks field in the body is ignored on purpose —
  // destinations come only from the seller's saved rows below.

  // The caller's own active seller row (mirrors public.my_seller_id()).
  const sellerRes = await dbFetch(
    db,
    `sellers?select=id,expires_at&user_id=eq.${encodeURIComponent(userId)}&status=eq.active&limit=1`,
  );
  if (!sellerRes.ok) {
    console.warn('[webhook-deliver] seller lookup failed with status', sellerRes.status);
    return json({ error: 'Could not load your seller account. Please try again.', code: 'db_error' }, 502);
  }
  const seller = Array.isArray(sellerRes.data) ? (sellerRes.data[0] as { id?: string; expires_at?: string | null } | undefined) : undefined;
  if (!seller?.id) {
    return json({ error: 'No active seller account for this session.', code: 'no_seller' }, 403);
  }
  // Expiry is enforced server-side too (mirrors public.seller_is_live):
  // an expired seller gets an honest 403, not working features.
  if (seller.expires_at && new Date(seller.expires_at).getTime() <= Date.now()) {
    return json({ error: 'Your seller account has expired. Please renew to continue.', code: 'seller_expired' }, 403);
  }

  if (!checkSellerRate(seller.id)) {
    return json(
      { error: 'Too many webhook deliveries. Please wait and try again.', code: 'rate_limited' },
      429,
      { 'Retry-After': '60' },
    );
  }

  const hooksRes = await dbFetch(
    db,
    `webhooks?select=id,url,events,active&seller_id=eq.${encodeURIComponent(seller.id)}` +
      // Filter subscribed endpoints in the query BEFORE the limit.
      `&active=is.true&events=cs.{${event}}&order=created_at.asc&limit=${MAX_WEBHOOKS_PER_EVENT}`,
  );
  if (!hooksRes.ok) {
    console.warn('[webhook-deliver] webhook lookup failed with status', hooksRes.status);
    return json({ error: 'Could not load your webhooks. Please try again.', code: 'db_error' }, 502);
  }
  const rows = (Array.isArray(hooksRes.data) ? hooksRes.data : []) as WebhookRow[];
  const targets = rows.filter(
    (row) => row && row.active === true && Array.isArray(row.events) && row.events.includes(event),
  );

  const payload = { event, test: isTest, created_at: new Date().toISOString(), data };
  const bodyText = JSON.stringify(payload);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'User-Agent': 'AW-White-Label-Hub-Webhooks/1.0',
    'X-AW-Event': event,
    'X-AW-Delivery': crypto.randomUUID(),
    ...(isTest ? { 'X-AW-Test': 'true' } : {}),
  };
  const signingSecret = (Deno.env.get('WEBHOOK_SIGNING_SECRET') ?? '').trim();
  if (signingSecret) {
    headers['X-AW-Signature'] = `sha256=${await hmacSha256Hex(signingSecret, bodyText)}`;
  }

  let ownHost = '';
  try {
    ownHost = new URL(db.url).hostname.toLowerCase();
  } catch {
    ownHost = '';
  }

  const results = await Promise.all(
    targets.map((webhook) => deliverOne(webhook, bodyText, headers, ownHost)),
  );
  const delivered = results.filter((r) => r.delivered).length;
  const summary = {
    event,
    test: isTest,
    attempted: results.length,
    delivered,
    failed: results.length - delivered,
    results,
  };

  if (results.length > 0) {
    // Best-effort audit (summary only, no customer data, no URLs). The
    // table comes from DELTA #10; if it is missing the insert simply
    // fails and the honest delivery summary above still stands.
    await dbFetch(db, 'webhook_events', {
      method: 'POST',
      body: {
        provider: 'seller_webhook',
        event_type: event,
        payload: { seller_id: seller.id, ...summary },
        processed_at: new Date().toISOString(),
      },
    }).catch(() => null);
  }

  return json(summary);
});
