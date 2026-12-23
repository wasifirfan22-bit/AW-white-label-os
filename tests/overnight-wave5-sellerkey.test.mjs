// Seller own LLM key server flow: seller-keys Edge Function (status/set/
// delete, AES-GCM at rest), gemini-proxy seller-key-first with silent
// platform fallback, and the typed browser client. Pure helpers are
// extracted from the actual Edge Function sources and evaluated — the
// encrypt side (seller-keys) must round-trip through the decrypt side
// (gemini-proxy), exactly as in production. All key material here is
// obviously fake / randomly generated in-test; no real key anywhere.
// Run: node tests/overnight-wave5-sellerkey.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const sellerKeysSrc = readFileSync(join(root, 'supabase/functions/seller-keys/index.ts'), 'utf8');
const proxySrc = readFileSync(join(root, 'supabase/functions/gemini-proxy/index.ts'), 'utf8');
const clientSrc = readFileSync(join(root, 'src/lib/sellerKeyClient.ts'), 'utf8');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
async function checkAsync(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }

function extract(src, startMarker, endMarker, returnExpr) {
  const start = src.indexOf(startMarker);
  const end = src.indexOf(endMarker);
  assert.ok(start !== -1 && end > start, `markers present: ${startMarker}`);
  return new Function(`${src.slice(start, end)}\nreturn ${returnExpr};`)();
}

const enc = extract(
  sellerKeysSrc,
  '// --- seller key crypto + validation (pure helpers; tests extract this) ---',
  '// --- end seller key crypto ---',
  '{ cleanSellerKey, bytesToBase64, base64ToBytes, importEncryptionKey, encryptSellerKey, decryptSellerKey, SELLER_KEY_MIN_CHARS, SELLER_KEY_MAX_CHARS }',
);
const dec = extract(
  proxySrc,
  '// --- seller key decryption (pure helpers; tests extract this section) ---',
  '// --- end seller key decryption ---',
  '{ cleanSellerKey, base64ToBytes, importEncryptionKey, decryptSellerKey }',
);
const abuse = extract(
  sellerKeysSrc,
  '// --- abuse protections (pure helpers; tests extract and run this section) ---',
  '// --- end abuse protections ---',
  '{ RATE_LIMIT_MAX_REQUESTS, MAX_BODY_BYTES, clientIp, checkRateLimit, payloadTooLarge }',
);

// Obviously fake seller keys (never real credentials).
const FAKE_AQ_KEY = 'AQ.FAKE-TEST-KEY-0000000000000000';
const FAKE_AIZA_KEY = 'AIzaFAKE-TEST-KEY-00000000000000000';
const SELLER_A = '11111111-1111-4111-8111-111111111111';
const SELLER_B = '22222222-2222-4222-8222-222222222222';

check('key shape: AQ. and AIza prefixes both accepted', () => {
  assert.equal(enc.cleanSellerKey(FAKE_AQ_KEY), FAKE_AQ_KEY);
  assert.equal(enc.cleanSellerKey(FAKE_AIZA_KEY), FAKE_AIZA_KEY);
  assert.equal(dec.cleanSellerKey(FAKE_AQ_KEY), FAKE_AQ_KEY);
  assert.equal(dec.cleanSellerKey(FAKE_AIZA_KEY), FAKE_AIZA_KEY);
  assert.equal(enc.cleanSellerKey(`  "${FAKE_AQ_KEY}"  `), FAKE_AQ_KEY, 'paste quotes/space stripped');
});

check('key shape: junk, whitespace, wrong prefix, bad lengths rejected', () => {
  assert.equal(enc.cleanSellerKey(''), null);
  assert.equal(enc.cleanSellerKey(null), null);
  assert.equal(enc.cleanSellerKey(42), null);
  assert.equal(enc.cleanSellerKey('sk-FAKE-TEST-KEY-000000000000000'), null, 'other provider prefix');
  assert.equal(enc.cleanSellerKey('AQ.short'), null, 'below min length');
  assert.equal(enc.cleanSellerKey(`AQ.${'x'.repeat(600)}`), null, 'above max length');
  assert.equal(enc.cleanSellerKey('AQ.FAKE TEST KEY 000000000000'), null, 'inner whitespace');
  assert.equal(enc.SELLER_KEY_MIN_CHARS, 20);
  assert.equal(enc.SELLER_KEY_MAX_CHARS, 512);
});

