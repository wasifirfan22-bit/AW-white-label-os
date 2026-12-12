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
//   405  { error, code: 'method_not_allowed' }
//   502  { error, code: 'provider_error' | 'empty_answer' }
//   503  { error, code: 'not_configured' }      (GEMINI_API_KEY secret unset)

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

// Same allowlist the frontend offers (src/lib/gemini.ts GEMINI_MODELS).
const ALLOWED_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'];
const DEFAULT_MODEL = 'gemini-2.5-flash';

const MAX_QUESTION_CHARS = 2000;
const MAX_KNOWLEDGE_CHARS = 20000;
const MAX_BRAIN_PROMPT_CHARS = 20000;
const MAX_HISTORY_TURNS = 8;
const MAX_HISTORY_TURN_CHARS = 2000;
const MAX_BUSINESS_NAME_CHARS = 200;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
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

  const apiKey = (Deno.env.get('GEMINI_API_KEY') ?? '').trim();
  if (!apiKey) {
    return json(
      { error: 'AI is not configured on the server yet (GEMINI_API_KEY secret is not set).', code: 'not_configured' },
      503,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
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
  const system = brainPrompt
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

  const contents: Array<{ role: string; parts: Array<{ text: string }> }> = [];
  const history: HistoryTurn[] = Array.isArray(body.history) ? (body.history as HistoryTurn[]) : [];
  for (const turn of history.slice(-MAX_HISTORY_TURNS)) {
    const text = asCappedString(turn?.text, MAX_HISTORY_TURN_CHARS).trim();
    if (!text) continue;
    const role = turn?.role === 'agent' || turn?.role === 'model' ? 'model' : 'user';
    contents.push({ role, parts: [{ text }] });
  }
  contents.push({ role: 'user', parts: [{ text: question }] });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents,
          generationConfig: { temperature, maxOutputTokens: 500 },
        }),
        signal: controller.signal,
      },
    );
    if (!res.ok) {
      // Status only — never echo the provider body (it can contain request
      // details) and never log the key.
      console.warn('[gemini-proxy] provider request failed with status', res.status);
      return json(
        { error: 'The AI provider request failed. Please try again.', code: 'provider_error', status: res.status },
        502,
      );
    }
    const data = (await res.json()) as {
      candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
    };
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .map((part) => part.text ?? '')
      .join('')
      .trim();
    if (!text) {
      return json({ error: 'The AI provider returned an empty answer.', code: 'empty_answer' }, 502);
    }
    return json({ text, model, source: 'server' });
  } catch {
    console.warn('[gemini-proxy] provider request error');
    return json({ error: 'The AI provider could not be reached. Please try again.', code: 'provider_error' }, 502);
  } finally {
    clearTimeout(timeout);
  }
});
