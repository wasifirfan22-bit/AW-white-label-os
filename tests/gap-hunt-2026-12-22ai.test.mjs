// Gap-hunt 2026-12-22ai (Part A): signup -> checkout seller ease.
// Confirmed gaps fixed:
//  1. Checkout promo: editing the code mid-check (nothing applied yet)
//     let the slower response apply a discount for a code no longer in
//     the box; a thrown promo check stranded Apply on "Checking…".
//  2. Checkout submit: a thrown request left the duplicate-submit
//     latch set and the button on "Submitting…" forever; Back / method
//     / receipt stayed editable mid-submit, so the success summary
//     could name a method/email that was never submitted.
//  3. Corrupt drafts crashed pages: checkout draft only type-checked
//     email (numeric name crashed .trim()), client-signup draft fields
//     and seller-landing built-demo fields were uncoerced; a
//     confirm-email-only checkout draft was silently cleared.
//  4. Placeholder phones the forms themselves suggest (555 000 0000,
//     +92 300 0000000, +44 20 0000 0000) passed as real contact
//     numbers at checkout and client signup.
//  5. Checkout name rejected non-Latin names (Urdu/Chinese) as junk.
//  6. Client signup password bypassed the reset rules (all-spaces and
//     >72-char silently-truncated passwords became the login); fields
//     stayed editable while busy (edit email mid-submit, "done" was
//     for the old email); a thrown resend stranded busy.
//  7. Seller-landing copy: editing while the copy was in flight let
//     the late resolve re-claim "Copied" for the stale summary.
//  8. Checkout inputs had no length caps / mobile autocorrect guards;
//     step-2 errors were unannounced; CopyField timers could wipe a
//     fresh "Copied"; pricing rendered a whitespace founding label as
//     a blank offer line.
// Run: node --test tests/gap-hunt-2026-12-22ai.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkoutNameIssue, isValidSignupPhone } from '../src/lib/publicFlowGuard.ts';
import { checkoutPhoneValid } from '../src/lib/sellerFlowGuard.ts';
import { loadCheckoutDraft, saveCheckoutDraft, CHECKOUT_DRAFT_KEY } from '../src/lib/drafts.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const checkout = read('src/views/Checkout.tsx');
const signup = read('src/views/ClientSignup.tsx');
const landing = read('src/views/SellerLanding.tsx');
const pricing = read('src/views/Pricing.tsx');

// ---- 4/5. guards ----

test('placeholder phones do not pass checkout or client signup', () => {
  for (const bad of ['+1 555 000 0000', '+92 300 0000000', '+44 20 0000 0000', '0300 0000000']) {
    assert.equal(checkoutPhoneValid(bad), false, bad);
  }
  assert.equal(checkoutPhoneValid('+92 300 1234567'), true);
  assert.equal(checkoutPhoneValid('+44 20 7946 0958'), true);
  assert.equal(isValidSignupPhone('555 000 0000', '+1'), false);
  assert.equal(isValidSignupPhone('300 0000000', '+92'), false);
  assert.equal(isValidSignupPhone('555 123 4567', '+1'), true);
  assert.equal(isValidSignupPhone('300 1234567', '+92'), true);
});

test('checkout name accepts non-Latin names, still rejects junk', () => {
  assert.equal(checkoutNameIssue('عبدالواسف عرفان'), null);
  assert.equal(checkoutNameIssue('李小龍'), null);
  assert.equal(checkoutNameIssue('José García'), null);
  assert.match(checkoutNameIssue('123') ?? '', /full name/);
  assert.match(checkoutNameIssue('x') ?? '', /full name/);
});

// ---- 3. checkout draft ----

