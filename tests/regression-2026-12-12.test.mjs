// Regression tests 2026-12-12 (live screen fails after proxy-first):
// 1. A current-format Gemini key (not "AIza…") must read as connected
//    and the direct fallback must run when the proxy is not deployed.
// 3/4/5. Static guards: Settings/Advanced active highlight, AI Home
//    chat-history persistence, Supabase proxy text.
// Run: node tests/regression-2026-12-12.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  askSellerAssistant, geminiConnectionStatus, getGeminiStatus,
  initGeminiStatus, isGeminiApiKey, resetGeminiProxySession,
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

await check('current-format key is accepted as a Gemini key', () => {
  assert.equal(isGeminiApiKey(process.env.VITE_GEMINI_API_KEY), true);
  assert.equal(isGeminiApiKey('"AQ.Ab8RN6quoted-key-value-here"'), true);
  assert.equal(isGeminiApiKey('short'), false);
  assert.equal(isGeminiApiKey('has spaces in it ..........'), false);
});

await check('status honest: key present but no answer yet reads unverified, never connected', async () => {
  assert.equal(geminiConnectionStatus(), 'unverified');
  assert.equal(await initGeminiStatus(), 'unverified');
});

await check('proxy 404 falls back to direct Gemini for AI Home', async () => {
  const answer = await askSellerAssistant(
    'How do I price this?',
    { sellerName: 'Seller', brandName: 'AW Tech Solutions', agentCount: 1, clientCount: 0, leadCount: 0 },
  );
  assert.equal(answer.text, 'Direct Gemini answer');
  assert.equal(calls.length, 2, 'proxy tried once, then direct fallback');
  assert.ok(calls[0].includes('/functions/v1/gemini-proxy'));
  assert.ok(calls[1].includes('generativelanguage.googleapis.com'));
  assert.equal(getGeminiStatus(), 'ready');
});

const dashboard = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');
const aiHome = readFileSync(new URL('../src/views/AIHome.tsx', import.meta.url), 'utf8');
const landingAgent = readFileSync(new URL('../src/components/LandingDemoAgent.tsx', import.meta.url), 'utf8');

await check('Settings and Advanced get the active highlight', () => {
  assert.ok(dashboard.includes("tab === 'settings' && !studioAgent ? ' active'"));
  assert.ok(dashboard.includes("tab === 'overview' && !studioAgent ? ' active'"));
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
