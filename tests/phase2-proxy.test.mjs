// Server-side Gemini routing tests: Express `/api/gemini/*` first when
// configured, Supabase `gemini-proxy` Edge Function fallback, and zero direct
// browser calls to generativelanguage.googleapis.com.
// Run: node tests/phase2-proxy.test.mjs
import assert from 'node:assert/strict';
import {
  askGeminiDetailed, askSellerAssistant, geminiConnectionStatus,
  getGeminiProxyStatus, getGeminiStatus, initGeminiStatus,
  isGeminiProxyConfigured, resetGeminiProxySession,
} from '../src/lib/gemini.ts';

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }

const realFetch = globalThis.fetch;
let calls = [];
let serverStatusReply = { status: 200, body: { configured: true } };
let serverAskReply = { status: 200, body: { text: 'Express server answer', model: 'gemini-4-hydrogen' } };
let serverAssistantReply = { status: 200, body: { text: 'Express assistant answer', model: 'gemini-4-hydrogen' } };
let proxyReply = { status: 200, body: { text: 'Supabase proxy answer', model: 'gemini-2.5-flash-lite' } };

function installFetch() {
  calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const entry = {
      url: String(url),
      headers: init.headers ?? {},
      body: init.body ? JSON.parse(init.body) : null,
    };
    calls.push(entry);
    if (entry.url.includes('generativelanguage.googleapis.com')) {
      throw new Error('Browser must never call generativelanguage.googleapis.com directly');
    }
    if (entry.url.includes('/api/gemini/status')) {
      if (serverStatusReply === 'throw') throw new Error('no express server');
      return { ok: serverStatusReply.status < 300, status: serverStatusReply.status, json: async () => serverStatusReply.body };
    }
    if (entry.url.includes('/api/gemini/ask')) {
      if (serverAskReply === 'throw') throw new Error('ask error');
      return { ok: serverAskReply.status < 300, status: serverAskReply.status, json: async () => serverAskReply.body };
    }
    if (entry.url.includes('/api/gemini/assistant')) {
      if (serverAssistantReply === 'throw') throw new Error('assistant error');
      return { ok: serverAssistantReply.status < 300, status: serverAssistantReply.status, json: async () => serverAssistantReply.body };
    }
    if (entry.url.includes('/functions/v1/gemini-proxy')) {
      if (proxyReply === 'throw') throw new Error('network down');
      return { ok: proxyReply.status < 300, status: proxyReply.status, json: async () => proxyReply.body };
    }
    throw new Error(`unexpected url ${entry.url}`);
  };
}

const ENV_KEYS = ['VITE_SUPABASE_URL', 'VITE_SUPABASE_ANON_KEY'];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
function setEnv({ supabase = true } = {}) {
  if (supabase) {
    process.env.VITE_SUPABASE_URL = 'https://example.supabase.co/';
    process.env.VITE_SUPABASE_ANON_KEY = 'anon-test-key';
  } else {
    delete process.env.VITE_SUPABASE_URL;
    delete process.env.VITE_SUPABASE_ANON_KEY;
  }
  resetGeminiProxySession();
  installFetch();
}

await check('Express server answers /api/gemini/ask when configured', async () => {
  setEnv({ supabase: false });
  serverStatusReply = { status: 200, body: { configured: true } };
  serverAskReply = { status: 200, body: { text: 'Express server answer', model: 'gemini-4-hydrogen' } };
  const answer = await askGeminiDetailed('Haircut price?', 'Haircut $25', 'Glow Salon', {
    brainPrompt: 'BRAIN', history: [{ role: 'user', text: 'hi' }],
  });
  assert.equal(answer.text, 'Express server answer');
  assert.equal(calls.some((c) => c.url.includes('/api/gemini/ask')), true);
  assert.equal(geminiConnectionStatus(), 'ready');
});

