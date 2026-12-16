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
      if (!seller || seller.status !== 'active') return null;
      if (seller.expires_at && new Date(seller.expires_at).getTime() <= Date.now()) return null;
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
      if (row.question && row.answer) parts.push(`Q: ${row.question}\nA: ${row.answer}`);
      else if (row.answer?.trim()) parts.push(row.answer.trim());
    }
  }
  const sources = await dbFetch(
    db,
    `knowledge_sources?agent_id=eq.${encodeURIComponent(agent.id)}&enabled=eq.true&channel=in.(chat,both)&select=title,content&limit=20`,
  );
  if (sources.ok && Array.isArray(sources.data)) {
    for (const row of sources.data as Array<{ title?: string; content?: string }>) {
      if (row.content?.trim()) parts.push(`${row.title ?? 'Knowledge'}:\n${row.content.trim()}`);
    }
  }
  return {
    agentId: agent.id,
    knowledge: parts.join('\n\n').slice(0, MAX_KNOWLEDGE_CHARS),
    systemPrompt: agent.system_prompt ?? '',
    model: agent.llm_model ?? '',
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
      if (m?.text?.trim()) turns.push({ role: m.role === 'agent' ? 'agent' : 'user', text: m.text });
    }
  }
  return turns.slice(-6);
}

const ALLOWED_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];

async function askGemini(
  question: string,
  knowledge: string,
  businessName: string,
  systemPrompt: string,
  modelRaw: string,
  history: Array<{ role: string; text: string }> = [],
): Promise<string | null> {
  const apiKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  if (!apiKey) return null;
  const model = ALLOWED_MODELS.includes(modelRaw.trim().toLowerCase())
    ? modelRaw.trim().toLowerCase()
    : 'gemini-3.5-flash-lite';
  const system = [
    systemPrompt.trim() ||
      `You are the WhatsApp assistant for ${businessName}. Answer the customer using ONLY the business knowledge below.`,
    'Keep the reply short (1-3 sentences), professional English, friendly and natural. Plain text only.',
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
            ...history.slice(-6).map((t) => ({
              role: t.role === 'agent' ? 'model' : 'user',
              parts: [{ text: String(t.text ?? '').slice(0, 1000) }],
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
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();
    return text ? text.slice(0, 1500) : null;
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

  const rawBody = await req.text();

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

  for (const entry of payload.entry ?? []) {
    for (const change of entry.changes ?? []) {
      const value = change.value ?? {};
      const displayNumber = value.metadata?.display_phone_number ?? '';
      const phoneNumberId = (value.metadata?.phone_number_id ?? '').trim();
      const configuredPhoneNumberId = (Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') ?? '').trim();
      // The payload must be for OUR configured number id. Mismatch or
      // unconfigured = recorded unrouted only (no reply, no client
      // attachment), so another WABA number sharing this webhook URL
      // can never borrow a seller's agent.
      const phoneNumberIdMatches = Boolean(configuredPhoneNumberId)
        && phoneNumberId === configuredPhoneNumberId;
      const messages = value.messages ?? [];
      if (messages.length === 0) continue; // status callbacks etc. — acknowledge only

      const branding = displayNumber && phoneNumberIdMatches
        ? await findSellerByWhatsAppNumber(db, displayNumber)
        : null;

      for (const message of messages) {
        const sender = (message.from ?? '').trim();
        const text = message.type === 'text' ? (message.text?.body ?? '').trim() : '';
        const contactName =
          value.contacts?.find((c) => c.wa_id === sender)?.profile?.name?.trim() || 'WhatsApp user';

        // Dedupe: Meta retries deliveries; the same message id is recorded once.
        if (message.id) {
          const existing = await dbFetch(
            db,
            `webhook_events?provider=eq.whatsapp&payload->>wa_message_id=eq.${encodeURIComponent(message.id)}&select=id&limit=1`,
          );
          if (existing.ok && Array.isArray(existing.data) && existing.data.length > 0) continue;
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
                  text,
                  agentInfo.knowledge,
                  client?.business_name ?? branding.brand_name,
                  agentInfo.systemPrompt,
                  agentInfo.model,
                  history,
                )
              : null) ??
            `Thanks for messaging ${client?.business_name ?? branding.brand_name}. We have received your message.`;
          replySent = await sendWhatsAppReply(sender, replyText);
          if (replySent) replied++;
        }

        await dbFetch(db, 'webhook_events', {
          method: 'POST',
          body: {
            provider: 'whatsapp',
            event_type: 'message',
            payload: {
              wa_message_id: message.id ?? null,
              from: sender || null,
              display_phone_number: displayNumber || null,
              phone_number_id_match: phoneNumberIdMatches,
              type: message.type ?? null,
              text: text || null,
              seller_id: branding?.seller_id ?? null,
              client_id: client?.id ?? null,
              reply_configured: replyConfigured,
              reply_sent: replySent,
            },
            processed_at: new Date().toISOString(),
          },
          prefer: 'return=minimal',
        });
        recorded++;

        if (branding && client && sender) {
          const now = new Date().toISOString();
          const chatMessages: Array<Record<string, string>> = [
            { role: 'user', text: text || `[${message.type ?? 'message'}]`, at: now },
          ];
          if (replySent && replyText) chatMessages.push({ role: 'agent', text: replyText, at: now });
          await dbFetch(db, 'chats', {
            method: 'POST',
            body: {
              seller_id: branding.seller_id,
              client_id: client.id,
              agent_id: agentInfo?.agentId ?? null,
              messages: chatMessages,
            },
            prefer: 'return=minimal',
          });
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
            await dbFetch(db, 'leads', {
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
          }
        }
      }
    }
  }

  // Always 200 after processing so Meta does not retry; the body states
  // honestly what happened (recorded vs actually replied).
  return json({ received: true, recorded, replied, reply_configured: replyConfigured });
});
