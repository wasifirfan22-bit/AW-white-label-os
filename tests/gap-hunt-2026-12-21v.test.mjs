// Gap-hunt batch A 2026-12-21v (seller flow):
// 1. wa.me links from local-format numbers were dead (0300… stayed
//    0300…, +92 0300… stayed 920300…). waDigits now normalizes safe
//    transforms only and returns '' for junk/ambiguous local numbers
//    so the UI hides the button instead of opening a dead link.
// 2. PayPage headline showed $PKR-amount for a Safepay link without a
//    USD snapshot. payLinkAmountLabel shows the Rs card charge.
// 3. Agents-list menu Publish bypassed Studio greeting/knowledge
//    validation. Both now share publishIssue().
// 4. Double-submit duplicates: create payment link, record manual
//    payment and add client had no in-flight latch (labels clear only
//    after the async save), so double-click created duplicates.
// Run: node tests/gap-hunt-2026-12-21v.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { waDigits } from '../src/lib/clientShare.ts';
import { payLinkAmountLabel } from '../src/lib/paymentGuard.ts';
import { publishIssue } from '../src/lib/knowledge.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const dash = read('src/views/Dashboard.tsx');
const owner = read('src/views/OwnerDashboard.tsx');
const studio = read('src/components/AgentStudio.tsx');
const payPage = read('src/views/PayPage.tsx');

// ---- 1. waDigits ----
check('PK local mobile 03xx -> 92…', () => {
  assert.equal(waDigits('0300 1234567'), '923001234567');
  assert.equal(waDigits('0333-1234567'), '923331234567');
  assert.equal(waDigits('(0300) 123 4567'), '923001234567');
});

check('+92 with trunk 0 -> 92 without 0; 00 prefix stripped', () => {
  assert.equal(waDigits('+92 0300 1234567'), '923001234567');
  assert.equal(waDigits('0092 300 1234567'), '923001234567');
  assert.equal(waDigits('0092 0300 1234567'), '923001234567');
  assert.equal(waDigits('0044 20 7946 0958'), '442079460958');
});

check('already international unchanged', () => {
  assert.equal(waDigits('+92 300 1234567'), '923001234567');
  assert.equal(waDigits('923001234567'), '923001234567');
  assert.equal(waDigits('+1 555 000 0000'), '15550000000');
  assert.equal(waDigits('+44 20 7946 0958'), '442079460958');
  assert.equal(waDigits('+971 50 123 4567'), '971501234567');
});

check('ambiguous non-PK local / junk / short -> empty (no dead link)', () => {
  assert.equal(waDigits('07123 456789'), ''); // UK local: country not guessed
  assert.equal(waDigits('050 123 4567'), ''); // UAE local
  assert.equal(waDigits('042 3577 1234'), ''); // PK landline, not a mobile
  assert.equal(waDigits('12345'), '');
  assert.equal(waDigits(''), '');
  assert.equal(waDigits('abc'), '');
  assert.equal(waDigits('+92 300 1234567 ext 999999'), '923001234567'); // extension stripped, base number kept (2026-12-22x)
});

