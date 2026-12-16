// @ts-nocheck -- Deno Edge Function: Deno globals are not in the app tsconfig
// (which only includes src/ + vite.config.ts), so this file is type-checked
// separately with a Deno shim. Runtime is Supabase Edge Functions (Deno).
//
// gemini-proxy — Phase 2 server-side Gemini proxy.
//
// The platform Gemini key lives ONLY as the GEMINI_API_KEY Edge Function
// secret. The browser calls this function; the key is attached server-side
// (x-goog-api-key header) and never appears in any response or log line.
//
// Seller's own key: when the request carries a signed-in seller's JWT
// (not the public anon key) and that seller saved their own Gemini key
// through the seller-keys function, the stored ciphertext is decrypted
// here (AES-GCM, SELLER_SECRETS_ENCRYPTION_KEY secret — same value as on
// seller-keys) and the call runs on the seller's key. A seller who saved
// their own key is NEVER silently retried on the platform key: if their
// key cannot be decrypted or the provider rejects it, the answer is an
// honest 502 seller_key_failed so they can fix their key (their usage
// must not quietly burn platform quota). Only a seller with NO saved key
// (and anon widget/demo requests, which skip the seller lookup) use the
// platform key. A suspended/expired seller session gets 403
// seller_expired instead of platform-key answers. Fail-closed: a
// signed-in session that is NOT a live seller (client login, random
// account, unverifiable token, seller lookup failure) gets 403
// not_a_seller and never falls through to platform-key answers.
// Only the anon key (public widget/demo), a live seller, and the
// platform admin may use the platform key.
//
// Deploy (JWT verification ON — the Supabase gateway verifies the anon or
// user JWT before this code runs; this function only checks presence):
//   supabase functions deploy gemini-proxy
//
// Contract:
//   POST { question, knowledge?, businessName?, model?, temperature?,
//          history?: [{ role: 'user' | 'agent', text }], brainPrompt? }
//   200  { text, model, source: 'server' }
//   400  { error, code: 'bad_request' | 'question_too_long' }
//   401  { error, code: 'unauthorized' }        (no Authorization header)
//   403  { error, code: 'origin_not_allowed' }  (ALLOWED_ORIGINS set, Origin not in it)
//   405  { error, code: 'method_not_allowed' }
//   413  { error, code: 'payload_too_large' }   (body over 32 KB)
//   429  { error, code: 'rate_limited' }        (+ Retry-After header)
//   502  { error, code: 'provider_error' | 'empty_answer' | 'seller_key_failed' }
//   403  { error, code: 'seller_expired' }     (signed-in seller not live)
//   403  { error, code: 'not_a_seller' }       (signed-in, not a seller)
//   503  { error, code: 'not_configured' }      (no usable key at all:
//                                                GEMINI_API_KEY unset and
//                                                no seller key resolved)
//
// Abuse protections (the anon key is public, so any bearer can call this):
//   - Per-IP sliding-window rate limit: 30 requests/minute/IP. This is
//     per-isolate, best-effort only — each warm isolate keeps its own
//     in-memory counters, they reset on cold start, and it is NOT a
//     distributed/durable limit: N warm isolates allow roughly
//     N x 30 requests/minute and a cold start forgets everything.
//     It blunts casual quota-burning only. A hard global limit needs
//     a shared durable store (a Postgres counter table like delta21's
//     agent_counter_hits, or KV) checked before the provider call.
//   - Total body cap of 32 KB, checked from Content-Length before reading
//     and again on the actual bytes read.
//   - Optional Origin allowlist via the ALLOWED_ORIGINS env var (comma
//     separated origins, e.g. "https://app.example.com,https://example.com").
//     When set, requests whose Origin is missing or not listed get 403.
//     When unset, every origin is allowed — that is the default because the
//     chat widget is embedded on client websites whose origins we do not
//     control. Only set it once every legit origin (platform site + every
//     client site embedding the widget) is listed, or those widgets break.

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// Same allowlist the frontend offers (src/lib/gemini.ts GEMINI_MODELS).
const ALLOWED_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';

const MAX_QUESTION_CHARS = 2000;
const MAX_KNOWLEDGE_CHARS = 8000;
const MAX_BRAIN_PROMPT_CHARS = 8000;
const MAX_HISTORY_TURNS = 6;
const MAX_HISTORY_TURN_CHARS = 1000;
const MAX_BUSINESS_NAME_CHARS = 200;

