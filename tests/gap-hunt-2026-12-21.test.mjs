// Gap-hunt wave 2026-12-21: payment-link dead ends + chatbot edit UX.
// Run: node tests/gap-hunt-2026-12-21.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  payMethodKey, payDetailsReady, paymentLinkMethodIssue, manualPaymentIssue,
} from '../src/lib/paymentGuard.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

check('method key normalizes seller labels', () => {
  assert.equal(payMethodKey('Bank transfer'), 'bank');
  assert.equal(payMethodKey('JazzCash'), 'jazzcash');
  assert.equal(payMethodKey('Easypaisa'), 'easypaisa');
  assert.equal(payMethodKey('Other'), 'other');
});

check('bank link needs account number, bank name alone is not payable', () => {
  assert.equal(payDetailsReady('Bank', { payBankName: 'Meezan' }), false);
  // 2026-12-23ap: a filled-but-junk account number ('PK00 1234') is
  // no longer payable — same Settings rule; a real IBAN is.
  assert.equal(payDetailsReady('Bank', { payBankName: 'Meezan', payAccountNumber: 'PK00 1234' }), false);
  assert.equal(payDetailsReady('Bank', { payBankName: 'Meezan', payAccountNumber: 'PK56 MEZN 0001 2345 6789 0123' }), true);
  assert.match(paymentLinkMethodIssue('Bank', { payJazzcash: '0300' }), /bank account number in Settings/);
  assert.equal(paymentLinkMethodIssue('Bank', { payAccountNumber: 'PK56 MEZN 0001 2345 6789 0123' }), null);
});

check('jazzcash/easypaisa links need their own number, not any detail', () => {
  assert.match(paymentLinkMethodIssue('JazzCash', { payAccountNumber: 'PK00' }), /JazzCash number in Settings/);
  // 2026-12-23ap: the example numbers themselves are placeholders,
  // not payable details; real numbers pass.
  assert.match(paymentLinkMethodIssue('JazzCash', { payJazzcash: '0300 1234567' }), /example placeholder/);
  assert.equal(paymentLinkMethodIssue('JazzCash', { payJazzcash: '0321 9876543' }), null);
  assert.match(paymentLinkMethodIssue('Easypaisa', { payJazzcash: '0300' }), /Easypaisa number in Settings/);
  assert.match(paymentLinkMethodIssue('Easypaisa', { payEasypaisa: '0345 1234567' }), /example placeholder/);
  assert.equal(paymentLinkMethodIssue('Easypaisa', { payEasypaisa: '0345 9876543' }), null);
});

check('other links blocked, cash and safepay allowed', () => {
  assert.match(paymentLinkMethodIssue('Other', { payAccountNumber: 'PK00' }), /no way to pay/);
  assert.equal(paymentLinkMethodIssue('Cash', null), null);
  assert.equal(paymentLinkMethodIssue('Safepay', null), null);
  assert.equal(payDetailsReady('Cash', {}), true);
  assert.equal(payDetailsReady('Other', { payAccountNumber: 'PK00' }), false);
});

check('manual payment record needs client and positive amount', () => {
  assert.match(manualPaymentIssue('', '499'), /Add a client first/);
  assert.match(manualPaymentIssue('c1', '0'), /above 0/);
  assert.match(manualPaymentIssue('c1', ''), /above 0/);
  assert.equal(manualPaymentIssue('c1', '499'), null);
});

check('dashboard guards link creation and manual records', () => {
  const dash = read('src/views/Dashboard.tsx');
  assert.match(dash, /paymentLinkMethodIssue\(linkMethod, p\.state\.brand\)/);
  assert.match(dash, /manualPaymentIssue\(clientId, amount\)/);
  assert.match(dash, /Manual payment links use whole amounts/);
  assert.ok(!dash.includes('hasSellerPayDetails'), 'any-detail warning removed');
});

check('pay page uses the same guard (bank name alone not payable)', () => {
  const pay = read('src/views/PayPage.tsx');
  assert.match(pay, /payDetailsReady\(rawMethod/);
  assert.ok(!pay.includes('pay?.accountNumber || pay?.bankName'));
});

check('embed opens chat directly, no second click inside iframe', () => {
  const app = read('src/App.tsx');
  assert.match(app, /defaultOpen/);
  const widget = read('src/components/ChatWidget.tsx');
  assert.match(widget, /useState\(Boolean\(defaultOpen\)\)/);
});

check('builder preview greeting edits refresh first bubble only', () => {
  const widget = read('src/components/ChatWidget.tsx');
  assert.match(widget, /livePreview/);
  assert.match(widget, /messages\.length === 1 && messages\[0\]\.role === 'agent'/);
  const studio = read('src/components/AgentStudio.tsx');
  assert.match(studio, /livePreview/);
});

check('custom widget size widens chat box, not the closed pill', () => {
  const widget = read('src/components/ChatWidget.tsx');
  assert.match(widget, /const fabStyle: React\.CSSProperties = \{ background: shade, color: shadeText \};/);
});

check('bot builder save closes only after confirm, msg visible in modal and topbar', () => {
  const studio = read('src/components/AgentStudio.tsx');
  assert.match(studio, /const saved = await save\(\);\s*\n\s*if \(saved\) \{ setBotSnapshot\(null\); setBotOpen\(false\); \}/);
  assert.ok(!studio.includes('void save(); setBotOpen(false)'));
  assert.match(studio, /\{msg && <p className="ok" role="status">\{msg\}<\/p>\}/);
});

check('talk panel status is honest for draft/paused', () => {
  const studio = read('src/components/AgentStudio.tsx');
  assert.match(studio, /DRAFT — publish to go live/);
  assert.match(studio, /PAUSED — publish to go live again/);
  assert.ok(!studio.includes('READY</p>'));
});

console.log(`\n${passed} checks passed`);
