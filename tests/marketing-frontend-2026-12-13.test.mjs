import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const marketing = read('src/lib/marketing.ts');
const view = read('src/views/Marketing.tsx');
const chrome = read('src/components/SiteChrome.tsx');
const app = read('src/App.tsx');
const landing = read('src/views/Landing.tsx');
const pricing = read('src/views/Pricing.tsx');
const checkout = read('src/views/Checkout.tsx');

// All reference-structure pages exist as routes in our own words.
for (const slug of ['white-label','platform-overview','ai-call-agents','website-chatbots',
  'ai-powered-landing-page','client-portal','how-it-works','use-cases','ai-voice-library',
  'ai-integrations','income-calculator','faq','terms','privacy','refund-policy',
  'cookie-policy','acceptable-use','data-processing']) {
  assert.match(marketing, new RegExp(`'${slug}'`), slug);
}
assert.match(app, /'income-calculator','faq','affiliate','playbook','sales-resources','learn-more','help','tutorials','support','community','terms'/); // gapwave pages added
assert.match(app, /kind: 'marketing'/);

// Canonical signup: every CTA goes to checkout; aliases resolve there too.
assert.match(app, /#\/get-started/);
assert.match(app, /onGetStarted=\{goCheckout\}/);
assert.doesNotMatch(marketing + view + chrome, /create-account|invitation/i);

// FAQ breadth + same price source as pricing/checkout (no hard-coded fee).
const faqCount = (marketing.match(/\{ q: '/g) || []).length;
assert.equal(faqCount, 28, `FAQ count ${faqCount}`); // gapwave added 6 (affiliate/domain/support/export/pending/community)
assert.match(view, /effectiveYearlyFee\(settings\)/);
assert.match(marketing, /buildFaq\(feePkr/);
assert.doesNotMatch(marketing, /\$249/); // seller fee PKR from settings, never hard-coded $249

// Calculator includes costs, not revenue only.
assert.match(marketing, /yearlyFeePkr/); // PKR fee kept out of USD calculator totals
assert.match(marketing, /numberPerClientUsd/);
assert.match(marketing, /usagePerClientUsd/);
assert.match(marketing, /breakEvenClients/);
assert.match(view, /not a guarantee of income/);

// Shared header/footer; footer on homepage and pricing; legal links real.
assert.match(landing, /SiteFooter/);
assert.match(pricing, /SiteHeader/);
assert.match(pricing, /SiteFooter/);
assert.doesNotMatch(pricing, /Terms on request|Privacy on request/);
for (const label of ['Product','Platform','Resources','Legal','Contact']) {
  assert.match(chrome, new RegExp(`title="${label}"|>${label}<`), label);
}

// Orb visible states; checkout step indicator already present, kept.
assert.match(landing, /cine-orb-state/);
assert.match(landing, /Ava is speaking/);
assert.match(checkout, /Step 1 of 2 · Account setup/);
assert.match(checkout, /Step 2 of 2/);

// Honest setup-pending, dollar-only, no reference names.
assert.match(marketing, /Setup pending/);
assert.doesNotMatch(marketing + view + chrome, /Afaq|AI Can Handle|callaistudio/i);

console.log('marketing-frontend-2026-12-13: PASS');