check('base64 helpers round-trip and reject garbage', () => {
  const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
  assert.deepEqual([...enc.base64ToBytes(enc.bytesToBase64(bytes))], [...bytes]);
  assert.equal(enc.base64ToBytes('!!!not-base64!!!'), null);
  assert.equal(enc.base64ToBytes(''), null);
  assert.equal(dec.base64ToBytes(null), null);
});

// Fresh random 32-byte encryption secret, generated in-test only.
const fakeSecretB64 = enc.bytesToBase64(crypto.getRandomValues(new Uint8Array(32)));

await checkAsync('encryption secret: only base64 of exactly 32 bytes imports', async () => {
  assert.ok(await enc.importEncryptionKey(fakeSecretB64), 'valid secret imports');
  assert.equal(await enc.importEncryptionKey(''), null, 'missing secret -> null (503 path)');
  assert.equal(await enc.importEncryptionKey(undefined), null);
  assert.equal(await enc.importEncryptionKey(enc.bytesToBase64(new Uint8Array(16))), null, '16 bytes rejected');
  assert.equal(await enc.importEncryptionKey('a-plain-passphrase-not-base64-32'), null);
  assert.equal(await dec.importEncryptionKey(''), null, 'proxy side agrees');
});

await checkAsync('encrypt (seller-keys) decrypts in gemini-proxy helpers', async () => {
  const encKey = await enc.importEncryptionKey(fakeSecretB64);
  const decKey = await dec.importEncryptionKey(fakeSecretB64);
  const { ciphertext, iv } = await enc.encryptSellerKey(encKey, SELLER_A, FAKE_AQ_KEY);
  assert.ok(ciphertext && iv, 'ciphertext + IV produced');
  assert.ok(!ciphertext.includes(FAKE_AQ_KEY), 'ciphertext is not the key');
  assert.equal(enc.base64ToBytes(iv).length, 12, '12-byte GCM IV');
  assert.equal(await dec.decryptSellerKey(decKey, SELLER_A, ciphertext, iv), FAKE_AQ_KEY);
  // Fresh IV per write: same key encrypts differently every time.
  const again = await enc.encryptSellerKey(encKey, SELLER_A, FAKE_AQ_KEY);
  assert.notEqual(again.iv, iv);
  assert.notEqual(again.ciphertext, ciphertext);
});

await checkAsync('decrypt fails closed: wrong seller, wrong secret, tampering', async () => {
  const encKey = await enc.importEncryptionKey(fakeSecretB64);
  const { ciphertext, iv } = await enc.encryptSellerKey(encKey, SELLER_A, FAKE_AIZA_KEY);
  assert.equal(await dec.decryptSellerKey(encKey, SELLER_B, ciphertext, iv), null, 'AAD binds seller id');
  const otherSecret = await dec.importEncryptionKey(
    enc.bytesToBase64(crypto.getRandomValues(new Uint8Array(32))),
  );
  assert.equal(await dec.decryptSellerKey(otherSecret, SELLER_A, ciphertext, iv), null, 'wrong secret');
  const tampered = enc.bytesToBase64((() => {
    const b = enc.base64ToBytes(ciphertext);
    b[0] ^= 0xff;
    return b;
  })());
  assert.equal(await dec.decryptSellerKey(encKey, SELLER_A, tampered, iv), null, 'tampered ciphertext');
  assert.equal(await dec.decryptSellerKey(encKey, SELLER_A, 'garbage!!', iv), null);
  assert.equal(await dec.decryptSellerKey(encKey, SELLER_A, ciphertext, 'AAAA'), null, 'bad IV length');
  assert.equal(await dec.decryptSellerKey(encKey, SELLER_A, null, null), null);
});

