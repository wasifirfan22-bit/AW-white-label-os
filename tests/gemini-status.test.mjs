// Gemini status exports (2026-12-12): AI Studio's server-backed variant
// imports initGeminiStatus from src/lib/gemini.ts — a missing export made
// the preview go blank after Pull. These exports must always exist next
// to the brain support, and the status must stay honest (key presence
// only, never the key itself).
// Run: node tests/gemini-status.test.mjs
import assert from 'node:assert/strict';
import {
  askGeminiDetailed, askSellerAssistant, geminiConnectionStatus,
  getGeminiStatus, initGeminiStatus,
} from '../src/lib/gemini.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }

check('initGeminiStatus export exists', () => {
  assert.equal(typeof initGeminiStatus, 'function');
  assert.equal(typeof getGeminiStatus, 'function');
  assert.equal(typeof geminiConnectionStatus, 'function');
});

check('brain-backed answer functions still exported', () => {
  assert.equal(typeof askGeminiDetailed, 'function');
  assert.equal(typeof askSellerAssistant, 'function');
});

const status = await initGeminiStatus();
check('init returns an honest status value', () => {
  assert.ok(['ready', 'missing-key', 'invalid-key'].includes(status));
  assert.equal(getGeminiStatus(), status);
  assert.equal(geminiConnectionStatus(), status);
});

check('no key configured in test env reads as missing-key, not ready', () => {
  if (!process.env.VITE_GEMINI_API_KEY) assert.equal(status, 'missing-key');
});

console.log(`\n${passed} passed`);
