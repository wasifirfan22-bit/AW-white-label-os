// Gemini-backed answers for the demo agent, widget chatbot, and AI Home.
// All Gemini calls are routed through server endpoints (`/api/gemini/*` on the
// Express backend, or the optional Supabase Edge Function `gemini-proxy`),
// where `GEMINI_API_KEY` lives exclusively on the server. No API key ever
// reaches the browser bundle, localStorage, or network headers. When no server
// key is configured or a request fails, callers fall back cleanly to the
// keyword matcher in chatbot.ts or the offline notice in AIHome.

// Model identifiers supported by the agent builder. Server-side routing maps
// these to active @google/genai models ('gemini-4-hydrogen' and
// 'gemini-3.5-flash-lite').
export const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'] as const;
export type GeminiModel = (typeof GEMINI_MODELS)[number];
export const DEFAULT_GEMINI_MODEL: GeminiModel = 'gemini-2.5-flash';

export function resolveGeminiModel(raw?: string | null): GeminiModel {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'gemini-2.5-flash-lite' || v === 'gemini-3.5-flash-lite') return 'gemini-2.5-flash-lite';
  if (v === 'gemini-2.0-flash') return 'gemini-2.0-flash';
  if (v === 'gemini-2.5-flash' || v === 'gemini flash' || v === 'gemini-4-hydrogen') return 'gemini-2.5-flash';
  // Legacy / unwired names fall back to the default Gemini model.
  return DEFAULT_GEMINI_MODEL;
}

