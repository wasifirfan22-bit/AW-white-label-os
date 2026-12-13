// Regression 2 (live retest 2026-12-12): pill claimed connected while
// generateContent was blocked upstream (PROXY_GENERATION_DISABLED);
// AI Home orb was a plain div (no click); mic error was silent;
// Settings sidebar highlight did not stay.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  askSellerAssistant, geminiConnectionStatus, getGeminiStatus,
  resetGeminiProxySession,
} from '../src/lib/gemini.ts';

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }

const realFetch = globalThis.fetch;
let mode = 'blocked-then-compat';
let calls = [];
globalThis.fetch = async (url) => {
  calls.push(String(url));
  if (String(url).includes('/functions/v1/gemini-proxy')) {
    return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
  }
  if (String(url).includes(':generateContent')) {
    if (mode === 'all-blocked') return { ok: false, status: 403, json: async () => ({}) };
    return { ok: false, status: 403, json: async () => ({ error: 'PROXY_GENERATION_DISABLED' }) };
  }
  if (String(url).includes('/openai/chat/completions')) {
    if (mode === 'all-blocked') return { ok: false, status: 403, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: 'Compatible endpoint answer' } }] }) };
  }
  throw new Error(`unexpected fetch ${url}`);
};
process.env.VITE_SUPABASE_URL = 'https://example.supabase.co';
process.env.VITE_SUPABASE_ANON_KEY = 'anon-test-key';
process.env.VITE_GEMINI_API_KEY = 'AQ.Ab8RN6test-current-format-key-value';
resetGeminiProxySession();
const ctx = { sellerName: 'Seller', brandName: 'AW Tech Solutions', agentCount: 1, clientCount: 0, leadCount: 0 };

await check('key present, no answer yet: unverified, not connected', () => {
  assert.equal(geminiConnectionStatus(), 'unverified');
});

await check('generateContent blocked -> compatible endpoint answers, then ready', async () => {
  const answer = await askSellerAssistant('How do I price this?', ctx);
  assert.equal(answer.text, 'Compatible endpoint answer');
  assert.ok(calls.some((u) => u.includes(':generateContent')), 'working path tried first');
  assert.ok(calls.some((u) => u.includes('/openai/chat/completions')), 'compatible retry ran');
  assert.equal(geminiConnectionStatus(), 'ready');
  assert.equal(getGeminiStatus(), 'ready');
});

await check('both direct paths blocked: null answer and failed status, never ready', async () => {
  mode = 'all-blocked';
  resetGeminiProxySession();
  const answer = await askSellerAssistant('How do I price this?', ctx);
  assert.equal(answer, null);
  assert.equal(geminiConnectionStatus(), 'failed');
  assert.equal(getGeminiStatus(), 'failed');
});

const aiHome = readFileSync(new URL('../src/views/AIHome.tsx', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');

await check('AI Home orb is a mic button with visible Listening and blocked-mic hint', () => {
  assert.ok(aiHome.includes("className={`ai-orb ${listening ? 'listening' : ''}`}"));
  assert.ok(aiHome.includes("aria-label={listening ? 'Stop listening' : 'Talk to Ava'}"));
  assert.ok(aiHome.includes('Listening… speak now, tap Ava again to stop.'));
  assert.ok(aiHome.includes('Microphone is blocked — allow mic access for this site'));
  assert.ok(!aiHome.includes('<div className={`ai-orb'), 'orb is no longer an aria-hidden div');
});

await check('pill shows checking until a real answer, connected only when ready', () => {
  assert.ok(aiHome.includes("'AI checking…'"));
  assert.ok(aiHome.includes("aiStatus === 'ready'\n              ? 'AI connected'"));
});

await check('active sidebar item highlight persists over hover', () => {
  assert.ok(css.includes('.side-nav .side-item.active,'));
  assert.ok(css.includes('.side-nav .side-item.active:hover'));
  assert.ok(dashboard.includes("aria-current={isActive ? 'page' : undefined}")); // studio keeps AI Agents selected
  assert.ok(dashboard.includes("tab === 'settings' && !studioAgent ? ' active'"));
});

globalThis.fetch = realFetch;
resetGeminiProxySession();
console.log(`\n${passed} passed`);