check('seller-keys abuse limits: 20/min, 8 KB body cap', () => {
  assert.equal(abuse.RATE_LIMIT_MAX_REQUESTS, 20);
  assert.equal(abuse.MAX_BODY_BYTES, 8 * 1024);
  assert.equal(abuse.payloadTooLarge(String(8 * 1024 + 1), null), true);
  assert.equal(abuse.payloadTooLarge(null, 8 * 1024), false);
  const store = new Map();
  for (let i = 0; i < 20; i += 1) assert.equal(abuse.checkRateLimit(store, '1.2.3.4', 1000 + i).allowed, true);
  assert.equal(abuse.checkRateLimit(store, '1.2.3.4', 2000).allowed, false);
});

check('seller-keys: JWT identity only, body seller_id ignored', () => {
  assert.ok(sellerKeysSrc.includes('/auth/v1/user'), 'JWT resolved via Supabase auth');
  assert.ok(sellerKeysSrc.includes("user.role === 'anon'"), 'anon key rejected');
  assert.ok(sellerKeysSrc.includes('sellers?select=id,status,expires_at&user_id=eq.'), 'seller resolved from JWT uid');
  assert.ok(sellerKeysSrc.includes("action === 'set' && seller.status !== 'active'"), 'set requires active seller; status/delete stay available for own key');
  assert.ok(!sellerKeysSrc.includes('body.seller_id') && !sellerKeysSrc.includes('body.sellerId')
    && !sellerKeysSrc.includes('body.user_id') && !sellerKeysSrc.includes('body.userId'),
  'identity never read from body');
  assert.ok(sellerKeysSrc.includes('seller_id: sellerId'), 'upsert uses resolved seller id');
  assert.ok(sellerKeysSrc.includes('on_conflict=seller_id'), 'upsert on seller PK');
  assert.ok(sellerKeysSrc.includes('llm_key_ciphertext: encrypted.ciphertext'), 'only ciphertext stored');
  assert.ok(sellerKeysSrc.includes('llm_key_iv: encrypted.iv'), 'only IV stored alongside');
});

