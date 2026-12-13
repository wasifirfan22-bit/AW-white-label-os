// Phase 2 Gemini server-proxy tests (2026-12-12): proxy-first order and
// contract, not_configured/404 fallback to the direct browser-key path,
// the one-failure-per-session flag, and honest connection status (a
// configured-but-unverified proxy never reads as 'ready').
// Run: node tests/phase2-proxy.test.mjs
import assert from 'node:assert/strict';
import {
  askGeminiDetailed, askSellerAssistant, geminiConnectionStatus,
  getGeminiProxyStatus, getGeminiStatus, initGeminiStatus,
  isGeminiProxyConfigured, resetGeminiProxySession,
} from '../src/lib/gemini.ts';

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }

// ---- fetch mock: records every call, answers by URL ----
const realFetch = globalThis.fetch;
let calls = [];
let proxyReply = null; // {status, body} or 'throw'
let directReply = { candidates: [{ content: { parts: [{ text: 'Direct answer' }] } }] };

function installFetch() {
  calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const entry = {
      url: String(url),
      headers: init.headers ?? {},
      body: init.body ? JSON.parse(init.body) : null,
    };
    calls.push(entry);
    if (entry.url.includes('/functions/v1/gemini-proxy')) {
      if (proxyReply === 'throw') throw new Error('network down');
      return { ok: proxyReply.status < 300, status: proxyReply.status, json: async () => proxyReply.body };
    }
    return { ok: true, status: 200, json: async () => directReply };
  };
}
const proxyCalls = () => calls.filter((c) => c.url.includes('/functions/v1/gemini-proxy'));
const directCalls = () => calls.filter((c) => c.url.includes('generativelanguage.googleapis.com'));

// ---- env control (readEnv falls back to process.env under node) ----
const ENV_KEYS = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY', 'VITE_GEMINI_API_KEY'];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
function setEnv({ supabase = true, browserKey = true } = {}) {
  if (supabase) {
    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co/';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-test-key';
  } else {
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.VITE_SUPABASE_ANON_KEY;
  }
  if (browserKey) process.env.VITE_GEMINI_API_KEY = 'AIza-test-browser-key';
  else delete process.env.VITE_GEMINI_API_KEY;
  resetGeminiProxySession();
  installFetch();
}

await check('proxy first: contract URL, anon headers, body fields, answer used', async () => {
  setEnv();
  proxyReply = { status: 200, body: { text: 'Proxy answer', model: 'gemini-3.5-flash-lite' } };
  const answer = await askGeminiDetailed('Haircut price?', 'Haircut $25', 'Glow Salon', {
    brainPrompt: 'BRAIN', history: [{ role: 'user', text: 'hi' }], temperature: 0.2,
  });
  assert.equal(answer.text, 'Proxy answer');
  assert.equal(answer.model, 'gemini-3.5-flash-lite');
  assert.equal(calls.length, 1, 'direct path must not run when proxy answers');
  const [call] = proxyCalls();
  assert.equal(call.url, 'https://example.supabase.co/functions/v1/gemini-proxy');
  assert.equal(call.headers.apikey, 'anon-test-key');
  assert.equal(call.headers.Authorization, 'Bearer anon-test-key');
  assert.deepEqual(
    Object.keys(call.body).sort(),
    ['brainPrompt', 'businessName', 'history', 'knowledge', 'model', 'question', 'temperature'],
  );
  assert.equal(call.body.question, 'Haircut price?');
  assert.equal(call.body.knowledge, 'Haircut $25');
  assert.equal(call.body.businessName, 'Glow Salon');
  assert.equal(call.body.brainPrompt, 'BRAIN');
  assert.equal(call.body.temperature, 0.2);
  assert.equal(getGeminiProxyStatus(), 'verified');
});

await check('not_configured (503) falls back to the direct browser-key path', async () => {
  setEnv();
  proxyReply = { status: 503, body: { error: 'not_configured' } };
  const answer = await askGeminiDetailed('Haircut price?', 'Haircut $25', 'Glow Salon');
  assert.equal(answer.text, 'Direct answer');
  assert.equal(calls.length, 2);
  assert.ok(calls[0].url.includes('/functions/v1/gemini-proxy'), 'proxy attempted first');
  assert.ok(calls[1].url.includes('generativelanguage.googleapis.com'), 'direct fallback second');
  assert.equal(directCalls()[0].headers['x-goog-api-key'], 'AIza-test-browser-key');
  assert.equal(getGeminiProxyStatus(), 'unavailable');
});

