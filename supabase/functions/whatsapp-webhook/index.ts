// @ts-nocheck -- Deno Edge Function: Deno globals are not in the app tsconfig
// (which only includes src/ + vite.config.ts), so this file is type-checked
// separately with a Deno shim. Runtime is Supabase Edge Functions (Deno).
//
// whatsapp-webhook — Phase 2 Meta WhatsApp Cloud API webhook.
//
// GET  : Meta verification handshake. hub.verify_token must match the
//        WHATSAPP_VERIFY_TOKEN secret; hub.challenge is echoed back. If the
//        secret is not set, the answer is 503 not_configured (never a fake
//        "verified").
// POST : incoming messages. The receiving number
//        (value.metadata.display_phone_number) is matched EXACTLY
//        (digits identical) against public.seller_branding.whatsapp_number,
//        and value.metadata.phone_number_id must equal the configured
//        WHATSAPP_PHONE_NUMBER_ID — a message for any other number id
//        is recorded unrouted and never answered or attached. Every
//        message is recorded in public.webhook_events; when the sender
//        exactly matches one of the seller's clients by phone (never a
//        single-client guess), a public.chats row and a public.leads row
//        (source 'whatsapp') are inserted too. A reply is sent through the
//        Graph API ONLY when WHATSAPP_ACCESS_TOKEN and
//        WHATSAPP_PHONE_NUMBER_ID secrets are set — otherwise the message
//        is recorded and the webhook still answers 200, so Meta does not
//        retry and nothing pretends a reply was sent.
//        X-Hub-Signature-256 is ALWAYS verified: without
//        WHATSAPP_APP_SECRET the answer is 503 not_configured
//        (fail-closed — an unsigned payload is never processed).
//        Routing also requires whatsapp_status='connected' and a live
//        (active, unexpired) seller; anything else is recorded only as
//        an unrouted event, never answered or attached to a client.
//
// Deploy with --no-verify-jwt (Meta sends no Supabase JWT):
//   supabase functions deploy whatsapp-webhook --no-verify-jwt
// Webhook URL: https://<project-ref>.supabase.co/functions/v1/whatsapp-webhook

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const GRAPH_API_VERSION = 'v21.0';
const MAX_KNOWLEDGE_CHARS = 8000;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function notConfigured(what: string): Response {
  return json({ error: `${what} is not configured on the server yet.`, code: 'not_configured' }, 503);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, '0')).join('');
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

function digitsOnly(value: string): string {
  return value.replace(/\D/g, '');
}

// Exact phone match only: digits must be identical (formatting and a
// leading + are ignored, nothing else). Suffix matching attached a
// sender to the wrong client/seller when one number was the tail of
// another, so it is deliberately not done here.
function numbersMatch(a: string, b: string): boolean {
  const da = digitsOnly(a);
  const db = digitsOnly(b);
  return da.length >= 7 && da === db;
}

interface BrandingRow {
  seller_id: string;
  brand_name: string;
  whatsapp_number: string | null;
  whatsapp_status: string | null;
}

async function findSellerByWhatsAppNumber(db: DbConfig, displayNumber: string): Promise<BrandingRow | null> {
  const { ok, data } = await dbFetch(
    db,
    'seller_branding?whatsapp_number=not.is.null&whatsapp_status=eq.connected&select=seller_id,brand_name,whatsapp_number,whatsapp_status&limit=1000',
  );
  if (!ok || !Array.isArray(data)) return null;
  for (const row of data as BrandingRow[]) {
    if (row.whatsapp_number && numbersMatch(row.whatsapp_number, displayNumber)) {
      // Seller must be live: active and not past expiry (mirrors
      // public.seller_is_live). A suspended/expired seller's number
      // routes nowhere.
      const sellerRes = await dbFetch(
        db,
        `sellers?id=eq.${encodeURIComponent(row.seller_id)}&select=id,status,expires_at&limit=1`,
      );
      const sellerRows = sellerRes.data as Array<{ status?: string; expires_at?: string | null }> | null;
      const seller = sellerRes.ok && Array.isArray(sellerRows) ? sellerRows[0] : undefined;
      if (!seller || seller.status !== 'active') continue;
      if (seller.expires_at && new Date(seller.expires_at).getTime() <= Date.now()) continue;
      return row;
    }
  }
  return null;
}