await check('Supabase gemini-proxy runs when Express server has no key (503/configured:false)', async () => {
  setEnv({ supabase: true });
  serverStatusReply = { status: 200, body: { configured: false } };
  proxyReply = { status: 200, body: { text: 'Proxy answer', model: 'gemini-2.5-flash-lite' } };
  const answer = await askGeminiDetailed('Haircut price?', 'Haircut $25', 'Glow Salon', {
    brainPrompt: 'BRAIN', history: [{ role: 'user', text: 'hi' }], temperature: 0.2,
  });
  assert.equal(answer.text, 'Proxy answer');
  assert.equal(answer.model, 'gemini-2.5-flash-lite');
  const proxyCall = calls.find((c) => c.url.includes('/functions/v1/gemini-proxy'));
  assert.ok(proxyCall);
  assert.equal(proxyCall.headers.apikey, 'anon-test-key');
  assert.equal(proxyCall.headers.Authorization, 'Bearer anon-test-key');
  assert.equal(getGeminiProxyStatus(), 'verified');
});

await check('session flag: after one Supabase proxy failure it is not retried when Express is unconfigured', async () => {
  setEnv({ supabase: true });
  serverStatusReply = { status: 404, body: {} };
  proxyReply = { status: 404, body: { error: 'not found' } };
  assert.equal(await askGeminiDetailed('One?', 'k', 'Biz'), null);
  assert.equal(await askGeminiDetailed('Two?', 'k', 'Biz'), null);
  assert.equal(await askSellerAssistant('Three?', { sellerName: 'S', brandName: 'B', agentCount: 1, clientCount: 0, leadCount: 0 }), null);
  assert.equal(calls.filter((c) => c.url.includes('/functions/v1/gemini-proxy')).length, 1);
  assert.equal(getGeminiProxyStatus(), 'unavailable');
});

await check('status honesty: unverified Supabase proxy is not ready until it answers', async () => {
  setEnv({ supabase: true });
  serverStatusReply = { status: 200, body: { configured: false } };
  assert.equal(isGeminiProxyConfigured(), true);
  assert.equal(getGeminiProxyStatus(), 'configured');
  assert.equal(await initGeminiStatus(), 'unverified');
  assert.notEqual(geminiConnectionStatus(), 'ready');
  proxyReply = { status: 200, body: { text: 'Proxy answer', model: 'gemini-2.5-flash' } };
  const answer = await askGeminiDetailed('Hi?', 'k', 'Biz');
  assert.equal(answer.text, 'Proxy answer');
  assert.equal(geminiConnectionStatus(), 'ready');
  assert.equal(getGeminiStatus(), 'ready');
});

await check('seller assistant answers via Express /api/gemini/assistant', async () => {
  setEnv({ supabase: false });
  serverStatusReply = { status: 200, body: { configured: true } };
  serverAssistantReply = { status: 200, body: { text: 'Assistant via Express', model: 'gemini-4-hydrogen' } };
  const answer = await askSellerAssistant(
    'How do I price this?',
    { sellerName: 'Seller', brandName: 'AW Tech Solutions', agentCount: 2, clientCount: 1, leadCount: 3 },
  );
  assert.equal(answer.text, 'Assistant via Express');
  const assistantCall = calls.find((c) => c.url.includes('/api/gemini/assistant'));
  assert.ok(assistantCall);
  assert.equal(assistantCall.body.context.brandName, 'AW Tech Solutions');
});

await check('neither Express nor Supabase configured returns null (keyword fallback upstream)', async () => {
  setEnv({ supabase: false });
  serverStatusReply = { status: 200, body: { configured: false } };
  assert.equal(await askGeminiDetailed('Hi?', 'k', 'Biz'), null);
  assert.equal(geminiConnectionStatus(), 'missing-key');
});

globalThis.fetch = realFetch;
for (const k of ENV_KEYS) {
  if (savedEnv[k] === undefined) delete process.env[k];
  else process.env[k] = savedEnv[k];
}
resetGeminiProxySession();

console.log(`\n${passed} passed`);
