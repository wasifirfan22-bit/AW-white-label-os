// gemini-proxy abuse protections: per-IP rate limit, 32 KB body cap,
// optional ALLOWED_ORIGINS allowlist. The pure helpers are extracted from
// the actual Edge Function source and evaluated — no duplicated logic.
// Run: node tests/overnight-wave3-proxy.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(join(root, 'supabase/functions/gemini-proxy/index.ts'), 'utf8');
const readme = readFileSync(join(root, 'supabase/functions/README.md'), 'utf8');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }

// Extract and evaluate the marked pure-helper section of the real source.
const startMarker = '// --- abuse protections (pure helpers; tests extract and run this section) ---';
const endMarker = '// --- end abuse protections ---';
const start = src.indexOf(startMarker);
const end = src.indexOf(endMarker);
assert.ok(start !== -1 && end > start, 'pure-helper markers present');
const section = src.slice(start, end);
const helpers = new Function(
  `${section}\nreturn { RATE_LIMIT_MAX_REQUESTS, RATE_LIMIT_WINDOW_MS, MAX_BODY_BYTES, MAX_TRACKED_IPS, clientIp, checkRateLimit, parseAllowedOrigins, isOriginAllowed, payloadTooLarge };`,
)();
const {
  RATE_LIMIT_MAX_REQUESTS, RATE_LIMIT_WINDOW_MS, MAX_BODY_BYTES,
  clientIp, checkRateLimit, parseAllowedOrigins, isOriginAllowed, payloadTooLarge,
} = helpers;

const headers = (obj) => ({ get: (name) => obj[name.toLowerCase()] ?? null });

check('constants: 30 req / 60s window / 32 KB body cap', () => {
  assert.equal(RATE_LIMIT_MAX_REQUESTS, 30);
  assert.equal(RATE_LIMIT_WINDOW_MS, 60_000);
  assert.equal(MAX_BODY_BYTES, 32 * 1024); // gapwave lowered cap
});

check('rate limit: 30 allowed, 31st blocked with sane Retry-After', () => {
  const store = new Map();
  const t0 = 1_000_000;
  for (let i = 0; i < 30; i += 1) {
    assert.equal(checkRateLimit(store, '1.2.3.4', t0 + i * 100).allowed, true, `request ${i + 1}`);
  }
  const blocked = checkRateLimit(store, '1.2.3.4', t0 + 3000);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSeconds >= 1 && blocked.retryAfterSeconds <= 60);
});

check('rate limit: sliding window recovers, rejected hits are not recorded', () => {
  const store = new Map();
  const t0 = 5_000_000;
  for (let i = 0; i < 30; i += 1) checkRateLimit(store, '9.9.9.9', t0);
  assert.equal(checkRateLimit(store, '9.9.9.9', t0 + 30_000).allowed, false);
  // Just after the window, the original 30 have aged out; the rejected hit
  // at t0+30s must not count, so a fresh burst of 30 fits.
  for (let i = 0; i < 30; i += 1) {
    assert.equal(checkRateLimit(store, '9.9.9.9', t0 + 60_001).allowed, true, `burst ${i + 1}`);
  }
  assert.equal(checkRateLimit(store, '9.9.9.9', t0 + 60_001).allowed, false);
});

check('rate limit: IPs are independent buckets', () => {
  const store = new Map();
  const t0 = 9_000_000;
  for (let i = 0; i < 30; i += 1) checkRateLimit(store, '1.1.1.1', t0);
  assert.equal(checkRateLimit(store, '1.1.1.1', t0).allowed, false);
  assert.equal(checkRateLimit(store, '2.2.2.2', t0).allowed, true);
});

check('clientIp: cf-connecting-ip wins, else first x-forwarded-for entry', () => {
  assert.equal(clientIp(headers({ 'cf-connecting-ip': '203.0.113.7', 'x-forwarded-for': '198.51.100.1, 10.0.0.1' })), '203.0.113.7');
  assert.equal(clientIp(headers({ 'x-forwarded-for': '198.51.100.1, 10.0.0.1' })), '198.51.100.1');
  assert.equal(clientIp(headers({ 'x-forwarded-for': ' 198.51.100.2:54321 ' })), '198.51.100.2');
  assert.equal(clientIp(headers({ 'cf-connecting-ip': '2001:DB8::1' })), '2001:db8::1');
});

check('clientIp: missing or garbage values fall into the unknown bucket', () => {
  assert.equal(clientIp(headers({})), 'unknown');
  assert.equal(clientIp(headers({ 'x-forwarded-for': 'not-an-ip; DROP' })), 'unknown');
  assert.equal(clientIp(headers({ 'x-forwarded-for': 'a'.repeat(100) })), 'unknown');
});

