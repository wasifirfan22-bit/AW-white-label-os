// Regression tests 2026-12-12 (live screen fails after proxy-first):
// 1. Proxy-only (browser-key path removed 2026-12-16): an undeployed
//    proxy returns null honestly; status never reads connected.
// 3/4/5. Static guards: Settings/Advanced active highlight, AI Home
//    chat-history persistence, Supabase proxy text.
// Run: node tests/regression-2026-12-12.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  askSellerAssistant, geminiConnectionStatus, getGeminiStatus,
  initGeminiStatus, resetGeminiProxySession,
} from '../src/lib/gemini.ts';

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }

const realFetch = globalThis.fetch;
let calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  if (String(url).includes('/functions/v1/gemini-proxy')) {
    return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
  }
  return { ok: true, status: 200, json: async () => ({ candidates: [{ content: { parts: [{ text: 'Direct Gemini answer' }] } }] }) };
};
process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
process.env.VITE_SUPABASE_ANON_KEY = 'anon-test-key';
// Current Google AI Studio key format — deliberately NOT AIza-prefixed.
process.env.VITE_GEMINI_API_KEY = 'AQ.Ab8RN6test-current-format-key-value';
resetGeminiProxySession();

await check('no browser-key path remains in the client', () => {
  const gemini = readFileSync(new URL('../src/lib/gemini.ts', import.meta.url), 'utf8');
  assert.ok(!gemini.includes('VITE_GEMINI'));
  assert.ok(!gemini.includes('generativelanguage.googleapis.com'));
});

await check('status honest: proxy configured but no answer yet reads unverified, never connected', async () => {
  assert.equal(geminiConnectionStatus(), 'unverified');
  assert.equal(await initGeminiStatus(), 'unverified');
});

await check('proxy 404 returns null for AI Home — no direct fallback', async () => {
  const answer = await askSellerAssistant(
    'How do I price this?',
    { sellerName: 'Seller', brandName: 'AW Tech Solutions', agentCount: 1, clientCount: 0, leadCount: 0 },
  );
  assert.equal(answer, null);
  assert.equal(calls.length, 1, 'proxy tried once, nothing else');
  assert.ok(calls[0].includes('/functions/v1/gemini-proxy'));
  assert.notEqual(getGeminiStatus(), 'ready');
});

const dashboard = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');
const aiHome = readFileSync(new URL('../src/views/AIHome.tsx', import.meta.url), 'utf8');
const landingAgent = readFileSync(new URL('../src/components/LandingDemoAgent.tsx', import.meta.url), 'utf8');

await check('Settings gets the active highlight; duplicate Advanced row gone', () => {
  assert.ok(dashboard.includes("tab === 'settings' && !studioAgent ? ' active'"));
  assert.ok(!dashboard.includes('side-advanced'), 'no duplicate Advanced Dashboard row');
});

await check('AI Home chat history persists across tab switches', () => {
  assert.ok(aiHome.includes('loadChatHistory(p.sellerId)'));
  assert.ok(aiHome.includes('aw-ai-home-chats:'));
});

await check('proxy text names Supabase Edge Function, never another provider', () => {
  assert.ok(dashboard.includes('AI proxy (Server & Supabase Edge Function)'));
  assert.ok(!dashboard.toLowerCase().includes('cloud' + 'flare'));
});

await check('orb tap starts mic before greeting/sound, TTS never talks over mic', () => {
  assert.ok(landingAgent.includes('Mic FIRST, greeting/sound after'));
  assert.ok(landingAgent.includes('listeningRef.current) {\n      // Never speak while the mic is open'));
});

globalThis.fetch = realFetch;
resetGeminiProxySession();
console.log(`\n${passed} passed`);
