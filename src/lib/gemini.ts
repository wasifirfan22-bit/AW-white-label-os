// Gemini-backed answers for the demo agent and widget chatbot.
// The platform Gemini key is a SERVER secret only (GEMINI_API_KEY on
// the gemini-proxy Edge Function) — never put a Gemini key in a
// VITE_* variable or any browser env: anything shipped to the
// browser is public. A seller's own key is typed once into Settings
// and sent to the seller-keys function for encrypted server storage;
// it is never kept in the browser and never returned to it.
// The model actually called is the one the seller picked in Agent
// Studio — only real Gemini models are offered there. When the proxy
// is unavailable, callers fall back to the keyword matcher in
// chatbot.ts, so the chat always answers.
//
// There is NO browser-key path: a Gemini key in any VITE_* variable
// would ship to every visitor. If the proxy cannot answer, callers
// fall back to the keyword matcher — never to a browser key.

// Only models this app can actually call (Gemini API). Legacy stored names
// such as "GPT-4.1" or "Claude Sonnet" are normalised to the default below
// by resolveGeminiModel — those providers are not wired in this phase.
export const GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest'] as const;
export type GeminiModel = (typeof GEMINI_MODELS)[number];
export const DEFAULT_GEMINI_MODEL: GeminiModel = 'gemini-3.5-flash-lite';

export function resolveGeminiModel(raw?: string | null): GeminiModel {
  // A numeric/corrupt stored model must resolve to the default, not
  // throw and silently kill AI answers (gap-hunt 2026-12-23ar).
  const v = (typeof raw === 'string' ? raw : '').trim().toLowerCase();
  if (v === 'gemini-3.1-flash-lite') return 'gemini-3.1-flash-lite';
  if (v === 'gemini-flash-lite-latest') return 'gemini-flash-lite-latest';
  if (v === 'gemini-3.5-flash-lite' || v === 'gemini flash') return 'gemini-3.5-flash-lite';
  // Retired 2.x Flash models 404 for new API keys since 2026-12 — stored
  // agents using them resolve to the default above.
  // Legacy / unwired names (GPT-4.1, Claude, Gemini Pro, ...) fall back to
  // the default Gemini model — never pretend another provider was called.
  return DEFAULT_GEMINI_MODEL;
}

function readEnv(key: string): string {
  try {
    // Static references first: some build variants (AI Studio) only
    // substitute literal import.meta.env.VITE_* accesses, so a purely
    // dynamic lookup can miss a secret that is Applied in the build.
    const viteEnv = import.meta.env as Record<string, string | undefined> | undefined;
    const staticValue =
      key === 'VITE_SUPABASE_URL' ? import.meta.env?.VITE_SUPABASE_URL
      : key === 'VITE_SUPABASE_ANON_KEY' ? import.meta.env?.VITE_SUPABASE_ANON_KEY
      : undefined;
    if (staticValue) return staticValue;
    if (viteEnv && viteEnv[key]) return viteEnv[key];
  } catch { /* not Vite — fall through */ }
  try {
    const nodeEnv = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    if (nodeEnv && nodeEnv[key]) return nodeEnv[key];
  } catch { /* no process.env */ }
  return '';
}

/** AI is configured only via the server proxy (Supabase env present). */
export function isGeminiConfigured(): boolean {
  return isGeminiProxyConfigured();
}

// ---- Phase 2 server proxy (gemini-proxy Edge Function) ----
// Contract: POST {VITE_SUPABASE_URL}/functions/v1/gemini-proxy with the
// Supabase anon key in `apikey` + `Authorization: Bearer …` headers and
// body {question, knowledge, businessName, model, temperature, history,
// brainPrompt}. A 200 reply is {text, model}. Anything else — 503/404, a
// `not_configured` error body, a network error, an empty answer — means
// "proxy unavailable": the caller falls back to keyword answers.
// enough; retrying every message would add a slow failed request to every
// answer). Reloading the app resets the flag.
export function getGeminiProxyConfig(): { url: string; anonKey: string } | null {
  const url = readEnv('VITE_SUPABASE_URL').trim().replace(/\/+$/, '');
  const anonKey = readEnv('VITE_SUPABASE_ANON_KEY').trim();
  return url && anonKey ? { url, anonKey } : null;
}

/** True when the proxy endpoint can be attempted (Supabase env present).
 *  Configured is NOT verified — see getGeminiProxyStatus. */
