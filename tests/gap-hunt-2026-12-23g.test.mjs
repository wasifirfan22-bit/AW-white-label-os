// Gap-hunt 2026-12-23g (batch A): SellerLanding brand-load failure
// honesty. loadSellerBrand swallowed every RPC/network error into the
// platform fallback, so SellerLanding told visitors of a LIVE seller
// "This page is not available" whenever the lookup broke. Fix:
// loadSellerBrandResult distinguishes loaded / not-found (unknown or
// not-live seller, and the deliberate pre-DELTA #17b missing-RPC
// fallback) / load-failed (network or RPC error); SellerLanding shows
// an honest could-not-load page with a working retry for load-failed
// and keeps the unavailable page for not-found. The plain
// loadSellerBrand wrapper keeps the old best-effort contract for the
// join / portal / pay / test / embed surfaces, where the brand is
// decoration on a page that works without it.
// Run: node --test tests/gap-hunt-2026-12-23g.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  isMissingSellerBrandRpcError,
  sellerBrandLoadResultFromRpc,
} from '../src/lib/sellerBrand.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const view = read('src/views/SellerLanding.tsx');
const realData = read('src/lib/realData.ts');

test('rpc row (array or object) is loaded, branding or not', () => {
  const branded = sellerBrandLoadResultFromRpc(
    [{ brand_name: 'City Dental', seller_name: 'City' }], null);
  assert.equal(branded.status, 'loaded');
  assert.equal(branded.brand.name, 'City Dental');
  assert.equal(branded.brand.isSellerBrand, true);

  const unbranded = sellerBrandLoadResultFromRpc({ seller_name: 'City' }, null);
  assert.equal(unbranded.status, 'loaded');
  assert.equal(unbranded.brand.liveSeller, true);
  assert.equal(unbranded.brand.isSellerBrand, false);
});

test('rpc success with no row is not-found, never load-failed', () => {
  for (const data of [null, undefined, [], 'junk', 42]) {
    const r = sellerBrandLoadResultFromRpc(data, null);
    assert.equal(r.status, 'not-found', String(data));
    assert.equal(r.brand.isSellerBrand, false);
    assert.equal(r.brand.liveSeller, false);
  }
});

test('network / rpc errors are load-failed, not not-found', () => {
  for (const error of [
    { code: '08006', message: 'connection failure' },
    { code: '57014', message: 'canceling statement due to statement timeout' },
    { message: 'Failed to fetch' },
    { code: 'PGRST301', message: 'JWT expired' },
  ]) {
    const r = sellerBrandLoadResultFromRpc(null, error);
    assert.equal(r.status, 'load-failed', error.message);
    assert.equal(r.brand.liveSeller, false);
  }
});

test('pre-delta missing rpc keeps the deliberate not-found fallback', () => {
  for (const error of [
    { code: 'PGRST202', message: 'Could not find the function public.get_seller_brand in the schema cache' },
    { code: '42883', message: 'function public.get_seller_brand(uuid, uuid, text) does not exist' },
    { message: 'Could not find the function get_seller_brand' },
  ]) {
    assert.equal(isMissingSellerBrandRpcError(error), true, error.message);
    assert.equal(sellerBrandLoadResultFromRpc(null, error).status, 'not-found');
  }
  // A missing OTHER function, or junk, is not the pre-delta state.
  assert.equal(isMissingSellerBrandRpcError(
    { message: 'Could not find the function public.other_rpc in the schema cache' }), false);
  assert.equal(isMissingSellerBrandRpcError(null), false);
  assert.equal(isMissingSellerBrandRpcError('boom'), false);
  assert.equal(isMissingSellerBrandRpcError(new TypeError('Failed to fetch')), false);
});

test('loader: result variant classifies, wrapper keeps old contract', () => {
  assert.match(realData, /export async function loadSellerBrandResult\(lookup: SellerBrandLookup\): Promise<SellerBrandLoadResult>/);
  assert.match(realData, /return sellerBrandLoadResultFromRpc\(data, error\);/);
  // Thrown errors (network) classify the same way as returned errors.
  assert.match(realData, /catch \(err\) \{\s*return isMissingSellerBrandRpcError\(err\)\s*\? \{ status: 'not-found', brand: awFallbackBrand\(\) \}\s*: \{ status: 'load-failed', brand: awFallbackBrand\(\) \};/);
  // No supabase / no usable key: old fallback, as not-found.
  assert.match(realData, /if \(!supabase \|\| !sellerBrandLookupKey\(lookup\)\) \{\s*return \{ status: 'not-found', brand: awFallbackBrand\(\) \};/);
  assert.match(realData, /export async function loadSellerBrand\(lookup: SellerBrandLookup\): Promise<SellerBrand> \{\s*return \(await loadSellerBrandResult\(lookup\)\)\.brand;\s*\}/);
});

test('landing: load-failed shows could-not-load + real retry, not unavailable', () => {
  assert.match(view, /loadSellerBrandResult\(\{ sellerId \}\)/);
  assert.match(view, /setLoadFailed\(result\.status === 'load-failed'\)/);
  const failedAt = view.indexOf('if (loadFailed) {');
  const unavailableAt = view.indexOf("if (pageState === 'unavailable' || !brand) {");
  assert.ok(failedAt > -1 && unavailableAt > failedAt, 'load-failed branch before unavailable');
  const branch = view.slice(failedAt, unavailableAt);
  assert.match(branch, /We could not load this page/);
  assert.match(branch, /does not mean the page is\s+gone/);
  assert.ok(!branch.includes('SELLER_LANDING_UNAVAILABLE.heading'));
  // Retry actually refetches: counter is an effect dependency.
  assert.match(branch, /onClick=\{\(\) => setRetryCount\(\(c\) => c \+ 1\)\}/);
  assert.match(branch, /Try again/);
  assert.match(view, /\}, \[sellerId, demoBrand, retryCount\]\);/);
  // Loading still wins while a retry is in flight.
  assert.ok(view.indexOf("if (pageState === 'loading')") < failedAt);
});

test('landing: not-found keeps unavailable page, demo mode unaffected', () => {
  assert.match(view, /SELLER_LANDING_UNAVAILABLE\.heading/);
  assert.match(view, /brandFromLocalBrand\(demoBrand\)/);
  // Demo branch clears any failure state instead of showing retry.
  assert.match(view, /if \(!isSupabaseConfigured\) \{\s*setBrand\(brandFromLocalBrand\(demoBrand\)\);\s*setLoadFailed\(false\);/);
});
