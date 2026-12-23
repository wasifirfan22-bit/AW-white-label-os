// Overnight Wave 7 batch A: per-seller white-label landing page
// (#/s/<sellerId>) — route hardening matches join/pay, branded only
// when a real seller brand resolves, honest unavailable page
// otherwise, CTA into client signup, no prices / no live-telephony
// promise / no reference-founder name.
// Run: node tests/overnight-wave7-landing.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import {
  SELLER_LANDING_FEATURES,
  SELLER_LANDING_STEPS,
  SELLER_LANDING_UNAVAILABLE,
  clientSignupHash,
  sellerLandingCopy,
  sellerLandingHash,
  sellerLandingLink,
  sellerLandingState,
} from '../src/lib/sellerLanding.ts';
import { awFallbackBrand, normalizeSellerBrand } from '../src/lib/sellerBrand.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const app = read('src/App.tsx');
const view = read('src/views/SellerLanding.tsx');
const lib = read('src/lib/sellerLanding.ts');
const css = read('src/styles.css');

async function loadModule(src) {
  const js = transformSync(src, { loader: 'ts' }).code;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
}
const routeBlock = app.slice(app.indexOf('type Screen ='), app.indexOf('// ---- end hash routing ----'));
const { parseHashRoute } = await loadModule(routeBlock);

// ---------- route parsing: same hardening as join/pay ----------

check('valid seller landing route resolves, id case preserved', () => {
  assert.deepEqual(parseHashRoute('#/s/seller-1'), { kind: 'sellerLanding', sellerId: 'seller-1' });
  assert.deepEqual(parseHashRoute('#/S/Seller-9'), { kind: 'sellerLanding', sellerId: 'Seller-9' });
  assert.deepEqual(parseHashRoute('#/s/seller%2D1'), { kind: 'sellerLanding', sellerId: 'seller-1' });
});

check('repeated/trailing slashes and shared-link query do not break it', () => {
  assert.deepEqual(parseHashRoute('#//s//seller-1/'), { kind: 'sellerLanding', sellerId: 'seller-1' });
  assert.deepEqual(parseHashRoute('#/s/seller-1?utm_source=whatsapp'), { kind: 'sellerLanding', sellerId: 'seller-1' });
  assert.deepEqual(parseHashRoute('#/s/seller-1?ref=x&y=2'), { kind: 'sellerLanding', sellerId: 'seller-1' });
});

check('malformed seller landing routes are not-found, never a crash', () => {
  for (const bad of [
    '#/s/%', '#/s/%E0%A4%A', // bad %-encoding
    '#/s', '#/s/', // empty id
    '#/s/seller-1/extra', '#/s/a/b', // extra segments
    '#/s/%20', '#/s/a%20b', '#/s/a%2Fb', '#/s/a%3Fx', '#/s/a%23b', // decoded space/slash/?/#
    '#/s/%09', '#/s/a%00b', // decoded tab / control character
    '#/ss/seller-1', '#/seller/seller-1', // lookalike prefixes
  ]) {
    assert.deepEqual(parseHashRoute(bad), { kind: 'notfound' }, bad);
  }
});

check('existing param routes unchanged by the new prefix', () => {
  assert.deepEqual(parseHashRoute('#/join/seller-1'), { kind: 'join', sellerId: 'seller-1' });
  assert.deepEqual(parseHashRoute('#/pay/tok123'), { kind: 'pay', token: 'tok123' });
  assert.deepEqual(parseHashRoute('#/portal/client-1'), { kind: 'portal', clientId: 'client-1' });
});

// ---------- link helpers ----------

check('sellerLandingLink mirrors clientSignupLink origin handling', () => {
  // Node has no window: same fallback origin as clientShare.ts.
  assert.equal(sellerLandingLink('seller-1'), 'https://app.awtech.solutions#/s/seller-1');
  assert.ok(lib.includes('window.location.origin'), 'browser origin used when present');
  assert.ok(lib.includes('window.location.pathname'));
});

check('link/hash helpers encode the seller id, CTA targets join route', () => {
  assert.equal(sellerLandingHash('seller-1'), '#/s/seller-1');
  assert.equal(clientSignupHash('seller-1'), '#/join/seller-1');
  assert.equal(sellerLandingLink('a/b'), 'https://app.awtech.solutions#/s/a%2Fb');
  // An encoded slash decodes back to a slash and the router rejects
  // it — the helper can never mint a link to a different screen.
  assert.deepEqual(parseHashRoute(sellerLandingHash('a/b')), { kind: 'notfound' });
  assert.deepEqual(parseHashRoute(sellerLandingHash('seller-1')), { kind: 'sellerLanding', sellerId: 'seller-1' });
  assert.deepEqual(parseHashRoute(clientSignupHash('seller-1')), { kind: 'join', sellerId: 'seller-1' });
});

// ---------- branded vs unavailable decision ----------

