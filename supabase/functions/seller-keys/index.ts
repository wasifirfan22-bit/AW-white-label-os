// @ts-nocheck -- Deno Edge Function: Deno globals are not in the app tsconfig
// (which only includes src/ + vite.config.ts), so this file is type-checked
// separately with a Deno shim. Runtime is Supabase Edge Functions (Deno).
//
// seller-keys — a seller's OWN Gemini key, stored server-side only.
//
// The seller pastes their key once in Settings; it travels in this one
// request body, is encrypted here with AES-GCM, and only ciphertext + IV
// (base64) land in public.seller_secrets (service-role only, RLS revoke
// anon/authenticated — see schema.sql DELTA #10). The raw key is never
// stored in the browser, never returned by any action, and never logged.
// gemini-proxy decrypts it server-side when that seller's session calls.
//
// Deploy (JWT verification ON — the gateway verifies the JWT, and this
// function additionally resolves it to a real signed-in user, rejecting
// the public anon key):
//   supabase functions deploy seller-keys
//
// Secrets: SELLER_SECRETS_ENCRYPTION_KEY = base64 of exactly 32 random
// bytes (AES-256). Generate one value, set it as an Edge Function secret
// on BOTH seller-keys and gemini-proxy, and keep a copy in a password
// manager — rotating/losing it makes stored seller keys undecryptable
// (sellers would simply paste their key again; nothing else breaks).
// SUPABASE_URL / SUPABASE_ANON_KEY / SUPABASE_SERVICE_ROLE_KEY are
// injected by Supabase automatically.
//
// Contract (POST JSON, Authorization: Bearer <signed-in user JWT>):
//   { action: 'status' }        200 { set, updatedAt?, configured }
//   { action: 'set', key }      200 { set: true, updatedAt, configured: true }
//   { action: 'delete' }        200 { set: false, configured }
//   400 { error, code: 'bad_request' | 'invalid_key_shape' }
//   401 { error, code: 'unauthorized' }     (missing/invalid/anon JWT)
//   403 { error, code: 'no_seller' }        (no active seller row)
//   405 { error, code: 'method_not_allowed' }
//   413 { error, code: 'payload_too_large' } (body over 8 KB)
//   429 { error, code: 'rate_limited' }      (+ Retry-After header)
//   502 { error, code: 'db_error' | 'auth_check_failed' }
//   503 { error, code: 'not_configured' }    (encryption secret unset —
//                                             'set' stores nothing then;
//                                             status/delete still work)
//
// Identity: seller_id is resolved from the JWT user id only
// (sellers.user_id = auth uid, status active — mirrors my_seller_id()).
// Any seller_id/user_id in the request body is ignored on purpose, so one
// seller can never read, replace or delete another seller's key.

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

// --- seller key crypto + validation (pure helpers; tests extract this) ---
// Written without type annotations so the Node test can evaluate the exact
// source. Keep it that way. Uses only WebCrypto + atob/btoa, available in
// both Deno and Node. The same helpers are duplicated in gemini-proxy
// (decrypt side) because every function deploys as one self-contained
// file with no imports.
const SELLER_KEY_MIN_CHARS = 20;
const SELLER_KEY_MAX_CHARS = 512;
const ENCRYPTION_KEY_BYTES = 32; // AES-256
const IV_BYTES = 12; // AES-GCM standard nonce size

// Loose shape check only — the provider is the real validator. Current
// Google AI Studio keys start with "AQ."; older keys start with "AIza".
// Both are accepted; anything else (or whitespace inside, or an implausible
// length) is rejected before it is stored. Surrounding quotes from a
// copy-paste are stripped. Returns the cleaned key or null.
function cleanSellerKey(raw) {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (v.length < SELLER_KEY_MIN_CHARS || v.length > SELLER_KEY_MAX_CHARS) return null;
  if (/\s/.test(v)) return null;
  if (!v.startsWith('AQ.') && !v.startsWith('AIza')) return null;
  return v;
}

function bytesToBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// Returns null on any malformed input instead of throwing.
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

// The encryption secret must be base64 of exactly 32 bytes. Anything else
// (missing, truncated, hex, a passphrase) is treated as not configured —
// never silently stretched into a weaker key.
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

// AES-GCM with a fresh random IV per write. The seller id is bound as
// additional authenticated data, so a ciphertext row copied onto another
// seller's row will not decrypt. Returns base64 ciphertext + IV only.
async function encryptSellerKey(cryptoKey, sellerId, plaintextKey) {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const cipher = await crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv,
      additionalData: new TextEncoder().encode(String(sellerId)),
    },
    cryptoKey,
    new TextEncoder().encode(plaintextKey),
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(cipher)),
    iv: bytesToBase64(iv),
  };
}

// Returns the plaintext key, or null on ANY failure (bad base64, wrong
// encryption key, tampered ciphertext, wrong seller binding). Callers
// treat null as "no seller key" and fall back — never surface the reason.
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
// --- end seller key crypto ---

// --- abuse protections (pure helpers; tests extract and run this section) ---
// Same per-isolate, best-effort pattern as gemini-proxy: counters live in
// memory, reset on cold start, and are NOT a distributed limit.
const RATE_LIMIT_MAX_REQUESTS = 20;
const RATE_LIMIT_WINDOW_MS = 60_000;
const MAX_BODY_BYTES = 8 * 1024;
const MAX_TRACKED_IPS = 10_000;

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
// --- end abuse protections ---

