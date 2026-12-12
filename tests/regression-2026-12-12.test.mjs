// Regression tests 2026-12-12:
// 1. Server-only Gemini calls (no browser VITE_GEMINI_API_KEY, no direct
//    generativelanguage.googleapis.com calls from src/).
// 2. Static guards: Settings/Advanced active highlight, AI Home
//    chat-history persistence, Supabase proxy text, orb tap ordering.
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
  if (String(url).includes('generativelanguage.googleapis.com')) {
    throw new Error('Browser must never call generativelanguage.googleapis.com');
  }
  if (String(url).includes('/api/gemini/status')) {
    return { ok: true, status: 200, json: async () => ({ configured: true }) };
  }
  if (String(url).includes('/api/gemini/assistant')) {
    return { ok: true, status: 200, json: async () => ({ text: 'Server Gemini answer', model: 'gemini-4-hydrogen' }) };
  }
  return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
};
resetGeminiProxySession();

await check('status checks /api/gemini/status and returns ready when configured', async () => {
  assert.equal(geminiConnectionStatus(), 'unverified');
  assert.equal(await initGeminiStatus(), 'ready');
});

await check('AI Home seller assistant routes through /api/gemini/assistant', async () => {
  const answer = await askSellerAssistant(
    'How do I price this?',
    { sellerName: 'Seller', brandName: 'AW Tech Solutions', agentCount: 1, clientCount: 0, leadCount: 0 },
  );
  assert.equal(answer.text, 'Server Gemini answer');
  assert.ok(calls.some((u) => u.includes('/api/gemini/assistant')));
  assert.equal(getGeminiStatus(), 'ready');
});

const dashboard = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');
const aiHome = readFileSync(new URL('../src/views/AIHome.tsx', import.meta.url), 'utf8');
const landingAgent = readFileSync(new URL('../src/components/LandingDemoAgent.tsx', import.meta.url), 'utf8');
const geminiClient = readFileSync(new URL('../src/lib/gemini.ts', import.meta.url), 'utf8');

await check('browser gemini client contains no API keys or direct Google API URLs', () => {
  assert.ok(!geminiClient.includes('VITE_GEMINI_API_KEY'));
  assert.ok(!geminiClient.includes('generativelanguage.googleapis.com'));
  assert.ok(!geminiClient.includes('x-goog-api-key'));
});

await check('Settings and Advanced get the active highlight', () => {
  assert.ok(dashboard.includes("tab === 'settings' && !studioAgent ? ' active'"));
  assert.ok(dashboard.includes("tab === 'overview' && !studioAgent ? ' active'"));
});

await check('AI Home chat history persists across tab switches', () => {
  assert.ok(aiHome.includes('loadChatHistory(p.sellerId)'));
  assert.ok(aiHome.includes('aw-ai-home-chats:'));
});

await check('proxy text names Supabase Edge Function, never another provider', () => {
  assert.ok(dashboard.includes('Supabase Edge Function gemini-proxy'));
  assert.ok(!dashboard.toLowerCase().includes('cloud' + 'flare'));
});

await check('orb tap starts mic before greeting/sound, TTS never talks over mic', () => {
  assert.ok(landingAgent.includes('Mic FIRST, greeting/sound after'));
  assert.ok(landingAgent.includes('listeningRef.current) {\n      // Never speak while the mic is open'));
});

globalThis.fetch = realFetch;
resetGeminiProxySession();
console.log(`\n${passed} passed`);
