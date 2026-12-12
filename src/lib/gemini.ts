// Gemini-backed answers for the demo agent and widget chatbot.
// The API key comes ONLY from the environment (VITE_GEMINI_API_KEY, set in
// AI Studio env vars). Keys are never hardcoded, never committed and never
// logged. The model actually called is the one the seller picked in Agent
// Studio — only real Gemini models are offered there (Batch 9 fixed the old
// display-only GPT-4.1/Claude list). When no key is configured, or a call
// fails, callers fall back to the keyword matcher in chatbot.ts, so the
// chat always answers.
//
// SECURITY NOTE (Batch 9, OPEN — Phase 2 server proxy): the platform key
// is a browser env key, so it IS visible in the shipped JS bundle and in
// network requests (x-goog-api-key header) to anyone who opens devtools.
// That is the pre-existing design for the platform's own key (Wasif's key,
// AI Studio secret, rotatable) and it is NOT claimed secure against key
// theft. Seller keys are never handled this way at all — they are not
// shipped in this batch. The fix for both is the same Phase 2 server
// proxy: the browser calls our own endpoint, the key is attached
// server-side, and no key ever reaches the browser.

// Only models this app can actually call (Gemini API). Legacy stored names
// such as "GPT-4.1" or "Claude Sonnet" are normalised to the default below
// by resolveGeminiModel — those providers are not wired in this phase.
export const GEMINI_MODELS = ['gemini-2.5-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash'] as const;
export type GeminiModel = (typeof GEMINI_MODELS)[number];
export const DEFAULT_GEMINI_MODEL: GeminiModel = 'gemini-2.5-flash';

export function resolveGeminiModel(raw?: string | null): GeminiModel {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'gemini-2.5-flash-lite') return 'gemini-2.5-flash-lite';
  if (v === 'gemini-2.0-flash') return 'gemini-2.0-flash';
  if (v === 'gemini-2.5-flash' || v === 'gemini flash') return 'gemini-2.5-flash';
  // Legacy / unwired names (GPT-4.1, Claude, Gemini Pro, ...) fall back to
  // the default Gemini model — never pretend another provider was called.
  return DEFAULT_GEMINI_MODEL;
}

function readEnv(key: string): string {
  try {
    const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    if (viteEnv && viteEnv[key]) return viteEnv[key];
  } catch { /* not Vite — fall through */ }
  try {
    const nodeEnv = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    if (nodeEnv && nodeEnv[key]) return nodeEnv[key];
  } catch { /* no process.env */ }
  return '';
}

/** The platform (fallback) Gemini key from the environment, or '' when unset. */
export function getPlatformGeminiKey(): string {
  return readEnv('VITE_GEMINI_API_KEY').trim();
}

/** True when the value looks like a Gemini API key (starts with "AIza"). */
export function isGeminiApiKey(value: string): boolean {
  return value.trim().startsWith('AIza');
}

export function isGeminiConfigured(): boolean {
  return Boolean(getPlatformGeminiKey());
}

export interface ChatTurn {
  role: 'user' | 'agent';
  text: string;
}

export interface AskGeminiOptions {
  /** Trained brain system prompt (brain.ts buildBrainPrompt). When set it
   *  is sent as Gemini's systemInstruction — the agent's real training. */
  brainPrompt?: string;
  /** Caller's key. Batch 9 (secure): only the platform env key is ever
   *  passed here. A seller's own key must come from a server proxy in
   *  Phase 2 — never pass a raw seller key from the browser. */
  apiKey?: string;
  /** Gemini model to call — resolved through resolveGeminiModel. */
  model?: string;
  /** The agent's own system prompt / objective / personality (Batch 9). */
  systemPrompt?: string;
  /** Last turns of this conversation, oldest first (max 6 used). */
  history?: ChatTurn[];
  /** 0.1 (precise) … 0.7 (chatty). Default 0.3. */
  temperature?: number;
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

function buildContents(
  question: string,
  knowledge: string,
  businessName: string,
  opts: AskGeminiOptions,
): { systemInstruction: { parts: Array<{ text: string }> }; contents: Array<{ role: string; parts: Array<{ text: string }> }> } {
  // Brain prompt (trained, grounded) wins; the short fallback below only
  // covers callers that have no agent/brain context yet.
  const system = opts.brainPrompt && opts.brainPrompt.trim()
    ? opts.brainPrompt.trim()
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
  for (const turn of (opts.history ?? []).slice(-8)) {
    const text = (turn.text ?? '').trim();
    if (!text) continue;
    contents.push({ role: turn.role === 'agent' ? 'model' : 'user', parts: [{ text }] });
  }
  contents.push({ role: 'user', parts: [{ text: question }] });
  return { systemInstruction: { parts: [{ text: system }] }, contents };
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
  const key = (opts.apiKey ?? '').trim() || getPlatformGeminiKey();
  if (!key) {
    // Visible in the AI Studio debug panel: distinguishes "no key in this
    // build" from "key present but the call failed". Never log the key.
    console.info('[Gemini] no API key configured — keyword answers will be used');
    return null;
  }
  const model = resolveGeminiModel(opts.model);
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
  const temperature = typeof opts.temperature === 'number'
    ? Math.min(0.7, Math.max(0.1, opts.temperature))
    : 0.3;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        ...buildContents(question, knowledge, businessName, opts),
        generationConfig: { temperature, maxOutputTokens: 240 },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn('[Gemini] request failed with status', res.status, '— keyword answers will be used');
      return null;
    }
    const data = (await res.json()) as GeminiResponse;
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join('')
      .trim();
    if (!text) {
      console.info('[Gemini] empty answer — keyword answers will be used');
      return null;
    }
    console.info('[Gemini] AI answer received');
    return { text, model };
  } catch {
    console.warn('[Gemini] request error — keyword answers will be used');
    return null;
  } finally {
    clearTimeout(timeout);
  }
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

