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
// JSON { to, body, from? }. The JWT is verified against Supabase Auth
// (this function is deployed --no-verify-jwt, so the check happens here),
// then the message is sent through the Twilio REST API. Missing Twilio
// secrets answer 503 not_configured.

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const ALLOWED_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'];
const DEFAULT_MODEL = 'gemini-3.5-flash-lite';
const MAX_KNOWLEDGE_CHARS = 20000;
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
    `agent_knowledge?agent_id=eq.${encodeURIComponent(agentId)}&select=question,answer&limit=50`,
  );
  if (qa.ok && Array.isArray(qa.data)) {
    for (const row of qa.data as Array<{ question?: string; answer?: string }>) {
      if (row.question && row.answer) parts.push(`Q: ${row.question}\nA: ${row.answer}`);
    }
  }
  const sources = await dbFetch(
    db,
    `knowledge_sources?agent_id=eq.${encodeURIComponent(agentId)}&enabled=eq.true&select=title,content&limit=20`,
  );
  if (sources.ok && Array.isArray(sources.data)) {
    for (const row of sources.data as Array<{ title?: string; content?: string }>) {
      if (row.content?.trim()) parts.push(`${row.title ?? 'Knowledge'}:\n${row.content.trim()}`);
    }
  }
  return parts.join('\n\n').slice(0, MAX_KNOWLEDGE_CHARS);
}

// ---------- Gemini (server key only; null = honest fallback) ----------

async function askGemini(
  question: string,
  knowledge: string,
  businessName: string,
  agent: AgentRow,
): Promise<string | null> {
  const apiKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  if (!apiKey) return null;
  const model = ALLOWED_MODELS.includes((agent.llm_model ?? '').trim().toLowerCase())
    ? (agent.llm_model ?? '').trim().toLowerCase()
    : DEFAULT_MODEL;
  const system = [
    agent.system_prompt?.trim() ||
      `You are the phone assistant for ${businessName}. Answer the caller using ONLY the business knowledge below.`,
    'This is a live phone call: reply in 1-2 short spoken sentences, plain text only, no lists or markdown.',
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
          contents: [{ role: 'user', parts: [{ text: question.slice(0, 2000) }] }],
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
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    return text ? text.slice(0, MAX_SPOKEN_CHARS) : null;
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

async function finaliseCall(
  db: DbConfig,
  phone: PhoneRow | null,
  params: Record<string, string>,
): Promise<void> {
  const callSid = params.CallSid ?? '';
  if (!callSid) return;
  const patch: Record<string, unknown> = {};
  const duration = Number.parseInt(params.CallDuration ?? params.Duration ?? '', 10);
  if (Number.isFinite(duration) && duration >= 0) patch.duration_sec = duration;
  if (params.RecordingUrl) patch.recording_url = params.RecordingUrl;
  if (params.RecordingSid) patch.recording_sid = params.RecordingSid;
  const callStatus = (params.CallStatus ?? '').trim();
  if (callStatus) patch.outcome = callStatus;
  if (Object.keys(patch).length === 0) return;
  try {
    const existing = await findCallRow(db, callSid);
    if (existing) {
      await dbFetch(db, `calls?id=eq.${encodeURIComponent(existing.id)}`, {
        method: 'PATCH',
        body: patch,
        prefer: 'return=minimal',
      });
      return;
    }
    // No turn was recorded (e.g. caller hung up during the greeting, or this
    // is a recording callback for a call we never saw). Insert what we know —
    // duration/recording/outcome only, no invented transcript.
    if (phone?.agent) {
      const clientId = phone.client_id ?? phone.agent.client_id;
      if (clientId) {
        await dbFetch(db, 'calls', {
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
          prefer: 'return=minimal',
        });
      }
    }
  } catch {
    console.warn('[telephony-webhook] call finalise write failed');
  }
}

// ---------- SMS action ----------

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
  try {
    const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: authorization },
    });
    if (!userRes.ok) return json({ error: 'Invalid or expired session.', code: 'unauthorized' }, 401);
    const user = (await userRes.json()) as { id?: string; role?: string };
    if (!user.id || user.role === 'anon') {
      return json({ error: 'A signed-in user session is required to send SMS.', code: 'unauthorized' }, 401);
    }
  } catch {
    return json({ error: 'Could not verify the session. Please try again.', code: 'auth_check_failed' }, 502);
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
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
      },
    );
    const data = (await res.json().catch(() => null)) as { sid?: string; status?: string } | null;
    if (!res.ok || !data?.sid) {
      console.warn('[telephony-webhook] Twilio SMS failed with status', res.status);
      return json({ error: 'The SMS provider rejected the message.', code: 'provider_error', status: res.status }, 502);
    }
    return json({ sid: data.sid, status: data.status ?? 'queued', to, from });
  } catch {
    console.warn('[telephony-webhook] Twilio SMS request error');
    return json({ error: 'The SMS provider could not be reached.', code: 'provider_error' }, 502);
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
    await finaliseCall(db, phone, params);
    return twiml('');
  }

  const agent = phone?.agent ?? null;
  if (!phone || !agent || phone.status !== 'active' || !agent.active || agent.status !== 'active') {
    // Honest: the number exists at Twilio but no live agent is attached here.
    return twiml('<Say>This number is not set up yet. Please try again later. Goodbye.</Say><Hangup/>');
  }

  const businessName = phone.client?.business_name?.trim() || agent.name || 'this business';
  const language = /urdu/i.test(agent.language ?? '') && !/english/i.test(agent.language ?? '') ? 'ur-PK' : 'en-US';
  const actionUrl = `${url.origin}${url.pathname}`;

  if (!speech) {
    const greeting =
      agent.first_message?.trim() ||
      agent.greeting?.trim() ||
      `Hello, thank you for calling ${businessName}. How can I help you today?`;
    await recordTurns(db, phone, callSid, from, [{ role: 'agent', text: greeting }]);
    return sayGather(greeting, actionUrl, language);
  }

  const knowledge = await loadKnowledge(db, agent.id);
  const answer =
    (await askGemini(speech, knowledge, businessName, agent)) ??
    'I am sorry, I cannot answer that just yet. Please try asking in another way, or contact the business directly. Is there anything else I can help with?';
  await recordTurns(db, phone, callSid, from, [
    { role: 'caller', text: speech },
    { role: 'agent', text: answer },
  ]);
  return sayGather(answer, actionUrl, language);
});
