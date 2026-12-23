// Gap-hunt 2026-12-24ba (angle B, seller/client flow ease-of-use:
// Checkout / PayPage / ClientPortal / TestLinkPage / TestCall).
// Probe/trace-confirmed before the fix:
// - Checkout draft restored fields but always landed back on Step 1
//   with consent unticked and method forgotten; the 300ms debounce
//   had no unmount/pagehide flush, so fast exits lost last edits.
// - PayPage: a local link arriving while the remote load was in
//   flight left "Loading your payment link…" above the pay details
//   forever; reference error stayed while editing, unlinked for AT.
// - ClientPortal: toggle error had no alert role; support send
//   dropped focus to the page top and stale result stayed on edit;
//   stored method tag 'Bank' rendered as a fragment.
// - TestCall: visitor mic errors carried raw codes
//   ("(error: not-allowed)"), typed fallback was uncapped, call
//   status changes were never announced, emoji business names split.
// TestLinkPage checked: keyed remount per agent, honest load /
// paused / unpublished states, save notices — no gap found.
// Run: node --test tests/gap-hunt-2026-12-24ba.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  CHECKOUT_DRAFT_KEY, loadCheckoutDraft, saveCheckoutDraft,
} from '../src/lib/drafts.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function stubStorage() {
  const map = new Map();
  globalThis.localStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
  return map;
}

const fields = {
  name: 'Ahmed Khan', email: 'a@b.co', confirmEmail: 'a@b.co',
  phone: '+923001234567', promoInput: '',
};

test('checkout draft round-trips step, consent and method', () => {
  stubStorage();
  saveCheckoutDraft({ ...fields, step: 2, consent: true, method: 'jazzcash' });
  assert.deepEqual(loadCheckoutDraft(), { ...fields, step: 2, consent: true, method: 'jazzcash' });
  // Older drafts without progress keys still load, exact shape kept.
  saveCheckoutDraft({ ...fields });
  assert.deepEqual(loadCheckoutDraft(), { ...fields });
});

test('corrupt checkout progress never restores', () => {
  const map = stubStorage();
  map.set(CHECKOUT_DRAFT_KEY, JSON.stringify({
    ...fields, step: 3, consent: 'yes', method: 'bitcoin',
  }));
  assert.deepEqual(loadCheckoutDraft(), { ...fields });
  map.set(CHECKOUT_DRAFT_KEY, JSON.stringify({
    ...fields, step: '2', consent: 1, method: 'BANK',
  }));
  assert.deepEqual(loadCheckoutDraft(), { ...fields });
});

test('checkout restores Step 2 only when Step 1 is complete', () => {
  const co = read('src/views/Checkout.tsx');
  assert.ok(co.includes("savedDraft?.step === 2 && savedDraft.consent === true"));
  assert.ok(co.includes('checkoutPhoneValid(savedDraft.phone)'));
  assert.ok(co.includes('useState<1 | 2 | 3>(restoredStep2 ? 2 : 1)'));
  assert.ok(co.includes("useState(savedDraft?.consent === true)"));
  assert.ok(co.includes("useState<CheckoutMethod | ''>(savedDraft?.method ?? '')"));
  // Flush on leave, never resurrect after success.
  assert.ok(co.includes("window.addEventListener('pagehide', flush)"));
  assert.ok(co.includes('if (d.step === 3) return;'));
  // Restored Step 2 still cannot submit without complete Step 1.
  assert.ok(co.includes('if (!step1Valid) {'));
  // Invalid receipt clears the input so re-picking fires onChange.
  assert.ok(co.includes("e.target.value = '';"));
  // Step heading takes focus on step change; errors are describedby.
  assert.equal(co.split('stepHeadingRef} tabIndex={-1}').length - 1, 3);
  for (const id of ['co-name-error', 'co-email-error', 'co-confirm-error', 'co-phone-error']) {
    assert.ok(co.includes(`'${id}'`), id);
    assert.ok(co.includes(`id="${id}"`), id);
  }
});

test('pay page local arrival clears loading; reference error clears on edit', () => {
  const pay = read('src/views/PayPage.tsx');
  const localBranch = pay.match(/if \(local\) \{[\s\S]*?\n    \}/)[0];
  assert.ok(localBranch.includes('setLoading(false)'));
  assert.ok(localBranch.includes("setLoadError('')"));
  assert.ok(pay.includes('{!demoSnapshot && loading && !resolved &&'));
  assert.ok(pay.includes("onChange={(e) => { setReference(e.target.value); setConfirmError(''); }}"));
  assert.ok(pay.includes("aria-describedby={confirmError ? 'pay-reference-error' : undefined}"));
  assert.ok(pay.includes('id="pay-reference-error"'));
});

test('portal: alert role, support focus restore, client method words', () => {
  const portal = read('src/views/ClientPortal.tsx');
  assert.ok(portal.includes('{toggleError && <p className="err" role="alert">{toggleError}</p>}'));
  assert.ok(portal.includes('supportInputRef.current?.focus()'));
  assert.ok(portal.includes("setSupportMsg(''); setSupportFailed(false);"));
  assert.ok(portal.includes("case 'Bank': return 'Bank transfer';"));
  assert.ok(portal.includes('{paymentMethodLabel(l.method)}'));
  assert.ok(!portal.includes('{l.method} ·'));
});

test('test call: no raw mic codes, capped typing, announced status', () => {
  const call = read('src/views/TestCall.tsx');
  assert.ok(!call.includes('(error:'));
  assert.ok(call.includes('Microphone is blocked — allow mic access for this site'));
  assert.ok(call.includes('maxLength={1000}'));
  assert.ok(call.includes('<p className="call-status" aria-live="polite">'));
  assert.ok(call.includes("Array.from(client.businessName.trim())[0] ?? '?'"));
  assert.ok(!call.includes('client.businessName.slice(0, 1)'));
});