function json(body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', ...extraHeaders },
  });
}

// --- abuse protections (pure helpers; tests extract and run this section) ---
// Written without type annotations so the Node test can evaluate the exact
// source. Keep it that way.
const RATE_LIMIT_MAX_REQUESTS = 30;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_BODY_BYTES = 32 * 1024;
const MAX_TRACKED_IPS = 10_000;

// Best-effort client IP. cf-connecting-ip is set by the edge network and is
// harder to spoof than x-forwarded-for, so it wins; otherwise the first
// x-forwarded-for entry is the original client. Anything that does not look
// like an IP literal falls into one shared 'unknown' bucket.
function clientIp(headers) {
  const raw = headers.get('cf-connecting-ip') || headers.get('x-real-ip')
    || headers.get('fly-client-ip') || headers.get('x-forwarded-for') || '';
  let ip = String(raw).split(',')[0].trim().toLowerCase();
  const v4WithPort = ip.match(/^(\d{1,3}(?:\.\d{1,3}){3}):\d+$/);
  if (v4WithPort) ip = v4WithPort[1];
  if (!ip || ip.length > 45 || !/^[0-9a-f:.]+$/.test(ip)) return 'unknown';
  return ip;
}

// Sliding window: store maps ip -> array of request timestamps (ms) inside
// the window. Rejected requests are not recorded, so a client that backs
// off recovers as soon as its oldest counted request ages out.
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
      // Bound memory: sweep expired buckets before tracking a new IP.
      for (const [key, list] of store) {
        const fresh = list.filter((t) => t > cutoff);
        if (fresh.length === 0) store.delete(key);
        else store.set(key, fresh);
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

function parseAllowedOrigins(raw) {
  return String(raw || '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase().replace(/\/+$/, ''))
    .filter(Boolean);
}

// Empty allowlist = allow all (widget embeds on client sites). Once an
// allowlist is configured, a missing Origin is rejected too: every legit
// browser caller (landing, seller dashboard, embedded widget) sends one.
function isOriginAllowed(origin, allowedOrigins) {
  if (!allowedOrigins || allowedOrigins.length === 0) return true;
  if (allowedOrigins.includes('*')) return true;
  const normalized = String(origin || '').trim().toLowerCase().replace(/\/+$/, '');
  if (!normalized) return false;
  return allowedOrigins.includes(normalized);
}

// contentLengthRaw is the raw Content-Length header (may be null/invalid);
// byteLength is the actual body size once read, or null before reading.
function payloadTooLarge(contentLengthRaw, byteLength) {
  const declared = Number.parseInt(String(contentLengthRaw ?? ''), 10);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) return true;
  if (typeof byteLength === 'number' && byteLength > MAX_BODY_BYTES) return true;
  return false;
}
// Gemini requires contents to start with a user turn and alternate
// user/model. Persisted AI Home history can start with an agent greeting
// or hold consecutive same-role turns (offline replies), which made the
// provider reject the whole request (400) and AI Home read offline.
// Merge same-role turns and drop a leading model turn.
function sanitizeHistoryTurns(turns) {
  const out = [];
  for (const turn of turns || []) {
    const text = String((turn && turn.text) || '').trim();
    if (!text) continue;
    const role = turn.role === 'agent' || turn.role === 'model' ? 'model' : 'user';
    if (out.length === 0 && role === 'model') continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.text = last.text + '\n' + text;
    else out.push({ role, text });
  }
  while (out.length && out[out.length - 1].role === 'model') out.pop();
  return out;
}
// --- end abuse protections ---

// --- seller key decryption (pure helpers; tests extract this section) ---
// Written without type annotations so the Node test can evaluate the exact
// source. Keep it that way. Duplicated from seller-keys (encrypt side)
// because every function deploys as one self-contained file, no imports.
// Only WebCrypto + atob are used, available in both Deno and Node.
const SELLER_KEY_MIN_CHARS = 20;
const SELLER_KEY_MAX_CHARS = 512;
const ENCRYPTION_KEY_BYTES = 32; // AES-256
const IV_BYTES = 12; // AES-GCM standard nonce size

// Same loose shape check as seller-keys: current keys start with "AQ.",
// older keys with "AIza"; both accepted. A decrypted value that does not
// pass is treated as an unusable seller key (honest error), never sent out.
function cleanSellerKey(raw) {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (v.length < SELLER_KEY_MIN_CHARS || v.length > SELLER_KEY_MAX_CHARS) return null;
  if (/\s/.test(v)) return null;
  if (!v.startsWith('AQ.') && !v.startsWith('AIza')) return null;
  return v;
}

function base64ToBytes(raw) {
  if (typeof raw !== 'string' || !raw) return null;
  try {
    const binary = atob(raw.trim());
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

// The encryption secret must be base64 of exactly 32 bytes; anything else
// is treated as not configured (a saved seller key then fails honestly).
async function importEncryptionKey(rawBase64) {
  const bytes = base64ToBytes(typeof rawBase64 === 'string' ? rawBase64.trim() : '');
  if (!bytes || bytes.length !== ENCRYPTION_KEY_BYTES) return null;
  try {
    return await crypto.subtle.importKey('raw', bytes, { name: 'AES-GCM' }, false, [
      'encrypt',
      'decrypt',
    ]);
  } catch {
    return null;
  }
}

// Seller id is the AES-GCM additional authenticated data (bound at
// encrypt time in seller-keys), so a ciphertext row copied onto another
// seller will not decrypt. Null on ANY failure; reason never surfaced.
async function decryptSellerKey(cryptoKey, sellerId, ciphertextB64, ivB64) {
  const ciphertext = base64ToBytes(ciphertextB64);
  const iv = base64ToBytes(ivB64);
  if (!ciphertext || !iv || iv.length !== IV_BYTES) return null;
  try {
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: new TextEncoder().encode(String(sellerId)),
      },
      cryptoKey,
      ciphertext,
    );
    const value = new TextDecoder().decode(plain).trim();
    return value || null;
  } catch {
    return null;
  }
}
// --- end seller key decryption ---

// Per-isolate counters (see header comment): best-effort, not distributed.
const rateLimitStore = new Map();

// Resolve the caller's own saved Gemini key. Discriminated result:
//   { kind: 'none' }    — anon/demo, not a seller, or seller saved no key:
//                         the platform key path applies.
//   { kind: 'key' }     — decrypted seller key; the call MUST run on it.
//   { kind: 'failed' }  — seller saved a key but it cannot be used
//                         (encryption secret unset, lookup/decrypt
//                         failure): honest error, never platform retry.
//   { kind: 'expired' } — signed-in seller is suspended/expired.
// The decrypted key exists only in this function's memory for the
// provider call — never returned, logged, or put in an error. Lookups
// are time-boxed so a slow database can never hang the answer path.
type SellerKeyResolution =
  | { kind: 'none'; sellerId?: string; admin?: boolean }
  | { kind: 'key'; key: string; sellerId?: string }
  | { kind: 'failed' }
  | { kind: 'expired' }
  | { kind: 'forbidden' };

// Defensive: an older deployed resolver returned null on the anon/demo
// path and the caller crashed reading `.kind` (500, 2026-12-16). Any
// null/unknown resolution is the platform-key path, never a crash.
function normalizeSellerResolution(value) {
  if (!value || typeof value !== 'object') return { kind: 'none' };
  if (value.kind === 'key' && typeof value.key === 'string' && value.key) return value;
  if (value.kind === 'failed' || value.kind === 'expired' || value.kind === 'none' || value.kind === 'forbidden') return value;
  return { kind: 'none' };
}

function jwtRole(token: string): string {
  // Role claim of a gateway-verified JWT; only distinguishes the
  // public anon key from a signed-in token, never identity itself.
  try {
    const payload = token.split('.')[1] ?? '';
    const padded = payload.replace(/-/g, '+').replace(/_/g, '/')
      + '='.repeat((4 - (payload.length % 4)) % 4);
    const claims = JSON.parse(atob(padded)) as { role?: unknown };
    return typeof claims.role === 'string' ? claims.role : '';
  } catch {
    return '';
  }
}

async function resolveSellerGeminiKey(authorization: string): Promise<SellerKeyResolution> {
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim();

  // Anon widget/demo flow: the public anon key (or, defensively, the
  // service key) is not a seller session — skip every lookup.
  const bearer = authorization.replace(/^bearer\s+/i, '').trim();
  if (!bearer) return { kind: 'forbidden' };
  if ((anonKey && bearer === anonKey) || (serviceKey && bearer === serviceKey)) return { kind: 'none' };
  const role = jwtRole(bearer);
  if (role === 'anon' || role === 'service_role') return { kind: 'none' };
  // Signed-in claim: fail closed without database env.
  if (!supabaseUrl || !serviceKey) return { kind: 'forbidden' };

  const fetchJson = async (
    url: string,
    headers: Record<string, string>,
  ): Promise<{ ok: boolean; status: number; data: unknown }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(url, { headers, signal: controller.signal });
      const data = await res.json().catch(() => null);
      return { ok: res.ok, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: null };
    } finally {
      clearTimeout(timer);
    }
  };
  const serviceHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };

  // JWT -> signed-in user (the anon key resolves to no user / role anon).
  const userRes = await fetchJson(`${supabaseUrl}/auth/v1/user`, {
    apikey: anonKey || serviceKey,
    Authorization: authorization,
  });
  const user = (userRes.data ?? {}) as { id?: string; role?: string };
  if (!userRes.ok || !user.id || user.role === 'anon') return { kind: 'forbidden' };

  // Platform admin may use the platform key; other signed-in
  // non-sellers are refused at the seller lookup below.
  const adminRes = await fetchJson(
    `${supabaseUrl}/rest/v1/platform_admins?select=user_id&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
    serviceHeaders,
  );
  if (adminRes.ok && Array.isArray(adminRes.data) && adminRes.data.length > 0) return { kind: 'none', admin: true };

  // User -> own seller row (any status, so expiry can be told honestly
  // User -> own seller row (any status, so expiry is told honestly
  // apart from not-a-seller; non-sellers fail closed above/below).
  const sellerRes = await fetchJson(
    `${supabaseUrl}/rest/v1/sellers?select=id,status,expires_at&user_id=eq.${encodeURIComponent(user.id)}&limit=1`,
    serviceHeaders,
  );
  const seller = Array.isArray(sellerRes.data)
    ? (sellerRes.data[0] as { id?: string; status?: string; expires_at?: string | null } | undefined)
    : undefined;
  if (!sellerRes.ok || !seller?.id) return { kind: 'forbidden' };
  if (
    seller.status !== 'active' ||
    (seller.expires_at && new Date(seller.expires_at).getTime() <= Date.now())
  ) {
    return { kind: 'expired' };
  }

  const secretRes = await fetchJson(
    `${supabaseUrl}/rest/v1/seller_secrets?select=llm_key_ciphertext,llm_key_iv&seller_id=eq.${encodeURIComponent(seller.id)}&limit=1`,
    serviceHeaders,
  );
  if (!secretRes.ok) {
    console.warn('[gemini-proxy] seller key lookup failed');
    return { kind: 'failed' };
  }
  const secret = Array.isArray(secretRes.data)
    ? (secretRes.data[0] as
        | { llm_key_ciphertext?: string | null; llm_key_iv?: string | null }
        | undefined)
    : undefined;
  if (!secret?.llm_key_ciphertext || !secret?.llm_key_iv) return { kind: 'none', sellerId: seller.id };

  // A key IS saved from here on: any failure is honest, never a silent
  // platform-key retry.
  const encryptionKey = await importEncryptionKey(
    Deno.env.get('SELLER_SECRETS_ENCRYPTION_KEY') ?? '',
  );
  if (!encryptionKey) {
    console.warn('[gemini-proxy] seller key saved but encryption secret unset');
    return { kind: 'failed' };
  }
  const decrypted = await decryptSellerKey(
    encryptionKey,
    seller.id,
    secret.llm_key_ciphertext,
    secret.llm_key_iv,
  );
  const key = cleanSellerKey(decrypted ?? '');
  if (!key) {
    console.warn('[gemini-proxy] seller key could not be decrypted');
    return { kind: 'failed' };
  }
  return { kind: 'key', key, sellerId: seller.id };
}

function resolveModel(raw: unknown): string {
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return ALLOWED_MODELS.includes(v) ? v : DEFAULT_MODEL;
}

function asCappedString(raw: unknown, cap: number): string {
  return typeof raw === 'string' ? raw.slice(0, cap) : '';
}

interface HistoryTurn {
  role?: unknown;
  text?: unknown;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
let durableCapUnavailableLogged = false;

// Durable rate cap (DELTA #22 proxy_rate_check): shared across
// isolates, unlike the in-memory window. Best effort: before delta22
// runs the RPC is missing and the in-memory cap alone applies —
// logged once, never silently claimed as durable.
async function durableRateAllowed(ip: string): Promise<boolean> {
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  if (!supabaseUrl || !serviceKey) return true;
  try {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(ip));
    const bucket = [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 32);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(`${supabaseUrl}/rest/v1/rpc/proxy_rate_check`, {
      method: 'POST',
      headers: {
        apikey: serviceKey,
        Authorization: `Bearer ${serviceKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_bucket: bucket, p_limit: RATE_LIMIT_MAX_REQUESTS, p_window_seconds: 60 }),
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));
    if (!res.ok) {
      if (!durableCapUnavailableLogged) {
        durableCapUnavailableLogged = true;
        console.warn('[gemini-proxy] durable rate cap unavailable (run delta22) — in-memory cap only');
      }
      return true;
    }
    const allowed = await res.json().catch(() => null);
    return allowed !== false;
  } catch {
    return true;
  }
}