interface ClientRow {
  id: string;
  business_name: string;
  phone: string;
  contact_phone: string | null;
  status: string;
}

// chats/leads rows need a client_id (NOT NULL in the schema). The
// sender resolves ONLY by an exact phone match against an active
// client of this seller. There is no single-client guess: an unknown
// sender stays in webhook_events only and is never attached to a
// business they did not demonstrably contact as that client.
async function resolveClient(db: DbConfig, sellerId: string, sender: string): Promise<ClientRow | null> {
  const { ok, data } = await dbFetch(
    db,
    `clients?seller_id=eq.${encodeURIComponent(sellerId)}&status=eq.active&select=id,business_name,phone,contact_phone,status&limit=200`,
  );
  if (!ok || !Array.isArray(data)) return null;
  const matches = (data as ClientRow[]).filter(
    (c) => numbersMatch(c.phone ?? '', sender)
      || (c.contact_phone ? numbersMatch(c.contact_phone, sender) : false),
  );
  // Ambiguous exact matches (two clients sharing a number) resolve to
  // nobody rather than guessing between businesses.
  return matches.length === 1 ? matches[0] : null;
}

async function loadAgentKnowledge(
  db: DbConfig,
  sellerId: string,
  clientId: string,
): Promise<{ agentId: string; knowledge: string; systemPrompt: string; model: string } | null> {
  const agents = await dbFetch(
    db,
    `agents?seller_id=eq.${encodeURIComponent(sellerId)}&client_id=eq.${encodeURIComponent(clientId)}&status=eq.active&active=eq.true` +
      '&select=id,system_prompt,llm_model&order=created_at.asc&limit=1',
  );
  if (!agents.ok || !Array.isArray(agents.data) || agents.data.length === 0) return null;
  const agent = agents.data[0] as { id: string; system_prompt: string; llm_model: string };
  const parts: string[] = [];
  const qa = await dbFetch(
    db,
    `agent_knowledge?agent_id=eq.${encodeURIComponent(agent.id)}&channel=in.(chat,both)&select=question,answer&limit=50`,
  );
  if (qa.ok && Array.isArray(qa.data)) {
    for (const row of qa.data as Array<{ question?: string; answer?: string }>) {
      // Plain fact lines (question='') must reach the agent too.
      const q = typeof row.question === 'string' ? row.question.slice(0, 1000) : '';
      const a = typeof row.answer === 'string' ? row.answer.slice(0, 4000) : '';
      if (q && a) parts.push(`Q: ${q}\nA: ${a}`);
      else if (a.trim()) parts.push(a.trim());
    }
  }
  const sources = await dbFetch(
    db,
    `knowledge_sources?agent_id=eq.${encodeURIComponent(agent.id)}&enabled=eq.true&channel=in.(chat,both)&select=title,content&limit=20`,
  );
  if (sources.ok && Array.isArray(sources.data)) {
    for (const row of sources.data as Array<{ title?: string; content?: string }>) {
      if (typeof row.content === 'string' && row.content.trim()) {
        parts.push(`${typeof row.title === 'string' ? row.title : 'Knowledge'}:\n${row.content.trim().slice(0, 20000)}`);
      }
    }
  }
  return {
    agentId: agent.id,
    knowledge: parts.join('\n\n').slice(0, MAX_KNOWLEDGE_CHARS),
    systemPrompt: typeof agent.system_prompt === 'string' ? agent.system_prompt : '',
    model: typeof agent.llm_model === 'string' ? agent.llm_model : '',
  };
}

