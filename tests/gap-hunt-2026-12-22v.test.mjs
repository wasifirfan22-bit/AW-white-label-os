// Gap-hunt 2026-12-22v (Task B): public client-facing pages
// (ClientSignup, PayPage, SellerLanding) fresh audit. Confirmed gaps:
//  1. ClientSignup draft industry was not whitelisted (country was) —
//     a corrupt/old draft sent an invalid BusinessType / blank select.
//  2. "Confirmation email sent" stayed disabled forever after editing
//     the email, so a corrected address could never be resent to.
//  3. Signup/demo fields had no length caps (paste-bomb), password had
//     no minLength hint, website inputs let mobile autocorrect mangle.
//  4. PayPage local links showed the raw stored method ("Pay by Card"
//     with no Setup-pending note); remote links used methodLabel.
//  5. Safepay FX rate rendered full float precision (Rs 278.123456/$1).
//  6. Pay reference input let mobile autocapitalise/autocorrect the
//     exact receipt code the seller must match; done state never
//     echoed the reference back to the payer.
//  7. SellerLanding demo was lost on reload / signup round-trip (no
//     draft), and editing fields after building silently mixed the
//     old demo with new contact details in the copied summary.
//  8. Unavailable seller page kept the previous seller's title/meta
//     description (white-label leak); loading/load-error unannounced.
// Run: node --test tests/gap-hunt-2026-12-22v.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const signup = read('src/views/ClientSignup.tsx');
const pay = read('src/views/PayPage.tsx');
const landing = read('src/views/SellerLanding.tsx');

test('signup draft industry is whitelisted like country', () => {
  assert.match(signup, /\['salon', 'clinic', 'restaurant', 'gym', 'other'\] as BusinessType\[\]\)\.includes\(savedDraft\?\.type/);
});

test('resend confirmation re-arms when the email is corrected', () => {
  assert.match(signup, /const resent = resentFor !== '' && resentFor === email\.trim\(\)\.toLowerCase\(\);/);
  assert.match(signup, /setResentFor\(email\.trim\(\)\.toLowerCase\(\)\);/);
  assert.doesNotMatch(signup, /setResent\(true\)/);
});

test('signup fields are capped and password/website hints are honest', () => {
  for (const cap of ['maxLength={120}', 'maxLength={80}', 'maxLength={254}', 'maxLength={32}', 'maxLength={2048}']) {
    assert.ok(signup.includes(cap), cap);
  }
  assert.match(signup, /minLength=\{6\} maxLength=\{128\}/);
  assert.match(signup, /inputMode="url" autoComplete="url" autoCapitalize="none" autoCorrect="off" spellCheck=\{false\}/);
});

test('pay page method label is unified for local and remote links', () => {
  assert.match(pay, /const method = methodLabel\(resolved\?\.kind === 'local' \? resolved\.link\.method : resolved\?\.link\.method \?\? ''\);/);
  assert.doesNotMatch(pay, /resolved\.link\.method : methodLabel/);
});

test('safepay FX rate shows at most two decimals', () => {
  assert.match(pay, /toLocaleString\('en-US', \{ maximumFractionDigits: 2 \}\)/);
});

test('pay reference survives mobile keyboard mangling and is echoed when done', () => {
  assert.match(pay, /aria-label="Payment reference"[\s\S]{0,200}?autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck=\{false\}/);
  // No silent truncation of the reference: the length guard must speak.
  assert.doesNotMatch(pay, /aria-label="Payment reference"[^>]*maxLength/);
  assert.match(pay, /Your payment reference: <strong>\{reference\.trim\(\)\}<\/strong>/);
});

test('pay loading and load-error states are announced', () => {
  assert.match(pay, /<p className="muted" role="status">Loading your payment link…<\/p>/);
  assert.match(pay, /\{loadError && <p className="err" role="alert">\{loadError\}<\/p>\}/);
});

test('seller landing demo survives reload via session draft', () => {
  assert.match(landing, /aw-seller-landing-demo:\$\{signupHash\}/);
  assert.match(landing, /window\.sessionStorage\.setItem\(draftKey/);
  assert.match(landing, /INDUSTRIES\.some\(\(i\) => i\.name === savedStr\('industry'\)\)/);
});

test('editing demo fields after building flags stale and blocks stale copy', () => {
  assert.match(landing, /const stale = built !== null && \(/);
  assert.match(landing, /if \(!built \|\| stale\) return;/);
  assert.match(landing, /disabled=\{stale\} onClick=\{copySummary\}/);
  assert.match(landing, /built\.contactName\.trim\(\)/);
  assert.doesNotMatch(landing, /(?<!built\.)contactName\.trim\(\) \? `Contact:/);
});

test('unavailable seller page clears previous seller title/meta', () => {
  assert.match(landing, /else if \(pageState === 'unavailable'\) \{\s*\n\s*applyPageSeo\(\{ title: 'Page not available'/);
  assert.match(landing, /<p className="muted" role="status">Loading…<\/p>/);
});

test('demo builder fields capped, phone keypad, chat input can shrink', () => {
  assert.match(landing, /type="tel" inputMode="tel" autoComplete="tel" maxLength=\{32\}/);
  assert.match(landing, /maxLength=\{500\} style=\{\{ flex: 1, minWidth: 0 \}\}/);
  assert.match(landing, /rows=\{2\} maxLength=\{500\}/);
});
