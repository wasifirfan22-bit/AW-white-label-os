// Gap-wave 2026-12-16 marketing fixes: seller demo-builder, landing
// sections, honest community/Setup-pending, resource + legal-alias
// pages, demo fee from settings, sane phone/domain (never $0),
// checkout Jazz/Easy + legal consent + step-1 warning + promo draft
// revalidation, pricing included/FAQ, Ava claim qualification, SEO,
// demo sample brand/tour/banner nav, tutorial transcript/error.
import assert from 'node:assert';
import fs from 'node:fs';

const read = (p) => fs.readFileSync(p, 'utf8');
const landing = read('src/views/Landing.tsx');
const seller = read('src/views/SellerLanding.tsx');
const marketingView = read('src/views/Marketing.tsx');
const pricing = read('src/views/Pricing.tsx');
const checkout = read('src/views/Checkout.tsx');
const demo = read('src/views/DemoDashboard.tsx');
const marketing = read('src/lib/marketing.ts');
const config = read('src/lib/config.ts');
const ava = read('src/components/LandingDemoAgent.tsx');
const chrome = read('src/components/SiteChrome.tsx');
const tutorial = read('src/components/TutorialVideo.tsx');
const index = read('index.html');
const app = read('src/App.tsx');

// --- config: sane phone/domain fallback, never $0 ---
assert.ok(config.includes('SEED_PHONE_PRICE_USD = 5'));
assert.ok(config.includes('SEED_DOMAIN_PRICE_USD = 1'));
assert.ok(config.includes('effectivePhonePriceUsd') && config.includes('effectiveDomainPriceUsd'));
assert.ok(config.includes('v > 0'), 'zero falls back to seed, never renders $0');
for (const src of [pricing, marketingView, ava]) {
  assert.ok(!src.includes('settings.phonePriceUsd}') && !src.includes('settings.domainPriceUsd}'),
    'no raw phone/domain price rendering');
  assert.ok(src.includes('effectivePhonePriceUsd') && src.includes('effectiveDomainPriceUsd'));
}

// --- marketing lib: resources, aliases, FAQ honesty, SEO ---
for (const slug of ['affiliate', 'playbook', 'sales-resources', 'learn-more', 'help', 'tutorials', 'support', 'community']) {
  assert.ok(marketing.includes(`'${slug}'`), `slug ${slug}`);
  assert.ok(app.includes(`'${slug}'`), `App route ${slug}`);
}
for (const alias of ['terms-of-service', 'privacy-policy', 'refund', 'cookies', 'dpa']) {
  assert.ok(marketing.includes(`'${alias}'`) || marketing.includes(`${alias}:`), `alias ${alias}`);
  assert.ok(app.includes(`'${alias}'`), `App alias route ${alias}`);
}
assert.ok(marketing.includes('resolveMarketingSlug'));
assert.ok(marketingView.includes('resolveMarketingSlug(p.slug)'));
assert.ok(marketing.includes('if no rate is set, no commission is promised'), 'affiliate honest');
assert.ok(marketing.includes('do not promise 24/7'), 'support honest');
assert.ok(marketing.includes('CSV'), 'export honest');
assert.ok(marketing.includes('waitlist'), 'community waitlist');
assert.ok(marketing.includes('seoForSlug') && marketing.includes('applyPageSeo'));
assert.ok(marketing.includes('og:title') && marketing.includes('twitter:title'));
assert.ok(!marketing.includes('$249'), 'fee never hard-coded in marketing copy');

// --- index.html SEO/favicon ---
assert.ok(index.includes('rel="icon"') && index.includes('/logo.svg'));
assert.ok(index.includes('og:title') && index.includes('twitter:card'));
assert.ok(index.includes('<title>AW White Label Hub'));

// --- landing nav/sections/community/Setup pending/SEO ---
for (const href of ['#/platform-overview', '#/pricing', '#/playbook', '#/faq', '#/community']) {
  assert.ok(landing.includes(href), `landing nav ${href}`);
}
// Wasif 2026-12-16: front page simplified — hero + 3 cards only, FAQ on its own page.
assert.ok(!landing.includes('aria-label="Capabilities"') && !landing.includes('aria-label="Frequently asked questions"'));
assert.ok(landing.includes('waitlist') && landing.includes('not live yet'));
assert.ok(!landing.includes('Join the conversation'), 'no fake live community');
assert.ok(landing.includes('Setup pending'));
assert.ok(landing.includes('applyPageSeo(DEFAULT_SEO)'));

