// Overnight wave-2 fixes: CSV formula injection (AIHome exportList),
// botLeadCapture === false on the voice test call, and Checkout country
// silent-data-loss + duplicate-submit guard.
// Run: node tests/overnight-wave2.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const aiHome = src('src/views/AIHome.tsx');
const testCall = src('src/views/TestCall.tsx');
const checkout = src('src/views/Checkout.tsx');

// ---- 1. AIHome CSV export ----

// Extract the pure csvCell helper and exercise it directly (AIHome.tsx is
// JSX, so it cannot be imported by node; the helper itself is plain TS
// with only a type annotation to strip).
function loadCsvCell() {
  const m = aiHome.match(/export function csvCell\(value: string\): string \{[\s\S]*?\n\}/);
  assert.ok(m, 'csvCell helper exists in AIHome.tsx');
  const js = m[0].replace('export function csvCell(value: string): string', 'function csvCell(value)');
  return new Function(`${js}; return csvCell;`)();
}
const csvCell = loadCsvCell();

check('csvCell neutralises formula-leading cells with an apostrophe', () => {
  for (const lead of ['=', '+', '-', '@', '\t', '\r']) {
    assert.equal(csvCell(`${lead}2+2`), `"'${lead}2+2"`, `lead ${JSON.stringify(lead)}`);
  }
  assert.equal(csvCell('=HYPERLINK("http://evil.example","x")'), `"'=HYPERLINK(""http://evil.example"",""x"")"`);
});

check('csvCell quotes every field and doubles embedded quotes', () => {
  assert.equal(csvCell('Rose Salon'), '"Rose Salon"');
  assert.equal(csvCell('a"b'), '"a""b"');
  assert.equal(csvCell('a,b'), '"a,b"');
  assert.equal(csvCell(''), '""');
  assert.equal(csvCell('line1\nline2'), '"line1\nline2"');
});

check('exportList routes header and every result field through csvCell', () => {
  const m = aiHome.match(/function exportList\(\) \{[\s\S]*?\n  \}/);
  assert.ok(m, 'exportList exists');
  assert.match(m[0], /\['Business Name', 'Email', 'Industry'\]\.map\(csvCell\)/);
  assert.match(m[0], /\[r\.businessName, r\.email, r\.industry\]\.map\(csvCell\)/);
  // No hand-rolled quoting left that could skip a field.
  assert.doesNotMatch(m[0], /replace\(\/"\/g/);
});

// ---- 2. TestCall botLeadCapture === false ----

check('TestCall booking intent checks botLeadCapture === false before collecting', () => {
  const bookingAt = testCall.indexOf('if (isBookingIntent(text))');
  const offAt = testCall.indexOf('agent.botLeadCapture === false');
  const collectAt = testCall.indexOf("collectingRef.current = { fields, index: firstMissing, purpose: 'booking' }");
  assert.ok(bookingAt !== -1 && offAt > bookingAt, 'lead-capture-off branch inside booking intent');
  assert.ok(collectAt > offAt, 'off branch runs before field collection starts');
  // The off branch returns, so collection cannot start when it is off.
  const offBranch = testCall.slice(offAt, collectAt);
  assert.match(offBranch, /return;/);
  assert.doesNotMatch(offBranch, /collectingRef\.current\s*=/);
  assert.doesNotMatch(offBranch, /fieldPrompt/);
});

check('TestCall lead-capture-off reply is informational, no callback promise', () => {
  const offAt = testCall.indexOf('agent.botLeadCapture === false');
  const collectAt = testCall.indexOf("collectingRef.current = { fields, index: firstMissing, purpose: 'booking' }");
  const offBranch = testCall.slice(offAt, collectAt);
  assert.match(offBranch, /can't take booking details on this call/);
  assert.match(offBranch, /answer questions about/);
  assert.doesNotMatch(offBranch, /call you back|will confirm|booking request is noted/i);
});

check('TestCall lead-capture-off offers transferPhone, else direct contact', () => {
  const offAt = testCall.indexOf('agent.botLeadCapture === false');
  const collectAt = testCall.indexOf("collectingRef.current = { fields, index: firstMissing, purpose: 'booking' }");
  const offBranch = testCall.slice(offAt, collectAt);
  assert.match(offBranch, /agent\.transferPhone/);
  assert.match(offBranch, /contact \$\{client\.businessName\} directly on \$\{transferPhone\}/);
  assert.match(offBranch, /contact \$\{client\.businessName\} directly\./);
});

check('TestCall default (undefined/true) booking collection unchanged', () => {
  assert.match(testCall, /const fields = enabledFields\(agent\);/);
  assert.match(testCall, /let's get you booked/);
  // Only an explicit false disables capture — no truthiness check that
  // would also block the undefined default.
  assert.doesNotMatch(testCall, /!agent\.botLeadCapture/);
});

// ---- 3. Checkout country + duplicate submit ----

check('Checkout no longer collects a country it cannot save', () => {
  // Neither submit path (submitPaymentRequest / onDemoSubmit) accepts a
  // country, so the field is removed rather than silently dropped.
  assert.doesNotMatch(checkout, /COUNTRIES/);
  assert.doesNotMatch(checkout, /const \[country/);
  assert.doesNotMatch(checkout, /aria-label="Country"/);
  assert.doesNotMatch(checkout, /\bcountry\b/i);
});

check('Checkout submit has a synchronous duplicate-submit latch', () => {
  assert.match(checkout, /const submittingRef = useRef\(false\);/);
  assert.match(checkout, /if \(submittingRef\.current\) return;[\s\S]{0,300}?if \(!totalZero && \(!selectedMethod \|\| !receipt\)\) return;/);
  assert.match(checkout, /submittingRef\.current = true;/);
  // Latch flips before any await, so a second click in the same tick
  // (before the disabled state re-renders) cannot re-enter.
  const submitAt = checkout.indexOf('async function submit()');
  const latchAt = checkout.indexOf('submittingRef.current = true;', submitAt);
  const awaitAt = checkout.indexOf('await ', submitAt);
  assert.ok(latchAt !== -1 && awaitAt !== -1 && latchAt < awaitAt);
});

check('Checkout latch releases only on retryable paths, stays on success', () => {
  const releases = checkout.match(/submittingRef\.current = false;/g) ?? [];
  // promo re-check error, promo invalid, promo changed, submit error,
  // thrown submit wrapper (22ai).
  assert.equal(releases.length, 5);
  const step3At = checkout.indexOf('setStep(3);');
  const lastReleaseAt = checkout.lastIndexOf('submittingRef.current = false;');
  assert.ok(lastReleaseAt < step3At, 'no release after success');
});

check('Checkout submit button disabled while submitting', () => {
  assert.match(checkout, /const step2Valid = \(totalZero \|\| \(Boolean\(selectedMethod\) && Boolean\(receipt\)\)\) && !submitting;/);
  assert.match(checkout, /disabled=\{!step2Valid\} onClick=\{submit\}/);
  assert.match(checkout, /submitting \? 'Submitting…' : 'Submit payment request'/);
});

// ---- House rules on the touched files ----

check('no founder/reference name in touched views', () => {
  for (const [name, s] of [['AIHome', aiHome], ['TestCall', testCall], ['Checkout', checkout]]) {
    assert.doesNotMatch(s, /Wasif|Afaq/i, name);
  }
});

console.log(`\n${passed} checks passed`);