check('seller-keys: honest 503, no key echo, status leaks nothing', () => {
  assert.ok(sellerKeysSrc.includes("Deno.env.get('SELLER_SECRETS_ENCRYPTION_KEY')"));
  assert.ok(sellerKeysSrc.includes("code: 'not_configured'") && /\b503,/.test(sellerKeysSrc), '503 when env missing');
  assert.ok(sellerKeysSrc.includes('Nothing was stored.'), 'set stores nothing when unconfigured');
  assert.ok(sellerKeysSrc.includes("code: 'invalid_key_shape'"), 'shape failure code');
  assert.ok(sellerKeysSrc.includes('select=updated_at') && sellerKeysSrc.includes('llm_key_ciphertext=not.is.null'),
    'status selects no key material');
  assert.ok(!/json\(\{[^}]*key:/.test(sellerKeysSrc), 'no response carries a key field');
  assert.ok(!sellerKeysSrc.includes('cleanedKey }') && !sellerKeysSrc.includes('${cleanedKey}'),
    'key never echoed/interpolated');
  for (const line of sellerKeysSrc.split('\n')) {
    if (/console\.(log|warn|error|info)/.test(line)) {
      assert.ok(!/cleanedKey|body\.key|authorization/i.test(line), `log line carries no secret: ${line.trim()}`);
    }
  }
  assert.ok(sellerKeysSrc.includes("code: 'rate_limited'") && sellerKeysSrc.includes("'Retry-After'"));
  assert.ok(sellerKeysSrc.includes("code: 'payload_too_large'") && sellerKeysSrc.includes(', 413)'));
  assert.ok(sellerKeysSrc.includes("code: 'unauthorized'") && sellerKeysSrc.includes("code: 'no_seller'"));
  assert.ok(sellerKeysSrc.includes('llm_key_ciphertext: null'), 'delete clears LLM columns');
});

check('gemini-proxy: seller key path, honest failure (no silent platform retry)', () => {
  assert.ok(proxySrc.includes("Deno.env.get('SELLER_SECRETS_ENCRYPTION_KEY')"), 'encryption secret read');
  assert.ok(proxySrc.includes('resolveSellerGeminiKey(authorization)'), 'seller lookup wired');
  assert.ok(proxySrc.includes('bearer === anonKey'), 'anon widget/demo skips seller lookup');
  assert.ok(proxySrc.includes('seller_secrets?select=llm_key_ciphertext,llm_key_iv'), 'ciphertext fetched server-side');
  assert.ok(proxySrc.includes('callProvider(sellerKey ?? platformKey, candidate,'), 'seller key first');
  assert.ok(!proxySrc.includes('retrying with platform key'), 'no silent platform retry');
  assert.ok(proxySrc.includes("code: 'seller_key_failed'"), 'honest seller-key error');
  assert.ok(proxySrc.includes('if (!sellerKey && !platformKey)'), '503 only when no key at all');
  assert.ok(proxySrc.includes("'x-goog-api-key': apiKey"), 'key still server-side only');
  assert.ok(!proxySrc.includes('${sellerKey}') && !proxySrc.includes('sellerKey }'),
    'seller key never echoed');
  for (const line of proxySrc.split('\n')) {
    if (/console\.(log|warn|error|info)/.test(line)) {
      assert.ok(!/sellerKey|platformKey|apiKey|authorization/i.test(line),
        `log line carries no secret: ${line.trim()}`);
    }
  }
});

check('gemini-proxy: existing contract intact (limits, origin, models)', () => {
  assert.ok(proxySrc.includes('const RATE_LIMIT_MAX_REQUESTS = 30'));
  assert.ok(proxySrc.includes('const MAX_BODY_BYTES = 32 * 1024')); // gapwave lowered cap
  assert.ok(proxySrc.includes("Deno.env.get('ALLOWED_ORIGINS')"));
  assert.ok(proxySrc.includes("const ALLOWED_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-flash-lite-latest']"));
  assert.ok(proxySrc.includes("code: 'rate_limited'") && proxySrc.includes("code: 'origin_not_allowed'"));
  assert.ok(proxySrc.includes("code: 'payload_too_large'") && proxySrc.includes("code: 'not_configured'"));
  assert.ok(proxySrc.includes("source: 'server'"), 'response shape unchanged');
});

check('client: typed helpers, session JWT, no persistence, honest errors', () => {
  for (const name of ['getSellerKeyStatus', 'setSellerKey', 'deleteSellerKey', 'cleanSellerKeyInput', 'sellerKeyErrorMessage']) {
    assert.ok(clientSrc.includes(`export async function ${name}`) || clientSrc.includes(`export function ${name}`),
      `exports ${name}`);
  }
  assert.ok(clientSrc.includes('/functions/v1/seller-keys'), 'calls seller-keys function');
  assert.ok(clientSrc.includes('supabase.auth.getSession()'), 'session JWT used');
  assert.ok(clientSrc.includes('Authorization: `Bearer ${accessToken}`'), 'JWT in Authorization header');
  assert.ok(!/localStorage|sessionStorage|indexedDB/.test(clientSrc.replace(/\/\/[^\n]*/g, '')),
    'key never persisted client-side');
  assert.ok(!clientSrc.includes('console.'), 'client never logs (key included)');
  assert.ok(clientSrc.includes("action: 'set', key: cleaned"), 'key only in set request body');
  assert.ok(!clientSrc.includes('seller_id') && !clientSrc.includes('sellerId:'),
    'no seller id sent from browser');
  assert.ok(clientSrc.includes('Setup pending'), 'not_configured maps to Setup pending');
  assert.ok(clientSrc.includes("'AQ.'") && clientSrc.includes("'AIza'"), 'both prefixes accepted client-side');
});

check('no reference-founder name, no dollar pricing touched', () => {
  for (const src of [sellerKeysSrc, proxySrc, clientSrc]) {
    assert.ok(!/afaq/i.test(src));
  }
});

console.log(`\n${passed} checks passed`);