function readEnv(key: string): string {
  try {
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

/** Browser client never reads Gemini keys; returns '' so keys remain server-only. */
export function getPlatformGeminiKey(): string {
  return '';
}

/** Format helper retained for compatibility; keys are validated server-side only. */
export function isGeminiApiKey(value: string): boolean {
  const v = value.trim().replace(/^["']|["']$/g, '');
  return v.length >= 20 && !/\s/.test(v);
}

// ---- Server endpoints & optional Supabase Edge Function proxy ----
export function getGeminiProxyConfig(): { url: string; anonKey: string } | null {
  const url = readEnv('VITE_SUPABASE_URL').trim().replace(/\/+$/, '');
  const anonKey = readEnv('VITE_SUPABASE_ANON_KEY').trim();
  return url && anonKey ? { url, anonKey } : null;
}

/** True when the optional Supabase Edge Function proxy is configured in env. */
export function isGeminiProxyConfigured(): boolean {
  return getGeminiProxyConfig() !== null;
}

export type GeminiProxyStatus = 'not-configured' | 'configured' | 'verified' | 'unavailable';
export type GeminiConnectionStatus = 'ready' | 'unverified' | 'failed' | 'missing-key' | 'invalid-key';

let serverStatusKnown = false;
let serverEndpointAvailable = false;
let serverConfigured = false;
let proxyVerified = false;
let proxyFailedThisSession = false;
let lastCallFailed = false;
let cachedGeminiStatus: GeminiConnectionStatus | null = null;
let statusPromise: Promise<GeminiConnectionStatus> | null = null;

/** True when the server backend reports Gemini is configured or a server call succeeded. */
export function isGeminiConfigured(): boolean {
  return serverConfigured || proxyVerified;
}

/** Honest proxy state for the UI: 'verified' only after a real proxy/server answer. */
export function getGeminiProxyStatus(): GeminiProxyStatus {
  if (serverConfigured && !isGeminiProxyConfigured()) return 'verified';
  if (!isGeminiProxyConfigured()) return 'not-configured';
  if (proxyVerified) return 'verified';
  if (proxyFailedThisSession) return 'unavailable';
  return 'configured';
}

/** Clear session status flags (tests; a page reload does this too). */
export function resetGeminiProxySession(): void {
  serverStatusKnown = false;
  serverEndpointAvailable = false;
  serverConfigured = false;
  proxyVerified = false;
  proxyFailedThisSession = false;
  lastCallFailed = false;
  cachedGeminiStatus = null;
  statusPromise = null;
}

interface GeminiProxyPayload {
  question: string;
  knowledge: string;
  businessName: string;
  model: GeminiModel;
  temperature: number;
  history: ChatTurn[];
  brainPrompt: string;
}

/**
 * Optional Supabase Edge Function proxy (`gemini-proxy`). Never sends any
 * Gemini key — only the public Supabase anon key the rest of the app uses.
 */
async function tryGeminiProxy(payload: GeminiProxyPayload, timeoutMs: number): Promise<GeminiAnswer | null> {
  const config = getGeminiProxyConfig();
  if (!config || proxyFailedThisSession) return null;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${config.url}/functions/v1/gemini-proxy`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.anonKey,
        Authorization: `Bearer ${config.anonKey}`,
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    if (!res.ok) {
      proxyFailedThisSession = true;
      let reason = '';
      try {
        const errBody = (await res.json()) as { error?: string; code?: string };
        reason = String(errBody.error ?? errBody.code ?? '');
      } catch { /* non-JSON error body */ }
      console.warn(
        '[Gemini] server proxy unavailable (status', res.status,
        reason ? `, ${reason}` : '', ')',
      );
      return null;
    }
    const data = (await res.json().catch(() => null)) as { text?: string; model?: string } | null;
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    if (!text) {
      proxyFailedThisSession = true;
      console.warn('[Gemini] server proxy returned no answer');
      return null;
    }
    proxyVerified = true;
    lastCallFailed = false;
    cachedGeminiStatus = 'ready';
    console.info('[Gemini] AI answer received via server proxy');
    return { text, model: resolveGeminiModel(data?.model ?? payload.model) };
  } catch {
    proxyFailedThisSession = true;
    console.warn('[Gemini] server proxy request error');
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
  /** Trained brain system prompt (brain.ts buildBrainPrompt). */
  brainPrompt?: string;
  /** Ignored in the browser — keys are attached server-side only. */
  apiKey?: string;
  /** Gemini model choice — resolved through resolveGeminiModel. */
  model?: string;
  /** The agent's own system prompt / objective / personality. */
  systemPrompt?: string;
  /** Last turns of this conversation, oldest first (max 8 used). */
  history?: ChatTurn[];
  /** Retained for caller compatibility. */
  temperature?: number;
}

export interface GeminiAnswer {
  text: string;
  model: GeminiModel;
}

async function callServerEndpoint(
  endpoint: '/api/gemini/ask' | '/api/gemini/assistant',
  body: Record<string, unknown>,
  model: GeminiModel,
  timeoutMs: number,
): Promise<GeminiAnswer | null> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    if (res.status === 503) {
      serverStatusKnown = true;
      serverEndpointAvailable = true;
      serverConfigured = false;
      return null;
    }
    if (res.status === 404 || res.status === 405) {
      serverStatusKnown = true;
      serverEndpointAvailable = false;
      serverConfigured = false;
      return null;
    }
    if (!res.ok) {
      lastCallFailed = true;
      cachedGeminiStatus = 'failed';
      console.warn('[Gemini] server request failed with status', res.status);
      return null;
    }
    const data = (await res.json().catch(() => null)) as { text?: string; model?: string } | null;
    const text = typeof data?.text === 'string' ? data.text.trim() : '';
    if (!text) {
      lastCallFailed = true;
      cachedGeminiStatus = 'failed';
      console.info('[Gemini] empty server answer');
      return null;
    }
    serverStatusKnown = true;
    serverEndpointAvailable = true;
    serverConfigured = true;
    lastCallFailed = false;
    cachedGeminiStatus = 'ready';
    console.info('[Gemini] AI answer received via server');
    return { text, model };
  } catch {
    if (serverConfigured) {
      lastCallFailed = true;
      cachedGeminiStatus = 'failed';
    } else {
      serverStatusKnown = true;
      serverEndpointAvailable = false;
    }
    console.warn('[Gemini] server request error');
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Ask Gemini a visitor question via the server (`/api/gemini/ask`, or Supabase
 * `gemini-proxy`), grounded ONLY in the supplied knowledge. Returns null when
 * no server key is configured or the request fails.
 */
export async function askGeminiDetailed(
  question: string,
  knowledge: string,
  businessName: string,
  opts: AskGeminiOptions = {},
): Promise<GeminiAnswer | null> {
  if (!serverStatusKnown) {
    await initGeminiStatus();
  }
  const model = resolveGeminiModel(opts.model);
  const temperature = typeof opts.temperature === 'number'
    ? Math.min(0.7, Math.max(0.1, opts.temperature))
    : 0.3;

  if (serverConfigured) {
    const serverAnswer = await callServerEndpoint(
      '/api/gemini/ask',
      {
        question,
        knowledge,
        businessName,
        model,
        systemPrompt: opts.systemPrompt,
        brainPrompt: opts.brainPrompt,
        history: (opts.history ?? []).slice(-8),
      },
      model,
      12000,
    );
    if (serverAnswer) return serverAnswer;
  }

  if (isGeminiProxyConfigured() && !proxyFailedThisSession) {
    const proxied = await tryGeminiProxy(
      {
        question,
        knowledge,
        businessName,
        model,
        temperature,
        history: (opts.history ?? []).slice(-8),
        brainPrompt: opts.brainPrompt ?? '',
      },
      8000,
    );
    if (proxied) return proxied;
    lastCallFailed = true;
    cachedGeminiStatus = 'failed';
  }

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

/**
 * Connection state for the UI status pill — server readiness only, never any key.
 */
export function geminiConnectionStatus(): GeminiConnectionStatus {
  if (lastCallFailed && !proxyVerified && !serverConfigured) return 'failed';
  if (serverConfigured || proxyVerified) return lastCallFailed ? 'failed' : 'ready';
  if (lastCallFailed) return 'failed';
  if ((isGeminiProxyConfigured() && !proxyFailedThisSession) || !serverStatusKnown) return 'unverified';
  return 'missing-key';
}

/**
 * Queries `/api/gemini/status` on the server to determine whether Gemini is
 * configured server-side, caching the result for the UI and chatbot brain.
 */
export async function initGeminiStatus(force = false): Promise<GeminiConnectionStatus> {
  if (!force && statusPromise) return statusPromise;
  statusPromise = (async () => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch('/api/gemini/status', { method: 'GET', signal: controller.signal });
      if (res.ok) {
        const data = (await res.json().catch(() => null)) as { configured?: unknown } | null;
        if (data && typeof data.configured === 'boolean') {
          serverStatusKnown = true;
          serverEndpointAvailable = true;
          serverConfigured = data.configured;
          cachedGeminiStatus = geminiConnectionStatus();
          console.info('[Gemini] status initialised:', cachedGeminiStatus);
          return cachedGeminiStatus;
        }
      }
      serverStatusKnown = true;
      serverEndpointAvailable = false;
      serverConfigured = false;
    } catch {
      serverStatusKnown = true;
      serverEndpointAvailable = false;
      serverConfigured = false;
    } finally {
      clearTimeout(timeout);
    }
    cachedGeminiStatus = geminiConnectionStatus();
    console.info('[Gemini] status initialised:', cachedGeminiStatus);
    return cachedGeminiStatus;
  })();
  return statusPromise;
}

/** Last initialised status, or current connection status if init has not run yet. */
export function getGeminiStatus(): GeminiConnectionStatus {
  return cachedGeminiStatus ?? geminiConnectionStatus();
}

/**
 * AI Home assistant: answered server-side via `/api/gemini/assistant` (or
 * Supabase `gemini-proxy`). Returns null when unavailable so caller displays
 * its offline guidance.
 */
export async function askSellerAssistant(
  question: string,
  context: { sellerName: string; brandName: string; agentCount: number; clientCount: number; leadCount: number },
  history: ChatTurn[] = [],
): Promise<GeminiAnswer | null> {
  if (!serverStatusKnown) {
    await initGeminiStatus();
  }
  const model = DEFAULT_GEMINI_MODEL;

  if (serverConfigured) {
    const serverAnswer = await callServerEndpoint(
      '/api/gemini/assistant',
      {
        question,
        context,
        history: history.slice(-6),
      },
      model,
      15000,
    );
    if (serverAnswer) return serverAnswer;
  }

  if (isGeminiProxyConfigured() && !proxyFailedThisSession) {
    const system = [
      `You are Ava, the AI assistant inside ${context.brandName}, a white-label platform where sellers build and resell AI call agents and chatbots to businesses.`,
      `You are helping the seller ${context.sellerName}. Their workspace right now: ${context.agentCount} agents, ${context.clientCount} clients, ${context.leadCount} leads.`,
      'Answer their question directly and practically in professional English, short (2-5 sentences or a short list). Help with: building agents, finding clients, outreach emails, pricing their service, demos, and using this dashboard.',
      'Dashboard facts you may use: AI Home builds agents from a chat prompt or the chips; typing "find me 10 emails of salons in London" searches their prospects list and Write email drafts an outreach email; agents are edited in Agent Studio tabs; clients get a portal link and a signup link; payment links are created in Payments; bookings appear in Calendar.',
      'Never invent features, prices, phone numbers or results. If you do not know, say so plainly. Never mention API keys or how you work.',
    ].join('\n');
    const proxied = await tryGeminiProxy(
      {
        question,
        knowledge: '',
        businessName: context.brandName,
        model,
        temperature: 0.4,
        history: history.slice(-6),
        brainPrompt: system,
      },
      10000,
    );
    if (proxied) return proxied;
    lastCallFailed = true;
    cachedGeminiStatus = 'failed';
  }

  return null;
}