// Agent binding: when the caller names a real agent, the system
// prompt is built HERE from that agent's own DB knowledge (plain
// facts included) and the caller's brainPrompt/knowledge text is
// ignored — an anon caller can no longer run an arbitrary prompt on
// the platform key by dressing it as a business brain. A signed-in
// seller may only bind their OWN agent (admin exempt).
async function boundAgentSystem(
  agentId: string,
  channel: string,
  resolution: SellerKeyResolution,
): Promise<string | null> {
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  if (!supabaseUrl || !serviceKey) return null;
  const headers = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const get = async (path: string) => {
    try {
      const res = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers });
      return res.ok ? await res.json().catch(() => null) : null;
    } catch { return null; }
  };
  const agents = await get(
    `agents?id=eq.${encodeURIComponent(agentId)}&select=id,seller_id,client_id,name,status,active,system_prompt,data_fields,widget_settings&limit=1`,
  );
  const agent = Array.isArray(agents) ? agents[0] : undefined;
  if (!agent?.id || agent.status !== 'active' || !agent.active) return null;
  const sellerId = 'sellerId' in resolution ? resolution.sellerId : undefined;
  const isAdmin = 'admin' in resolution && resolution.admin;
  if (sellerId && !isAdmin && agent.seller_id !== sellerId) return null;
  const sellers = await get(
    `sellers?id=eq.${encodeURIComponent(agent.seller_id)}&select=status,expires_at&limit=1`,
  );
  const seller = Array.isArray(sellers) ? sellers[0] : undefined;
  if (!seller || seller.status !== 'active'
    || (seller.expires_at && new Date(seller.expires_at).getTime() <= Date.now())) return null;
  const clients = await get(
    `clients?id=eq.${encodeURIComponent(agent.client_id)}&select=business_name&limit=1`,
  );
  const businessName = (Array.isArray(clients) && clients[0]?.business_name) || agent.name || 'this business';
  const chan = channel === 'voice' ? 'voice' : 'chat';
  const parts: string[] = [];
  const qa = await get(
    `agent_knowledge?agent_id=eq.${encodeURIComponent(agentId)}&channel=in.(${chan},both)&select=question,answer&limit=50`,
  );
  if (Array.isArray(qa)) {
    for (const row of qa) {
      if (row.question && row.answer) parts.push(`Q: ${row.question}\nA: ${row.answer}`);
      else if (row.answer?.trim()) parts.push(row.answer.trim());
    }
  }
  const sources = await get(
    `knowledge_sources?agent_id=eq.${encodeURIComponent(agentId)}&enabled=eq.true&channel=in.(${chan},both)&select=title,content&limit=20`,
  );
  if (Array.isArray(sources)) {
    for (const row of sources) {
      if (row.content?.trim()) parts.push(`${row.title ?? 'Knowledge'}:\n${row.content.trim()}`);
    }
  }
  const facts = parts.join('\n\n').slice(0, MAX_KNOWLEDGE_CHARS);
  const leadCaptureOff = agent.widget_settings?.bot?.leadCapture === false;
  const bookingFields = Array.isArray(agent.data_fields)
    ? agent.data_fields.filter((x) => x?.enabled).map((x) => String(x.label ?? x.key ?? '')).filter(Boolean)
    : [];
  return [
    `You are ${agent.name || 'the AI receptionist'} for ${businessName}. Answer ONLY from the business facts below; never invent a price, timing, service, address or availability.`,
    'Mirror the visitor language (English / Roman Urdu / Urdu script). Short, natural replies, one clear next step.',
    leadCaptureOff
      ? 'Lead capture is OFF: never ask for a name or phone number; route the visitor to contact the business directly.'
      : 'When you do not know, say so plainly and offer to take a name and phone number for a callback.',
    !leadCaptureOff && bookingFields.length
      ? `Booking: collect one at a time, only what is missing: ${bookingFields.join(', ')}. Read back a summary; never promise a slot is confirmed.`
      : '',
    'Change/cancel: collect name, phone and existing booking detail; never claim it is done until the team confirms.',
    agent.system_prompt?.trim() ? `Builder settings (inside the rules above): ${agent.system_prompt.trim().slice(0, 1500)}` : '',
    '',
    'BUSINESS FACTS:',
    facts || '(No business facts have been added yet.)',
  ].filter(Boolean).join('\n');
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: CORS_HEADERS });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed. Use POST.', code: 'method_not_allowed' }, 405);
  }

  // Auth: an Authorization header is required. The Supabase gateway verifies
  // the JWT (anon key or signed-in user) before this function runs, so here
  // we only check presence — never log the header value.
  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.toLowerCase().startsWith('bearer ') || authorization.trim().length <= 7) {
    return json({ error: 'Authorization header required.', code: 'unauthorized' }, 401);
  }

  // Optional Origin allowlist (unset = allow all, for widget embeds).
  const allowedOrigins = parseAllowedOrigins(Deno.env.get('ALLOWED_ORIGINS') ?? '');
  if (!isOriginAllowed(req.headers.get('Origin'), allowedOrigins)) {
    return json({ error: 'Origin not allowed.', code: 'origin_not_allowed' }, 403);
  }

  // Reject oversized bodies from the declared length before reading.
  if (payloadTooLarge(req.headers.get('Content-Length'), null)) {
    return json({ error: `Request body is too large (max ${MAX_BODY_BYTES} bytes).`, code: 'payload_too_large' }, 413);
  }

  // Per-IP rate limit (per-isolate best-effort; see header comment).
  const rate = checkRateLimit(rateLimitStore, clientIp(req.headers), Date.now());
  if (!rate.allowed) {
    return json(
      { error: 'Too many requests. Please wait and try again.', code: 'rate_limited' },
      429,
      { 'Retry-After': String(rate.retryAfterSeconds) },
    );
  }
  if (!(await durableRateAllowed(clientIp(req.headers)))) {
    return json(
      { error: 'Too many requests. Please wait and try again.', code: 'rate_limited' },
      429,
      { 'Retry-After': '60' },
    );
  }

  // Platform key may be unset while a seller's own key still works, so
  // the not_configured decision waits until both paths are known (below,
  // after the body is validated).
  const platformKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();

  let body: Record<string, unknown>;
  try {
    // Read as text first so the real byte size is capped even when the
    // Content-Length header is missing or lies.
    const rawText = await req.text();
    if (payloadTooLarge(null, new TextEncoder().encode(rawText).length)) {
      return json({ error: `Request body is too large (max ${MAX_BODY_BYTES} bytes).`, code: 'payload_too_large' }, 413);
    }
    body = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
  }

  if (!body || typeof body !== 'object') {
    return json({ error: 'Request body must be a JSON object.', code: 'bad_request' }, 400);
  }

  const questionRaw = typeof body.question === 'string' ? body.question : '';
  const question = questionRaw.trim();
  if (!question) {
    return json({ error: 'question is required.', code: 'bad_request' }, 400);
  }
  if (questionRaw.length > MAX_QUESTION_CHARS) {
    return json(
      { error: `question is too long (max ${MAX_QUESTION_CHARS} characters).`, code: 'question_too_long' },
      400,
    );
  }

  const knowledge = asCappedString(body.knowledge, MAX_KNOWLEDGE_CHARS);
  const brainPrompt = asCappedString(body.brainPrompt, MAX_BRAIN_PROMPT_CHARS).trim();
  const businessName = asCappedString(body.businessName, MAX_BUSINESS_NAME_CHARS).trim() || 'this business';
  const model = resolveModel(body.model);
  const temperature =
    typeof body.temperature === 'number' && Number.isFinite(body.temperature)
      ? Math.min(1, Math.max(0, body.temperature))
      : 0.3;

  // Trained brain prompt wins; the short fallback mirrors the frontend
  // (src/lib/gemini.ts buildContents) so answers stay grounded either way.
  let system = brainPrompt
    ? brainPrompt
    : [
        `You are the AI assistant for ${businessName}. Answer the visitor's question using ONLY the business knowledge below.`,
        'Keep the answer short (1-3 sentences), professional English, friendly and natural.',
        'If the knowledge does not contain the answer, say you do not have that information yet and offer to take a name and phone number for a callback.',
        'Never invent prices, timings, addresses, phone numbers, services or offers.',
        '',
        'Business knowledge:',
        knowledge.trim() || '(No business knowledge has been added yet.)',
      ].join('\n');

  const history: HistoryTurn[] = Array.isArray(body.history) ? (body.history as HistoryTurn[]) : [];
  const cleanTurns = sanitizeHistoryTurns(
    history.slice(-MAX_HISTORY_TURNS).map((turn) => ({
      role: turn?.role,
      text: asCappedString(turn?.text, MAX_HISTORY_TURN_CHARS),
    })),
  );
  const contents: Array<{ role: string; parts: Array<{ text: string }> }> =
    cleanTurns.map((t) => ({ role: t.role, parts: [{ text: t.text }] }));
  const lastTurn = contents[contents.length - 1];
  if (lastTurn && lastTurn.role === 'user') lastTurn.parts[0].text += '\n' + question;
  else contents.push({ role: 'user', parts: [{ text: question }] });
  // Total prompt budget: system + history + question capped together
  // (each part was capped alone, summing to ~16k chars). Oldest
  // history turns drop first; the system facts are never trimmed here.
  const MAX_TOTAL_PROMPT_CHARS = 14000;
  let totalChars = system.length + contents.reduce((n, c) => n + c.parts[0].text.length, 0);
  while (totalChars > MAX_TOTAL_PROMPT_CHARS && contents.length > 1) {
    totalChars -= contents[0].parts[0].text.length;
    contents.shift();
    if (contents[0]?.role === 'model') {
      totalChars -= contents[0].parts[0].text.length;
      contents.shift();
    }
  }

  // Seller's own key when this is a signed-in seller session with one
  // saved — and then ONLY that key. Platform key for anon/demo and for
  // sellers who never saved a key. Expired/suspended seller: honest 403.
  const sellerResolution = normalizeSellerResolution(
    await resolveSellerGeminiKey(authorization),
  ) as SellerKeyResolution;
  if (sellerResolution.kind === 'expired') {
    return json(
      { error: 'Your seller account is not active. Please renew or contact support to continue.', code: 'seller_expired' },
      403,
    );
  }
  if (sellerResolution.kind === 'forbidden') {
    return json(
      { error: 'This account does not have seller AI access. Please sign in with your seller account.', code: 'not_a_seller' },
      403,
    );
  }
  if (sellerResolution.kind === 'failed') {
    return json(
      {
        error: 'Your saved AI key could not be used. Please check it in Settings (Your own AI key) and try again.',
        code: 'seller_key_failed',
      },
      502,
    );
  }
  const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
  if (agentId) {
    if (!UUID_RE.test(agentId)) {
      return json({ error: 'Invalid agent.', code: 'agent_binding_failed' }, 403);
    }
    const bound = await boundAgentSystem(
      agentId,
      typeof body.channel === 'string' ? body.channel : 'chat',
      sellerResolution,
    );
    if (!bound) {
      return json(
        { error: 'This agent is not available.', code: 'agent_binding_failed' },
        403,
      );
    }
    system = bound;
  }
  const sellerKey = sellerResolution.kind === 'key' ? sellerResolution.key : null;
  if (!sellerKey && !platformKey) {
    return json(
      { error: 'AI is not configured on the server yet (GEMINI_API_KEY secret is not set).', code: 'not_configured' },
      503,
    );
  }

  const callProvider = async (
    apiKey: string,
    callModel: string = model,
  ): Promise<
    { text: string; model: string } | { status: number; providerMessage?: string } | { unreachable: true }
  > => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
      const res = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/${callModel}:generateContent`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': apiKey,
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: system }] },
            contents,
            // No thinkingConfig: gemini-3.5-flash-lite and
            // gemini-flash-lite-latest reject thinkingBudget with a
            // provider 400 INVALID_ARGUMENT (reproduced 2026-12-13);
            // every allowed model answers fine without it.
            generationConfig: { temperature, maxOutputTokens: 1024 },
          }),
          signal: controller.signal,
        },
      );
      if (!res.ok) {
        // Sanitized provider message for server logs only — never the
        // key, never user content, never echoed to the client. This
        // makes the next provider failure diagnosable from logs alone.
        let providerMessage: string | undefined;
        try {
          const err = (await res.json()) as {
            error?: { message?: unknown; status?: unknown };
          };
          const msg = typeof err.error?.message === 'string' ? err.error.message : '';
          const statusText = typeof err.error?.status === 'string' ? err.error.status : '';
          providerMessage = [statusText, msg]
            .filter(Boolean)
            .join(': ')
            .replace(/AIza[0-9A-Za-z_-]+/g, '[redacted]')
            .replace(/AQ\.[0-9A-Za-z_-]+/g, '[redacted]')
            .slice(0, 200);
        } catch {
          providerMessage = undefined;
        }
        return { status: res.status, providerMessage };
      }
      const data = (await res.json()) as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const text = (data.candidates?.[0]?.content?.parts ?? [])
        .map((part) => part.text ?? '')
        .join('')
        .trim();
      return { text, model: callModel };
    } catch {
      return { unreachable: true };
    } finally {
      clearTimeout(timeout);
    }
  };

  // Model fallback: a retired model (404), a per-model quota wall
  // (429) or an empty answer on the requested model must not read as
  // "AI not connected" while another allowed model answers fine
  // (retest 2026-12-16: AI Home offline twice, no busy message — a
  // provider 429 was flattened into a generic 502). Try each allowed
  // model once, requested model first; only a failure on every model
  // is reported, with the last provider status preserved.
  const modelOrder = [model, ...ALLOWED_MODELS.filter((m) => m !== model)];
  let result: Awaited<ReturnType<typeof callProvider>> = { unreachable: true };
  for (const candidate of modelOrder) {
    result = await callProvider(sellerKey ?? platformKey, candidate);
    if ('text' in result && result.text) break;
    const retryable = 'unreachable' in result
      || ('status' in result && (result.status === 404 || result.status === 429 || result.status >= 500))
      || ('text' in result && !result.text);
    if (!retryable) break;
  }
  if (sellerKey && ('status' in result || 'unreachable' in result)) {
    // The seller's own key was rejected/unreachable (bad or revoked key,
    // quota). Honest error — never a silent platform-key retry.
    console.warn(
      '[gemini-proxy] seller key attempt failed',
      'status' in result
        ? `with status ${result.status}${result.providerMessage ? ` (${result.providerMessage})` : ''}`
        : '(unreachable)',
    );
    return json(
      {
        error: 'Your saved AI key was rejected by the provider. Please check it in Settings (Your own AI key) and try again.',
        code: 'seller_key_failed',
        ...('status' in result ? { status: result.status } : {}),
      },
      502,
    );
  }

  if ('status' in result) {
    // Status + sanitized provider message in server logs only — never
    // echo it to the client and never log the key or user content.
    console.warn(
      '[gemini-proxy] provider request failed with status',
      result.status,
      result.providerMessage ?? '',
    );
    if (result.status === 429) {
      return json(
        { error: 'The AI is busy right now (provider rate limit). Please try again in a moment.', code: 'provider_rate_limited', status: 429 },
        429,
        { 'Retry-After': '30' },
      );
    }
    return json(
      { error: 'The AI provider request failed. Please try again.', code: 'provider_error', status: result.status },
      502,
    );
  }
  if ('unreachable' in result) {
    console.warn('[gemini-proxy] provider request error');
    return json({ error: 'The AI provider could not be reached. Please try again.', code: 'provider_error' }, 502);
  }
  if (!result.text) {
    return json({ error: 'The AI provider returned an empty answer.', code: 'empty_answer' }, 502);
  }
  return json({ text: result.text, model: result.model, source: 'server' });
});
