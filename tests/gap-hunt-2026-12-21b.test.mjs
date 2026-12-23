// Gap-hunt wave 2026-12-21 (second run): seller dead-ends.
// Run: node tests/gap-hunt-2026-12-21b.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { expiryStatus, expiryLabel } from '../src/lib/expiry.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const checkout = read('src/views/Checkout.tsx');
const portal = read('src/views/ClientPortal.tsx');
const app = read('src/App.tsx');
const dash = read('src/views/Dashboard.tsx');
const demo = read('src/views/DemoDashboard.tsx');

check('checkout distinguishes loading from failed payment-details load', () => {
  assert.match(checkout, /detailsStatus/);
  assert.match(checkout, /setDetailsStatus\('failed'\)/);
  assert.match(checkout, /Payment options could not be loaded\./);
  // The old forever-checking condition is gone.
  assert.doesNotMatch(checkout, /isRealMode && !checkoutDetails \? 'Checking payment options/);
});

check('checkout failed load offers retry and WhatsApp on both steps', () => {
  assert.equal((checkout.match(/Try again/g) || []).length >= 2, true);
  assert.match(checkout, /setDetailsRetry\(\(n\) => n \+ 1\)/);
  assert.match(checkout, /Do not send money/);
});

check('client portal shows no dead toggle button to a real client', () => {
  assert.match(portal, /canToggleAgent/);
  assert.match(portal, /\{canToggleAgent && !preview && \(/); // 2026-12-22e: preview banner says changes disabled
  assert.doesNotMatch(portal, /\{!preview && \(\s*<button[^>]*onToggleAgent/);
  assert.match(portal, /Turning an agent on or off is managed by your seller/);
});

check('demo portals can really toggle (sample/local state)', () => {
  assert.match(demo, /canToggleAgent/);
  assert.match(app, /canToggleAgent\n\s+onToggleAgent=\{toggleAgent\}/);
  // Real client + seller-preview portals do not claim the toggle.
  assert.doesNotMatch(app, /canToggleAgent\n\s+onToggleAgent=\{portalToggleAgent\}/);
});

check('pending approval rechecks before sending anyone back to checkout', () => {
  assert.match(app, /I already paid — check again/);
  assert.match(app, /New seller — go to checkout/);
  assert.match(app, /Already paid\? Do not pay again/);
});

check('seller sees expiring-soon banner with renew, demo never does', () => {
  assert.match(dash, /expiryStatus\(p\.sellerExpiresAt\) === 'expiring-soon'/);
  assert.match(dash, /Your yearly plan is ending soon/);
  assert.match(dash, /!p\.demoMode && expiryStatus/);
  assert.match(app, /sellerExpiresAt=\{sellerRow\?\.expires_at \?\? null\}/);
  assert.match(app, /onRenew=\{goCheckout\}/);
});

check('expiry logic: 30-day window drives the banner, far dates stay quiet', () => {
  const now = new Date('2026-12-21T00:00:00Z');
  assert.equal(expiryStatus('2027-01-10', now), 'expiring-soon');
  assert.equal(expiryStatus('2027-06-01', now), 'active');
  assert.equal(expiryStatus(null, now), 'none');
  assert.match(expiryLabel('2027-01-10', now), /Expires Jan 10, 2027 \(20 days left\)/);
});

console.log(`\n${passed} checks passed`);
