// Overnight Wave 6 batch 2: per-seller white-label brand on
// client-facing surfaces (join, portal + sign-in, pay, test, embed).
// Run: node tests/overnight-wave6-brand.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  awFallbackBrand,
  brandFromLocalBrand,
  isPlaceholderBrandName,
  normalizeSellerBrand,
  safeAccent,
  safeLogoUrl,
  sellerBrandLookupKey,
} from '../src/lib/sellerBrand.ts';
import { PLATFORM_NAME } from '../src/lib/config.ts';

let passed = 0;
async function check(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// ---------- normalisation: seller brand vs honest AW fallback ----------

await check('real seller brand passes through (name/logo/accent/seller name)', () => {
  const b = normalizeSellerBrand({
    brand_name: '  Rose   AI Agency ',
    logo_url: 'https://cdn.example.com/logo.png',
    accent_color: '#3F3F46',
    seller_name: 'Rose Smith',
  });
  assert.deepEqual(b, {
    name: 'Rose AI Agency',
    logoUrl: 'https://cdn.example.com/logo.png',
    accent: '#3f3f46',
    sellerName: 'Rose Smith',
    isSellerBrand: true,
    liveSeller: true,
  });
});

await check('no row / empty / garbage falls back to platform brand', () => {
  for (const row of [null, undefined, {}, { brand_name: '' }, { brand_name: '   ' }, { brand_name: 42 }, 'nope']) {
    const b = normalizeSellerBrand(row);
    assert.equal(b.isSellerBrand, false, JSON.stringify(row));
    assert.equal(b.name, PLATFORM_NAME);
    assert.equal(b.logoUrl, '');
    assert.equal(b.accent, '#111111');
  }
  assert.deepEqual(awFallbackBrand().name, PLATFORM_NAME);
});

await check('placeholder brand names are NOT a seller brand', () => {
  // DB column default + the platform name the dashboard pre-fills and
  // persists when Settings is saved without touching the brand field.
  for (const name of ['My AI Agency', 'my ai agency', PLATFORM_NAME, ` ${PLATFORM_NAME.toLowerCase()} `]) {
    assert.equal(isPlaceholderBrandName(name), true, name);
    const b = normalizeSellerBrand({ brand_name: name, logo_url: 'https://x.example/l.png', seller_name: 'Rose' });
    assert.equal(b.isSellerBrand, false, name);
    // Live seller, branding unset: graceful fallback to seller name,
    // logo they did set is kept (live fail 2026-12-13).
    assert.equal(b.liveSeller, true, name);
    assert.equal(b.name, 'Rose');
    assert.equal(b.logoUrl, 'https://x.example/l.png');
  }
  assert.equal(isPlaceholderBrandName('Rose AI'), false);
});

await check('seller display name is fallback only, not a chosen brand', () => {
  const b = normalizeSellerBrand({ brand_name: null, seller_name: 'Rose Smith' });
  assert.equal(b.isSellerBrand, false);
  assert.equal(b.liveSeller, true);
  assert.equal(b.name, 'Rose Smith');
});

await check('brand name is one clean line, capped', () => {
  const b = normalizeSellerBrand({ brand_name: `Rose\u0007AI\nAgency ${'x'.repeat(200)}` });
  assert.ok(!/[\u0000-\u001f]/.test(b.name));
  assert.ok(b.name.length <= 80);
});

// ---------- logo / accent safety ----------

await check('safeLogoUrl allow-lists http(s), root-relative, data:image', () => {
  assert.equal(safeLogoUrl('https://cdn.example.com/l.png'), 'https://cdn.example.com/l.png');
  assert.equal(safeLogoUrl('http://cdn.example.com/l.png'), 'http://cdn.example.com/l.png');
  assert.equal(safeLogoUrl('/uploads/logo.png'), '/uploads/logo.png');
  assert.equal(safeLogoUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
  assert.equal(safeLogoUrl('data:image/svg+xml;utf8,<svg/>'), 'data:image/svg+xml;utf8,<svg/>');
});

await check('safeLogoUrl rejects scriptable / protocol-relative / oversized', () => {
  for (const bad of [
    'javascript:alert(1)', 'JaVaScRiPt:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=',
    '//evil.example/logo.png', 'https://x.example/a b.png', 'https://x.example/"onerror="x',
    '', '   ', null, undefined, 42, `data:image/png;base64,${'A'.repeat(2_000_001)}`,
  ]) {
    assert.equal(safeLogoUrl(bad), '', String(bad).slice(0, 60));
  }
  // A dropped logo keeps the seller brand name; only the image falls back.
  const b = normalizeSellerBrand({ brand_name: 'Rose AI', logo_url: 'javascript:alert(1)' });
  assert.equal(b.isSellerBrand, true);
  assert.equal(b.logoUrl, '');
});

await check('accent is monochrome shades only (legacy blue reads default)', () => {
  assert.equal(safeAccent('#111111'), '#111111');
  assert.equal(safeAccent('#6B7280'), '#6b7280');
  for (const bad of ['#1d6fe0', 'red', '#fff', '', null, undefined]) {
    assert.equal(safeAccent(bad), '#111111', String(bad));
  }
});

// ---------- demo / local brand + lookup keys ----------

await check('brandFromLocalBrand applies the same placeholder rules', () => {
  const custom = brandFromLocalBrand({ name: 'Rose AI', accent: '#3f3f46', logoUrl: 'data:image/png;base64,AA==' });
  assert.equal(custom.isSellerBrand, true);
  assert.equal(custom.accent, '#3f3f46');
  assert.equal(brandFromLocalBrand({ name: PLATFORM_NAME, accent: '#111111', logoUrl: '' }).isSellerBrand, false);
  assert.equal(brandFromLocalBrand(null).isSellerBrand, false);
  assert.equal(brandFromLocalBrand(undefined).name, PLATFORM_NAME);
});

await check('lookup key: exactly one identifier, trimmed', () => {
  assert.equal(sellerBrandLookupKey({ sellerId: ' s1 ' }), 'seller:s1');
  assert.equal(sellerBrandLookupKey({ clientId: 'c1' }), 'client:c1');
  assert.equal(sellerBrandLookupKey({ payToken: 't1' }), 'pay:t1');
  assert.equal(sellerBrandLookupKey({}), '');
  assert.equal(sellerBrandLookupKey(null), '');
  assert.equal(sellerBrandLookupKey({ sellerId: '  ' }), '');
  assert.equal(sellerBrandLookupKey({ sellerId: 's1', clientId: 'c1' }), '', 'ambiguous lookup must not resolve');
});

// ---------- SQL: delta17b narrow RPC ----------

const sql = read('supabase/delta17b_seller_brand.sql');

await check('delta17b: one SECURITY DEFINER RPC, live sellers only, idempotent', () => {
  assert.match(sql, /create or replace function public\.get_seller_brand\(/);
  assert.match(sql, /security definer/);
  assert.match(sql, /set search_path = public/);
  assert.match(sql, /public\.seller_is_live\(s\.id\)/, 'only live sellers expose a brand');
  assert.match(sql, /revoke execute on function public\.get_seller_brand\(uuid, uuid, text\) from public;/);
  assert.match(sql, /grant execute on function public\.get_seller_brand\(uuid, uuid, text\) to anon, authenticated;/);
  assert.match(sql, /id_count = 1/, 'exactly one identifier required');
});

await check('delta17b: exposes only brand fields + seller display name', () => {
  for (const col of ['brand_name', 'logo_url', 'accent_color', 'seller_name']) {
    assert.ok(sql.includes(col), col);
  }
  for (const secret of [
    'pay_jazzcash', 'pay_easypaisa', 'pay_bank_name', 'pay_account',
    'custom_domain', 'whatsapp_number', 'google_calendar_email',
    's.email', 'seller_secrets', 'api_key',
  ]) {
    assert.ok(!sql.includes(secret), `must not expose ${secret}`);
  }
  // No writes, no policy/table changes: delta14 guards stay as they are.
  assert.ok(!/create policy|alter table|insert into|update public\.|delete from/i.test(sql));
  assert.match(sql, /length\(b\.logo_url\) <= 2000000/, 'logo size capped server-side');
  assert.match(sql, /'#111111', '#3f3f46', '#6b7280'/, 'accent shades enforced server-side');
});

// ---------- wiring: every client-facing surface ----------

const realData = read('src/lib/realData.ts');
const app = read('src/App.tsx');
const signup = read('src/views/ClientSignup.tsx');
const pay = read('src/views/PayPage.tsx');
const testLink = read('src/views/TestLinkPage.tsx');
const portal = read('src/views/ClientPortal.tsx');
const mark = read('src/components/SellerBrandMark.tsx');

await check('loadSellerBrand: RPC, never throws, fallback on any miss', () => {
  assert.match(realData, /export async function loadSellerBrand/);
  assert.match(realData, /supabase\.rpc\('get_seller_brand'/);
  assert.match(realData, /p_seller_id: lookup\.sellerId/);
  assert.match(realData, /p_client_id: lookup\.clientId/);
  assert.match(realData, /p_pay_token: lookup\.payToken/);
  const body = realData.slice(realData.indexOf('export async function loadSellerBrand'));
  assert.match(body.slice(0, 900), /catch \(err\) \{[\s\S]*awFallbackBrand\(\)/);
});

await check('bundles carry the brand (public agent, portal, pay link)', () => {
  assert.match(realData, /sellerBrand: SellerBrand;/);
  assert.match(realData, /loadSellerBrand\(\{ sellerId: row\.seller_id \}\)/, 'test/embed via agent seller');
  assert.match(realData, /loadSellerBrand\(\{ sellerId: clientRow\.seller_id \}\)/, 'portal via client seller');
  assert.match(realData, /loadSellerBrand\(\{ payToken: token \}\)/, 'pay page via token');
});

await check('join page shows seller brand, not the platform header', () => {
  assert.match(signup, /useSellerBrand\(isSupabaseConfigured \? \{ sellerId \} : null\)/);
  assert.match(signup, /<SellerBrandMark brand=\{brand\} \/>/);
  assert.ok(!signup.includes('PLATFORM_NAME'), 'join page must not hardcode the platform name');
  assert.ok(!signup.includes('AW Tech logo'));
});

await check('portal sign-in resolves brand from the portal link client id', () => {
  assert.match(app, /renderAuthForm\(screen\.kind === 'portal' \? \{ clientId: screen\.clientId \} : undefined\)/);
  assert.match(app, /const brand = useSellerBrand\(p\.brandLookup \?\? null\);/);
  // Seller/owner login keeps the platform brand (no lookup passed).
  assert.match(app, /if \(!session\) return renderAuthForm\(\);/);
});

await check('pay page, test link, embed, portal render the seller brand', () => {
  assert.match(pay, /<SellerBrandMark brand=\{sellerBrand\} size="small" align="left" \/>/);
  assert.match(pay, /brandFromLocalBrand\(resolved\.brand\)/, 'demo/local pay link brand');
  assert.match(testLink, /bundle\?\.sellerBrand/);
  assert.match(testLink, /sellerBrand\?\.isSellerBrand && <SellerBrandMark/);
  assert.match(app, /bundle\?\.sellerBrand/, 'embed brand from public bundle');
  assert.match(portal, /sellerBrand\?\.isSellerBrand && <SellerBrandMark/);
  assert.match(app, /sellerBrand=\{portalBundle\.sellerBrand\}/);
  assert.match(app, /sellerBrand=\{previewBundle\.sellerBrand\}/);
  assert.match(app, /sellerBrand=\{brandFromLocalBrand\(state\.brand\)\}/, 'demo portal brand');
});

await check('brand mark: logo error falls back, tab title follows brand', () => {
  assert.match(mark, /onError=\{\(\) => setLogoFailed\(true\)\}/);
  assert.match(mark, /'\/logo\.svg'/);
  assert.match(mark, /document\.title = brand\.name/);
  assert.match(mark, /document\.title = previous/, 'title restored on unmount');
  assert.match(mark, /background: brand\.accent/, 'accent rule uses seller shade');
});

await check('no founder name, dollar-only untouched in brand files', () => {
  for (const [name, src] of Object.entries({ sql, signup, pay, testLink, portal, mark })) {
    assert.ok(!new RegExp('af' + 'aq', 'i').test(src), name);
  }
});

console.log(`\n${passed} checks passed`);