await check('cooldown: 404 proxy failure is not retried immediately', async () => {
  setEnv();
  proxyReply = { status: 404, body: { error: 'not found' } };
  await askGeminiDetailed('One?', 'k', 'Biz');
  await askGeminiDetailed('Two?', 'k', 'Biz');
  await askSellerAssistant('Three?', { sellerName: 'S', brandName: 'B', agentCount: 1, clientCount: 0, leadCount: 0 });
  assert.equal(proxyCalls().length, 1, 'proxy tried exactly once this session');
  assert.equal(directCalls().length, 3, 'every answer came from the fallback');
});

await check('status honesty: configured-but-unverified proxy is not ready', async () => {
  setEnv({ browserKey: false });
  assert.equal(isGeminiProxyConfigured(), true);
  assert.equal(getGeminiProxyStatus(), 'configured');
  assert.notEqual(geminiConnectionStatus(), 'ready');
  assert.equal(geminiConnectionStatus(), 'unverified');
  assert.equal(await initGeminiStatus(), 'unverified');
  // First real proxy answer flips it to ready — and only then.
  proxyReply = { status: 200, body: { text: 'Proxy answer', model: 'gemini-3.5-flash-lite' } };
  const answer = await askGeminiDetailed('Hi?', 'k', 'Biz');
  assert.equal(answer.text, 'Proxy answer');
  assert.equal(geminiConnectionStatus(), 'ready');
  assert.equal(getGeminiStatus(), 'ready', 'cached status upgraded by proxy success');
  assert.equal(getGeminiProxyStatus(), 'verified');
});

await check('proxy-only build (no browser key): seller assistant answers via proxy', async () => {
  setEnv({ browserKey: false });
  proxyReply = { status: 200, body: { text: 'Assistant via proxy', model: 'gemini-3.5-flash-lite' } };
  const answer = await askSellerAssistant(
    'How do I price this?',
    { sellerName: 'Seller', brandName: 'AW Tech Solutions', agentCount: 2, clientCount: 1, leadCount: 3 },
  );
  assert.equal(answer.text, 'Assistant via proxy');
  assert.equal(directCalls().length, 0);
  const [call] = proxyCalls();
  assert.equal(call.body.businessName, 'AW Tech Solutions');
  assert.ok(call.body.brainPrompt.includes('AW Tech Solutions'), 'system prompt travels as brainPrompt');
});

await check('proxy failure with no browser key returns null (keyword fallback upstream)', async () => {
  setEnv({ browserKey: false });
  proxyReply = 'throw';
  assert.equal(await askGeminiDetailed('Hi?', 'k', 'Biz'), null);
  assert.equal(getGeminiProxyStatus(), 'unavailable');
  assert.notEqual(geminiConnectionStatus(), 'ready');
});

await check('no Supabase env: proxy skipped, direct path unchanged', async () => {
  setEnv({ supabase: false });
  assert.equal(isGeminiProxyConfigured(), false);
  assert.equal(getGeminiProxyStatus(), 'not-configured');
  const answer = await askGeminiDetailed('Hi?', 'k', 'Biz');
  assert.equal(answer.text, 'Direct answer');
  assert.equal(proxyCalls().length, 0);
  assert.equal(geminiConnectionStatus(), 'ready', 'ready only after the real direct answer');
});

await check('empty proxy answer counts as failure and falls back', async () => {
  setEnv();
  proxyReply = { status: 200, body: { text: '   ', model: 'gemini-3.5-flash-lite' } };
  const answer = await askGeminiDetailed('Hi?', 'k', 'Biz');
  assert.equal(answer.text, 'Direct answer');
  assert.equal(getGeminiProxyStatus(), 'unavailable');
});

// restore
globalThis.fetch = realFetch;
for (const k of ENV_KEYS) {
  if (savedEnv[k] === undefined) delete process.env[k];
  else process.env[k] = savedEnv[k];
}
resetGeminiProxySession();

console.log(`\n${passed} passed`);