// Recent chat history for this client/agent so follow-ups ("aur
// kal?") keep context instead of restarting every message.
async function loadChatHistory(
  db: DbConfig,
  clientId: string,
  agentId: string | null,
): Promise<Array<{ role: string; text: string }>> {
  const filter = agentId
    ? `chats?client_id=eq.${encodeURIComponent(clientId)}&agent_id=eq.${encodeURIComponent(agentId)}`
    : `chats?client_id=eq.${encodeURIComponent(clientId)}`;
  const res = await dbFetch(db, `${filter}&select=messages&order=created_at.desc&limit=3`);
  if (!res.ok || !Array.isArray(res.data)) return [];
  const turns: Array<{ role: string; text: string }> = [];
  for (const row of [...(res.data as Array<{ messages?: unknown }>)].reverse()) {
    if (!Array.isArray(row.messages)) continue;
    for (const m of row.messages as Array<{ role?: string; text?: string }>) {
      if (typeof m?.text === 'string' && m.text.trim()) {
        turns.push({ role: m.role === 'agent' ? 'agent' : 'user', text: m.text });
      }
    }
  }
  return turns.slice(-6);
}

const ALLOWED_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];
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


// ---------- seller's own Gemini key (same store as gemini-proxy) ----------
// Duplicated decrypt helpers: every function deploys as one file. A
// seller who saved their own key must never silently run on the
// platform key here either — a broken saved key yields the honest
// received-message fallback, never a platform-key answer.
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
      { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(String(sellerId)) },
      cryptoKey,
      ciphertext,
    );
    const key = cleanSellerKey(new TextDecoder().decode(plain));
    return key ? { kind: 'key', key } : { kind: 'failed' };
  } catch {
    return { kind: 'failed' };
  }
}

// --- brain guard (pure helpers; tests extract and run this section) ---
// Ported verbatim from supabase/functions/gemini-proxy/index.ts
// (gap-hunt 2026-12-24bd): before this, WhatsApp replies were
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

async function askGemini(
  db: DbConfig,
  sellerId: string,
  question: string,
  knowledge: string,
  businessName: string,
  systemPrompt: string,
  modelRaw: string,
  history: Array<{ role: string; text: string }> = [],
): Promise<string | null> {
  const sellerKey = await resolveSellerGeminiKey(db, sellerId);
  if (sellerKey.kind === 'failed') {
    console.warn('[whatsapp-webhook] seller key saved but unusable — honest fallback');
    return null;
  }
  const apiKey = sellerKey.kind === 'key'
    ? sellerKey.key
    : (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  if (!apiKey) return null;
  const model = ALLOWED_MODELS.includes(modelRaw.trim().toLowerCase())
    ? modelRaw.trim().toLowerCase()
    : 'gemini-3.5-flash-lite';
  const system = [
    systemPrompt.trim() ||
      `You are the WhatsApp assistant for ${businessName}. Answer the customer using ONLY the business knowledge below.`,
    'Keep the reply short (1-3 sentences), friendly and natural. Plain text only.',
    'Reply in the same language and script the customer used: English stays English, Roman Urdu stays Roman Urdu, Urdu script stays Urdu script. A short reply (a name or a number) does not change the language of the conversation so far.',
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
            // Forged/legacy history: a stored agent turn quoting an
            // ungrounded price is redacted before the model sees it
            // as its own words (gemini-proxy parity).
            ...sanitizeHistoryTurns(history.slice(-6)).map((t) => ({
              role: t.role,
              parts: [{ text: t.role === 'model' ? redactUngroundedPrices(t.text, knowledge) : t.text }],
            })),
            { role: 'user', parts: [{ text: question.slice(0, 2000) }] },
          ],
          generationConfig: { temperature: 0.3, maxOutputTokens: 300 },
        }),
        signal: controller.signal,
      },
    );
    if (!res.ok) {
      console.warn('[whatsapp-webhook] Gemini request failed with status', res.status);
      return null;
    }
    const data = (await res.json()) as {
      promptFeedback?: { blockReason?: string };
      candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>;
    };
    const candidate = data.candidates?.[0];
    // Blocked/truncated replies fall back honestly; thought parts are
    // internal reasoning and must never reach the customer.
    if (data.promptFeedback?.blockReason || candidate?.finishReason === 'MAX_TOKENS'
      || (candidate?.finishReason && candidate.finishReason !== 'STOP')) return null;
    const text = (candidate?.content?.parts ?? [])
      .filter((part) => !part.thought)
      .map((part) => part.text ?? '')
      .join('')
      .trim();
    if (!text) return null;
    // Price/action/availability grounding: an invented price (or a
    // variant price, false completed action, invented availability)
    // is replaced whole with the honest fallback — never sent.
    const guarded = guardUngroundedPriceReply(text, knowledge, businessName, question, true, '');
    if (guarded.guarded) console.warn('[whatsapp-webhook] reply claimed a price/action not in the business facts — honest fallback sent');
    return guarded.text.slice(0, 1500);
  } catch {
    console.warn('[whatsapp-webhook] Gemini request error');
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

async function sendWhatsAppReply(to: string, text: string): Promise<boolean> {
  const accessToken = (Deno.env.get('WHATSAPP_ACCESS_TOKEN') ?? '').trim();
  const phoneNumberId = (Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') ?? '').trim();
  if (!accessToken || !phoneNumberId) return false;
  try {
    const res = await fetch(`https://graph.facebook.com/${GRAPH_API_VERSION}/${encodeURIComponent(phoneNumberId)}/messages`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        messaging_product: 'whatsapp',
        recipient_type: 'individual',
        to: digitsOnly(to),
        type: 'text',
        text: { body: text.slice(0, 4096) },
      }),
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) console.warn('[whatsapp-webhook] Graph API send failed with status', res.status);
    return res.ok;
  } catch {
    console.warn('[whatsapp-webhook] Graph API send error');
    return false;
  }
}

