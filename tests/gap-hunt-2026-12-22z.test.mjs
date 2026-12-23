// Gap-hunt 2026-12-22z (batch B): owner dashboard + seller checkout.
// Confirmed gaps fixed:
//  1. Checkout full name accepted any non-empty text ("1", "123", a
//     500-char paste) as the seller name on the payment request.
//  2. Promo percent was never sanity-checked: a stale/hand-edited
//     150% row showed a negative total submitted as "Rs 0 with
//     promo"; -10% quietly raised the fee. Promo checks also raced:
//     Enter bypassed the busy button and editing the code mid-check
//     let the slower earlier response apply a discount for a code no
//     longer in the box.
//  3. Checkout CopyField had its own weaker copy: an execCommand
//     throw escaped with no "Copy failed" feedback (shared
//     copyTextWithFallback already existed). Receipt picker hid
//     .avif/.bmp files the receipt guard accepts. Real-mode submit
//     stored name/email/phone untrimmed while demo trimmed — the
//     account is claimed by exact email.
//  4. Owner IBAN field accepted "123456" / one-digit typos (shared
//     settings check only rejects short junk); sellers then sent
//     the yearly fee to a non-existent account. Now IBAN shape +
//     mod-97 checksum.
//  5. Verify was the one owner money action with no confirm — a
//     misclick activated the wrong seller for a year; Reject prompt
//     named nobody. Promo form kept expiry/max-uses/percent after
//     adding, silently attaching them to the next code. Pending
//     WhatsApp opened a blank chat instead of an honest
//     pending-verification message.
// Run: node --test tests/gap-hunt-2026-12-22z.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkoutNameIssue, sanePromoPercent } from '../src/lib/publicFlowGuard.ts';
import { isValidIban, ownerCheckoutDetailsIssue } from '../src/lib/ownerMoneyGuard.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const checkout = read('src/views/Checkout.tsx');
const owner = read('src/views/OwnerDashboard.tsx');

// ---- 1. checkout name ----

test('checkout name rejects junk and paste-bombs, accepts real names', () => {
  assert.ok(checkoutNameIssue(''));
  assert.ok(checkoutNameIssue('1'));
  assert.ok(checkoutNameIssue('123'));
  assert.ok(checkoutNameIssue('x'.repeat(81)));
  assert.equal(checkoutNameIssue('Abdul Wasif'), null);
  assert.equal(checkoutNameIssue('  Al-Noor Agency  '), null);
  assert.ok(checkout.includes('const nameIssue = checkoutNameIssue(name);'));
  assert.ok(checkout.includes('{touched.name && nameIssue &&'));
});

// ---- 2. promo percent + race ----

test('promo percent outside 1-100 is never honoured', () => {
  assert.equal(sanePromoPercent(150), null);
  assert.equal(sanePromoPercent(-10), null);
  assert.equal(sanePromoPercent(0), null);
  assert.equal(sanePromoPercent(null), null);
  assert.equal(sanePromoPercent(Number.NaN), null);
  assert.equal(sanePromoPercent(10), 10);
  assert.equal(sanePromoPercent(100), 100);
  // Wired in apply, draft re-check and submit re-validation.
  assert.equal((checkout.match(/sanePromoPercent\(rawPercent\)/g) ?? []).length, 3);
});

test('only the latest promo check may apply a discount', () => {
  assert.ok(checkout.includes('const promoSeqRef = useRef(0);'));
  assert.ok(checkout.includes('if (seq !== promoSeqRef.current) return;'));
  assert.ok(checkout.includes('seq !== promoSeqRef.current) return;'));
  // Editing/removing invalidates an in-flight check.
  assert.equal((checkout.match(/promoSeqRef\.current \+= 1;/g) ?? []).length, 3); // 22ai: edit during first check also invalidates
});

// ---- 3. copy / receipt picker / submit normalisation ----

test('checkout copy uses the shared fallback helper', () => {
  assert.ok(checkout.includes('const ok = await copyTextWithFallback(value);'));
  assert.ok(!checkout.includes("document.execCommand('copy')"));
});

test('receipt picker offers every type the guard accepts', () => {
  assert.ok(checkout.includes('image/avif,image/bmp,.pdf'));
});

test('real-mode submit stores trimmed name/email/phone like demo', () => {
  assert.ok(checkout.includes('name: name.trim(),\n        email: email.trim().toLowerCase(),\n        phone: phone.trim(),'));
});

// ---- 4. owner IBAN ----

test('IBAN shape + mod-97 checksum', () => {
  assert.equal(isValidIban('PK56 MEZN 0001 2345 6789 0123'), true);
  assert.equal(isValidIban('GB29NWBK60161331926819'), true);
  assert.equal(isValidIban('PK36MEZN0001234567890123'), false); // typo'd check digits
  assert.equal(isValidIban('123456'), false);
  assert.equal(isValidIban('PK00 XXXX 0000 0000 0000 0000'), false); // placeholder
  assert.equal(isValidIban(''), false);
});

test('owner settings refuse a junk/typo IBAN, accept a real one', () => {
  const blank = { bankName: '', accountTitle: '', iban: '', jazzcash: '', easypaisa: '', supportEmail: '' };
  assert.match(
    ownerCheckoutDetailsIssue({ ...blank, accountTitle: 'AW Tech Solutions', iban: '123456' }),
    /placeholder|IBAN looks wrong/,
  );
  assert.match(
    ownerCheckoutDetailsIssue({ ...blank, accountTitle: 'AW Tech Solutions', iban: 'PK36 MEZN 0001 2345 6789 0123' }),
    /IBAN looks wrong/,
  );
  assert.equal(
    ownerCheckoutDetailsIssue({ ...blank, bankName: 'Meezan Bank', accountTitle: 'AW Tech Solutions', iban: 'PK56 MEZN 0001 2345 6789 0123' }),
    null,
  );
  // No bank details at all stays allowed (methods hidden, honest).
  assert.equal(ownerCheckoutDetailsIssue(blank), null);
});

// ---- 5. owner verify/reject/promo-form/pending WhatsApp ----

test('verify confirms seller, email and amount before activating', () => {
  assert.ok(owner.includes('Verify payment from ${r.name} (${r.email})'));
  assert.ok(owner.includes('Only confirm if the money is received.'));
  assert.ok(owner.includes('Reject payment request from ${r.name} (${r.email})'));
});

test('promo form fully clears after adding, both modes', () => {
  assert.equal((owner.match(/setPromoExpiryInput\(''\);/g) ?? []).length, 2);
  assert.equal((owner.match(/setPromoMaxUsesInput\(''\);/g) ?? []).length, 2);
  assert.equal((owner.match(/setPromoPercentInput\('10'\);/g) ?? []).length, 2);
});

test('pending WhatsApp is prefilled and honest about verification', () => {
  assert.ok(owner.includes('pending owner verification — your account activates only after the payment is verified'));
  assert.ok(!owner.includes('href={waLink(r.phone)}'));
});
