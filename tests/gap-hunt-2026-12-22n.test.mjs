// Gap-hunt 2026-12-22n (angle B): gemini-proxy + brain client resilience.
// Confirmed gaps: rate-limit store grew past its memory cap under a
// distinct-IP flood; bound-agent DB fetches had no timeout and ran
// sequentially (seller resolution too); provider model fallback could
// run 3 x 20s = 60s against a 25s client timeout; safety-blocked
// replies read as "empty" (retried on every model, then again by the
// client), MAX_TOKENS replies were shown cut off, thought parts would
// join the visitor text; a seller key was blamed ("check your key")
// for provider timeouts/5xx; char-capped Urdu payloads were ~40 KB of
// JSON and hit the server's 32 KB cap (413); the client retry got a
// fresh 25s timeout (~51s per question) and retried non-retryable
// provider 400/401/403; a seller-key quota 429 surfaced as "AI busy".
// Run: node --test tests/gap-hunt-2026-12-22n.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const proxy = read('supabase/functions/gemini-proxy/index.ts');
const client = read('src/lib/gemini.ts');

function extractSection(startMarker, endMarker, returns) {
  const start = proxy.indexOf(startMarker);
  const end = proxy.indexOf(endMarker);
  assert.ok(start !== -1 && end > start, `section ${startMarker} present`);
  return new Function(`${proxy.slice(start, end)}\nreturn { ${returns} };`)();
}

const { checkRateLimit, MAX_TRACKED_IPS } = extractSection(
  '// --- abuse protections (pure helpers; tests extract and run this section) ---',
  '// --- end abuse protections ---',
  'checkRateLimit, MAX_TRACKED_IPS',
);
const { parseProviderAnswer, sellerKeyFailureKind } = extractSection(
  '// --- provider response (pure helpers; tests extract and run this section) ---',
  '// --- end provider response ---',
  'parseProviderAnswer, sellerKeyFailureKind',
);

// ---------- rate-limit memory bound ----------
test('distinct-IP flood cannot grow the rate store past its cap', () => {
  const store = new Map();
  const t0 = 1_000_000;
  for (let i = 0; i < MAX_TRACKED_IPS + 500; i += 1) {
    checkRateLimit(store, `10.${Math.floor(i / 65536)}.${Math.floor(i / 256) % 256}.${i % 256}`, t0);
  }
  assert.ok(store.size <= MAX_TRACKED_IPS, `store size ${store.size} <= cap ${MAX_TRACKED_IPS}`);
  // A brand-new IP while full of active buckets fails closed...
  const fresh = checkRateLimit(store, '203.0.113.99', t0);
  assert.equal(fresh.allowed, false);
  assert.ok(fresh.retryAfterSeconds >= 1 && fresh.retryAfterSeconds <= 60);
  // ...an already-tracked IP still works...
  assert.equal(checkRateLimit(store, '10.0.0.1', t0).allowed, true);
  // ...and after the window, new IPs are tracked again.
  assert.equal(checkRateLimit(store, '203.0.113.99', t0 + 60_001).allowed, true);
});

// ---------- provider response parsing ----------
test('blocked replies classify as blocked, never empty', () => {
  assert.deepEqual(parseProviderAnswer({ promptFeedback: { blockReason: 'SAFETY' } }),
    { kind: 'blocked', text: '' });
  assert.deepEqual(parseProviderAnswer({ candidates: [{ finishReason: 'SAFETY', content: { parts: [] } }] }),
    { kind: 'blocked', text: '' });
  assert.deepEqual(parseProviderAnswer({ candidates: [{ finishReason: 'PROHIBITED_CONTENT' }] }),
    { kind: 'blocked', text: '' });
});

test('truncated replies are not shown cut off; empty stays empty', () => {
  assert.deepEqual(
    parseProviderAnswer({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: 'The price is Rs 5' }] } }] }),
    { kind: 'truncated', text: '' },
  );
  assert.deepEqual(parseProviderAnswer({ candidates: [] }), { kind: 'empty', text: '' });
  assert.deepEqual(parseProviderAnswer({}), { kind: 'empty', text: '' });
  assert.deepEqual(parseProviderAnswer(null), { kind: 'empty', text: '' });
});

test('thought parts never join the visitor-visible text', () => {
  const parsed = parseProviderAnswer({
    candidates: [{
      finishReason: 'STOP',
      content: { parts: [{ text: 'internal reasoning', thought: true }, { text: 'Hello! ' }, { text: 'We open at 9.' }] },
    }],
  });
  assert.deepEqual(parsed, { kind: 'text', text: 'Hello! We open at 9.' });
});

