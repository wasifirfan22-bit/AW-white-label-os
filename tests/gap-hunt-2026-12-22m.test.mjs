// Gap-hunt 2026-12-22m (batch A): public conversion flow deep.
// Confirmed gaps: checkout/client-signup email regex accepted
// a@b.. / a@..b / .a@c.com (unclaimable account), checkout receipt
// accepted SVG + MIME/extension mismatch, checkout Step 1 told
// JazzCash-only sellers to copy an IBAN and Step 3 told
// JazzCash/Easypaisa/Rs-0-promo payers the owner would check their
// "bank transfer", pricing promised bank details when only bank
// name+title were set (checkout shows bank only with an IBAN),
// founding label shown even when founding >= regular fee, pay-page
// copy had no fallback + reference had no length cap + copy/Safepay
// state leaked across pay links + demo method label rendered
// 'Other', seller-landing copy failure was silent and 'Copied' went
// stale after edits, demo website regex rejected query-string URLs,
// client-signup phone accepted +9212345 and glued a wrong country
// code for "Other", calculator ate the decimal point ($99.50
// untypable), unknown marketing slug rendered a bare CTA, and
// og/apple-touch icons were SVG (ignored by WhatsApp/Facebook/iOS).
// Run: node --test tests/gap-hunt-2026-12-22m.test.mjs
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  calculatorNumber,
  checkoutMethodsNote,
  checkoutSuccessCopy,
  copyTextWithFallback,
  foundingOfferVisible,
  isValidPublicEmail,
  isValidSignupPhone,
  normalizeSignupPhone,
  payReferenceIssue,
  receiptFileIssue,
} from '../src/lib/publicFlowGuard.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const checkout = read('src/views/Checkout.tsx');
const pay = read('src/views/PayPage.tsx');
const pricing = read('src/views/Pricing.tsx');
const landing = read('src/views/Landing.tsx');
const seller = read('src/views/SellerLanding.tsx');
const signup = read('src/views/ClientSignup.tsx');
const marketing = read('src/views/Marketing.tsx');
const indexHtml = read('index.html');

// ---------- email ----------
test('email: junk the old regex accepted is rejected, real addresses pass', () => {
  for (const bad of ['a@b..', 'a@..b', '.a@c.com', 'a.@c.com', 'a..b@c.com',
    'a@c.c0m', 'a@b.c', 'a@-b.com', 'a@b-.com', 'a@c', 'a b@c.com', '', 'a@@c.com']) {
    assert.equal(isValidPublicEmail(bad), false, bad);
  }
  for (const good of ['first.last+tag@sub.example.co.uk', 'owner@business.com',
    'a@b.co', 'x-y_z@my-clinic.pk']) {
    assert.equal(isValidPublicEmail(good), true, good);
  }
  assert.ok(checkout.includes('isValidPublicEmail(email)'));
  assert.ok(signup.includes('isValidPublicEmail(email)'));
  assert.ok(!checkout.includes('EMAIL_RE'));
});

// ---------- checkout receipt ----------
test('receipt: SVG and MIME/extension mismatch rejected, real screenshots pass', () => {
  assert.match(receiptFileIssue({ name: 'r.svg', type: 'image/svg+xml', size: 100 }), /image or PDF/);
  assert.match(receiptFileIssue({ name: 'r.png', type: 'text/html', size: 100 }), /image or PDF/);
  assert.match(receiptFileIssue({ name: 'r.exe', type: '', size: 100 }), /image or PDF/);
  assert.equal(receiptFileIssue({ name: 'shot.jpg', type: 'image/jpeg', size: 100 }), null);
  assert.equal(receiptFileIssue({ name: 'IMG_1.HEIC', type: 'image/heic', size: 100 }), null);
  assert.equal(receiptFileIssue({ name: 'receipt.pdf', type: '', size: 100 }), null);
  assert.match(receiptFileIssue({ name: 'a.png', type: 'image/png', size: 0 }), /empty/);
  assert.match(receiptFileIssue({ name: 'a.png', type: 'image/png', size: 11 * 1024 * 1024 }), /10 MB/);
  assert.ok(checkout.includes('receiptFileIssue(file)'));
  assert.ok(!checkout.includes('accept="image/*,.pdf"'));
});