export function isGeminiProxyConfigured(): boolean {
  return getGeminiProxyConfig() !== null;
}

export type GeminiProxyStatus = 'not-configured' | 'configured' | 'verified' | 'unavailable';

let proxyVerified = false;
let proxyFailedThisSession = false;
// One transient proxy failure (cold-start timeout, 429, provider 502)
// must not kill AI for the whole session — live fail 2026-12-13: a
// single failed attempt after reload left AI Home offline until the
// next reload because there is no browser key in this build. Failures
// now only cool the proxy down briefly; the next ask after the
// cooldown retries. A 404/503 (function missing / not configured)
// cools down longer, since retrying every message cannot fix it.
let proxyRetryAfterMs = 0;
// A real direct answer this session is the only thing that may read as
// "AI connected" when the proxy has not answered. A key merely present
// in the build is 'unverified' — the live retest showed a present key
// whose call was blocked upstream while the pill claimed connected.
// Cached connection status, initialised by initGeminiStatus below and
// upgraded to 'ready' the moment the proxy actually answers.
let cachedGeminiStatus: GeminiConnectionStatus | null = null;
// Last proxy failure, for honest UI copy ("AI busy — rate limit" vs
// "AI not connected"). Never contains a key or user content.
export interface GeminiFailure { status: number; code: string; retryAfterSeconds?: number }
let lastGeminiFailure: GeminiFailure | null = null;
// Terminal proxy refusals: the server has judged this caller (expired
// seller, broken seller key, signed-in non-seller). Falling back to a
// browser key after one of these would defeat the server gate, so
// askGeminiDetailed/askSellerAssistant return null instead.
export function isTerminalProxyFailureCode(code: string): boolean {
  return typeof code === 'string' && (code === 'seller_expired' || code === 'seller_key_failed' || code === 'not_a_seller');
}
let proxyTerminalFailure = false;
export function getLastGeminiFailure(): GeminiFailure | null { return lastGeminiFailure; }

/** Honest proxy state for the UI: 'verified' only after a real proxy
 *  answer this session, 'unavailable' after a failed attempt. */
export function getGeminiProxyStatus(): GeminiProxyStatus {
  if (!isGeminiProxyConfigured()) return 'not-configured';
  if (proxyVerified) return 'verified';
  if (proxyFailedThisSession) return 'unavailable';
  return 'configured';
}

/** Clear the session proxy flags (tests; a page reload does this too). */
export function resetGeminiProxySession(): void {
  proxyVerified = false;
  proxyFailedThisSession = false;
  proxyRetryAfterMs = 0;
  cachedGeminiStatus = null;
  lastGeminiFailure = null;
  proxyTerminalFailure = false;
}

interface GeminiProxyPayload {
  question: string;
  knowledge: string;
  businessName: string;
  model: GeminiModel;
  temperature: number;
  history: ChatTurn[];
  brainPrompt: string;
  /** Real agent id: the proxy binds the answer to that agent's own
   *  server-loaded knowledge instead of trusting caller prompt text. */
  agentId?: string;
  channel?: 'voice' | 'chat';
}

/**
 * Cap a brain prompt without losing the BUSINESS FACTS block: a plain
 * slice(0, cap) used to keep instructions/settings and cut the facts
 * at the end. Keep the head (rules) + the facts section.
 */
export function capBrainPrompt(prompt: string, cap = 8000): string {
  prompt = typeof prompt === 'string' ? prompt : '';
  if (!Number.isFinite(cap) || cap <= 0) cap = 8000;
  if (prompt.length <= cap) return prompt;
  const factsAt = prompt.indexOf('BUSINESS FACTS:');
  if (factsAt === -1) return prompt.slice(0, cap);
  const facts = prompt.slice(factsAt);
  const headBudget = Math.max(1000, cap - facts.length);
  if (facts.length >= cap - 1000) return prompt.slice(0, 1000) + '\n' + facts.slice(0, cap - 1001);
  return prompt.slice(0, headBudget) + '\n' + facts;
}

/**
 * Keep the proxy body safely under the server's 32 KB cap. AI Home
 * history is unbounded (persisted chats), and knowledge + brain
 * prompt can each be large — an oversized body got a 413 and, with
 * the old session-fail flag, AI stayed offline. The server only uses
 * the last turns anyway, so trimming here loses nothing it would read.
 */