// ---------- seller-key fault honesty ----------
test('only a judged key reads as seller_key_failed', () => {
  assert.equal(sellerKeyFailureKind(401, ''), 'key');
  assert.equal(sellerKeyFailureKind(403, ''), 'key');
  assert.equal(sellerKeyFailureKind(429, 'quota'), 'key');
  assert.equal(sellerKeyFailureKind(400, 'INVALID_ARGUMENT: API key not valid'), 'key');
  assert.equal(sellerKeyFailureKind(400, 'INVALID_ARGUMENT: contents malformed'), 'provider');
  assert.equal(sellerKeyFailureKind(404, 'model not found'), 'provider');
  assert.equal(sellerKeyFailureKind(500, ''), 'provider');
  assert.equal(sellerKeyFailureKind(503, ''), 'provider');
  // The proxy only blames the key through this classifier, and a
  // provider-side failure still never falls to the platform key:
  // every attempt runs on sellerKey ?? platformKey.
  assert.ok(proxy.includes("sellerKeyFailureKind(result.status, result.providerMessage) === 'key'"));
  assert.ok(proxy.includes('callProvider(sellerKey ?? platformKey, candidate'));
});

// ---------- proxy timeouts / budgets (static, wiring) ----------
test('provider attempts share one 20s budget; blocked is not retried', () => {
  assert.ok(proxy.includes('const providerDeadline = Date.now() + 20000;'));
  assert.ok(proxy.includes('Math.min(12000, Math.max(1000, remaining))'));
  assert.ok(!proxy.includes('setTimeout(() => controller.abort(), 20000)'),
    'no per-model 20s timeout remains');
  assert.ok(proxy.includes("result.emptyKind !== 'blocked'"));
  assert.ok(proxy.includes("code: 'answer_blocked'"));
  assert.ok(proxy.includes("code: 'answer_truncated'"));
});

test('bound-agent and seller lookups are time-boxed and parallel', () => {
  const bound = proxy.slice(proxy.indexOf('async function boundAgentSystem'));
  assert.ok(bound.includes('signal: controller.signal'), 'bound fetch carries an abort signal');
  assert.ok(bound.includes('const [sellers, clients, qa, sources] = await Promise.all(['));
  assert.ok(proxy.includes('const [adminRes, sellerRes] = await Promise.all(['));
  assert.ok(proxy.includes("slice(0, 120000)"), 'guard facts scan is bounded');
});

// ---------- client payload byte cap (real logic) ----------
test('Urdu payload fits the server 32 KB body cap in bytes', async () => {
  const { capProxyPayload } = await import('../src/lib/gemini.ts');
  const urdu = 'قیمت پانچ سو روپے ہے۔ '.repeat(400);
  const capped = capProxyPayload({
    question: 'قیمت کیا ہے؟'.repeat(50),
    knowledge: urdu,
    businessName: 'دکان',
    model: 'gemini-3.5-flash-lite',
    temperature: 0.3,
    history: Array.from({ length: 6 }, () => ({ role: 'user', text: urdu.slice(0, 1000) })),
    brainPrompt: `RULES\nBUSINESS FACTS:\n${urdu}`,
  });
  const bytes = new TextEncoder().encode(JSON.stringify(capped)).length;
  assert.ok(bytes <= 32 * 1024, `payload ${bytes} bytes <= 32768`);
  assert.ok(capped.question.length > 0, 'question survives trimming');
  assert.ok(capped.brainPrompt.includes('BUSINESS FACTS:'), 'facts block survives trimming');
});

test('small English payload is unchanged by the byte trim', async () => {
  const { capProxyPayload } = await import('../src/lib/gemini.ts');
  const capped = capProxyPayload({
    question: 'What are your hours?',
    knowledge: 'Open 9-5. Haircut $25.',
    businessName: 'Salon',
    model: 'gemini-3.5-flash-lite',
    temperature: 0.3,
    history: [{ role: 'user', text: 'hi' }],
    brainPrompt: 'RULES\nBUSINESS FACTS:\nOpen 9-5.',
  });
  assert.equal(capped.knowledge, 'Open 9-5. Haircut $25.');
  assert.equal(capped.history.length, 1);
  assert.equal(capped.question, 'What are your hours?');
});

// ---------- client retry / failure mapping (static, wiring) ----------
test('client retry shares the deadline and skips non-retryable failures', () => {
  assert.ok(client.includes('elapsedMs < 10000'), 'slow failures are not retried');
  assert.ok(client.includes('const remainingMs = timeoutMs - (Date.now() - startedAt);'));
  assert.ok(client.includes('tryGeminiProxy(payload, remainingMs,'));
  assert.ok(client.includes('providerStatus === 0 || providerStatus >= 500'),
    'provider 400/401/403/404 are not retried');
  assert.ok(!client.includes("code === 'empty_answer'"), 'empty answers are not client-retried');
});

test('seller-key quota 429 does not surface as AI busy', () => {
  assert.ok(client.includes('const busy429 = providerStatus === 429 && !isTerminalProxyFailureCode(code);'));
  assert.ok(client.includes('status: busy429 ? 429 : res.status,'));
});
