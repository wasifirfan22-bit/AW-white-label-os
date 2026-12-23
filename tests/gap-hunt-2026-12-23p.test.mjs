// Gap-hunt 2026-12-23p (Batch B): Owner Dashboard + seller
// Settings/Landing tabs ease-of-use and honesty.
// Run: node tests/gap-hunt-2026-12-23p.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { BRAND_NAME_MAX, brandNameIssue } from '../src/lib/settingsGuard.ts';
import { normalizeSellerBrand } from '../src/lib/sellerBrand.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const owner = read('src/views/OwnerDashboard.tsx');
const dash = read('src/views/Dashboard.tsx');

// 1. Brand name longer than the client-surface cap was silently cut
//    for clients while the dashboard preview showed it in full.
check('brandNameIssue rejects empty and over-cap names, accepts normal ones', () => {
  assert.match(brandNameIssue('   '), /Brand name is required/);
  assert.equal(brandNameIssue('Lahore Digital Agency'), null);
  assert.equal(brandNameIssue('A'.repeat(BRAND_NAME_MAX)), null);
  assert.match(brandNameIssue('A'.repeat(BRAND_NAME_MAX + 1)), /too long/);
});

check('brand cap matches the client-surface truncation cap', () => {
  const long = 'B'.repeat(BRAND_NAME_MAX + 40);
  const shown = normalizeSellerBrand({ brand_name: long, logo_url: '', accent_color: '#111111', seller_name: 'S' });
  assert.equal(shown.name.length, BRAND_NAME_MAX);
  assert.ok(brandNameIssue(long));
});

check('Settings and Landing saves both run brandNameIssue', () => {
  assert.ok((dash.match(/brandNameIssue\(/g) ?? []).length >= 2);
});

// 2. Landing tab errors rendered in green "ok" style; logo read
//    failure was silent; same-file re-pick after Remove was dead.
check('Landing tab messages carry a failed state with alert role', () => {
  assert.ok(dash.includes('msgFailed'));
  assert.ok(dash.includes("role={msgFailed ? 'alert' : 'status'}"));
  assert.ok(dash.includes('reader.onerror'));
  assert.ok(dash.includes("e.target.value = ''"));
});

// 3. Settings logo URL had no preview — a 404 logo saved silently.
check('Settings shows a logo preview with a broken-load warning', () => {
  assert.ok(dash.includes('logoBroken'));
  assert.ok(dash.includes('clients would see a broken image'));
});

// 4. Owner CSV exports during load / with zero rows silently
//    produced a header-only file that looked complete.
check('owner CSV exports are disabled while loading or empty', () => {
  for (const hint of ['Wait for sellers to load', 'Wait for clients to load', 'Wait for payment requests to load']) {
    assert.ok(owner.includes(hint), hint);
  }
});

// 5. Owner settings save claimed pricing/checkout updated even for
//    no-change and landing-copy-only saves.
check('owner settings save message is honest per change kind', () => {
  assert.ok(owner.includes('No changes to save'));
  assert.ok(owner.includes('does not display these fields yet, so visitors see no change'));
});

// 6. Publishing an announcement to all sellers had no confirm.
check('announcement publish asks for confirmation naming all sellers', () => {
  assert.ok(owner.includes('Publish this announcement to ALL sellers?'));
});

console.log(`\n${passed} checks passed`);