check('branded only when a real seller brand resolved', () => {
  const seller = normalizeSellerBrand({ brand_name: 'Rose AI', accent_color: '#3f3f46' });
  assert.equal(seller.isSellerBrand, true);
  assert.equal(sellerLandingState(seller, false), 'branded');
  // Unknown / not live / lookup not deployed resolve to the platform
  // fallback — never branded.
  assert.equal(sellerLandingState(awFallbackBrand(), false), 'unavailable');
  assert.equal(sellerLandingState(normalizeSellerBrand(null), false), 'unavailable');
  // Live seller (RPC row) with no branding set yet loads with graceful
  // fallback branding instead of unavailable (live fail 2026-12-13).
  const unbranded = normalizeSellerBrand({ brand_name: 'My AI Agency', seller_name: 'Demo Seller' });
  assert.equal(unbranded.liveSeller, true);
  assert.equal(unbranded.isSellerBrand, false);
  assert.equal(unbranded.name, 'Demo Seller');
  assert.equal(sellerLandingState(unbranded, false), 'branded');
  assert.equal(sellerLandingState(null, false), 'unavailable');
  assert.equal(sellerLandingState(undefined, false), 'unavailable');
});

check('loading wins until the lookup settles (no unavailable flash)', () => {
  const seller = normalizeSellerBrand({ brand_name: 'Rose AI' });
  assert.equal(sellerLandingState(null, true), 'loading');
  assert.equal(sellerLandingState(seller, true), 'loading');
  assert.equal(sellerLandingState(awFallbackBrand(), true), 'loading');
});

// ---------- copy: seller offer, honest limits ----------

check('copy carries the brand name and the plain offer', () => {
  const copy = sellerLandingCopy('Rose AI');
  assert.equal(copy.eyebrow, 'Rose AI');
  assert.ok(copy.subheading.includes('Rose AI'));
  assert.equal(copy.ctaLabel, 'Get started');
  const all = [copy.heading, copy.subheading, ...SELLER_LANDING_FEATURES.map((f) => `${f.title} ${f.text}`)].join(' ');
  for (const need of [/enquiries/i, /books appointments/i, /leads/i, /chatbot/i, /portal/i]) {
    assert.match(all, need);
  }
});

check('how-it-works is signup -> approval -> agent setup -> portal', () => {
  assert.deepEqual(
    SELLER_LANDING_STEPS.map((s) => s.title),
    ['Sign up', 'Get approved', 'Agent set up', 'Use your portal'],
  );
  assert.match(SELLER_LANDING_STEPS[1].text, /approved/i);
});

check('unavailable copy is honest and offers a way home', () => {
  assert.equal(SELLER_LANDING_UNAVAILABLE.heading, 'This page is not available');
  assert.ok(SELLER_LANDING_UNAVAILABLE.homeLabel.length > 0);
});

// ---------- static source checks ----------

check('no founder name, no price figures, no live-telephony promise', () => {
  for (const [name, src] of Object.entries({ view, lib })) {
    assert.ok(!new RegExp('af' + 'aq', 'i').test(src), `${name}: founder name`);
    assert.ok(!/\$\s?\d|£\s?\d|€\s?\d|\bPKR\b|\bRs\.?\s?\d|\b249\b/.test(src), `${name}: price figure`);
  }
  // Claim checks run on the rendered copy itself (comments may name
  // the rule they enforce).
  const copy = sellerLandingCopy('Rose AI');
  const rendered = [
    copy.heading, copy.subheading, copy.ctaLabel, copy.ctaNote,
    ...SELLER_LANDING_FEATURES.flatMap((f) => [f.title, f.text]),
    ...SELLER_LANDING_STEPS.flatMap((s) => [s.title, s.text]),
    SELLER_LANDING_UNAVAILABLE.heading, SELLER_LANDING_UNAVAILABLE.text,
  ].join(' ');
  assert.ok(!/per month|\/month|monthly fee|testimonial/i.test(rendered), 'pricing/testimonial claim in copy');
  assert.ok(
    !/phone number is live|live phone|answers? (your )?(phone )?calls|own (phone )?number included|24\/7/i.test(rendered),
    'live-telephony promise in copy',
  );
});

check('view wires brand lookup, CTA, unavailable and title via brand mark', () => {
  assert.match(view, /loadSellerBrandResult\(\{ sellerId \}\)/, 'real mode resolves brand by seller id');
  assert.match(view, /brandFromLocalBrand\(demoBrand\)/, 'demo mode uses local seller brand');
  assert.match(view, /sellerLandingState\(brand, loading\)/);
  assert.match(view, /clientSignupHash\(sellerId\)/, 'CTA targets the join route');
  assert.match(view, /<SellerBrandMark brand=\{brand\} size="small" align="left" \/>/);
  assert.ok(!view.includes('PLATFORM_NAME'), 'never brands the page as the platform');
  assert.ok(!/useSellerBrand\(/.test(view), 'own loading state, no fallback flash');
  assert.match(view, /cancelled/, 'stale lookup cannot overwrite a newer seller');
});

check('app renders the landing screen keyed by seller, styles appended', () => {
  assert.match(app, /import SellerLanding from '.\/views\/SellerLanding';/);
  assert.match(app, /screen\.kind === 'sellerLanding'/);
  assert.match(app, /key=\{screen\.sellerId\}/);
  assert.match(app, /demoBrand=\{state\.brand\}/);
  assert.match(app, /onHome=\{goHome\}/);
  for (const cls of ['.seller-landing {', '.seller-landing-head', '.seller-landing-hero', '.seller-landing-steps', '@media (max-width: 640px)']) {
    assert.ok(css.includes(cls), cls);
  }
});

console.log(`\n${passed} checks passed`);