check('origin allowlist: unset allows all (widget embeds keep working)', () => {
  assert.deepEqual(parseAllowedOrigins(''), []);
  assert.deepEqual(parseAllowedOrigins(undefined), []);
  assert.equal(isOriginAllowed('https://any-client-site.example', []), true);
  assert.equal(isOriginAllowed(null, []), true);
});

check('origin allowlist: set list allows listed, rejects others and missing', () => {
  const list = parseAllowedOrigins('https://app.example.com, https://Example.com/');
  assert.deepEqual(list, ['https://app.example.com', 'https://example.com']);
  assert.equal(isOriginAllowed('https://app.example.com', list), true);
  assert.equal(isOriginAllowed('https://APP.example.com/', list), true);
  assert.equal(isOriginAllowed('https://evil.example', list), false);
  assert.equal(isOriginAllowed(null, list), false);
  assert.equal(isOriginAllowed('', list), false);
  assert.equal(isOriginAllowed('https://anything.example', parseAllowedOrigins('*')), true);
});

check('payload cap: boundary at exactly 32 KB, declared and actual', () => {
  assert.equal(payloadTooLarge(String(32 * 1024), null), false);
  assert.equal(payloadTooLarge(String(32 * 1024 + 1), null), true);
  assert.equal(payloadTooLarge(null, 32 * 1024), false);
  assert.equal(payloadTooLarge(null, 32 * 1024 + 1), true);
  assert.equal(payloadTooLarge(null, null), false);
  assert.equal(payloadTooLarge('garbage', 10), false);
  assert.equal(payloadTooLarge('10', 32 * 1024 + 1), true, 'lying Content-Length still caught by actual size');
});

check('handler wiring: 429/403/413 codes, Retry-After, env, text-then-parse', () => {
  assert.ok(src.includes("code: 'rate_limited'") && src.includes("'Retry-After'"), '429 + Retry-After');
  assert.ok(src.includes("code: 'origin_not_allowed'") && src.includes(', 403)'), '403 origin');
  assert.ok(src.includes("code: 'payload_too_large'") && src.includes(', 413)'), '413 payload');
  assert.ok(src.includes("Deno.env.get('ALLOWED_ORIGINS')"), 'optional env read');
  assert.ok(src.includes("req.headers.get('Content-Length')"), 'declared-length check');
  assert.ok(src.includes('await req.text()') && src.includes('JSON.parse(rawText)'), 'actual-byte check before parse');
  assert.ok(src.includes('checkRateLimit(rateLimitStore, clientIp(req.headers), Date.now())'), 'rate limit enforced per request');
  assert.ok(/per-isolate/i.test(src) && /not.*distributed|NOT a\s*\n?\/\/\s*distributed/i.test(src), 'per-isolate best-effort documented');
});

check('existing contract preserved: models, caps, auth, provider call', () => {
  assert.ok(src.includes("const ALLOWED_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest']"));
  assert.ok(src.includes('const MAX_QUESTION_CHARS = 2000'));
  assert.ok(src.includes('const MAX_KNOWLEDGE_CHARS = 8000')); // gapwave lowered cap
  assert.ok(src.includes('const MAX_HISTORY_TURNS = 6')); // gapwave lowered cap
  assert.ok(src.includes("code: 'unauthorized'") && src.includes("code: 'not_configured'"));
  assert.ok(src.includes("code: 'bad_request'") && src.includes("code: 'question_too_long'"));
  assert.ok(src.includes("'x-goog-api-key': apiKey"), 'key still server-side only');
  assert.ok(!src.includes('console.log(apiKey') && !src.includes('${apiKey}'), 'key never logged/echoed');
});

check('README documents protections + ALLOWED_ORIGINS in gemini-proxy section', () => {
  const sectionStart = readme.indexOf('### gemini-proxy');
  const sectionEnd = readme.indexOf('### telephony-webhook');
  const sectionText = readme.slice(sectionStart, sectionEnd);
  assert.ok(sectionText.includes('30 requests/minute') && sectionText.includes('rate_limited'));
  assert.ok(sectionText.includes('32 KB') && sectionText.includes('payload_too_large'));
  assert.ok(sectionText.includes('ALLOWED_ORIGINS') && sectionText.includes('origin_not_allowed'));
  assert.ok(/per-isolate/i.test(sectionText), 'best-effort limit stated honestly');
  assert.ok(readme.includes('| `ALLOWED_ORIGINS` | gemini-proxy |'), 'secrets table row');
});

check('no reference-founder name in touched files', () => {
  assert.ok(!/afaq/i.test(src) && !/afaq/i.test(readme));
});

console.log(`\n${passed} checks passed`);
