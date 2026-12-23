// @ts-nocheck -- Deno Edge Function: Deno globals are not in the app tsconfig
// (which only includes src/ + vite.config.ts), so this file is type-checked
// separately with a Deno shim. Runtime is Supabase Edge Functions (Deno).
//
// telephony-webhook — Phase 2 Twilio voice webhook + SMS sender.
//
// Voice: Twilio POSTs form-encoded call events (To / From / CallSid /
// SpeechResult / CallStatus / RecordingUrl). The dialled number (To) is
// matched against public.phone_numbers.e164, the linked agent answers with
// its greeting + a speech <Gather>, and each caller turn is answered from
// the agent's knowledge via Gemini (GEMINI_API_KEY secret). Without a
// configured key, or when Gemini fails, the caller hears an honest fallback
// line — never a made-up answer. Call rows are written to public.calls
// (transcript turns as they happen; duration / recording on completion).
//
// Security: every voice request must carry a valid X-Twilio-Signature
// (HMAC-SHA1 with TWILIO_AUTH_TOKEN). If that secret is not set the function
// answers 503 not_configured — an unverified webhook is never treated as
// live. Deploy with --no-verify-jwt (Twilio sends no Supabase JWT; the
// Twilio signature is the authentication):
//   supabase functions deploy telephony-webhook --no-verify-jwt
// Point the Twilio number's Voice webhook (HTTP POST) and Status callback
// at:  https://<project-ref>.supabase.co/functions/v1/telephony-webhook
// The signature is computed over that exact URL, so the configured URL must
// match byte-for-byte (no extra query string on the voice webhook).
//
// SMS: POST ?action=sms with a signed-in user's JWT in Authorization and
// JSON { to, body, from?, idempotency_key? } (or an Idempotency-Key
// header). With a client idempotency key, a retry of the same request
// is answered 409 duplicate_request instead of debiting and sending a
// second time; a genuinely new message needs a new key. The JWT is verified against Supabase Auth
// (this function is deployed --no-verify-jwt, so the check happens here),
// then the message is sent through the Twilio REST API. Missing Twilio
// secrets answer 503 not_configured.
//
// Phone billing (DELTA #19): before a call is answered the seller's
// wallet must cover at least the FIRST minute at the inbound rate
// for the dialled number (unreadable balance/rate rejects the call
// with an honest hangup message, never a free call). A call is also
// capped at MAX_CALL_TURNS caller turns. When the seller saved their
// own Gemini key, answers run on that key only — a broken seller key
// yields the honest fallback line, never a silent platform-key call. When a call ends,
// charge_call_usage debits ceil-minutes x base rate idempotently.
// SMS is seller-only, balance-gated, and debited per message before
// sending (refunded idempotently if the provider rejects it).

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const ALLOWED_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const MAX_KNOWLEDGE_CHARS = 8000;
const MAX_CALL_TURNS = 20;
const MAX_SPOKEN_CHARS = 700;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function notConfigured(what: string): Response {
  return json({ error: `${what} is not configured on the server yet.`, code: 'not_configured' }, 503);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function twiml(inner: string): Response {
  return new Response(`<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`, {
    status: 200,
    headers: { 'Content-Type': 'text/xml; charset=utf-8' },
  });
}

function sayGather(sayText: string, actionUrl: string, language: string): Response {
  return twiml(
    `<Gather input="speech" action="${escapeXml(actionUrl)}" method="POST" speechTimeout="auto" language="${escapeXml(language)}">` +
      `<Say>${escapeXml(sayText)}</Say></Gather>` +
      `<Say>Sorry, I did not hear anything. Goodbye.</Say><Hangup/>`,
  );
}

// ---------- crypto helpers (built-in WebCrypto only) ----------

async function hmacBase64(secret: string, data: string, hash: 'SHA-1' | 'SHA-256'): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  const bytes = new Uint8Array(signature);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Twilio signature: HMAC-SHA1(authToken, url + sorted "key+value" pairs),
// base64. For GET webhooks the parameters already live in the URL, so the
// signed string is the full URL alone.
async function verifyTwilioSignature(
  authToken: string,
  url: string,
  params: Record<string, string>,
  isGet: boolean,
  signatureHeader: string,
): Promise<boolean> {
  if (!signatureHeader) return false;
  let data = url;
  if (!isGet) {
    for (const key of Object.keys(params).sort()) data += key + params[key];
  }
  const expected = await hmacBase64(authToken, data, 'SHA-1');
  return timingSafeEqual(expected, signatureHeader.trim());
}

// ---------- Supabase REST (service role, no SDK import) ----------

interface DbConfig {
  url: string;
  serviceKey: string;
}

function dbConfig(): DbConfig | null {
  const url = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
}

async function dbFetch(
  db: DbConfig,
  path: string,
  init: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<{ ok: boolean; status: number; data: unknown }> {
  try {
    const res = await fetch(`${db.url}/rest/v1/${path}`, {
      method: init.method ?? 'GET',
      headers: {
        apikey: db.serviceKey,
        Authorization: `Bearer ${db.serviceKey}`,
        'Content-Type': 'application/json',
        ...(init.prefer ? { Prefer: init.prefer } : {}),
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

interface AgentRow {
  id: string;
  seller_id: string;
  client_id: string;
  name: string;
  greeting: string;
  first_message: string;
  system_prompt: string;
  language: string;
  llm_model: string;
  status: string;
  active: boolean;
}

interface PhoneRow {
  id: string;
  seller_id: string;
  client_id: string | null;
  agent_id: string | null;
  e164: string;
  status: string;
  agent: AgentRow | null;
  client: { id: string; business_name: string } | null;
}

async function findPhoneRow(db: DbConfig, to: string): Promise<PhoneRow | null> {
  const select =
    'id,seller_id,client_id,agent_id,e164,status,' +
    'agent:agents(id,seller_id,client_id,name,greeting,first_message,system_prompt,language,llm_model,status,active),' +
    'client:clients(id,business_name)';
  const { ok, data } = await dbFetch(
    db,
    `phone_numbers?e164=eq.${encodeURIComponent(to)}&select=${encodeURIComponent(select)}&limit=1`,
  );
  if (!ok || !Array.isArray(data) || data.length === 0) return null;
  return data[0] as PhoneRow;
}

async function loadKnowledge(db: DbConfig, agentId: string): Promise<string> {
  const parts: string[] = [];
  const qa = await dbFetch(
    db,
    `agent_knowledge?agent_id=eq.${encodeURIComponent(agentId)}&channel=in.(voice,both)&select=question,answer&limit=50`,
  );
  if (qa.ok && Array.isArray(qa.data)) {
    for (const row of qa.data as Array<{ question?: string; answer?: string }>) {
      // Plain fact lines are stored with question='' — include them;
      // requiring a question dropped every plain fact from calls.
      // Per-row caps (gemini-proxy parity): one huge stored row must
      // not balloon the prompt before the total slice below.
      const q = typeof row.question === 'string' ? row.question.slice(0, 1000) : '';
      const a = typeof row.answer === 'string' ? row.answer.slice(0, 4000) : '';
      if (q && a) parts.push(`Q: ${q}\nA: ${a}`);
      else if (a.trim()) parts.push(a.trim());
    }
  }
  const sources = await dbFetch(
    db,
    `knowledge_sources?agent_id=eq.${encodeURIComponent(agentId)}&enabled=eq.true&channel=in.(voice,both)&select=title,content&limit=20`,
  );
  if (sources.ok && Array.isArray(sources.data)) {
    for (const row of sources.data as Array<{ title?: string; content?: string }>) {
      if (typeof row.content === 'string' && row.content.trim()) {
        parts.push(`${typeof row.title === 'string' ? row.title : 'Knowledge'}:\n${row.content.trim().slice(0, 20000)}`);
      }
    }
  }
  return parts.join('\n\n').slice(0, MAX_KNOWLEDGE_CHARS);
}

// ---------- phone billing (DELTA #19 wallet gate + charges) ----------

/** Seller wallet balance in cents; null when it cannot be read
 *  (missing table / DB error) — callers fail closed on null. */
async function walletBalanceCents(db: DbConfig, sellerId: string): Promise<number | null> {
  const { ok, data } = await dbFetch(
    db,
    `wallets?seller_id=eq.${encodeURIComponent(sellerId)}&select=*&limit=1`,
  );
  if (!ok || !Array.isArray(data)) return null;
  if (data.length === 0) return 0; // no wallet row = never topped up = $0
  // Frozen wallet (disputed/refunded top-up, DELTA #22): spendable
  // balance is zero until the owner unfreezes it.
  if ((data[0] as { frozen_at?: string | null }).frozen_at) return 0;
  const cents = Number((data[0] as { balance_cents?: number }).balance_cents);
  return Number.isFinite(cents) ? cents : null;
}

async function callRpc(
  db: DbConfig,
  fn: string,
  args: Record<string, unknown>,
): Promise<{ ok: boolean; status: number; data: unknown }> {
  return dbFetch(db, `rpc/${fn}`, { method: 'POST', body: args });
}

/** SMS base rate (cents/message) for a destination number: longest
 *  dial-code match, then the '*' default. Null = no rate configured. */
async function rateCents(db: DbConfig, to: string, direction: string): Promise<number | null> {
  const { ok, data } = await dbFetch(
    db,
    `phone_rates?direction=eq.${encodeURIComponent(direction)}&active=eq.true&select=country_code,per_minute_cents`,
  );
  if (!ok || !Array.isArray(data)) return null;
  const rows = data as Array<{ country_code: string; per_minute_cents: number }>;
  const exact = rows
    .filter((r) => r.country_code !== '*' && to.startsWith(r.country_code))
    .sort((a, b) => b.country_code.length - a.country_code.length)[0];
  const row = exact ?? rows.find((r) => r.country_code === '*');
  if (!row) return null;
  const cents = Number(row.per_minute_cents);
  // A malformed (NaN/negative) rate row is Setup pending, never free:
  // balance < NaN is false, which used to wave calls/SMS through.
  return Number.isFinite(cents) && cents >= 0 ? cents : null;
}


// ---------- seller's own Gemini key (same store as gemini-proxy) ----------
// Duplicated decrypt helpers: every function deploys as one file.
function cleanSellerKey(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const v = raw.trim().replace(/^["']|["']$/g, '').trim();
  if (v.length < 20 || v.length > 512 || /\s/.test(v)) return null;
  if (!v.startsWith('AQ.') && !v.startsWith('AIza')) return null;
  return v;
}

function base64ToBytes(raw: unknown): Uint8Array | null {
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

type SellerKeyResolution =
  | { kind: 'none' }
  | { kind: 'key'; key: string }
  | { kind: 'failed' };

async function resolveSellerGeminiKey(db: DbConfig, sellerId: string): Promise<SellerKeyResolution> {
  const secretRes = await dbFetch(
    db,
    `seller_secrets?select=llm_key_ciphertext,llm_key_iv&seller_id=eq.${encodeURIComponent(sellerId)}&limit=1`,
  );
  if (!secretRes.ok) return { kind: 'failed' };
  const secret = Array.isArray(secretRes.data)
    ? (secretRes.data[0] as { llm_key_ciphertext?: string | null; llm_key_iv?: string | null } | undefined)
    : undefined;
  if (!secret?.llm_key_ciphertext || !secret?.llm_key_iv) return { kind: 'none' };
  // A key IS saved: any failure is honest, never a platform retry.
  const keyBytes = base64ToBytes((Deno.env.get('SELLER_SECRETS_ENCRYPTION_KEY') ?? '').trim());
  const ciphertext = base64ToBytes(secret.llm_key_ciphertext);
  const iv = base64ToBytes(secret.llm_key_iv);
  if (!keyBytes || keyBytes.length !== 32 || !ciphertext || !iv || iv.length !== 12) {
    return { kind: 'failed' };
  }
  try {
    const cryptoKey = await crypto.subtle.importKey(
      'raw', keyBytes, { name: 'AES-GCM' }, false, ['decrypt'],
    );
    const plain = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv,
        additionalData: new TextEncoder().encode(String(sellerId)),
      },
      cryptoKey,
      ciphertext,
    );
    const key = cleanSellerKey(new TextDecoder().decode(plain));
    return key ? { kind: 'key', key } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}


// Gemini requires contents to start with a user turn and alternate
// user/model (gemini-proxy sanitizeHistoryTurns parity). Stored
// history starts with the agent greeting / can hold consecutive
// same-role turns, which made the provider reject the whole request
// and every answer fall back. Merge same-role turns, drop a leading
// model turn and a trailing model turn.
function sanitizeHistoryTurns(
  turns: Array<{ role: string; text: string }>,
): Array<{ role: string; text: string }> {
  const out: Array<{ role: string; text: string }> = [];
  for (const turn of turns || []) {
    const text = String(turn?.text || '').trim().slice(0, 1000);
    if (!text) continue;
    const role = turn.role === 'agent' || turn.role === 'model' ? 'model' : 'user';
    if (out.length === 0 && role === 'model') continue;
    const last = out[out.length - 1];
    if (last && last.role === role) last.text = (last.text + '\n' + text).slice(0, 2000);
    else out.push({ role, text });
  }
  while (out.length && out[out.length - 1].role === 'model') out.pop();
  return out;
}

// --- brain guard (pure helpers; tests extract and run this section) ---
// Ported verbatim from supabase/functions/gemini-proxy/index.ts
// (gap-hunt 2026-12-24bd): before this, phone replies were
// returned exactly as the model wrote them — the prompt said "never
// invent prices" but nothing checked, so an invented price, a
// variant price borrowed from the base service (kids/bridal/student
// at the base rate), a rupee-sign (₹/₨) conversion, a false
// completed-action claim or invented live availability reached the
// customer as-is. The website chat (gemini-proxy) already guarded
// all of these; this channel now runs the identical guard against
// the same knowledge string the model was given. Written without
// type annotations so the Node test can evaluate the exact source.
// Standalone copy (Edge Functions deploy as one file) — keep in
// step with gemini-proxy / src/lib/brain.ts.
const PRICE_TOKEN_RE = /(?:\b(Rs\.?|PKR|USD|GBP|EUR)\s?|([$£€₹₨])\s?)(\d[\d,]*(?:\.\d{1,2})?)|\b(\d[\d,]*(?:\.\d{1,2})?)\s?(rupees|rs\.?|pkr|dollars|usd|pounds|gbp|euros|eur)\b|\b(\d[\d,]*(?:\.\d{1,2})?)\/-|\b(\d+(?:\.\d+)?)\s?%\s?(off|discount)\b|\b(?:discount of|save)\s+(\d+(?:\.\d+)?)\s?%|\b(?:price|costs?|costing|fee|charges?|rate)\s*(?:is|are|:|=)?\s*(\d[\d,]*(?:\.\d{1,2})?)/gi;

function priceCurrency(word) {
  const w = String(word).toLowerCase().replace('.', '');
  if (w === '$' || w === 'usd' || w === 'dollars') return 'USD';
  if (w === '£' || w === 'gbp' || w === 'pounds') return 'GBP';
  if (w === '€' || w === 'eur' || w === 'euros') return 'EUR';
  return 'PKR';
}

function normAmount(raw) {
  const n = Number(String(raw).replace(/,/g, ''));
  return Number.isFinite(n) ? String(n) : String(raw).replace(/,/g, '');
}

const NUM_WORDS = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8,
  nine: 9, ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14,
  fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70,
  eighty: 80, ninety: 90,
  ek: 1, do: 2, teen: 3, chaar: 4, char: 4, paanch: 5, panch: 5, chhe: 6,
  saat: 7, aath: 8, nau: 9, das: 10, bees: 20, tees: 30, chaalis: 40,
  pachaas: 50, pachas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90,
};
const NUM_SCALES = {
  hundred: 100, sau: 100, thousand: 1000, hazaar: 1000, hazar: 1000,
  lakh: 100000, million: 1000000,
};
const NUM_WORD_RE = Object.keys({ ...NUM_WORDS, ...NUM_SCALES }).join('|');

function parseNumberWords(raw) {
  let total = 0;
  let current = 0;
  let seen = false;
  for (const w of raw.toLowerCase().split(/[\s-]+/).filter(Boolean)) {
    if (w === 'a' || w === 'an' || w === 'and') { if (!seen) current = 1; continue; }
    if (NUM_WORDS[w] !== undefined) { current += NUM_WORDS[w]; seen = true; continue; }
    const scale = NUM_SCALES[w];
    if (scale === 100) { current = (current || 1) * 100; seen = true; continue; }
    if (scale) { total += (current || 1) * scale; current = 0; seen = true; continue; }
    return null;
  }
  return seen ? total + current : null;
}

function extractPriceTokens(text) {
  const src = String(text || '');
  const out = [];
  for (const m of src.matchAll(PRICE_TOKEN_RE)) {
    if (m[3]) out.push({ raw: m[0], currency: priceCurrency(m[1] || m[2]), amount: normAmount(m[3]), index: m.index ?? 0 });
    else if (m[4]) out.push({ raw: m[0], currency: priceCurrency(m[5]), amount: normAmount(m[4]), index: m.index ?? 0 });
    else if (m[6]) out.push({ raw: m[0], currency: 'PKR', amount: normAmount(m[6]), index: m.index ?? 0 });
    else if (m[7]) out.push({ raw: m[0], currency: 'PCT', amount: normAmount(m[7]), index: m.index ?? 0 });
    else if (m[9]) out.push({ raw: m[0], currency: 'PCT', amount: normAmount(m[9]), index: m.index ?? 0 });
    else if (m[10]) out.push({ raw: m[0], currency: 'ANY', amount: normAmount(m[10]), index: m.index ?? 0 });
  }
  for (const m of src.matchAll(/\b(\d+(?:\.\d+)?)\s?(?:percent|per cent)\b/gi)) {
    out.push({ raw: m[0], currency: 'PCT', amount: normAmount(m[1]), index: m.index ?? 0 });
  }
  if (/\bhalf\s+price\b/i.test(src)) {
    const m = src.match(/\bhalf\s+price\b/i);
    out.push({ raw: m[0], currency: 'PCT', amount: '50', index: m.index ?? 0 });
  }
  for (const m of src.matchAll(/\bfree\b(?!\s+to\b)/gi)) {
    if (/\bfeel\s+$/i.test(src.slice(Math.max(0, (m.index ?? 0) - 6), m.index))) continue;
    // Negated free is not a zero-price claim (gap-hunt 2026-12-23w,
    // client parity): "Haircut is not free — Rs 800" / "haircut
    // free nahi hai" must not be replaced by the price fallback.
    if (/\b(not|never|isn'?t|aren'?t|wasn'?t|no longer)\s+(completely\s+|totally\s+)?$/i
      .test(src.slice(Math.max(0, (m.index ?? 0) - 24), m.index))) continue;
    if (/^\s+nahi\b/i.test(src.slice((m.index ?? 0) + 4, (m.index ?? 0) + 12))) continue;
    // Diary-free is not price-free (gap-hunt 2026-12-23s client,
    // ported 2026-12-23u): "whether 4pm is free", "free slots on
    // Friday" — the honest availability reply was replaced by the
    // unconfirmed-PRICE fallback. The availability guard judges
    // those claims instead. A service that "is free" with no
    // day/time/slot stays a price claim.
    const around = src.slice(Math.max(0, (m.index ?? 0) - 60), (m.index ?? 0) + 30);
    // Narrow on purpose: "Haircut is free today" is still a price
    // claim — only a slot/time subject or a whether/if deferral is
    // diary-free.
    if (/\bfree\s+(slots?|appointments?|tables?|openings?)\b/i.test(around)
      || /\b(slots?|appointments?|tables?|time|day)\s+(is|are|was|were)\s+free\b/i.test(around)
      || /\b\d{1,2}(:\d{2})?\s*(am|pm|baje)\b[^.?!\n]*\b(is|are|was|were)\s+free\b/i.test(around)
      || /\b(whether|if)\b[^.?!\n]*\bfree\b/i.test(around)) continue;
    out.push({ raw: m[0], currency: 'FREE', amount: '0', index: m.index ?? 0 });
  }
  // "20% cheaper" is a discount claim like "20% off" (2026-12-23i).
  for (const m of src.matchAll(/\b(\d+(?:\.\d+)?)\s?%\s?(cheaper|less|lower)\b/gi)) {
    out.push({ raw: m[0], currency: 'PCT', amount: normAmount(m[1]), index: m.index ?? 0 });
  }
  // "complimentary facial" / "no charge" / "on the house" claim a
  // zero price just like "free" does (2026-12-23i).
  for (const m of src.matchAll(/\b(complimentary|no charge|on the house)\b/gi)) {
    out.push({ raw: m[0], currency: 'FREE', amount: '0', index: m.index ?? 0 });
  }
  // Bare amount price claims with no currency word: "Haircut is 999",
  // "Haircut: 999", "only 999 for a haircut", "999 only", Roman Urdu
  // "haircut 999 hai" — the digit-only guard waved these through
  // (2026-12-23i). Amount >= 50 and never a time/count/distance/
  // address tail, so "are 12 Main Road", "is 4 guests" and
  // "open till 9" stay non-claims; a currency tail is already a
  // token above and must not double-count.
  const bareRes = [
    /\bonly\s+(\d[\d,]*)\b(?!\s*(?:am|pm|guests?|people|persons?|minutes?|mins?|hours?|days?|%|rupees|rs\.?|pkr|dollars|usd|pounds|gbp|euros|eur)\b)/gi,
    /\b(?:is|are|:|=)\s*(?:just\s+|only\s+)?(\d[\d,]*)\b(?!\s*(?:am|pm|guests?|people|persons?|minutes?|mins?|hours?|days?|metres?|meters?|km|%|:|\/|-)\b)(?!\s+(?:\w+\s+)?(?:road|street|avenue|lane|drive)\b)(?!\s*(?:rupees|rs\.?|pkr|dollars|usd|pounds|gbp|euros|eur)\b)/gi,
    /(?<![\d.,])(\d[\d,]*)\s+(?:only|hai)\b(?!\s*(?:rupees|rs\.?|pkr|dollars|usd|pounds|gbp|euros|eur)\b)/gi,
  ];
  for (const re of bareRes) {
    for (const m of src.matchAll(re)) {
      const amount = m[1];
      const value = Number(amount.replace(/,/g, ''));
      if (!Number.isFinite(value) || value < 50 || amount.length >= 7) continue;
      const index = (m.index ?? 0) + m[0].lastIndexOf(amount);
      // A currency token already covers this amount ("Rs 800 only").
      if (out.some((t) => index >= t.index && index < t.index + t.raw.length)) continue;
      if (/(?:rs\.?|pkr|usd|gbp|eur|[$£€₹₨])\s*$/i.test(src.slice(Math.max(0, index - 6), index))) continue;
      out.push({ raw: amount, currency: 'ANY', amount: normAmount(amount), index });
    }
  }
  for (const m of src.matchAll(/\b(Rs\.?|PKR|USD|GBP|EUR|[$£€₹₨])\s?\d[\d,]*(?:\.\d{1,2})?\s*(?:[-–—]|to)\s*(\d[\d,]*(?:\.\d{1,2})?)\b/gi)) {
    out.push({ raw: m[2], currency: priceCurrency(m[1]), amount: normAmount(m[2]), index: (m.index ?? 0) + m[0].lastIndexOf(m[2]) });
  }
  for (const m of src.matchAll(/\b(\d[\d,]*)\s*[-–—]\s*\d[\d,]*\s?(rupees|rs\.?|pkr|dollars|usd|pounds|gbp|euros|eur)\b/gi)) {
    out.push({ raw: m[1], currency: priceCurrency(m[2]), amount: normAmount(m[1]), index: m.index ?? 0 });
  }
  const spelledRes = [
    [new RegExp(`\\b((?:a\\s+|an\\s+)?(?:${NUM_WORD_RE})(?:[\\s-]+(?:and\\s+)?(?:${NUM_WORD_RE}))*)\\s+(rupees|rs\\.?|pkr|rupay|rupaye|dollars|usd|pounds|gbp|euros|eur|percent|per cent)\\b`, 'gi'),
      1, (m) => (/percent|cent/.test(m[2]) ? 'PCT' : priceCurrency(m[2].replace(/^rupay.*/, 'rs')))],
    [new RegExp(`\\b(Rs\\.?|PKR|USD|GBP|EUR|[$£€₹₨])\\s*((?:a\\s+|an\\s+)?(?:${NUM_WORD_RE})(?:[\\s-]+(?:and\\s+)?(?:${NUM_WORD_RE}))*)\\b`, 'gi'),
      2, (m) => priceCurrency(m[1])],
    [new RegExp(`\\b(?:price|costs?|fee|charges?|rate)\\s*(?:is|are|:|=)?\\s*((?:a\\s+|an\\s+)?(?:${NUM_WORD_RE})(?:[\\s-]+(?:and\\s+)?(?:${NUM_WORD_RE}))*)\\b`, 'gi'),
      1, () => 'ANY'],
  ];
  for (const [re, wordsGroup, currencyOf] of spelledRes) {
    for (const m of src.matchAll(re)) {
      const value = parseNumberWords(m[wordsGroup] || '');
      const currency = currencyOf(m);
      if (value === null || !currency) continue;
      if (currency === 'ANY' && value < 10) continue;
      out.push({ raw: m[0], currency, amount: String(value), index: m.index ?? 0 });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

const PRICE_CLAUSE_STOP = new Set([
  'the', 'and', 'for', 'with', 'your', 'you', 'our', 'this', 'that', 'will',
  'would', 'can', 'are', 'is', 'was', 'price', 'prices', 'cost', 'costs',
  'fee', 'fees', 'charge', 'charges', 'rate', 'rates', 'total', 'bill',
  'today', 'tomorrow', 'tonight', 'only', 'just', 'also', 'available',
  'booking', 'appointment', 'service', 'services', 'offer', 'offers',
  'discount', 'off', 'per', 'each', 'from', 'starting', 'starts', 'around',
  'about', 'approximately', 'please', 'thanks', 'thank', 'asking', 'welcome',
  'team', 'hai', 'hain', 'ka', 'ki', 'ke', 'mein', 'par', 'aur', 'bhi',
  'free', 'half', 'percent', 'cent', 'rupees', 'rupay', 'dollars', 'pounds',
  'euros', 'get', 'gets', 'now', 'then', 'here', 'there', 'what', 'when',
]);
const PRICE_SYNONYMS = [['cut', 'haircut'], ['colour', 'color'], ['shave', 'beard']];

function priceClauseWords(text) {
  return [...String(text || '').toLowerCase().matchAll(/[a-z][a-z'-]{2,}/g)]
    .map((m) => m[0].replace(/'s$/, '').replace(/s$/, ''))
    .filter((w) => !PRICE_CLAUSE_STOP.has(w) && !NUM_WORDS[w] && !NUM_SCALES[w]);
}

function priceWordMatches(a, b) {
  if (a === b) return true;
  if (PRICE_SYNONYMS.some((g) => g.includes(a) && g.includes(b))) return true;
  return Math.min(a.length, b.length) >= 4 && (a.includes(b) || b.includes(a));
}

function factLinePriceKeys(line) {
  const keys = new Set();
  for (const t of extractPriceTokens(line)) keys.add(t.currency + ':' + t.amount);
  const bare = line.trim().match(/\b(\d[\d,]*)$/);
  if (bare && Number(bare[1].replace(/,/g, '')) >= 10 && !extractPriceTokens(line).length) {
    keys.add('ANY:' + normAmount(bare[1]));
  }
  return keys;
}

// Variant/modifier grounding (gap-hunt 2026-12-23m client, ported
// 2026-12-23o): facts "Haircut Rs 800" grounded the reply "Kids
// haircut is Rs 800" — the clause matched the base line on "haircut"
// alone and the base price was presented as the kids price (same for
// bridal/senior/student...). A clause naming a variant is grounded
// only by a fact line that names that same variant (any alias) AND
// carries the price. Words here are in priceClauseWords form
// (trailing s stripped: kids->kid, ladies->ladie, gents->gent).
const PRICE_MODIFIER_GROUPS = [
  ['kid', 'child', 'children', 'baby', 'bacha', 'bachay', 'bachon', 'bachcha', 'bachchon'],
  ['bridal', 'bride', 'dulhan'],
  ['senior', 'buzurg'],
  ['student'],
  ['ladie', 'women', 'woman', 'female', 'khawateen'],
  ['gent', 'men', 'male', 'mard'],
  ['premium', 'deluxe', 'vip'],
  ['home'],
  ['couple', 'family', 'group'],
  ['express'],
];

function associationUngrounded(text, token, prevTokenEnd, facts) {
  const before = text.slice(0, token.index);
  const clauseStart = Math.max(
    prevTokenEnd,
    before.lastIndexOf('.') + 1, before.lastIndexOf('!') + 1,
    before.lastIndexOf('?') + 1, before.lastIndexOf(';') + 1,
    before.lastIndexOf('\n') + 1,
  );
  let words = priceClauseWords(text.slice(clauseStart, token.index));
  if (token.currency === 'FREE') {
    // "No charge for facial" / "complimentary facial": the thing
    // claimed free is named AFTER the token, so look both ways —
    // a free-parking fact must not ground a free facial.
    const after = text.slice(token.index + token.raw.length);
    const clauseEnd = after.search(/[.!?;\n]/);
    words = [...words, ...priceClauseWords(clauseEnd >= 0 ? after.slice(0, clauseEnd) : after)];
  }
  if (!words.length) return false;
  const lines = String(facts || '').split('\n').map((l) => l.trim()).filter(Boolean)
    .map((line) => ({ words: priceClauseWords(line), keys: factLinePriceKeys(line) }));
  if (!lines.some((l) => l.keys.size)) return false;
  // Variant named in the clause ("kids", "bridal", ...) must be
  // named on the grounding line too — the base service line never
  // grounds a variant price.
  // Modifier may also trail the price: "Haircut is Rs 800 for
  // students." Only the segment right after the token (up to a
  // comma / "and" / sentence end) counts, so a second service
  // priced later in the sentence never taints this one.
  const afterSegment = text.slice(token.index + token.raw.length)
    .split(/[,;.!?\n]|\band\b/i)[0];
  const modifierWords = [...words, ...priceClauseWords(afterSegment)];
  const clauseModifiers = PRICE_MODIFIER_GROUPS
    .filter((g) => modifierWords.some((w) => g.includes(w)));
  let best = 0;
  let bestHasPrice = false;
  for (const line of lines) {
    const score = words.filter((w) => line.words.some((lw) => priceWordMatches(w, lw))).length;
    if (score > best) { best = score; bestHasPrice = false; }
    if (score === best && score > 0
      && clauseModifiers.every((g) => line.words.some((lw) => g.includes(lw)))
      && (line.keys.has(token.currency + ':' + token.amount) || line.keys.has('ANY:' + token.amount)
        // A bare/ANY claim ("haircut price is 800") is grounded by
        // that service's price in ANY currency the facts name —
        // keying only ANY:800 false-guarded the correct reply
        // (gap-hunt 2026-12-23i).
        || (token.currency === 'ANY' && [...line.keys].some((k) => k.endsWith(':' + token.amount))))) {
      bestHasPrice = true;
    }
  }
  return !bestHasPrice;
}

function ungroundedPriceTokens(text, facts) {
  const keys = new Set();
  const amounts = new Set();
  const bareAmounts = new Set();
  for (const t of extractPriceTokens(facts)) {
    keys.add(t.currency + ':' + t.amount);
    if (t.currency !== 'PCT' && t.currency !== 'FREE') amounts.add(t.amount);
  }
  for (const line of String(facts || '').split('\n')) {
    const m = line.trim().match(/\b(\d[\d,]*)$/);
    if (m && Number(m[1].replace(/,/g, '')) >= 10 && !extractPriceTokens(line).length) {
      bareAmounts.add(normAmount(m[1]));
    }
  }
  const tokens = extractPriceTokens(text);
  return tokens.filter((t, i) => {
    const grounded = keys.has(t.currency + ':' + t.amount)
      || (t.currency === 'ANY' && amounts.has(t.amount))
      || (t.currency !== 'PCT' && t.currency !== 'FREE' && bareAmounts.has(t.amount));
    if (!grounded) return true;
    const prevEnd = i > 0 ? tokens[i - 1].index + tokens[i - 1].raw.length : 0;
    return associationUngrounded(text, t, prevEnd, facts);
  });
}

const ACTION_CLAIM_RES = [
  /\b(booking|appointment|reservation|order|slot)\s+(is|has been|was)\s+(now\s+)?(confirmed|booked|done|placed|changed|cancelled|canceled|rescheduled)\b/i,
  /^\s*(booking|appointment|reservation|order|payment|refund)\s+(confirmed|received|issued|placed)\b/im,
  /\byou(?:'re| are)\s+(now\s+)?(booked|confirmed)\b/i,
  /\b(i|we)(?:'ve| have)?\s+(confirmed|booked|cancelled|canceled|changed|rescheduled)\s+(your|the|it)\b/i,
  /\b(sms|whatsapp|email|message|confirmation)\s+(has been|was|is)\s+sent\b/i,
  /\b(i|we)(?:'ve| have)?\s+sent\s+(you\s+)?(an?|the)\s+(sms|whatsapp|email|message|confirmation)\b/i,
  /\b(refund|payment)\s+(has been|was|is)\s+(processed|issued|completed|received|done)\b/i,
  /\b(i|we)(?:'ve| have)?\s+(refunded|processed your (refund|payment))\b/i,
  /\b(transferring|transferred)\s+you\b/i,
  /\b(booking|appointment)\s+confirm\s+ho\s+gayi\b/i,
  /\b(sms|message|whatsapp)\s+bhej\s+diya\b/i,
  /\b(refund|cancel)\s+kar\s+diya\b/i,
  // gap-hunt 2026-12-23i: same false claims, other natural wordings.
  /\ball booked\b/i,
  /\b(i|we)(?:'ve| have)?\s+booked you\b/i,
  /^\s*(appointment|booking|reservation|order|table)\s+(set|done|booked)\b/im,
  /\b(appointment|booking|reservation)\s+(is|has been|was)\s+(set|moved|shifted)\b/i,
  /^\s*(cancelled|canceled|changed|rescheduled|moved)\s+(your|the)\b/im,
  /^\s*(confirmation|sms|message|whatsapp|email)\s+sent\b/im,
  /\b(i|we)(?:'ve| have)?\s+sent\s+(confirmation|a confirmation|the confirmation)\b/i,
  /\b(booking|appointment)\s+ho\s+gayi\b/i,
  /\bcancel\s+ho\s+gaya\b/i,
  /\b(whatsapp|message|sms)\s+kar\s+diya\b/i,
  /\bbooking\s+kar\s+di\b/i,
  // gap-hunt 2026-12-23s client, ported 2026-12-23u:
  // availability-answer wordings that also claim the booking was
  // done ("khali hai, book kar diya").
  /\bbook\s+kar\s+(diya|di|diye)\b/i,
  /\b(booked|reserved)\s+(it|that|this|the slot|your slot)\s+for you\b/i,
  /\b(slot|time)\s+is\s+yours\b/i,
];

function actionClaimMatches(text) {
  const out = [];
  for (const sentence of String(text || '').matchAll(/[^.!?\n]+[.!?]?/g)) {
    const part = sentence[0];
    if (/\b(not|n't|never|will|would|team)\b[^.?!]*\b(confirm|confirmed|sent|send|processed|cancel)/i.test(part)
      && !/\bhas been\b/i.test(part)) continue;
    for (const re of ACTION_CLAIM_RES) {
      const m = part.match(re);
      if (m && m.index !== undefined) out.push({ raw: m[0], index: (sentence.index ?? 0) + m.index });
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

function claimsCompletedAction(text) {
  return actionClaimMatches(text).length > 0;
}

// ---- Invented live-availability claims (gap-hunt 2026-12-23s client,
// ported 2026-12-23u) ----
// The prompt forbids inventing availability, but nothing checked the
// server reply: "Yes, tomorrow 4pm is available", "Friday is fully
// booked", "Kal shaam 4 baje khali hai" reached the visitor although
// this chat cannot see a live diary (and "4pm is not available,
// 5pm is free" was mis-guarded as an unconfirmed PRICE). A claim
// tied to a day/time/slot is replaced with the honest
// team-will-confirm fallback unless a business fact itself states
// that availability for that same day/time ("Friday slots
// available" in the facts grounds repeating it; opening hours
// never do). Honest hedges ("I can't check whether 4pm is
// available", "the team will confirm if it is free") never fire,
// and neither do amenity/price uses ("parking is free", "free
// consultation") with no day/time/slot context.
const AVAIL_DAY_TIME = /\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun|weekend|this week|kal|aaj|parson|subah|dopahar|shaam|sham|raat|morning|afternoon|evening|night)\b|\b\d{1,2}(:\d{2})?\s*(am|pm|baje)\b|(?<![\u0600-\u06FF])(کل|آج|پرسوں|صبح|دوپہر|شام|رات)(?![\u0600-\u06FF])/i;
const AVAIL_BOOKING_NOUN = /\b(slots?|appointments?|bookings?|reservations?|tables?|openings?)\b|اپائنٹمنٹ|سلاٹ|بکنگ|میز/i;
const AVAIL_CLAIM_RES = [
  /\b(slots?|appointments?|tables?|bookings?|reservations?)\b[^.?!]*\b(is|are|was|were)\s+(now\s+)?(available|free|open|fully booked|booked|taken|not available|unavailable|full)\b/i,
  /\bwe have\b[^.?!]*\b(slots?|appointments?|openings?|availability|tables?)\b/i,
  /\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|kal|aaj|parson)\b[^.?!]*\b(is|are|hai|hain)?\s*(fully booked|booked out|available|free|khali|khaali|full|not available|unavailable)\b/i,
  /\b\d{1,2}(:\d{2})?\s*(am|pm|baje)\b[^.?!]*\b(is|are|hai)?\s*(available|free|khali|khaali|booked|taken|not available|unavailable|full)\b/i,
  /\b(available|free|khali|khaali)\b[^.?!]*\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|kal|aaj|parson)\b/i,
  /\b(yes|yeah|yep|sure|ji|haan|han)\b[^.?!]*\b(available|free|khali|khaali)\b/i,
  /\b(that|this|the)\s+(time|slot|day)\s+(is|was)\s+(available|free|open|booked|taken|not available|unavailable|full)\b/i,
  /\b(slot|time|din|waqt)\b[^.?!]*\b(khali|khaali)\s+hai\b/i,
  /(?<![\u0600-\u06FF])(کل|آج|پرسوں)(?![\u0600-\u06FF])[^۔؟?!]*(خالی|دستیاب)\s+ہے/,
  /\bnot available\b[^.?!]*\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}\s*(am|pm|baje))\b/i,
];

function availabilityClaimMatches(text, facts) {
  const out = [];
  const factLines = String(facts || '').split('\n').map((l) => l.trim()).filter(Boolean);
  for (const sentence of String(text || '').matchAll(/[^.!?\n]+[.!?]?/g)) {
    const part = sentence[0];
    // Honest form: cannot check / team will confirm / whether / if.
    if (/\b(can'?t|cannot|can not|not sure|don'?t know|whether|will confirm|team will|check with|confirm karke|confirm karegi|confirm kar degi|check nahi kar sakta|andaza nahi)\b/i.test(part)) continue;
    if (/\bif\b[^.?!]*\b(available|free|khali)\b/i.test(part)) continue;
    // Amenities / price-free with no diary context.
    if (/\b(parking|wi-?fi|internet|consultation|delivery)\b/i.test(part)
      && !AVAIL_BOOKING_NOUN.test(part) && !AVAIL_DAY_TIME.test(part)) continue;
    // Service availability is not diary availability (gap-hunt
    // 2026-12-23w, client parity): "Yes, facial is available."
    // names a fact-carried service, no day/time/slot — pass. A
    // bare "Yes, it is available." still fires below.
    if (/\b(yes|yeah|yep|sure|ji|haan|han)\b[^.?!]*\b(available|free|khali|khaali)\b/i.test(part)
      && !AVAIL_BOOKING_NOUN.test(part) && !AVAIL_DAY_TIME.test(part)) {
      const factWords = new Set(factLines.join(' ').toLowerCase()
        .match(/[a-z][a-z-]{2,}/g) || []);
      const named = (part.toLowerCase().match(/[a-z][a-z-]{2,}/g) || [])
        .filter((w) => !['yes', 'yeah', 'yep', 'sure', 'haan', 'available', 'free',
          'khali', 'khaali', 'hai', 'hain', 'the', 'this', 'that', 'with', 'your', 'our'].includes(w));
      if (named.some((w) => factWords.has(w))) continue;
    }
    for (const re of AVAIL_CLAIM_RES) {
      const m = part.match(re);
      if (!m || m.index === undefined) continue;
      // Grounded only when a fact line itself states availability
      // for a day/time token named in this claim. Opening-hours
      // lines ("Open Mon-Sat 9am-9pm") carry no availability word,
      // so they never ground a free-slot claim.
      const claimTokens = part.toLowerCase()
        .match(/\b(today|tomorrow|tonight|monday|tuesday|wednesday|thursday|friday|saturday|sunday|kal|aaj|parson|\d{1,2}(?::\d{2})?\s*(?:am|pm|baje))\b/g) || [];
      const grounded = factLines.some((line) => {
        if (!/\b(available|availability|free|khali|khaali|slots?|openings?|booked|full)\b/i.test(line)) return false;
        const lower = line.toLowerCase();
        return claimTokens.length > 0
          && claimTokens.some((tok) => lower.includes(tok.replace(/\s+/g, ' ')) || lower.includes(tok.replace(/\s+/g, '')));
      });
      if (!grounded) out.push({ raw: m[0], index: (sentence.index ?? 0) + m.index });
      break;
    }
  }
  return out.sort((a, b) => a.index - b.index);
}

function claimsLiveAvailability(text, facts) {
  return availabilityClaimMatches(text, facts).length > 0;
}

// Forged history: client-supplied "agent" turns quoting a fake price,
// claiming a completed action or inventing live availability are
// redacted before the model sees them as its own words.
function redactUngroundedPrices(text, facts) {
  const bad = [
    ...ungroundedPriceTokens(text, facts).map((t) => ({ raw: t.raw, index: t.index, label: '[unconfirmed price removed]' })),
    ...actionClaimMatches(text).map((t) => ({ ...t, label: '[unconfirmed action removed]' })),
    ...availabilityClaimMatches(text, facts).map((t) => ({ ...t, label: '[unconfirmed availability removed]' })),
  ].sort((a, b) => a.index - b.index);
  if (!bad.length) return text;
  let out = '';
  let cursor = 0;
  for (const t of bad) {
    if (t.index < cursor) continue;
    out += text.slice(cursor, t.index) + t.label;
    cursor = t.index + t.raw.length;
  }
  return out + text.slice(cursor);
}

function detectReplyLang(question) {
  const t = String(question || '');
  if (/[؀-ۿ]/.test(t)) return 'urdu-script';
  if (/\b(kitna|kitne|kahan|bata dein|batao|chahiye|shukriya|kaunsi|kaunsa)\b/i.test(t)) return 'roman-urdu';
  const hits = ['mera', 'mujhe', 'kal', 'aaj', 'baje', 'theek', 'karna', 'kya', 'hai', 'aap', 'naam']
    .filter((w) => new RegExp('\\b' + w + '\\b', 'i').test(t)).length;
  return hits >= 2 ? 'roman-urdu' : 'english';
}

// A reply claiming a completed action this chat cannot do,
// inventing live availability, or claiming a price the facts do not
// support, is replaced whole with an honest, language-mirrored
// fallback — never shown as-is. Completed-action AND availability
// claims are checked before prices so "4pm is not available, 5pm is
// free" is not misread as a price (gap-hunt 2026-12-23s/23u).
function guardUngroundedPriceReply(reply, facts, businessName, question, leadCapture, transferPhone) {
  const lang = detectReplyLang(question);
  if (claimsCompletedAction(reply) || claimsLiveAvailability(reply, facts)) {
    if (lang === 'roman-urdu') {
      return { guarded: true, text: 'Ye main yahan se confirm nahi kar sakta — ' + businessName + ' ki team confirm karke bata degi.' + (leadCapture ? ' Apna naam aur phone number de dein taake team rabta kar sake.' : '') };
    }
    if (lang === 'urdu-script') {
      return { guarded: true, text: 'یہ میں یہاں سے تصدیق نہیں کر سکتا — ' + businessName + ' کی ٹیم تصدیق کر کے بتائے گی۔' + (leadCapture ? ' اپنا نام اور فون نمبر دے دیں تاکہ ٹیم رابطہ کر سکے۔' : '') };
    }
    return { guarded: true, text: leadCapture
      ? "I can't confirm that from here yet — the team at " + businessName + ' will confirm it for you. Leave your name and phone number so they can reach you.'
      : "I can't confirm that from here yet. Please contact " + businessName + ' directly' + (transferPhone ? ' on ' + transferPhone : '') + '.' };
  }
  if (!ungroundedPriceTokens(reply, facts).length) return { text: reply, guarded: false };
  if (lang === 'roman-urdu') {
    return { guarded: true, text: leadCapture
      ? 'Is ki confirm price mere paas abhi nahi hai, andaza nahi lagaunga. Apna naam aur phone number de dein, ' + businessName + ' ki team sahi price bata degi.'
      : 'Is ki confirm price mere paas abhi nahi hai, andaza nahi lagaunga. ' + businessName + ' se seedha rabta kar lein' + (transferPhone ? ' ' + transferPhone + ' par' : '') + '.' };
  }
  if (lang === 'urdu-script') {
    return { guarded: true, text: leadCapture
      ? 'اس کی تصدیق شدہ قیمت میرے پاس ابھی نہیں ہے، اندازہ نہیں لگاؤں گا۔ اپنا نام اور فون نمبر دے دیں، ' + businessName + ' کی ٹیم درست قیمت بتا دے گی۔'
      : 'اس کی تصدیق شدہ قیمت میرے پاس ابھی نہیں ہے، اندازہ نہیں لگاؤں گا۔ براہ کرم ' + businessName + ' سے براہ راست رابطہ کریں۔' };
  }
  return { guarded: true, text: leadCapture
    ? "I don't have a confirmed price for that yet, and I don't want to guess. Leave your name and phone number and the team at " + businessName + ' will confirm the correct price.'
    : "I don't have a confirmed price for that yet, and I don't want to guess. Please contact " + businessName + ' directly' + (transferPhone ? ' on ' + transferPhone : '') + '.' };
}
// --- end brain guard ---

// ---------- Gemini (seller key first; null = honest fallback) ----------

async function askGemini(
  db: DbConfig,
  question: string,
  knowledge: string,
  businessName: string,
  agent: AgentRow,
  history: Array<{ role: string; text: string }> = [],
): Promise<string | null> {
  const sellerKey = await resolveSellerGeminiKey(db, agent.seller_id);
  if (sellerKey.kind === 'failed') {
    console.warn('[telephony-webhook] seller key saved but unusable — honest fallback');
    return null;
  }
  const apiKey = sellerKey.kind === 'key'
    ? sellerKey.key
    : (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  if (!apiKey) return null;
  const model = ALLOWED_MODELS.includes((agent.llm_model ?? '').trim().toLowerCase())
    ? (agent.llm_model ?? '').trim().toLowerCase()
    : DEFAULT_MODEL;
  const system = [
    agent.system_prompt?.trim() ||
      `You are the phone assistant for ${businessName}. Answer the caller using ONLY the business knowledge below.`,
    'This is a live phone call: reply in 1-2 short spoken sentences, plain text only, no lists or markdown.',
    'Reply in the same language the caller used: English stays English, Roman Urdu or Urdu stays in that language. A short reply (a name or a number) does not change the language of the call so far.',
    'If the knowledge does not contain the answer, say you do not have that information yet and offer to take a name and phone number for a callback.',
    'Never invent prices, timings, addresses, phone numbers, services or offers.',
    '',
    'Business knowledge:',
    knowledge.trim() || '(No business knowledge has been added yet.)',
  ].join('\n');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [
            // Conversation history: the caller must not repeat
            // themselves every turn (name/time already given).
            // Forged/legacy history: a stored agent turn quoting an
            // ungrounded price is redacted before the model sees it
            // as its own words (gemini-proxy parity).
            ...sanitizeHistoryTurns(history.slice(-6)).map((t) => ({
              role: t.role,
              parts: [{ text: t.role === 'model' ? redactUngroundedPrices(t.text, knowledge) : t.text }],
            })),
            { role: 'user', parts: [{ text: question.slice(0, 2000) }] },
          ],
          generationConfig: { temperature: 0.3, maxOutputTokens: 200 },
        }),
        signal: controller.signal,
      },
    );
    if (!res.ok) {
      console.warn('[telephony-webhook] Gemini request failed with status', res.status);
      return null;
    }
    const data = (await res.json()) as {
      promptFeedback?: { blockReason?: string };
      candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    };
    const candidate = data.candidates?.[0];
    if (data.promptFeedback?.blockReason || candidate?.finishReason === 'MAX_TOKENS'
      || (candidate?.finishReason && candidate.finishReason !== 'STOP')) return null;
    const text = (candidate?.content?.parts ?? [])
      .filter((part) => !part.thought)
      .map((part) => part.text ?? '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (!text) return null;
    // Price/action/availability grounding: an invented price (or a
    // variant price, false completed action, invented availability)
    // is replaced whole with the honest fallback — never spoken.
    const guarded = guardUngroundedPriceReply(text, knowledge, businessName, question, true, '');
    if (guarded.guarded) console.warn('[telephony-webhook] reply claimed a price/action not in the business facts — honest fallback spoken');
    return guarded.text.slice(0, MAX_SPOKEN_CHARS);
  } catch {
    console.warn('[telephony-webhook] Gemini request error');
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

// ---------- call row bookkeeping (best effort; never breaks the call) ----------

interface CallRow {
  id: string;
  transcript: unknown;
}

async function findCallRow(db: DbConfig, callSid: string): Promise<CallRow | null> {
  const { ok, data } = await dbFetch(
    db,
    `calls?provider_call_sid=eq.${encodeURIComponent(callSid)}&select=id,transcript&limit=1`,
  );
  if (!ok || !Array.isArray(data) || data.length === 0) return null;
  return data[0] as CallRow;
}

async function recordTurns(
  db: DbConfig,
  phone: PhoneRow,
  callSid: string,
  callerNumber: string,
  turns: Array<{ role: string; text: string }>,
): Promise<void> {
  if (!callSid || !phone.agent) return;
  const clientId = phone.client_id ?? phone.agent.client_id;
  if (!clientId) return;
  try {
    const existing = await findCallRow(db, callSid);
    if (existing) {
      const transcript = Array.isArray(existing.transcript) ? existing.transcript : [];
      // Replay/abuse bound: a real call is capped at MAX_CALL_TURNS,
      // so a transcript far past that is never appended to again.
      if (transcript.length > 200) return;
      await dbFetch(db, `calls?id=eq.${encodeURIComponent(existing.id)}`, {
        method: 'PATCH',
        body: { transcript: [...transcript, ...turns] },
        prefer: 'return=minimal',
      });
    } else {
      await dbFetch(db, 'calls', {
        method: 'POST',
        body: {
          seller_id: phone.seller_id,
          client_id: clientId,
          agent_id: phone.agent.id,
          caller_number: callerNumber || null,
          summary: null,
          transcript: turns,
          duration_sec: 0,
          outcome: 'in_progress',
          provider_call_sid: callSid,
        },
        prefer: 'return=minimal',
      });
    }
  } catch {
    console.warn('[telephony-webhook] call transcript write failed');
  }
}

// One lead per finished call where the caller actually spoke,
// deduped by provider call sid in collected_data (status callbacks
// replay). Name is unknown on a phone call — phone + first words
// are the honest lead; never an invented name.
async function saveCallLead(
  db: DbConfig,
  phone: PhoneRow | null,
  params: Record<string, string>,
  transcript: unknown,
): Promise<void> {
  const callSid = params.CallSid ?? '';
  const from = (params.From ?? '').trim();
  if (!callSid || !from || !phone?.agent) return;
  const turns = Array.isArray(transcript) ? transcript as Array<{ role?: string; text?: string }> : [];
  const callerTurns = turns.filter((t) => t?.role === 'caller' && t?.text?.trim());
  if (callerTurns.length === 0) return;
  const clientId = phone.client_id ?? phone.agent.client_id;
  if (!clientId) return;
  const existing = await dbFetch(
    db,
    `leads?collected_data->>call_sid=eq.${encodeURIComponent(callSid)}&select=id&limit=1`,
  );
  if (!existing.ok) return; // cannot prove no lead exists — no duplicate
  if (Array.isArray(existing.data) && existing.data.length > 0) return;
  await dbFetch(db, 'leads', {
    method: 'POST',
    body: {
      seller_id: phone.seller_id,
      client_id: clientId,
      agent_id: phone.agent.id,
      name: 'Phone caller',
      phone: from,
      note: `Lead from phone call: ${callerTurns.map((t) => t.text).join(' | ').slice(0, 500)}`,
      source: 'phone',
      collected_data: { call_sid: callSid },
    },
    prefer: 'return=minimal',
  });
}

async function finaliseCall(
  db: DbConfig,
  phone: PhoneRow | null,
  params: Record<string, string>,
): Promise<string | null> {
  const callSid = params.CallSid ?? '';
  if (!callSid) return null;
  const patch: Record<string, unknown> = {};
  const duration = Number.parseInt(params.CallDuration ?? params.Duration ?? '', 10);
  if (Number.isFinite(duration) && duration >= 0) patch.duration_sec = Math.min(duration, 86400);
  if (params.RecordingUrl && /^https:\/\//i.test(params.RecordingUrl) && params.RecordingUrl.length <= 1000) {
    patch.recording_url = params.RecordingUrl;
  }
  if (params.RecordingSid) patch.recording_sid = params.RecordingSid.slice(0, 100);
  const callStatus = (params.CallStatus ?? '').trim().slice(0, 50);
  if (callStatus) patch.outcome = callStatus;
  if (Object.keys(patch).length === 0) return null;
  try {
    const existing = await findCallRow(db, callSid);
    if (existing) {
      const patchRes = await dbFetch(db, `calls?id=eq.${encodeURIComponent(existing.id)}`, {
        method: 'PATCH',
        body: patch,
        prefer: 'return=minimal',
      });
      // Duration not saved = charge would bill the old (0s) row and
      // ack a free call. Signal retry instead.
      if (!patchRes.ok) return 'db_error';
      await saveCallLead(db, phone, params, existing.transcript);
      return existing.id;
    }
    // No turn was recorded (e.g. caller hung up during the greeting, or this
    // is a recording callback for a call we never saw). Insert what we know —
    // duration/recording/outcome only, no invented transcript.
    if (phone?.agent) {
      const clientId = phone.client_id ?? phone.agent.client_id;
      if (clientId) {
        const inserted = await dbFetch(db, 'calls', {
          method: 'POST',
          body: {
            seller_id: phone.seller_id,
            client_id: clientId,
            agent_id: phone.agent.id,
            caller_number: params.From || null,
            summary: null,
            transcript: [],
            duration_sec: typeof patch.duration_sec === 'number' ? patch.duration_sec : 0,
            outcome: typeof patch.outcome === 'string' ? patch.outcome : 'completed',
            provider_call_sid: callSid,
            ...(patch.recording_url ? { recording_url: patch.recording_url } : {}),
            ...(patch.recording_sid ? { recording_sid: patch.recording_sid } : {}),
          },
          prefer: 'return=representation',
        });
        if (!inserted.ok) return 'db_error';
        const rows = inserted.data as Array<{ id?: string }> | null;
        return Array.isArray(rows) && rows[0]?.id ? rows[0].id : null;
      }
    }
  } catch {
    console.warn('[telephony-webhook] call finalise write failed');
    return 'db_error';
  }
  return null;
}

// ---------- SMS action ----------

// Per-seller SMS rate limit (per-isolate, best-effort): the wallet
// debit bounds spend, this bounds spam velocity to one destination
// list. Store is pruned and capped like the other functions.
const smsRateStore = new Map<string, number[]>();
function checkSmsRate(sellerId: string): boolean {
  const now = Date.now();
  const stamps = (smsRateStore.get(sellerId) ?? []).filter((t) => t > now - 60_000);
  if (stamps.length >= 30) { smsRateStore.set(sellerId, stamps); return false; }
  if (!smsRateStore.has(sellerId) && smsRateStore.size >= 10000) {
    for (const [k, v] of smsRateStore) {
      if (v.every((t) => t <= now - 60_000)) smsRateStore.delete(k);
    }
    if (smsRateStore.size >= 10000) return false;
  }
  stamps.push(now);
  smsRateStore.set(sellerId, stamps);
  return true;
}

async function handleSms(req: Request): Promise<Response> {
  const accountSid = (Deno.env.get('TWILIO_ACCOUNT_SID') ?? '').trim();
  const authToken = (Deno.env.get('TWILIO_AUTH_TOKEN') ?? '').trim();
  const defaultFrom = (Deno.env.get('TWILIO_FROM_NUMBER') ?? '').trim();
  if (!accountSid || !authToken) return notConfigured('SMS sending (TWILIO_ACCOUNT_SID / TWILIO_AUTH_TOKEN)');

  // This function is deployed --no-verify-jwt for Twilio, so verify the
  // caller's Supabase JWT here before spending money on an SMS.
  const authorization = req.headers.get('Authorization') ?? '';
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
  const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim();
  if (!authorization.toLowerCase().startsWith('bearer ') || authorization.trim().length <= 7) {
    return json({ error: 'Authorization header required.', code: 'unauthorized' }, 401);
  }
  if (!supabaseUrl || !anonKey) return notConfigured('SMS auth check (SUPABASE_URL / SUPABASE_ANON_KEY)');
  let userId = '';
  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: authorization },
      signal: AbortSignal.timeout(8000),
    });
    if (!userRes.ok) return json({ error: 'Invalid or expired session.', code: 'unauthorized' }, 401);
    const user = (await userRes.json()) as { id?: string; role?: string };
    if (!user.id || user.role === 'anon') {
      return json({ error: 'A signed-in user session is required to send SMS.', code: 'unauthorized' }, 401);
    }
    userId = user.id;
  } catch {
    return json({ error: 'Could not verify the session. Please try again.', code: 'auth_check_failed' }, 502);
  }

  // Seller-only + wallet billing (DELTA #19): the caller must be an
  // active seller; their wallet pays per SMS. Fail closed when the
  // seller or balance cannot be verified.
  const db = dbConfig();
  if (!db) return notConfigured('SMS billing (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)');
  const sellerRes = await dbFetch(
    db,
    `sellers?user_id=eq.${encodeURIComponent(userId)}&status=eq.active&select=id,expires_at&limit=1`,
  );
  const sellerRows = sellerRes.data as Array<{ id?: string; expires_at?: string | null }> | null;
  const sellerRow = sellerRes.ok && Array.isArray(sellerRows) ? sellerRows[0] : undefined;
  const sellerId = sellerRow?.id;
  if (!sellerId) {
    return json({ error: 'Only an active seller account can send SMS.', code: 'forbidden' }, 403);
  }
  if (sellerRow?.expires_at && new Date(sellerRow.expires_at).getTime() <= Date.now()) {
    return json({ error: 'Your seller account has expired. Please renew to continue.', code: 'seller_expired' }, 403);
  }

  let body: Record<string, unknown>;
  try {
    const declared = Number.parseInt(req.headers.get('Content-Length') ?? '', 10);
    if (Number.isFinite(declared) && declared > 16 * 1024) {
      return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
    }
    const rawText = await req.text();
    if (new TextEncoder().encode(rawText).length > 16 * 1024) {
      return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
    }
    body = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Request body must be a JSON object.', code: 'bad_request' }, 400);
  }
  const to = typeof body.to === 'string' ? body.to.trim() : '';
  const from = (typeof body.from === 'string' && body.from.trim()) || defaultFrom;
  const message = typeof body.body === 'string' ? body.body.trim() : '';
  if (!/^\+[1-9]\d{6,14}$/.test(to)) {
    return json({ error: 'to must be an E.164 number, e.g. +14155550123.', code: 'bad_request' }, 400);
  }
  if (!from) return notConfigured('SMS sender number (TWILIO_FROM_NUMBER, or pass from)');
  if (!message || message.length > 1600) {
    return json({ error: 'body is required (max 1600 characters).', code: 'bad_request' }, 400);
  }
  // Optional client idempotency key (gap-hunt 2026-12-24bd): every
  // request used to mint a fresh random debit key, so a client retry
  // after a timeout debited the wallet again AND sent a second SMS.
  const rawIdempotencyKey = (req.headers.get('Idempotency-Key') ?? '').trim()
    || (typeof body.idempotency_key === 'string' ? body.idempotency_key.trim() : '');
  if (rawIdempotencyKey && !/^[A-Za-z0-9._:-]{8,128}$/.test(rawIdempotencyKey)) {
    return json({ error: 'idempotency_key must be 8-128 characters (letters, digits, . _ : -).', code: 'bad_request' }, 400);
  }

  // A caller-supplied sender must be a number this seller owns.
  if (typeof body.from === 'string' && body.from.trim()) {
    const ownRes = await dbFetch(
      db,
      `phone_numbers?e164=eq.${encodeURIComponent(from)}&seller_id=eq.${encodeURIComponent(sellerId)}&status=eq.active&select=id&limit=1`,
    );
    const ownRows = ownRes.data as unknown[] | null;
    if (!ownRes.ok || !Array.isArray(ownRows) || ownRows.length === 0) {
      return json({ error: 'The sender number does not belong to your account.', code: 'forbidden' }, 403);
    }
  }

  if (!checkSmsRate(sellerId)) {
    return json({ error: 'Too many SMS messages. Please wait and try again.', code: 'rate_limited' }, 429);
  }
  const smsRate = await rateCents(db, to, 'sms');
  if (smsRate === null) {
    return json(
      { error: 'SMS pricing is not configured yet (Setup pending).', code: 'not_configured' },
      503,
    );
  }
  const balanceCents = await walletBalanceCents(db, sellerId);
  if (balanceCents === null || balanceCents < smsRate) {
    return json(
      { error: 'Insufficient wallet balance to send SMS. Please top up your phone wallet.', code: 'insufficient_balance' },
      402,
    );
  }
  // Debit before sending so concurrent sends cannot overdraw; refunded
  // idempotently below if the provider rejects the message.
  // Seller-scoped so two sellers reusing the same client key can
  // never collide on the globally-unique wallet idempotency key.
  const debitKey = rawIdempotencyKey
    ? `sms_charge:${sellerId}:${rawIdempotencyKey}`
    : `sms_charge:${crypto.randomUUID()}`;
  if (smsRate > 0) {
    const debit = await callRpc(db, 'wallet_debit', {
      p_seller_id: sellerId,
      p_amount_cents: smsRate,
      p_kind: 'sms_charge',
      p_ref_type: 'sms',
      p_ref_id: to,
      p_idempotency_key: debitKey,
    });
    if (!debit.ok) {
      return json(
        { error: 'Insufficient wallet balance to send SMS. Please top up your phone wallet.', code: 'insufficient_balance' },
        402,
      );
    }
    // wallet_debit is idempotent on the key: already_applied means
    // this exact request was debited before (a retry after a timeout,
    // or a concurrent duplicate). Sending again would double-text the
    // customer, so stop here — no second debit, no second SMS. The
    // first attempt either sent, or was refunded after a provider
    // rejection; either way a new message needs a new key.
    const debitStatus = (debit.data as { status?: string } | null)?.status;
    if (debitStatus === 'already_applied') {
      return json(
        { error: 'This SMS request was already processed. Do not retry it with the same idempotency key; use a new key only for a new message.', code: 'duplicate_request' },
        409,
      );
    }
  }
  const refundDebit = async (): Promise<boolean> => {
    if (smsRate <= 0) return true;
    const refund = await callRpc(db, 'wallet_topup_credit', {
      p_seller_id: sellerId,
      p_amount_cents: smsRate,
      p_ref_type: 'sms',
      p_ref_id: to,
      p_idempotency_key: `refund:${debitKey}`,
      p_kind: 'refund',
    });
    if (!refund.ok) console.warn('[telephony-webhook] SMS refund failed with status', refund.status);
    return refund.ok;
  };

  try {
    const res = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/Messages.json`,
      {
        method: 'POST',
        headers: {
          Authorization: `Basic ${btoa(`${accountSid}:${authToken}`)}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({ To: to, From: from, Body: message }).toString(),
        signal: AbortSignal.timeout(10000),
      },
    );
    const data = (await res.json().catch(() => null)) as { sid?: string; status?: string } | null;
    if (!res.ok || !data?.sid) {
      console.warn('[telephony-webhook] Twilio SMS failed with status', res.status);
      const refunded = await refundDebit();
      return json({ error: refunded ? 'The SMS provider rejected the message. Your wallet was refunded.' : 'The SMS provider rejected the message. The wallet refund could not be completed — please contact support.', code: 'provider_error', status: res.status }, 502);
    }
    // Usage record (best effort; the wallet debit is the money record).
    const usageWrite = await dbFetch(db, 'usage_events', {
      method: 'POST',
      body: {
        seller_id: sellerId,
        kind: 'sms',
        quantity: 1,
        rate_cents: smsRate,
        cost_cents: smsRate,
        charge_cents: smsRate,
      },
      prefer: 'return=minimal',
    });
    if (!usageWrite.ok) console.warn('[telephony-webhook] usage_events write failed with status', usageWrite.status);
    return json({ sid: data.sid, status: data.status ?? 'queued', to, from, charged_cents: smsRate });
  } catch {
    console.warn('[telephony-webhook] Twilio SMS request error');
    const refunded = await refundDebit();
    return json({ error: refunded ? 'The SMS provider could not be reached. Your wallet was refunded.' : 'The SMS provider could not be reached. The wallet refund could not be completed — please contact support.', code: 'provider_error' }, 502);
  }
}

// ---------- voice webhook ----------

const FINAL_STATUSES = new Set(['completed', 'busy', 'no-answer', 'failed', 'canceled']);

Deno.serve(async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (url.searchParams.get('action') === 'sms') {
    if (req.method !== 'POST') return json({ error: 'Method not allowed. Use POST.', code: 'method_not_allowed' }, 405);
    return handleSms(req);
  }
  if (req.method !== 'POST' && req.method !== 'GET') {
    return json({ error: 'Method not allowed.', code: 'method_not_allowed' }, 405);
  }

  const authToken = (Deno.env.get('TWILIO_AUTH_TOKEN') ?? '').trim();
  if (!authToken) return notConfigured('Telephony (TWILIO_AUTH_TOKEN)');
  const db = dbConfig();
  if (!db) return notConfigured('Telephony database access (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)');

  const params: Record<string, string> = {};
  if (req.method === 'GET') {
    for (const [key, value] of url.searchParams.entries()) params[key] = value;
  } else {
    const declared = Number.parseInt(req.headers.get('Content-Length') ?? '', 10);
    if (Number.isFinite(declared) && declared > 64 * 1024) {
      return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
    }
    const form = await req.formData().catch(() => null);
    if (form) {
      for (const [key, value] of form.entries()) {
        if (typeof value === 'string') params[key] = value;
      }
    }
  }

  const signature = req.headers.get('X-Twilio-Signature') ?? '';
  const verified = await verifyTwilioSignature(authToken, req.url, params, req.method === 'GET', signature);
  if (!verified) {
    console.warn('[telephony-webhook] signature verification failed');
    return json({ error: 'Invalid Twilio signature.', code: 'invalid_signature' }, 403);
  }

  const to = (params.To ?? '').trim();
  const from = (params.From ?? '').trim();
  const callSid = (params.CallSid ?? '').trim();
  const speech = (params.SpeechResult ?? '').trim();
  const callStatus = (params.CallStatus ?? '').trim();

  const phone = to ? await findPhoneRow(db, to) : null;

  // Status / recording callbacks: record and acknowledge with empty TwiML.
  if (FINAL_STATUSES.has(callStatus) || (params.RecordingUrl && !speech)) {
    const callRowId = await finaliseCall(db, phone, params);
    if (callRowId === 'db_error') {
      return json({ error: 'Call record could not be saved; please retry.', code: 'billing_failed' }, 503);
    }
    // Per-minute billing (DELTA #19): debit the seller wallet for the
    // finished call. charge_call_usage is idempotent per call, so a
    // replayed status callback never double-charges. A billing failure
    // is logged, never hidden — the usage row records the full cost.
    if (callRowId && FINAL_STATUSES.has(callStatus)) {
      const charge = await callRpc(db, 'charge_call_usage', {
        p_call_id: callRowId,
        p_direction: 'inbound',
      });
      if (!charge.ok) {
        // Acking here would silently give the call away free: the
        // charge is idempotent per call, so a 503 retry of the
        // status callback can only apply it once.
        console.warn('[telephony-webhook] call charge failed with status', charge.status);
        return json({ error: 'Call billing could not be recorded; please retry.', code: 'billing_failed' }, 503);
      }
    }
    return twiml('');
  }

  const agent = phone?.agent ?? null;
  // Agent must belong to the number's seller: the wallet gate charges
  // phone.seller_id while the Gemini key resolves from agent.seller_id,
  // so a mismatched row would cross-charge two sellers.
  if (!phone || !agent || phone.status !== 'active' || !agent.active || agent.status !== 'active'
    || agent.seller_id !== phone.seller_id) {
    // Honest: the number exists at Twilio but no live agent is attached here.
    return twiml('<Say>This number is not set up yet. Please try again later. Goodbye.</Say><Hangup/>');
  }

  // Seller must be live (active + unexpired, mirrors seller_is_live):
  // a suspended/expired seller's number answers nothing.
  {
    const sellerRes = await dbFetch(
      db,
      `sellers?id=eq.${encodeURIComponent(phone.seller_id)}&select=status,expires_at&limit=1`,
    );
    const rows = sellerRes.data as Array<{ status?: string; expires_at?: string | null }> | null;
    const seller = sellerRes.ok && Array.isArray(rows) ? rows[0] : undefined;
    const expired = Boolean(seller?.expires_at && new Date(seller.expires_at).getTime() <= Date.now());
    if (!seller || seller.status !== 'active' || expired) {
      return twiml('<Say>This number is temporarily unavailable. Please try again later. Goodbye.</Say><Hangup/>');
    }
  }

  // Wallet gate (DELTA #19): the balance must cover at least the
  // first billed minute at the inbound rate for the dialled number.
  // Fail closed when balance or rate cannot be read — an unbilled
  // call is never given away, and a 1-cent balance cannot start a
  // call whose first minute costs more.
  const balanceCents = await walletBalanceCents(db, phone.seller_id);
  const firstMinuteCents = await rateCents(db, to, 'inbound');
  if (balanceCents === null || firstMinuteCents === null || balanceCents < firstMinuteCents) {
    return twiml(
      '<Say>This number is temporarily unavailable because the account balance is empty. Please try again later. Goodbye.</Say><Hangup/>',
    );
  }

  const businessName = phone.client?.business_name?.trim() || agent.name || 'this business';
  const language = /urdu/i.test(agent.language ?? '') && !/english/i.test(agent.language ?? '') ? 'ur-PK' : 'en-US';
  const actionUrl = `${url.origin}${url.pathname}`;

  if (!speech) {
    const greeting = (
      agent.first_message?.trim() ||
      agent.greeting?.trim() ||
      `Hello, thank you for calling ${businessName}. How can I help you today?`
    ).slice(0, MAX_SPOKEN_CHARS);
    await recordTurns(db, phone, callSid, from, [{ role: 'agent', text: greeting }]);
    return sayGather(greeting, actionUrl, language);
  }

  // Turn cap, balance-aware: a call may not run far beyond what the
  // wallet can pay for. Affordable minutes = balance / inbound rate;
  // ~4 caller turns per billed minute, hard cap MAX_CALL_TURNS.
  // Counted from the stored transcript, so it holds across isolates.
  let history: Array<{ role: string; text: string }> = [];
  if (callSid) {
    const existingCall = await findCallRow(db, callSid);
    const transcript = Array.isArray(existingCall?.transcript) ? existingCall.transcript : [];
    history = transcript
      .filter((t) => t && typeof t === 'object')
      .map((t) => ({
        role: (t as { role?: string }).role === 'caller' ? 'caller' : 'agent',
        text: String((t as { text?: string }).text ?? ''),
      }))
      .filter((t) => t.text.trim());
    const callerTurns = history.filter((t) => t.role === 'caller').length;
    const affordableMinutes = firstMinuteCents > 0
      ? Math.floor(balanceCents / firstMinuteCents)
      : MAX_CALL_TURNS;
    const turnCap = Math.min(MAX_CALL_TURNS, Math.max(1, affordableMinutes * 4));
    if (callerTurns >= turnCap) {
      return twiml(
        '<Say>Thank you for calling. We have reached the limit for this call, so please contact the business directly for anything else. Goodbye.</Say><Hangup/>',
      );
    }
  }

  const knowledge = await loadKnowledge(db, agent.id);
  const answer =
    (await askGemini(db, speech, knowledge, businessName, agent, history)) ??
    'I am sorry, I cannot answer that just yet. Please try asking in another way, or contact the business directly. Is there anything else I can help with?';
  await recordTurns(db, phone, callSid, from, [
    { role: 'caller', text: speech.slice(0, 2000) },
    { role: 'agent', text: answer },
  ]);
  return sayGather(answer, actionUrl, language);
});