export function capProxyPayload(payload: GeminiProxyPayload): GeminiProxyPayload {
  const str = (v: unknown) => (typeof v === 'string' ? v : '');
  const capped: GeminiProxyPayload = {
    ...payload,
    question: str(payload?.question).slice(0, 2000),
    knowledge: str(payload?.knowledge).slice(0, 8000),
    brainPrompt: capBrainPrompt(str(payload?.brainPrompt), 8000),
    businessName: str(payload?.businessName).slice(0, 200),
    model: resolveGeminiModel(payload?.model),
    temperature: typeof payload?.temperature === 'number' && Number.isFinite(payload.temperature)
      ? Math.min(0.7, Math.max(0.1, payload.temperature)) : 0.3,
    history: (Array.isArray(payload?.history) ? payload.history : [])
      .filter((t) => t && typeof t.text === 'string')
      .slice(-6)
      .map((t) => ({ role: t.role === 'agent' ? 'agent' as const : 'user' as const, text: t.text.slice(0, 1000) })),
  };
  // Char caps are not byte caps: Urdu/Arabic text is 2 bytes per char
  // in UTF-8, so a fully-capped Urdu payload was ~40 KB of JSON and
  // the server's 32 KB body cap answered 413 — AI read offline for
  // exactly the businesses with Urdu knowledge (gap-hunt 2026-12-22n,
  // probed). Trim to a byte budget, knowledge first (its facts are
  // duplicated inside the brain prompt; the price guard then simply
  // falls back honestly), then oldest history, then the brain prompt
  // (capBrainPrompt keeps the facts block), question last.
  const MAX_PROXY_BODY_BYTES = 30 * 1024;
  const encoder = new TextEncoder();
  const bodyBytes = () => encoder.encode(JSON.stringify(capped)).length;
  let bytes = bodyBytes();
  while (bytes > MAX_PROXY_BODY_BYTES && capped.knowledge.length > 0) {
    const cut = Math.max(500, Math.ceil((bytes - MAX_PROXY_BODY_BYTES) / 2));
    capped.knowledge = capped.knowledge.slice(0, Math.max(0, capped.knowledge.length - cut));
    bytes = bodyBytes();
  }
  while (bytes > MAX_PROXY_BODY_BYTES && capped.history.length > 0) {
    capped.history = capped.history.slice(1);
    bytes = bodyBytes();
  }
  let brainCap = 8000;
  while (bytes > MAX_PROXY_BODY_BYTES && brainCap > 1000) {
    brainCap -= 1000;
    capped.brainPrompt = capBrainPrompt(capped.brainPrompt, brainCap);
    bytes = bodyBytes();
  }
  while (bytes > MAX_PROXY_BODY_BYTES && capped.question.length > 0) {
    capped.question = capped.question.slice(0, Math.max(0, capped.question.length - 500));
    bytes = bodyBytes();
  }
  return capped;
}

/** Cooldown after a proxy failure, by status (0 = network/timeout). */
export function proxyCooldownMs(status: number, retryAfterSeconds?: number): number {
  if (!Number.isFinite(status)) status = 0;
  if (status === 429) {
    const s = typeof retryAfterSeconds === 'number' && Number.isFinite(retryAfterSeconds)
      ? Math.min(60, Math.max(5, retryAfterSeconds))
      : 30;
    return s * 1000;
  }
  if (status === 404 || status === 503) return 5 * 60_000;
  return 10_000;
}

/**
 * Try the server proxy once. Returns the answer, or null when the proxy
 * is not configured, already failed this session, or this attempt failed
 * (which sets the session flag). Never sends any Gemini key — only the
 * public Supabase anon key the rest of the app already uses.
 */