check('owner waLink hides on junk; notify never marks unusable number', () => {
  assert.ok(owner.includes("if (!intl) return '';"));
  assert.ok(owner.includes('if (!waDigits(r.phone))'));
  assert.ok(owner.includes('Nothing was sent.'));
  // Every owner WhatsApp anchor is guarded by waDigits now.
  const anchors = owner.match(/href=\{waLink\(/g) ?? [];
  const guarded = owner.match(/waDigits\([^)]*\)[^<]*<a[^>]*href=\{waLink\(/g) ?? [];
  assert.equal(guarded.length, anchors.length, `${guarded.length}/${anchors.length} guarded`);
});

check('seller-side sites keep length guard (empty hides button)', () => {
  assert.ok(dash.includes('const canWhatsApp = Boolean(waDigits(waTo));'));
  assert.ok(dash.includes('waDigits(b.phone).length >= 7'));
  assert.ok(studio.includes('waDigits(l.phone).length >= 7'));
});

// ---- 2. PayPage amount label ----
check('Safepay with USD snapshot: USD headline', () => {
  assert.equal(
    payLinkAmountLabel({ method: 'Safepay', amountPkr: 139720, amountUsdMinor: 49900, amountPkrMinor: 13972000 }),
    '$499.00',
  );
  assert.equal(
    payLinkAmountLabel({ method: 'safepay', amountPkr: 28000, amountUsdMinor: 10050 }),
    '$100.50',
  );
});

check('Safepay without USD snapshot: Rs charge, never $PKR', () => {
  const label = payLinkAmountLabel({ method: 'Safepay', amountPkr: 139720 });
  assert.equal(label, 'Rs 139,720 charged by card (USD price not recorded)');
  assert.ok(!label.includes('$'));
  assert.equal(
    payLinkAmountLabel({ method: 'safepay', amountPkr: 139720, amountUsdMinor: null, amountPkrMinor: 13972050 }),
    'Rs 139,720.50 charged by card (USD price not recorded)',
  );
  assert.equal(
    payLinkAmountLabel({ method: 'Safepay', amountPkr: 0, amountUsdMinor: null }),
    'Amount to confirm with your seller',
  );
});

check('manual links unchanged: amountPkr holds USD', () => {
  assert.equal(payLinkAmountLabel({ method: 'Bank', amountPkr: 499 }), '$499');
  assert.equal(payLinkAmountLabel({ method: 'JazzCash', amountPkr: 250 }), '$250');
});

check('PayPage headline uses the shared label, no $PKR fallback left', () => {
  assert.ok(payPage.includes('payLinkAmountLabel({ method: rawMethod, amountPkr: amount, amountUsdMinor: safepayUsdMinor, amountPkrMinor: safepayPkrMinor })'));
  assert.ok(!payPage.includes('isSafepay && safepayUsdMinor !== null ? formatUsdMinor'));
});

// ---- 3. Publish validation ----
check('publishIssue: greeting and knowledge both required', () => {
  assert.match(publishIssue({ firstMessage: '', knowledge: 'Q: Hours? A: 9-5' }), /greeting/);
  assert.match(publishIssue({ firstMessage: '  ', knowledge: 'x' }), /greeting/);
  assert.match(publishIssue({ firstMessage: 'Hello', knowledge: '' }), /knowledge/);
  assert.match(publishIssue({ firstMessage: 'Hello', knowledge: '\n \n' }), /knowledge/);
  assert.equal(publishIssue({ firstMessage: 'Hello', knowledge: 'Q: Hours? A: 9-5' }), null);
  assert.equal(publishIssue({ firstMessage: 'Hello', knowledge: 'Haircut Rs 500' }), null);
});

check('publishIssue: enabled KB source counts, disabled/empty does not', () => {
  assert.equal(publishIssue({
    firstMessage: 'Hello', knowledge: '',
    sources: [{ enabled: true, content: 'Open 9-5' }],
  }), null);
  assert.match(publishIssue({
    firstMessage: 'Hello', knowledge: '',
    sources: [{ enabled: false, content: 'Open 9-5' }, { enabled: true, content: '  ' }],
  }), /knowledge/);
});

check('menu Publish and Studio Publish share publishIssue', () => {
  assert.ok(studio.includes('return publishIssue({ firstMessage, knowledge, sources: mySources });'));
  assert.ok(dash.includes("import { publishIssue } from '../lib/knowledge';"));
  assert.ok(dash.includes('const problem = publishIssue({ firstMessage: a.firstMessage || a.greeting, knowledge: a.knowledge, sources: p.state.knowledgeSources.filter((src) => src.agentId === a.id) });'));
  assert.ok(dash.includes('was not published. ${problem} Open Edit Agent to fix it, then publish.'));
  // Validation runs before the status change in the menu handler.
  const menu = dash.slice(dash.indexOf('const problem = publishIssue'));
  assert.ok(menu.indexOf('if (problem)') < menu.indexOf("onSetAgentStatus(a.id, 'active')"));
});

// ---- 4. Double-submit latches ----
check('add/edit client: latch + disabled button, released in finally', () => {
  assert.ok(dash.includes('if (savingClientRef.current) return;'));
  assert.ok(dash.includes('disabled={savingClient}'));
  assert.equal((dash.match(/savingClientRef\.current = false;/g) ?? []).length, 3); // add + edit + thrown-save release (19:23 wave)
});

check('record manual payment: latch + disabled button', () => {
  assert.ok(dash.includes('if (recordingPaymentRef.current) return;'));
  assert.ok(dash.includes('disabled={recordingPayment}'));
  assert.ok(dash.includes('recordingPaymentRef.current = false;'));
});

check('create payment link (Safepay + manual): latch + disabled button', () => {
  assert.ok(dash.includes('if (creatingLinkRef.current) return;'));
  assert.ok(dash.includes('disabled={creatingLink}'));
  // Latch set in both branches, released in both finally blocks.
  assert.equal((dash.match(/creatingLinkRef\.current = true;/g) ?? []).length, 2);
  assert.equal((dash.match(/creatingLinkRef\.current = false;/g) ?? []).length, 2);
});

console.log(`\n${passed} checks passed`);