export type GeminiConnectionStatus = 'ready' | 'missing-key' | 'invalid-key';

/** Connection state for the UI status dot — presence/format only, never the key. */
export function geminiConnectionStatus(): GeminiConnectionStatus {
  const key = getPlatformGeminiKey();
  if (!key) return 'missing-key';
  if (!isGeminiApiKey(key)) return 'invalid-key';
  return 'ready';
}

// Cached status, initialised once at app start. AI Studio's server-backed
// build variant imports initGeminiStatus from this module — it must exist
// here (with the brain support above) or the preview goes blank after a
// Pull. The check is honest: it only reads whether a usable platform key
// is present in this build; it never logs or returns the key itself, and
// 'ready' still only means "key present" — an answer is labelled AI only
// when a real Gemini reply comes back (askGeminiDetailed/askSellerAssistant).
let cachedGeminiStatus: GeminiConnectionStatus | null = null;

export async function initGeminiStatus(): Promise<GeminiConnectionStatus> {
  cachedGeminiStatus = geminiConnectionStatus();
  console.info('[Gemini] status initialised:', cachedGeminiStatus);
  return cachedGeminiStatus;
}

/** Last initialised status, or a fresh check if init has not run yet. */
export function getGeminiStatus(): GeminiConnectionStatus {
  return cachedGeminiStatus ?? geminiConnectionStatus();
}

/**
 * AI Home assistant: a general seller question (not a business-visitor
 * question), answered by Gemini Flash with the seller's own context.
 * Returns null when no usable key / call fails — caller shows a visible
 * offline fallback, never a silent keyword answer dressed as AI.
 */
export async function askSellerAssistant(
  question: string,
  context: { sellerName: string; brandName: string; agentCount: number; clientCount: number; leadCount: number },
  history: ChatTurn[] = [],
): Promise<GeminiAnswer | null> {
  const key = getPlatformGeminiKey();
  if (!key || !isGeminiApiKey(key)) {
    console.info('[Gemini] AI Home: no usable API key — offline answer will be shown');
    return null;
  }
  const model = DEFAULT_GEMINI_MODEL;
  const system = [
    `You are Ava, the AI assistant inside ${context.brandName}, a white-label platform where sellers build and resell AI call agents and chatbots to businesses.`,
    `You are helping the seller ${context.sellerName}. Their workspace right now: ${context.agentCount} agents, ${context.clientCount} clients, ${context.leadCount} leads.`,
    'Answer their question directly and practically in professional English, short (2-5 sentences or a short list). Help with: building agents, finding clients, outreach emails, pricing their service, demos, and using this dashboard.',
    'Dashboard facts you may use: AI Home builds agents from a chat prompt or the chips; typing "find me 10 emails of salons in London" searches their prospects list and Write email drafts an outreach email; agents are edited in Agent Studio tabs; clients get a portal link and a signup link; payment links are created in Payments; bookings appear in Calendar.',
    'Never invent features, prices, phone numbers or results. If you do not know, say so plainly. Never mention API keys or how you work.',
  ].join('\n');
  const contents: Array<{ role: string; parts: Array<{ text: string }> }> = [];
  for (const turn of history.slice(-6)) {
    const text = (turn.text ?? '').trim();
    if (text) contents.push({ role: turn.role === 'agent' ? 'model' : 'user', parts: [{ text }] });
  }
  contents.push({ role: 'user', parts: [{ text: question }] });
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({ systemInstruction: { parts: [{ text: system }] }, contents, generationConfig: { temperature: 0.4, maxOutputTokens: 500 } }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn('[Gemini] AI Home request failed with status', res.status);
      return null;
    }
    const data = (await res.json()) as GeminiResponse;
    const text = (data.candidates?.[0]?.content?.parts ?? []).map((part) => part.text ?? '').join('').trim();
    if (!text) return null;
    console.info('[Gemini] AI Home answer received');
    return { text, model };
  } catch {
    console.warn('[Gemini] AI Home request error');
    return null;
  } finally {
    clearTimeout(timeout);
  }
}
