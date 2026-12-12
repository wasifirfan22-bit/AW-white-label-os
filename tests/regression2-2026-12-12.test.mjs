// Regression 2 (2026-12-12): server-side failure status honesty,
// AI Home orb mic button, checking/connected pill, Settings sidebar highlight.
// Run: node tests/regression2-2026-12-12.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  askSellerAssistant, geminiConnectionStatus, getGeminiStatus,
  initGeminiStatus, resetGeminiProxySession,
} from '../src/lib/gemini.ts';

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }

const realFetch = globalThis.fetch;
let failServerCall = false;
globalThis.fetch = async (url) => {
  if (String(url).includes('/api/gemini/status')) {
    return { ok: true, status: 200, json: async () => ({ configured: true }) };
  }
  if (String(url).includes('/api/gemini/assistant')) {
    if (failServerCall) return { ok: false, status: 502, json: async () => ({ error: 'upstream error' }) };
    return { ok: true, status: 200, json: async () => ({ text: 'Server answer', model: 'gemini-4-hydrogen' }) };
  }
  throw new Error(`unexpected fetch ${url}`);
};

resetGeminiProxySession();
const ctx = { sellerName: 'Seller', brandName: 'AW Tech Solutions', agentCount: 1, clientCount: 0, leadCount: 0 };

await check('before init, status is unverified, not ready', () => {
  assert.equal(geminiConnectionStatus(), 'unverified');
});

await check('server assistant succeeds -> ready', async () => {
  await initGeminiStatus();
  const answer = await askSellerAssistant('How do I price this?', ctx);
  assert.equal(answer.text, 'Server answer');
  assert.equal(geminiConnectionStatus(), 'ready');
  assert.equal(getGeminiStatus(), 'ready');
});

await check('server call fails: null answer and failed status, never ready', async () => {
  failServerCall = true;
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

await check('pill shows checking until ready, connected only when ready', () => {
  assert.ok(aiHome.includes("'AI checking…'"));
  assert.ok(aiHome.includes("aiStatus === 'ready'\n              ? 'AI connected'"));
});

await check('active sidebar item highlight persists over hover', () => {
  assert.ok(css.includes('.side-nav .side-item.active,'));
  assert.ok(css.includes('.side-nav .side-item.active:hover'));
  assert.ok(dashboard.includes("aria-current={tab === item.tab && !studioAgent ? 'page' : undefined}"));
  assert.ok(dashboard.includes("tab === 'settings' && !studioAgent ? ' active'"));
});

globalThis.fetch = realFetch;
resetGeminiProxySession();
console.log(`\n${passed} passed`);