const rateLimitStore = new Map();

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
      { error: 'Seller key storage is not configured on the server yet.', code: 'not_configured' },
      503,
    );
  }

  let body: Record<string, unknown>;
  try {
    const rawText = await req.text();
    if (payloadTooLarge(null, new TextEncoder().encode(rawText).length)) {
      return json({ error: `Request body is too large (max ${MAX_BODY_BYTES} bytes).`, code: 'payload_too_large' }, 413);
    }
    body = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Request body must be a JSON object.', code: 'bad_request' }, 400);
  }

  const action = typeof body.action === 'string' ? body.action.trim().toLowerCase() : '';
  if (action !== 'status' && action !== 'set' && action !== 'delete') {
    return json({ error: "action must be 'status', 'set' or 'delete'.", code: 'bad_request' }, 400);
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

  // The caller's own seller row (any status). Identity comes from the
  // JWT only — body seller_id/user_id are ignored. Status/delete stay
  // available to an expired/suspended seller (they must always be
  // able to remove their own saved key); only 'set' requires a live
  // account, enforced below.
  const sellerRes = await dbFetch(
    db,
    `sellers?select=id,status,expires_at&user_id=eq.${encodeURIComponent(userId)}&limit=1`,
  );
  if (!sellerRes.ok) {
    console.warn('[seller-keys] seller lookup failed with status', sellerRes.status);
    return json({ error: 'Could not load your seller account. Please try again.', code: 'db_error' }, 502);
  }
  const seller = Array.isArray(sellerRes.data)
    ? (sellerRes.data[0] as { id?: string; status?: string; expires_at?: string | null } | undefined)
    : undefined;
  if (!seller?.id) {
    return json({ error: 'No active seller account for this session.', code: 'no_seller' }, 403);
  }
  // Expiry/status are enforced server-side too (mirrors
  // public.seller_is_live) — for 'set'. An expired seller saving a
  // new key gets an honest 403; checking/removing their own saved
  // key above stays possible.
  if (action === 'set' && seller.status !== 'active') {
    return json({ error: 'No active seller account for this session.', code: 'no_seller' }, 403);
  }
  if (action === 'set' && seller.expires_at && new Date(seller.expires_at).getTime() <= Date.now()) {
    return json({ error: 'Your seller account has expired. Please renew to continue.', code: 'seller_expired' }, 403);
  }
  const sellerId = seller.id;

  const encryptionKey = await importEncryptionKey(Deno.env.get('SELLER_SECRETS_ENCRYPTION_KEY') ?? '');
  const configured = encryptionKey !== null;

  if (action === 'status') {
    // Presence + timestamp only. Ciphertext/IV are not even selected, so
    // nothing key-shaped can leak through this response.
    const rowRes = await dbFetch(
      db,
      `seller_secrets?select=updated_at&seller_id=eq.${encodeURIComponent(sellerId)}&llm_key_ciphertext=not.is.null&limit=1`,
    );
    if (!rowRes.ok) {
      console.warn('[seller-keys] status lookup failed with status', rowRes.status);
      return json({ error: 'Could not check your saved key. Please try again.', code: 'db_error' }, 502);
    }
    const row = Array.isArray(rowRes.data)
      ? (rowRes.data[0] as { updated_at?: string } | undefined)
      : undefined;
    const isSet = Boolean(row);
    return json({
      set: isSet,
      ...(isSet && row?.updated_at ? { updatedAt: row.updated_at } : {}),
      configured,
    });
  }

  if (action === 'delete') {
    // Deleting needs no encryption key, so it works even while the
    // encryption secret is unset — a seller can always remove their key.
    // Only the LLM columns are cleared; a future voice key in the same
    // row is left untouched. Clearing (not deleting the row) keeps that
    // guarantee if voice keys arrive later.
    const clearRes = await dbFetch(
      db,
      `seller_secrets?seller_id=eq.${encodeURIComponent(sellerId)}`,
      {
        method: 'PATCH',
        body: {
          llm_key_ciphertext: null,
          llm_key_iv: null,
          updated_at: new Date().toISOString(),
        },
      },
    );
    if (!clearRes.ok) {
      console.warn('[seller-keys] delete failed with status', clearRes.status);
      return json({ error: 'Could not remove your saved key. Please try again.', code: 'db_error' }, 502);
    }
    return json({ set: false, configured });
  }

  // action === 'set'
  if (!configured || !encryptionKey) {
    // Honest setup-pending state: store nothing, echo nothing.
    return json(
      {
        error: 'Saving your own AI key is not set up on the server yet (encryption secret is not set). Nothing was stored.',
        code: 'not_configured',
      },
      503,
    );
  }
  const cleanedKey = cleanSellerKey(body.key);
  if (!cleanedKey) {
    return json(
      {
        error: 'That does not look like a Gemini API key. Paste the full key from Google AI Studio (it starts with AQ. or AIza).',
        code: 'invalid_key_shape',
      },
      400,
    );
  }

  let encrypted: { ciphertext: string; iv: string };
  try {
    encrypted = await encryptSellerKey(encryptionKey, sellerId, cleanedKey);
  } catch {
    console.warn('[seller-keys] encryption failed');
    return json({ error: 'Could not save your key securely. Please try again.', code: 'db_error' }, 502);
  }

  const updatedAt = new Date().toISOString();
  const upsertRes = await dbFetch(db, 'seller_secrets?on_conflict=seller_id', {
    method: 'POST',
    prefer: 'resolution=merge-duplicates,return=minimal',
    body: {
      seller_id: sellerId,
      llm_key_ciphertext: encrypted.ciphertext,
      llm_key_iv: encrypted.iv,
      updated_at: updatedAt,
    },
  });
  if (!upsertRes.ok) {
    console.warn('[seller-keys] save failed with status', upsertRes.status);
    return json({ error: 'Could not save your key. Please try again.', code: 'db_error' }, 502);
  }
  // Confirmation only — the key itself is never echoed back.
  return json({ set: true, updatedAt, configured: true });
});
