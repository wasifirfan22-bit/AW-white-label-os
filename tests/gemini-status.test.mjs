// Gemini status exports: verifies initGeminiStatus, getGeminiStatus, and
// geminiConnectionStatus reflect server-side readiness without browser keys.
// Run: node tests/gemini-status.test.mjs
import assert from 'node:assert/strict';
import {
  askGeminiDetailed, askSellerAssistant, geminiConnectionStatus,
  getGeminiStatus, initGeminiStatus, resetGeminiProxySession,
} from '../src/lib/gemini.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }

const realFetch = globalThis.fetch;

check('initGeminiStatus export exists', () => {
  assert.equal(typeof initGeminiStatus, 'function');
  assert.equal(typeof getGeminiStatus, 'function');
  assert.equal(typeof geminiConnectionStatus, 'function');
});

check('brain-backed answer functions still exported', () => {
  assert.equal(typeof askGeminiDetailed, 'function');
  assert.equal(typeof askSellerAssistant, 'function');
});

resetGeminiProxySession();
globalThis.fetch = async (url) => {
  if (String(url).includes('/api/gemini/status')) {
    return { ok: true, status: 200, json: async () => ({ configured: false }) };
  }
  throw new Error(`unexpected fetch ${url}`);
};

const statusMissing = await initGeminiStatus(true);
check('init returns missing-key when server reports unconfigured', () => {
  assert.equal(statusMissing, 'missing-key');
  assert.equal(getGeminiStatus(), 'missing-key');
  assert.equal(geminiConnectionStatus(), 'missing-key');
});

resetGeminiProxySession();
globalThis.fetch = async (url) => {
  if (String(url).includes('/api/gemini/status')) {
    return { ok: true, status: 200, json: async () => ({ configured: true }) };
  }
  throw new Error(`unexpected fetch ${url}`);
};

const statusReady = await initGeminiStatus(true);
check('init returns ready when server reports configured', () => {
  assert.equal(statusReady, 'ready');
  assert.equal(getGeminiStatus(), 'ready');
  assert.equal(geminiConnectionStatus(), 'ready');
});

globalThis.fetch = realFetch;
resetGeminiProxySession();
console.log(`\n${passed} passed`);
