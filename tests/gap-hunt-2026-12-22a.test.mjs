// Gap-hunt 2026-12-22a (seller flow): duplicate contact/prospect
// emails, dead payment links still sendable + refunded/disputed pay
// page dead-end, white-label name leak on Safepay pay page, checkout
// IBAN copy on JazzCash/Easypaisa, junk phone/price/logo/website,
// owner extras silently clamped to $0, waitlist false success,
// double-submit support/prospect/webhook/calendar actions.
// Run: node tests/gap-hunt-2026-12-22a.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  checkoutPayInstruction, checkoutPhoneValid, checkoutSendInstruction,
  duplicateClientEmailIssue, duplicateProspectEmailIssue, logoUrlIssue,
  monthlyPriceIssue, normalizeWebsiteUrl, ownerExtrasIssue,
  payLinkStatusNotice, paymentLinkSendable, paymentLinkStatusLabel,
} from '../src/lib/sellerFlowGuard.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const dash = read('../src/views/Dashboard.tsx');
const checkout = read('../src/views/Checkout.tsx');
const payPage = read('../src/views/PayPage.tsx');
const portal = read('../src/views/ClientPortal.tsx');
const signup = read('../src/views/ClientSignup.tsx');
const owner = read('../src/views/OwnerDashboard.tsx');
const aiHome = read('../src/views/AIHome.tsx');

// ---------- duplicate emails ----------
check('duplicate client contact email blocked, own edit allowed', () => {
  const clients = [{ id: 'c1', businessName: 'Bright Salon', contactEmail: 'Owner@Bright.com' }];
  assert.match(duplicateClientEmailIssue(clients, 'owner@bright.com') ?? '', /Bright Salon/);
  assert.equal(duplicateClientEmailIssue(clients, 'owner@bright.com', 'c1'), null);
  assert.equal(duplicateClientEmailIssue(clients, 'other@bright.com'), null);
  assert.equal(duplicateClientEmailIssue(clients, ''), null);
  assert.ok(dash.includes('duplicateClientEmailIssue(p.state.clients, contactEmail, editingId)'));
});

check('duplicate prospect email blocked', () => {
  const prospects = [{ businessName: 'City Gym', email: 'gym@example.com' }];
  assert.match(duplicateProspectEmailIssue(prospects, 'GYM@example.com') ?? '', /City Gym/);
  assert.equal(duplicateProspectEmailIssue(prospects, 'new@example.com'), null);
  assert.ok(dash.includes('duplicateProspectEmailIssue(p.state.prospects, email)'));
});

// ---------- payment link status ----------
check('only active payment links are sendable', () => {
  assert.equal(paymentLinkSendable('active'), true);
  for (const st of ['claimed', 'paid', 'cancelled', 'refunded', 'disputed', '']) {
    assert.equal(paymentLinkSendable(st), false, st);
  }
  assert.ok(dash.includes('paymentLinkSendable(link.status)'));
  assert.equal(paymentLinkStatusLabel('claimed'), 'Client says paid — verify it');
});

check('pay page explains refunded/disputed/unknown instead of dead page', () => {
  assert.match(payLinkStatusNotice('refunded').text, /refunded/i);
  assert.match(payLinkStatusNotice('disputed').text, /disputed/i);
  assert.match(payLinkStatusNotice('whatever').text, /not open for payment/i);
  assert.equal(payLinkStatusNotice('active'), null);
  assert.ok(payPage.includes('payLinkStatusNotice(status)'));
});

check('pay page never names the platform company to the seller client', () => {
  assert.ok(!payPage.includes('AW Tech Solutions'));
  assert.ok(payPage.includes('settles in PKR to the platform provider first'));
});

check('portal payment links explain claimed/paid/dead states', () => {
  assert.ok(portal.includes('clientPaymentStatusLabel(l.status)')); // 22aj client-words label
  assert.ok(portal.includes('Please do not pay again'));
  assert.ok(portal.includes('not open for payment'));
});

// ---------- checkout copy + phone ----------
check('checkout instructions name the selected method', () => {
  assert.match(checkoutPayInstruction('jazzcash', 'Rs 69,900'), /JazzCash/);
  assert.ok(!checkoutPayInstruction('jazzcash', 'Rs 69,900').includes('IBAN'));
  assert.match(checkoutPayInstruction('easypaisa', 'Rs 69,900'), /Easypaisa/);
  assert.match(checkoutPayInstruction('bank', 'Rs 69,900'), /IBAN/);
  assert.match(checkoutSendInstruction('bank', 'Rs 69,900'), /Copy the IBAN exactly/);
  assert.match(checkoutSendInstruction('jazzcash', 'Rs 69,900'), /JazzCash number/);
  assert.ok(checkout.includes('checkoutPayInstruction(selectedMethod'));
  assert.ok(checkout.includes('checkoutSendInstruction(selectedMethod'));
});

check('checkout phone rejects placeholders, accepts real numbers', () => {
  assert.equal(checkoutPhoneValid('+92 300 1234567'), true);
  assert.equal(checkoutPhoneValid('+44 20 7946 0958'), true);
  assert.equal(checkoutPhoneValid('0000000000'), false);
  assert.equal(checkoutPhoneValid('1234567890'), false);
  assert.equal(checkoutPhoneValid('call me maybe'), false);
  assert.equal(checkoutPhoneValid('0300123'), false);
  assert.ok(checkout.includes('checkoutPhoneValid(phone)'));
  assert.ok(checkout.includes('receiptFileIssue('), 'receipt guard wired (empty-file copy lives in publicFlowGuard, tested in 22m)');
});