async function tryGeminiProxy(
  payload: GeminiProxyPayload,
  timeoutMs: number,
  opts: { forceAnon?: boolean; attempt?: number; startedAt?: number } = {},
): Promise<GeminiAnswer | null> {
  const config = getGeminiProxyConfig();
  if (!config || Date.now() < proxyRetryAfterMs) return null;
  const startedAt = opts.startedAt ?? Date.now();
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    // Signed-in seller: send the session JWT so gemini-proxy can use the
    // seller's own encrypted key server-side when one is saved (Wave 5).
    // Public widget/demo visitors have no session and keep the anon key;
    // the proxy treats anon as platform-key only. Never log the token.
    // Demo sandbox (forceAnon): never inherit whatever seller session
    // happens to be signed in in this browser. An expired/suspended
    // seller session (403 seller_expired) or a seller's own broken key
    // (502 seller_key_failed) made the public demo read OFFLINE even
    // though the rate-limited anon platform path was healthy
    // (self-test 2026-12-16). Demo answers are anon + platform key.
    let bearer = config.anonKey;
    if (!opts.forceAnon) try {
      // Dynamic import keeps this module loadable in plain node tests
      // (extensionless static imports are not) and avoids a cycle.
      const { supabase } = await import('./supabase');
      // Time-boxed: a hung session lookup in the AI Studio preview used
      // to eat the whole request timeout before fetch even started.
      const sessionPromise = supabase ? supabase.auth.getSession() : Promise.resolve({ data: null });
      const { data } = await Promise.race([
        sessionPromise,
        new Promise<{ data: null }>((resolve) => setTimeout(() => resolve({ data: null }), 3000)),
      ]);
      if (data?.session?.access_token) bearer = data.session.access_token;
    } catch { /* anon path still works */ }
    const callProxy = (token: string) => fetch(`${config.url}/functions/v1/gemini-proxy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.anonKey,
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(capProxyPayload(payload)),
      signal: controller.signal,
    });
    let res = await callProxy(bearer);
    // Stale/expired seller session JWT: gateway 401s before the function
    // runs. One retry on the public anon key (platform key server-side)
    // keeps AI answering instead of reading offline all session.
    if (res.status === 401 && bearer !== config.anonKey) {
      console.warn('[Gemini] session token rejected by proxy gateway — retrying with anon key');
      res = await callProxy(config.anonKey);
    }
    if (!res.ok) {
      const retryAfter = Number.parseInt(res.headers.get('Retry-After') ?? '', 10);
      let reason = '';
      let code = '';
      let providerStatus = 0;
      try {
        const errBody = (await res.json()) as { error?: string; code?: string; status?: number };
        code = String(errBody.code ?? '');
        reason = String(errBody.error ?? errBody.code ?? '');
        // Older deployed proxy flattened a provider 429 into a 502
        // with the real status in the body — surface it so the UI can
        // say "AI busy" instead of a generic offline (2026-12-16).
        providerStatus = typeof errBody.status === 'number' ? errBody.status : 0;
      } catch { /* non-JSON error body — status alone is enough */ }
      // One short retry for transient failures: a 429 whose window
      // opens within 3s, or a fast provider 502. A burst of self-test
      // asks must not read as "AI not connected" when waiting a moment
      // would answer. Longer rate limits stay honest offline + busy.
      // Not retried (gap-hunt 2026-12-22n): empty/blocked/truncated
      // answers (the proxy already tried every model — a client retry
      // tripled provider calls), provider 400/401/403/404 (the same
      // request fails identically), and any failure that already ate
      // 10s (the retry used to get a fresh 25s timeout, so one visitor
      // question could hang ~51s; the retry now shares the original
      // deadline).
      const attempt = opts.attempt ?? 0;
      const elapsedMs = Date.now() - startedAt;
      const retryableProvider = code === 'provider_error'
        && (providerStatus === 0 || providerStatus >= 500);
      if (attempt === 0 && elapsedMs < 10000
        && ((res.status === 429 && Number.isFinite(retryAfter) && retryAfter >= 1 && retryAfter <= 3)
          || (res.status === 502 && retryableProvider))) {
        const waitMs = res.status === 429 ? retryAfter * 1000 : 800;
        console.warn('[Gemini] transient proxy failure (status', res.status, ') — retrying once');
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        const remainingMs = timeoutMs - (Date.now() - startedAt);
        if (remainingMs > 3000) {
          return tryGeminiProxy(payload, remainingMs, { ...opts, attempt: 1, startedAt });
        }
      }
      proxyFailedThisSession = true;
      if (!proxyVerified) cachedGeminiStatus = 'failed';
      // A seller-key quota 429 arrives as 502 seller_key_failed with
      // the provider status in the body — that is "check your key",
      // not "AI busy", so only a genuine provider rate limit (not a
      // terminal refusal) may surface as 429 to the UI/cooldown.
      const busy429 = providerStatus === 429 && !isTerminalProxyFailureCode(code);
      proxyRetryAfterMs = Date.now() + proxyCooldownMs(busy429 ? 429 : res.status, retryAfter);
      proxyTerminalFailure = isTerminalProxyFailureCode(code);
      lastGeminiFailure = {
        status: busy429 ? 429 : res.status,
        code: code || (providerStatus ? `provider_${providerStatus}` : ''),
        retryAfterSeconds: Number.isFinite(retryAfter) ? retryAfter : undefined,
      };
      console.warn(
        '[Gemini] server proxy unavailable (status', res.status,
        reason ? `, ${reason}` : '', ') — will retry after a short cooldown',
      );
      return null;
    }
    const data = (await res.json().catch(() => null)) as { text?: string; model?: string } | null;
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    if (!text) {
      proxyFailedThisSession = true;
      if (!proxyVerified) cachedGeminiStatus = 'failed';
      proxyRetryAfterMs = Date.now() + proxyCooldownMs(502);
      console.warn('[Gemini] server proxy returned no answer — will retry after a short cooldown');
      return null;
    }
    proxyVerified = true;
    proxyTerminalFailure = false;
    lastGeminiFailure = null;
    proxyFailedThisSession = false;
    proxyRetryAfterMs = 0;
    cachedGeminiStatus = 'ready';
    console.info('[Gemini] AI answer received via server proxy');
    return { text, model: resolveGeminiModel(data?.model ?? payload.model) };
  } catch {
    proxyFailedThisSession = true;
    if (!proxyVerified) cachedGeminiStatus = 'failed';
    proxyRetryAfterMs = Date.now() + proxyCooldownMs(0);
    console.warn('[Gemini] server proxy request error — will retry after a short cooldown');
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

export interface ChatTurn {
  role: 'user' | 'agent';
  text: string;
}

export interface AskGeminiOptions {
  /** Trained brain system prompt (brain.ts buildBrainPrompt). When set it
   *  is sent as Gemini's systemInstruction — the agent's real training. */
  brainPrompt?: string;
  /** Real agent id for server-side agent binding (see payload). */
  agentId?: string;
  channel?: 'voice' | 'chat';
  /** Gemini model to call — resolved through resolveGeminiModel. */
  model?: string;
  /** The agent's own system prompt / objective / personality (Batch 9). */
  systemPrompt?: string;
  /** Last turns of this conversation, oldest first (max 6 used). */
  history?: ChatTurn[];
  /** 0.1 (precise) … 0.7 (chatty). Default 0.3. */
  temperature?: number;
  /** Demo sandbox: anon platform-key path only, ignore any session. */
  forceAnon?: boolean;
}

export interface GeminiAnswer {
  text: string;
  model: GeminiModel;
}

interface GeminiPart {
  text?: string;
}

interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] } }[];
}

/**
 * Ask Gemini a visitor question, grounded ONLY in the supplied knowledge.
 * Returns the answer + the model actually called, or null when no usable
 * key is present, the call fails, or no usable answer comes back (caller
 * then uses the keyword fallback). The key value is never logged.
 */
export async function askGeminiDetailed(
  question: string,
  knowledge: string,
  businessName: string,
  opts: AskGeminiOptions = {},
): Promise<GeminiAnswer | null> {
  opts = opts ?? {};
  question = typeof question === 'string' ? question : '';
  knowledge = typeof knowledge === 'string' ? knowledge : '';
  businessName = typeof businessName === 'string' ? businessName : '';
  const model = resolveGeminiModel(opts.model);
  const temperature = typeof opts.temperature === 'number' && Number.isFinite(opts.temperature)
    ? Math.min(0.7, Math.max(0.1, opts.temperature))
    : 0.3;
  // Phase 2: server proxy first (key stays server-side). On any proxy
  // failure this returns null and the direct path below runs unchanged.
  const proxied = await tryGeminiProxy(
    {
      question,
      knowledge,
      businessName,
      model,
      temperature,
      history: opts.history ?? [],
      brainPrompt: opts.brainPrompt ?? '',
      agentId: opts.agentId,
      channel: opts.channel,
    },
    // Server allows the provider 20s; a shorter client timeout aborted
    // slow-but-good answers (cold start) and read as "AI not connected".
    25000,
    { forceAnon: opts.forceAnon },
  );
  if (proxied) return proxied;
  // No browser-key fallback exists: the keyword matcher answers
  // honestly instead (terminal refusals included).
  console.info('[Gemini] no server proxy answer — keyword answers will be used');
  return null;
}

/** Backwards-compatible wrapper: answer text only, or null on fallback. */
export async function askGemini(
  question: string,
  knowledge: string,
  businessName: string,
  opts: AskGeminiOptions = {},
): Promise<string | null> {
  const answer = await askGeminiDetailed(question, knowledge, businessName, opts);
  return answer ? answer.text : null;
}

export type GeminiConnectionStatus = 'ready' | 'unverified' | 'failed' | 'missing-key' | 'invalid-key';

/**
 * Connection state for the UI status dot — never the key itself.
 * 'ready' is honest only: the server proxy or the direct path has
 * actually answered this session. A key merely present in the build
 * reads 'unverified' (live retest 2026-12-12: present key, blocked
 * call, pill wrongly claimed connected), and a failed direct call
 * reads 'failed' until a real answer lands.
 */
export function geminiConnectionStatus(): GeminiConnectionStatus {
  if (proxyVerified) return 'ready';
  if (isGeminiProxyConfigured()) {
    return proxyFailedThisSession && Date.now() < proxyRetryAfterMs ? 'failed' : 'unverified';
  }
  return 'missing-key';
}

// Cached status, initialised once at app start. AI Studio's server-backed
// build variant imports initGeminiStatus from this module — it must exist
// here (with the brain support above) or the preview goes blank after a
// Pull. The check is honest: 'ready' means a usable platform key is
// actually answered this session, proxy or direct (the
// cache is upgraded by tryGeminiProxy on its first success); it never
// logs or returns the key itself, and an answer is labelled AI only when
// a real Gemini reply comes back (askGeminiDetailed/askSellerAssistant).

export async function initGeminiStatus(): Promise<GeminiConnectionStatus> {
  cachedGeminiStatus = geminiConnectionStatus();
  console.info('[Gemini] status initialised:', cachedGeminiStatus);
  return cachedGeminiStatus;
}

/** Last initialised status, or a fresh check if init has not run yet. */
export function getGeminiStatus(): GeminiConnectionStatus {
  // 'ready' is sticky; anything else is recomputed so the pill cannot
  // stay stuck on 'AI checking…' after a failed (or recovered) call.
  if (cachedGeminiStatus === 'ready') return 'ready';
  return geminiConnectionStatus();
}

/**
 * AI Home assistant: a general seller question (not a business-visitor
 * question), answered by Gemini Flash with the seller's own context.
 * Returns null when no usable key / call fails — caller shows a visible
 * offline fallback, never a silent keyword answer dressed as AI.
 */
export async function askSellerAssistant(
  question: string,
  context: { sellerName: string; brandName: string; agentCount: number; clientCount: number; leadCount: number; forceAnon?: boolean },
  history: ChatTurn[] = [],
): Promise<GeminiAnswer | null> {
  context = context ?? ({} as typeof context);
  question = typeof question === 'string' ? question : '';
  const model = DEFAULT_GEMINI_MODEL;
  const system = [
    `You are Ava, the AI assistant inside ${context.brandName}, a white-label platform where sellers build and resell AI call agents and chatbots to businesses.`,
    `You are helping the seller ${context.sellerName}. Their workspace right now: ${context.agentCount} agents, ${context.clientCount} clients, ${context.leadCount} leads.`,
    'Answer their question directly and practically in professional English, short (2-5 sentences or a short list). Help with: building agents, finding clients, outreach emails, pricing their service, demos, and using this dashboard.',
    'Dashboard facts you may use: AI Home builds agents from a chat prompt or the chips; typing "find me 10 emails of salons in London" searches their prospects list and Write email drafts an outreach email; agents are edited in Agent Studio tabs; clients get a portal link and a signup link; payment links are created in Payments; bookings appear in Calendar.',
    'Never invent features, prices, phone numbers or results. If you do not know, say so plainly. Never mention API keys or how you work.',
  ].join('\n');
  // Phase 2: server proxy first, same contract as askGeminiDetailed — the
  // seller-assistant system prompt travels as brainPrompt. On any proxy failure the caller shows its honest offline answer.
  const proxied = await tryGeminiProxy(
    {
      question,
      knowledge: '',
      businessName: context.brandName,
      model,
      temperature: 0.4,
      history: Array.isArray(history) ? history : [],
      brainPrompt: system,
    },
    25000,
    { forceAnon: context.forceAnon },
  );
  if (proxied) return proxied;
  console.info('[Gemini] AI Home: no server proxy answer — offline answer will be shown');
  return null;
}