// ---------- checkout copy matches the actual method ----------
test('checkout Step 1 note names only available methods', () => {
  assert.match(checkoutMethodsNote(['bank', 'jazzcash']), /Copy the IBAN/);
  assert.match(checkoutMethodsNote(['jazzcash']), /JazzCash \/ Easypaisa number/);
  assert.ok(!checkoutMethodsNote(['easypaisa']).includes('IBAN'));
  assert.ok(checkout.includes('checkoutMethodsNote(availableMethods)'));
  assert.ok(!checkout.includes('Copy the IBAN, transfer the PKR amount'));
});

test('checkout success copy matches rail / Rs 0 promo', () => {
  assert.match(checkoutSuccessCopy('jazzcash', false), /JazzCash payment/);
  assert.match(checkoutSuccessCopy('easypaisa', false), /Easypaisa payment/);
  assert.match(checkoutSuccessCopy('bank', false), /bank transfer/);
  const zero = checkoutSuccessCopy('bank', true);
  assert.match(zero, /verify your promo checkout/);
  assert.ok(!zero.includes('bank transfer'));
  assert.ok(checkout.includes('checkoutSuccessCopy(selectedMethod'));
  assert.ok(checkout.includes("'Promo — nothing to pay'"));
});

test('checkout promo Enter applies; field errors are announced', () => {
  assert.match(checkout, /e\.key === 'Enter'.*applyPromo/);
  assert.ok(checkout.includes('aria-invalid={touched.email && !emailValid}'));
  assert.ok((checkout.match(/role="alert"/g) ?? []).length >= 5);
});

// ---------- pricing / landing honesty ----------
test('pricing: bank promised only with an IBAN, like checkout', () => {
  assert.ok(pricing.includes('setCheckoutBank(Boolean(d.iban?.trim()))'));
  assert.ok(pricing.includes('const hasBankDetails = checkoutBank ?? Boolean(settings.iban?.trim());'));
  assert.ok(!pricing.includes('d.bankName?.trim() && d.accountTitle'));
  assert.match(pricing, /Pay by the method shown at checkout/);
});

test('founding offer only when actually below the regular fee', () => {
  assert.equal(foundingOfferVisible(49900, 69900), true);
  assert.equal(foundingOfferVisible(69900, 69900), false);
  assert.equal(foundingOfferVisible(79900, 69900), false);
  assert.equal(foundingOfferVisible(49900, null), true);
  assert.equal(foundingOfferVisible(null, 69900), false);
  assert.ok(pricing.includes('foundingOfferVisible(sanePkrFee(settings.foundingFeePkr)'));
  assert.ok(landing.includes('foundingOfferVisible(sanePkrFee(settings.foundingFeePkr)'));
});

// ---------- pay page ----------
test('pay reference: required enforced, paste-bomb capped', () => {
  assert.match(payReferenceIssue('', true), /Enter the payment reference/);
  assert.equal(payReferenceIssue('', false), null);
  assert.equal(payReferenceIssue('FT123456', true), null);
  assert.match(payReferenceIssue('x'.repeat(121), true), /too long/);
  assert.ok(pay.includes('payReferenceIssue(reference, referenceRequired)'));
});

