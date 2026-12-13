// Live fails after deploy 2026-12-13:
// 1. AI Home offline after reload although Gemini secret exists —
//    one transient proxy failure killed AI for the session, client
//    timeout was shorter than the server provider window, unbounded
//    history could exceed the 64 KB proxy cap, and the pill read
//    proxy-configured (no browser key) as "not connected".
// 2. Seller landing unavailable for a live seller with no branding.
// Run: node tests/live-fails-2026-12-13.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { capProxyPayload, proxyCooldownMs } from '../src/lib/gemini.ts';
import { normalizeSellerBrand } from '../src/lib/sellerBrand.ts';
import { sellerLandingState } from '../src/lib/sellerLanding.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

check('proxy payload capped under 64KB even with huge history/knowledge', () => {
  const capped = capProxyPayload({
    question: 'q'.repeat(5000),
    knowledge: 'k'.repeat(100000),
    businessName: 'b'.repeat(500),
    model: 'gemini-3.5-flash-lite',
    temperature: 0.3,
    history: Array.from({ length: 50 }, () => ({ role: 'user', text: 'h'.repeat(5000) })),
    brainPrompt: 'p'.repeat(100000),
  });
  assert.ok(JSON.stringify(capped).length < 64 * 1024, JSON.stringify(capped).length);
  assert.equal(capped.history.length, 6);
});

check('proxy cooldown: transient short, rate-limit honours Retry-After, missing long', () => {
  assert.equal(proxyCooldownMs(0), 10_000);
  assert.equal(proxyCooldownMs(502), 10_000);
  assert.equal(proxyCooldownMs(429, 45), 45_000);
  assert.equal(proxyCooldownMs(429), 30_000);
  assert.equal(proxyCooldownMs(404), 300_000);
  assert.equal(proxyCooldownMs(503), 300_000);
});

check('no permanent session kill; retry after cooldown; 25s client timeout', () => {
  const src = read('src/lib/gemini.ts');
  assert.ok(!src.includes('proxyFailedThisSession) return null'), 'session flag no longer blocks');
  assert.ok(src.includes('Date.now() < proxyRetryAfterMs'));
  assert.ok(src.includes('25000'), 'client timeout exceeds server provider window');
  assert.ok(src.includes("isGeminiProxyConfigured()) {\n    return proxyFailedThisSession"), 'pill proxy-aware');
});

check('live seller without branding loads landing with fallback name', () => {
  const b = normalizeSellerBrand({ brand_name: null, seller_name: 'Demo Seller', logo_url: 'https://x.example/logo.png' });
  assert.equal(b.liveSeller, true);
  assert.equal(b.name, 'Demo Seller');
  assert.equal(b.logoUrl, 'https://x.example/logo.png');
  assert.equal(sellerLandingState(b, false), 'branded');
  const bare = normalizeSellerBrand({ brand_name: 'AW White Label Hub' });
  assert.equal(bare.liveSeller, true);
  assert.equal(sellerLandingState(bare, false), 'branded');
});

check('unknown seller still unavailable, no private fields in brand', () => {
  assert.equal(sellerLandingState(normalizeSellerBrand(null), false), 'unavailable');
  const b = normalizeSellerBrand({ brand_name: null, seller_name: 'Demo', email: 'a@b.c' });
  assert.ok(!('email' in b));
});

console.log(`\n${passed} passed`);