// ---------- Meta payload shapes (only the fields we read) ----------

interface WaMessage {
  id?: string;
  from?: string;
  type?: string;
  text?: { body?: string };
  timestamp?: string;
}

interface WaValue {
  metadata?: { display_phone_number?: string; phone_number_id?: string };
  contacts?: Array<{ wa_id?: string; profile?: { name?: string } }>;
  messages?: WaMessage[];
}

Deno.serve(async (req: Request): Promise<Response> => {
  const url = new URL(req.url);
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });

  if (req.method === 'GET') {
    const verifyToken = (Deno.env.get('WHATSAPP_VERIFY_TOKEN') ?? '').trim();
    if (!verifyToken) return notConfigured('WhatsApp verification (WHATSAPP_VERIFY_TOKEN)');
    const mode = url.searchParams.get('hub.mode') ?? '';
    const token = url.searchParams.get('hub.verify_token') ?? '';
    const challenge = url.searchParams.get('hub.challenge') ?? '';
    if (mode === 'subscribe' && timingSafeEqual(token, verifyToken)) {
      return new Response(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }
    return json({ error: 'Verification failed.', code: 'verification_failed' }, 403);
  }

  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed.', code: 'method_not_allowed' }, 405);
  }

  const declared = Number.parseInt(req.headers.get('Content-Length') ?? '', 10);
  if (Number.isFinite(declared) && declared > 512 * 1024) {
    return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
  }
  const rawBody = await req.text();
  if (new TextEncoder().encode(rawBody).length > 512 * 1024) {
    return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
  }

  // Fail-closed: Meta's payload signature is always verified. Without
  // the app secret nothing is processed (503, so Meta retries once the
  // secret is set instead of the message being silently dropped).
  const appSecret = (Deno.env.get('WHATSAPP_APP_SECRET') ?? '').trim();
  if (!appSecret) return notConfigured('WhatsApp signature verification (WHATSAPP_APP_SECRET)');
  {
    const header = req.headers.get('X-Hub-Signature-256') ?? '';
    const expected = `sha256=${await hmacSha256Hex(appSecret, rawBody)}`;
    if (!timingSafeEqual(header.trim(), expected)) {
      console.warn('[whatsapp-webhook] signature verification failed');
      return json({ error: 'Invalid signature.', code: 'invalid_signature' }, 403);
    }
  }

  const db = dbConfig();
  if (!db) return notConfigured('WhatsApp database access (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)');

  let payload: { entry?: Array<{ changes?: Array<{ value?: WaValue }> }> };
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
  }

  const replyConfigured = Boolean(
    (Deno.env.get('WHATSAPP_ACCESS_TOKEN') ?? '').trim() &&
      (Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') ?? '').trim(),
  );

  let recorded = 0;
  let replied = 0;
  // Total bound across entries/changes, not just per change: one
  // signed payload must not fan out into unbounded DB/Gemini work.
  let processedMessages = 0;

  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry?.changes) ? entry.changes : [];
    for (const change of changes) {
      const value: WaValue = change?.value && typeof change.value === 'object' ? change.value : {};
      const displayNumber = typeof value.metadata?.display_phone_number === 'string'
        ? value.metadata.display_phone_number : '';
      const phoneNumberId = typeof value.metadata?.phone_number_id === 'string'
        ? value.metadata.phone_number_id.trim() : '';
      const configuredPhoneNumberId = (Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') ?? '').trim();
      // The payload must be for OUR configured number id. Mismatch or
      // unconfigured = recorded unrouted only (no reply, no client
      // attachment), so another WABA number sharing this webhook URL
      // can never borrow a seller's agent.
      const phoneNumberIdMatches = Boolean(configuredPhoneNumberId)
        && phoneNumberId === configuredPhoneNumberId;
      const messages = (Array.isArray(value.messages) ? value.messages : [])
        .filter((m) => m && typeof m === 'object')
        .slice(0, 50);
      if (messages.length === 0) continue; // status callbacks etc. — acknowledge only

      const branding = displayNumber && phoneNumberIdMatches
        ? await findSellerByWhatsAppNumber(db, displayNumber)
        : null;

      for (const message of messages) {
        if (processedMessages >= 50) break;
        processedMessages += 1;
        const sender = typeof message.from === 'string' ? message.from.trim().slice(0, 32) : '';
        const text = message.type === 'text' && typeof message.text?.body === 'string'
          ? message.text.body.trim().slice(0, 4000) : '';
        const contacts = Array.isArray(value.contacts) ? value.contacts : [];
        const rawContactName = contacts.find((c) => c?.wa_id === sender)?.profile?.name;
        const contactName =
          (typeof rawContactName === 'string' ? rawContactName.trim().slice(0, 120) : '')
          || 'WhatsApp user';

        // Dedupe: Meta retries deliveries; the same message id is recorded once.
        if (typeof message.id === 'string' && message.id) {
          const existing = await dbFetch(
            db,
            // Stored ids are sliced to 200 below; look up the same
            // slice or a long id never dedupes on Meta redelivery.
            `webhook_events?provider=eq.whatsapp&payload->>wa_message_id=eq.${encodeURIComponent(message.id.slice(0, 200))}&select=id&limit=1`,
          );
          if (!existing.ok) {
            // Cannot prove this is not a Meta retry — acking here
            // could send a second reply to the customer. 503 makes
            // Meta redeliver; the dedupe check then decides.
            console.warn('[whatsapp-webhook] dedupe lookup failed with status', existing.status);
            return json({ error: 'Could not record the message; please retry.', code: 'db_error' }, 503);
          }
          if (Array.isArray(existing.data) && existing.data.length > 0) continue;
        }

        const client = branding && sender ? await resolveClient(db, branding.seller_id, sender) : null;
        const agentInfo = client ? await loadAgentKnowledge(db, branding.seller_id, client.id) : null;

        let replyText: string | null = null;
        let replySent = false;
        if (replyConfigured && sender && text && branding) {
          const history = client
            ? await loadChatHistory(db, client.id, agentInfo?.agentId ?? null)
            : [];
          replyText =
            (agentInfo
              ? await askGemini(
                  db,
                  branding.seller_id,
                  text,
                  agentInfo.knowledge,
                  client?.business_name ?? branding.brand_name,
                  agentInfo.systemPrompt,
                  agentInfo.model,
                  history,
                )
              : null) ??
            `Thanks for messaging ${client?.business_name ?? branding.brand_name}. We have received your message.`;
        }

        // Record BEFORE sending: this row is the dedupe claim. Sending
        // first meant a crash/timeout after the reply but before the
        // record made Meta redeliver and the customer got two replies.
        // A failed record is a 503 — nothing was sent yet, so the
        // redelivery is safe.
        const eventPayload: Record<string, unknown> = {
          wa_message_id: typeof message.id === 'string' ? message.id.slice(0, 200) : null,
          from: sender || null,
          display_phone_number: displayNumber || null,
          phone_number_id_match: phoneNumberIdMatches,
          type: typeof message.type === 'string' ? message.type.slice(0, 50) : null,
          text: text || null,
          seller_id: branding?.seller_id ?? null,
          client_id: client?.id ?? null,
          reply_configured: replyConfigured,
          reply_sent: false,
        };
        const eventWrite = await dbFetch(db, 'webhook_events', {
          method: 'POST',
          body: {
            provider: 'whatsapp',
            event_type: 'message',
            payload: eventPayload,
            processed_at: new Date().toISOString(),
          },
          prefer: 'return=representation',
        });
        if (eventWrite.ok) recorded++;
        else {
          console.warn('[whatsapp-webhook] webhook_events write failed with status', eventWrite.status);
          return json({ error: 'Could not record the message; please retry.', code: 'db_error' }, 503);
        }
        const eventRows = eventWrite.data as Array<{ id?: string }> | null;
        const eventId = Array.isArray(eventRows) ? eventRows[0]?.id : undefined;

        if (replyText && sender) {
          replySent = await sendWhatsAppReply(sender, replyText);
          if (replySent) {
            replied++;
            if (eventId) {
              await dbFetch(db, `webhook_events?id=eq.${encodeURIComponent(eventId)}`, {
                method: 'PATCH',
                body: { payload: { ...eventPayload, reply_sent: true } },
                prefer: 'return=minimal',
              });
            }
          }
        }

        if (branding && client && sender) {
          const now = new Date().toISOString();
          const chatMessages: Array<Record<string, string>> = [
            { role: 'user', text: text || `[${message.type ?? 'message'}]`, at: now },
          ];
          if (replySent && replyText) chatMessages.push({ role: 'agent', text: replyText, at: now });
          const chatWrite = await dbFetch(db, 'chats', {
            method: 'POST',
            body: {
              seller_id: branding.seller_id,
              client_id: client.id,
              agent_id: agentInfo?.agentId ?? null,
              messages: chatMessages,
            },
            prefer: 'return=minimal',
          });
          if (!chatWrite.ok) console.warn('[whatsapp-webhook] chats write failed with status', chatWrite.status);
          // One lead per sender per day: every message used to insert
          // a fresh lead, flooding the seller's list with duplicates
          // of the same conversation.
          const leadPhone = sender.startsWith('+') ? sender : `+${digitsOnly(sender)}`;
          const recentLead = await dbFetch(
            db,
            `leads?client_id=eq.${encodeURIComponent(client.id)}&phone=eq.${encodeURIComponent(leadPhone)}&source=eq.whatsapp&select=id,created_at&order=created_at.desc&limit=1`,
          );
          const recentRows = recentLead.data as Array<{ created_at?: string }> | null;
          const recentAt = recentLead.ok && Array.isArray(recentRows) && recentRows[0]?.created_at
            ? new Date(recentRows[0].created_at).getTime()
            : 0;
          if (Date.now() - recentAt > 24 * 60 * 60 * 1000) {
            const leadWrite = await dbFetch(db, 'leads', {
              method: 'POST',
              body: {
                seller_id: branding.seller_id,
                client_id: client.id,
                agent_id: agentInfo?.agentId ?? null,
                name: contactName,
                phone: leadPhone,
                note: text || null,
                source: 'whatsapp',
                collected_data: { wa_message_id: message.id ?? null, display_phone_number: displayNumber || null },
              },
              prefer: 'return=minimal',
            });
            if (!leadWrite.ok) console.warn('[whatsapp-webhook] leads write failed with status', leadWrite.status);
          }
        }
      }
    }
  }

  // Always 200 after processing so Meta does not retry; the body states
  // honestly what happened (recorded vs actually replied).
  return json({ received: true, recorded, replied, reply_configured: replyConfigured });
});