test('copy fallback: clipboard failure falls back, double failure is honest false', async () => {
  const doc = {
    createElement: () => ({ value: '', select() {} }),
    body: { appendChild() {}, removeChild() {} },
    execCommand: () => true,
  };
  assert.equal(await copyTextWithFallback('PK00', {
    clipboard: { writeText: async () => { throw new Error('blocked'); } }, doc,
  }), true);
  assert.equal(await copyTextWithFallback('PK00', { clipboard: null, doc: null }), false);
  assert.equal(await copyTextWithFallback('PK00', {
    clipboard: { writeText: async () => {} }, doc: null,
  }), true);
  assert.ok(pay.includes('copyTextWithFallback(value)'));
  assert.ok(pay.includes('Copy failed — please type the'));
  assert.ok(seller.includes('copyTextWithFallback(summary)'));
});

test('pay page: copy/Safepay state resets per link; demo method label resolves', () => {
  assert.ok(pay.includes("setCopyMsg('');"));
  assert.ok(pay.includes('setSafepayBusy(false);'));
  assert.ok(pay.includes('switch (payMethodKey(method))'));
});

// ---------- seller landing demo builder ----------
test('seller landing: copy failure spoken, Copied resets on edit, query URL accepted', () => {
  assert.ok(seller.includes('copyError'));
  assert.match(seller, /Copy failed — your browser blocked it/);
  assert.match(seller, /useEffect\(\(\) => \{ copySeqRef\.current \+= 1; setCopied\(false\); setCopyError\(''\); \}/); // 22ai seq guard
  assert.ok(seller.includes('normalizeWebsiteUrl(website'));
  assert.ok(!seller.includes('[\\w-]+(\\.[\\w-]+)'));
  assert.ok(seller.includes('disabled={!draft.trim()}'));
});

// ---------- client signup phone ----------
test('signup phone: short junk and Other-country glue rejected, real numbers pass', () => {
  assert.equal(isValidSignupPhone('12345', '+92'), false);
  assert.equal(isValidSignupPhone('555012', '+1'), false);
  assert.equal(isValidSignupPhone('3001234567', '+'), false);
  assert.equal(isValidSignupPhone('+92 300 1234567', '+'), true);
  assert.equal(isValidSignupPhone('0300 1234567', '+92'), true);
  assert.equal(normalizeSignupPhone('0300 1234567', '+92'), '+923001234567');
  assert.equal(isValidSignupPhone('9999999999', '+92'), false);
  assert.equal(isValidSignupPhone('call-me', '+92'), false);
  assert.ok(signup.includes('type="tel" inputMode="tel"'));
  assert.ok(signup.includes('City (optional)'));
  assert.ok(signup.includes('email.trim().toLowerCase()'));
});

// ---------- marketing calculator / unknown slug ----------
test('calculator: raw text parses clamped, decimals survive', () => {
  assert.equal(calculatorNumber('99.50', 100000), 99.5);
  assert.equal(calculatorNumber('', 100000), 0);
  assert.equal(calculatorNumber('abc', 100000), 0);
  assert.equal(calculatorNumber('999999', 100000), 100000);
  assert.equal(calculatorNumber('5.9', 10000, true), 5);
  assert.ok(marketing.includes("useState('599')"));
  assert.ok(marketing.includes("e.target.value.endsWith('.')"));
  assert.match(marketing, /That page does not exist/);
});

// ---------- index.html / assets ----------
test('seo icons are raster (WhatsApp/Facebook/iOS ignore SVG)', () => {
  assert.ok(indexHtml.includes('property="og:image" content="/og-image.png"'));
  assert.ok(indexHtml.includes('rel="apple-touch-icon" href="/apple-touch-icon.png"'));
  assert.ok(indexHtml.includes('summary_large_image'));
  assert.ok(existsSync(new URL('../public/og-image.png', import.meta.url)));
  assert.ok(existsSync(new URL('../public/apple-touch-icon.png', import.meta.url)));
});

// ---------- reference founder name never appears ----------
test('no reference founder name in public flow files', () => {
  for (const src of [checkout, pay, pricing, landing, seller, signup, marketing, indexHtml]) {
    assert.ok(!/afaq/i.test(src));
  }
});