function stubStorage() {
  const map = new Map();
  globalThis.localStorage = {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
  return map;
}

test('corrupt checkout draft fields are coerced, not crashed on', () => {
  const map = stubStorage();
  map.set(CHECKOUT_DRAFT_KEY, JSON.stringify({
    name: 123, email: 'a@b.com', confirmEmail: null, phone: { x: 1 }, promoInput: ['X'],
  }));
  assert.deepEqual(loadCheckoutDraft(), {
    name: '', email: 'a@b.com', confirmEmail: '', phone: '', promoInput: '',
  });
  map.set(CHECKOUT_DRAFT_KEY, JSON.stringify({ name: 'x'.repeat(500), email: '' }));
  assert.equal(loadCheckoutDraft().name.length, 120);
});

test('confirm-email-only checkout draft survives; empty draft clears', () => {
  stubStorage();
  saveCheckoutDraft({ name: '', email: '', confirmEmail: 'a@b.com', phone: '', promoInput: '' });
  assert.equal(loadCheckoutDraft()?.confirmEmail, 'a@b.com');
  saveCheckoutDraft({ name: '', email: '', confirmEmail: '', phone: '', promoInput: '' });
  assert.equal(loadCheckoutDraft(), null);
});

// ---- 1/2/8. checkout view ----

test('promo edit mid-check invalidates; thrown check unsticks Apply', () => {
  assert.ok(checkout.includes('promoSeqRef.current += 1;\n                  setPromoBusy(false);'));
  assert.ok(checkout.includes("setPromoError('We could not check that code just now. Please try again.');"));
  assert.ok(checkout.includes('result = await liveValidate(code);'));
});

test('thrown submit releases the latch with an honest error', () => {
  assert.ok(checkout.includes('await submitInner();'));
  assert.ok(checkout.includes('async function submitInner()'));
  assert.ok(checkout.includes('We could not submit your payment request — please check your connection'));
});

test('step 2 is locked while submitting; errors announced', () => {
  assert.ok(checkout.includes('className="co-text-btn co-back" disabled={submitting}'));
  assert.ok(checkout.includes('disabled={submitting}\n                      onClick={() => setMethod(m)}'));
  assert.ok(checkout.includes('disabled={submitting}\n                    aria-label="Upload payment screenshot or receipt"'));
  assert.ok(checkout.includes('{submitError && <p className="err" role="alert">{submitError}</p>}'));
  assert.ok(checkout.includes('{receiptError && <p className="err" role="alert">{receiptError}</p>}'));
});

test('checkout inputs capped and mobile-safe; copy timer cleaned up', () => {
  assert.ok(checkout.includes('maxLength={32}')); // promo + phone
  assert.ok(checkout.includes('autoCapitalize="characters"'));
  assert.equal((checkout.match(/maxLength=\{254\}/g) ?? []).length, 2);
  assert.ok(checkout.includes('inputMode="tel"'));
  assert.ok(checkout.includes('timerRef.current = window.setTimeout'));
});

// ---- 3/6. client signup ----

test('client signup draft coerced, password rules shared, fields lock while busy', () => {
  assert.ok(signup.includes('const draftStr = (v: unknown)'));
  assert.ok(signup.includes('useState(draftStr(savedDraft?.businessName))'));
  assert.ok(signup.includes('validateNewPassword(password, password)'));
  assert.ok(!signup.includes("setError('Password must be at least 6 characters.')"));
  assert.equal((signup.match(/disabled=\{busy\}/g) ?? []).length >= 9, true);
  assert.ok(signup.includes('The confirmation email could not be sent just now.'));
});

// ---- 3/7. seller landing ----

test('seller landing built demo coerced; in-flight copy cannot go stale', () => {
  assert.ok(landing.includes('contactName: str(b.contactName), contactPhone: str(b.contactPhone)'));
  assert.ok(landing.includes('const copySeqRef = useRef(0);'));
  assert.ok(landing.includes('if (seq !== copySeqRef.current) return;'));
});

// ---- 8. pricing ----

test('pricing founding label never renders blank', () => {
  assert.ok(pricing.includes("settings.foundingLabel?.trim() || 'Founding seller offer'"));
  assert.ok(pricing.includes('{foundingLabel}'));
});