// --- seller landing demo-builder ---
for (const label of ['Industry', 'Business name', 'Website (optional, not read by the demo)', 'Goal for your agent', 'Build my demo']) {
  assert.ok(seller.includes(label), `demo-builder ${label}`);
}
assert.ok(seller.includes('INDUSTRIES.map') && seller.includes('answerQuestion'));
assert.ok(seller.includes('nothing you') && seller.includes('stays in your browser'), 'prospect capture honest');
assert.ok(seller.includes('Copy demo summary'));
assert.ok(seller.includes('sandbox'));
assert.ok(!seller.includes('insertPlatformLead'), 'seller prospects not sent to platform owner');

// --- checkout ---
assert.ok(checkout.includes('checkoutSendInstruction') && fs.readFileSync(new URL('../src/lib/sellerFlowGuard.ts', import.meta.url), 'utf8').includes('Copy the IBAN exactly'), 'bank IBAN copy instruction');
assert.ok(checkout.includes('payment screenshot'), 'screenshot upload required copy');
assert.ok(checkout.includes('only after owner verification'), 'pending/verify-only activation copy');
assert.ok(checkout.includes('message us on WhatsApp for current payment details'));
for (const href of ['#/terms', '#/privacy', '#/refund-policy']) {
  assert.ok(checkout.includes(href), `consent legal link ${href}`);
}
assert.ok(checkout.includes('Payment methods are not set up yet'), 'step-1 availability warning');
assert.ok(checkout.includes('Payment available at Step 2'));
assert.ok(checkout.includes('saved promo code is no longer valid'), 'promo draft stale cleared');
assert.ok(checkout.includes('draftPromoCheckedRef'), 'promo draft revalidated on load');
assert.ok(checkout.includes('Promo removed — tap Apply'), 'edited promo invalidates applied');
assert.ok(checkout.includes('applyPageSeo'));

// --- pricing included + FAQ additions ---
for (const item of ['Seller landing page with demo builder', 'Referral link', 'CSV export', 'Tutorial videos']) {
  assert.ok(pricing.includes(item), `included ${item}`);
}
assert.ok(pricing.includes('Affiliate, domain, support'));
assert.ok(pricing.includes('Domain routing is Setup pending'));
assert.ok(pricing.includes('applyPageSeo'));

// --- Ava claims qualified ---
assert.ok(!ava.includes('contact you personally'), 'no personal promise');
assert.ok(!ava.includes('about 30 seconds'), 'no timing claim');
assert.ok(ava.includes('not a human'), 'demo disclosure');
assert.ok(ava.includes('review and correct the draft'));

// --- demo dashboard: fee from settings, sample brand, tour, banner nav ---
assert.ok(!demo.includes('$249'), 'demo fee not hard-coded');
assert.ok(demo.includes('loadPlatformSettings') && demo.includes('effectiveYearlyFee'));
assert.ok(demo.includes('DEMO_SELLER_NAME') && demo.includes('sample data'));
assert.ok(demo.includes('TOUR_STEPS') && demo.includes('Guided tour') && demo.includes('Close tour'));
for (const nav of ['>Home<', '#/pricing', '#/faq', 'Reset demo']) {
  assert.ok(demo.includes(nav), `banner nav ${nav}`);
}
assert.ok(demo.includes('applyPageSeo'));

// --- tutorial captions/transcript/error ---
assert.ok(tutorial.includes('transcript'));
assert.ok(tutorial.includes('Captions / transcript'));
assert.ok(tutorial.includes('could not load') && tutorial.includes('role="alert"'));
assert.ok(tutorial.includes('onError'));

// --- chrome resources + disclosure ---
for (const href of ['#/affiliate', '#/playbook', '#/sales-resources', '#/learn-more', '#/help', '#/tutorials', '#/support', '#/community']) {
  assert.ok(chrome.includes(href), `footer ${href}`);
}
assert.ok(chrome.includes('Honest status') && chrome.includes('Setup pending'));

console.log('gapwave-2026-12-16-marketing ok');