// ---------- website / price / logo / owner extras ----------
check('website www. accepted and normalised, junk rejected', () => {
  assert.deepEqual(normalizeWebsiteUrl('www.bright.com'), { ok: true, value: 'https://www.bright.com' });
  assert.deepEqual(normalizeWebsiteUrl('https://g.page/abc/review'), { ok: true, value: 'https://g.page/abc/review' });
  assert.equal(normalizeWebsiteUrl('').ok, true);
  assert.equal(normalizeWebsiteUrl('javascript:alert(1)').ok, false);
  assert.equal(normalizeWebsiteUrl('localhost').ok, false);
  assert.equal(normalizeWebsiteUrl('not a site.com').ok, false);
  assert.ok(signup.includes('normalizeWebsiteUrl(website'));
  assert.ok(dash.includes("normalizeWebsiteUrl(reviewUrl, 'Google review link')"));
});

check('monthly price never silently clamps to $0', () => {
  assert.equal(monthlyPriceIssue('499'), null);
  assert.equal(monthlyPriceIssue('0'), null);
  assert.equal(monthlyPriceIssue('49.99'), null);
  assert.match(monthlyPriceIssue('') ?? '', /Enter the monthly price/);
  assert.match(monthlyPriceIssue('-5') ?? '', /\$0 or more/);
  assert.match(monthlyPriceIssue('999999') ?? '', /too large/);
  assert.ok(dash.includes('monthlyPriceIssue(price)'));
  assert.ok(!dash.includes('Math.max(0, Number(price) || 0)'));
});

check('logo URL must be https image or uploaded raster', () => {
  assert.equal(logoUrlIssue(''), null);
  assert.equal(logoUrlIssue('https://cdn.example.com/logo.png'), null);
  assert.equal(logoUrlIssue('data:image/png;base64,AAAA'), null);
  assert.match(logoUrlIssue('http://example.com/logo.png') ?? '', /https/);
  assert.match(logoUrlIssue('javascript:alert(1)') ?? '', /https/);
  assert.ok(dash.includes('logoUrlIssue(logoUrl)'));
});

check('owner extras never silently clamp to $0 or into range', () => {
  assert.equal(ownerExtrasIssue('5', '1', '10'), null);
  assert.match(ownerExtrasIssue('0', '1', '10') ?? '', /Phone number price/);
  assert.match(ownerExtrasIssue('', '1', '10') ?? '', /Phone number price/);
  assert.match(ownerExtrasIssue('5', 'junk', '10') ?? '', /Custom domain price/);
  assert.match(ownerExtrasIssue('5', '1', '150') ?? '', /Affiliate commission/);
  assert.ok(owner.includes('ownerExtrasIssue(phonePrice, domainPrice, affiliatePercent)'));
  assert.ok(!owner.includes('Math.max(0, Number(phonePrice)'));
  assert.ok(dash.includes('PhoneBillingPanel'), 'phone billing behind Advanced details');
  assert.ok(dash.includes('advanced-phone-billing'), 'rates off the setup path');
});

// ---------- false success / double-submit wiring ----------
check('community waitlist never claims joined without a handler', () => {
  assert.ok(dash.includes('Waitlist signup is unavailable in this preview — nothing was joined.'));
  assert.ok(dash.includes('await p.onJoinCommunity?.()'));
});

check('support sends are latched in portal and seller inbox', () => {
  assert.ok(portal.includes('supportLatchRef'));
  assert.ok(portal.includes('supportFailed'));
  assert.ok(dash.includes('replyingId'));
});

check('prospect/webhook/calendar/settings actions are latched + honest', () => {
  assert.ok(dash.includes('addingProspectRef'));
  assert.ok(dash.includes('busyProspectId'));
  assert.ok(dash.includes('addingWebhookRef'));
  assert.ok(dash.includes('deliver every event twice'));
  assert.ok(dash.includes('bookingBusyId'));
  assert.ok(dash.includes('settingsSavingRef'));
  assert.ok(dash.includes('savedFailed'));
});

check('payment cancel confirms, verify latches, manual card/paypal disabled', () => {
  assert.ok(dash.includes('Cancel this payment link'));
  assert.ok(dash.includes('cancellingLinkIds'));
  assert.ok(dash.includes('verifyingRecordIds'));
  assert.ok(dash.includes('Card (Stripe) — Setup pending, not available yet'));
});

check('client edit scrolls to form; copy message not duplicated', () => {
  assert.ok(dash.includes('clientFormRef'));
  assert.ok(dash.includes('scrollIntoView'));
  assert.ok(dash.includes('linkMsg'));
});

check('form builder never creates an agent for a ghost client', () => {
  assert.ok(dash.includes('effectiveClientId'));
  assert.ok(dash.includes('No clients yet — add one in Clients'));
});

check('agents card says Created, guided labels match agent type', () => {
  assert.ok(!dash.includes('Created {a.createdAt'), 'created date off clean agent card');
  assert.ok(!dash.includes('Last updated {a.createdAt'));
  assert.ok(aiHome.includes("'Create Call Agent'"));
  assert.ok(aiHome.includes('What should we call your agent?'));
  assert.ok(aiHome.includes('Replace your edited goal text'));
});

check('client signup only asks email confirmation when required', () => {
  assert.ok(signup.includes('needsEmailConfirm'));
  assert.ok(signup.includes('wait for the seller’s approval'));
});

console.log(`\n${passed} checks passed`);
