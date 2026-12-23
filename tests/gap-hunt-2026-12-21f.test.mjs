// Gap-hunt wave 2026-12-21 (sixth run): Payments tab was the last tab
// whose half-typed forms (manual record + payment-link creator) were
// lost on tab switch / reload. Both now autosave as a seller-keyed tab
// draft, like Clients/Prospects/Support. Bank details are never stored.
// Run: node tests/gap-hunt-2026-12-21f.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dash = read('src/views/Dashboard.tsx');
const pay = dash.slice(dash.indexOf('function PaymentsTab'), dash.indexOf('function BillingTab'));

check('payments tab receives the seller draft id like other tabs', () => {
  assert.ok(dash.includes("<PaymentsTab {...eff} draftId={sellerIdForLink || sellerEmail || 'demo'} />"));
});

check('both payment forms restore from the tab draft', () => {
  assert.ok(pay.includes("loadTabDraft('payments-forms', draftId)"));
  for (const k of ['label', 'amount', 'linkLabel', 'linkAmount']) {
    assert.ok(pay.includes(`payStr('${k}'`), `${k} restored`);
  }
  assert.ok(pay.includes("payClient('clientId')") && pay.includes("payClient('linkClientId')"));
  assert.ok(pay.includes("manualMethod('method')") && pay.includes("payMethod('linkMethod')"));
});

check('restored values are validated, never trusted blindly', () => {
  assert.ok(pay.includes('p.state.clients.some((c) => c.id === v)'), 'deleted client falls back to first client');
  assert.ok(pay.includes('PAY_METHODS.includes('), 'unknown method falls back to Bank');
  assert.ok(pay.includes("savedPay?.status === 'Pending' ? 'Pending' : 'Paid'"));
});

check('draft autosaves on change and clears when back to defaults', () => {
  assert.ok(pay.includes("saveTabDraft('payments-forms', draftId, {"));
  assert.ok(pay.includes("amount === '499' && linkAmount === '499'"));
  assert.ok(pay.includes('clientId === firstClient && linkClientId === firstClient'));
});

check('no bank/payment details are persisted in the draft', () => {
  const saveBlock = pay.slice(pay.indexOf("saveTabDraft('payments-forms'"), pay.indexOf('}, empty);'));
  for (const banned of ['payBankName', 'payAccountNumber', 'payJazzcash', 'payEasypaisa', 'iban']) {
    assert.ok(!saveBlock.toLowerCase().includes(banned.toLowerCase()), `${banned} must not be in the draft`);
  }
});

console.log(`\n${passed} checks passed`);
