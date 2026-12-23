// Gap-hunt 2026-12-23d (batch B): Phone wallet client-pricing form.
// Confirmed gaps fixed:
//  1. Half-typed client pricing (per-minute / rent / markup) lived
//     only in component state — switching dashboard tab unmounts
//     PhoneBillingPanel and the edit was lost. Now autosaved as a
//     seller-scoped draft (tab-draft prefix, already covered by the
//     sign-out clearing list in auth.ts), restored on return,
//     cleared on confirmed save, never restored for another seller.
//  2. The server pricing load landing after the seller started
//     typing (or after a draft restore) overwrote the unsaved edit.
//  3. Save claimed "Client pricing saved" on a no-error upsert with
//     no row confirmation — a zero-row/RLS-filtered write would have
//     been reported as saved and the typed values discarded. Save
//     now reloads and only claims success when the stored values
//     match what was submitted; otherwise the draft is kept.
// Run: node --test tests/gap-hunt-2026-12-23d.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const drafts = await import('../src/lib/drafts.ts');

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const panel = read('src/components/PhoneBilling.tsx');
const auth = read('src/lib/auth.ts');

// ---- draft helpers: seller scoping ----

test('pricing draft round-trips for the same seller', () => {
  drafts.savePhonePricingDraft('seller-a', { clientPerMinute: '0.10', clientRent: '10', markup: '' }, false);
  assert.deepEqual(drafts.loadPhonePricingDraft('seller-a'), {
    clientPerMinute: '0.10', clientRent: '10', markup: '',
  });
});

test('another seller never restores the first seller pricing draft', () => {
  assert.equal(drafts.loadPhonePricingDraft('seller-b'), null);
  drafts.savePhonePricingDraft('seller-b', { clientPerMinute: '0.25', clientRent: '', markup: '50' }, false);
  assert.equal(drafts.loadPhonePricingDraft('seller-a').clientPerMinute, '0.10');
  assert.equal(drafts.loadPhonePricingDraft('seller-b').clientPerMinute, '0.25');
});

test('draft key uses the tab-draft prefix sign-out clearing already covers', () => {
  const keys = [...store.keys()].filter((k) => k.includes('phone-pricing'));
  assert.ok(keys.length > 0);
  for (const k of keys) assert.ok(k.startsWith('awsp_tab_draft_v1:'), k);
  // auth.ts clearing is an explicit prefix list; the tab prefix must
  // stay on it or this draft would survive into the next account.
  assert.ok(auth.includes("'awsp_tab_draft_v1'"));
});

test('empty (nothing unsaved) draft clears instead of resurrecting', () => {
  drafts.savePhonePricingDraft('seller-a', { clientPerMinute: '0.10', clientRent: '10', markup: '' }, true);
  assert.equal(drafts.loadPhonePricingDraft('seller-a'), null);
});

test('all-blank draft with all keys is a deliberate clear-to-base edit, kept', () => {
  drafts.savePhonePricingDraft('seller-c', { clientPerMinute: '', clientRent: '', markup: '' }, false);
  assert.deepEqual(drafts.loadPhonePricingDraft('seller-c'), {
    clientPerMinute: '', clientRent: '', markup: '',
  });
});

test('clear removes only that seller draft (confirmed-save path)', () => {
  drafts.clearPhonePricingDraft('seller-b');
  assert.equal(drafts.loadPhonePricingDraft('seller-b'), null);
  assert.notEqual(drafts.loadPhonePricingDraft('seller-c'), null);
});

test('picker is an allow-list: bank/account/key fields can never enter', () => {
  const picked = drafts.pickPhonePricingDraft({
    clientPerMinute: '0.10', clientRent: '10', markup: '20',
    bankAccount: 'PK00SECRET', jazzcash: '0300', apiKey: 'sk-x',
  });
  assert.deepEqual(Object.keys(picked).sort(), ['clientPerMinute', 'clientRent', 'markup']);
  drafts.savePhonePricingDraft('seller-d', {
    clientPerMinute: '0.10', clientRent: '', markup: '', bankAccount: 'PK00SECRET',
  }, false);
  const raw = [...store.values()].join(' ');
  assert.ok(!raw.includes('PK00SECRET'));
});

test('partial/corrupt stored draft is dropped, not resurrected as blank form', () => {
  assert.equal(drafts.pickPhonePricingDraft(null), null);
  assert.equal(drafts.pickPhonePricingDraft({}), null);
  assert.equal(drafts.pickPhonePricingDraft({ clientPerMinute: '0.10' }), null);
  assert.equal(drafts.pickPhonePricingDraft({
    clientPerMinute: 0.1, clientRent: '10', markup: '',
  }), null);
  store.set(
    drafts.tabDraftKey(drafts.PHONE_PRICING_DRAFT_SCOPE, 'seller-e'),
    JSON.stringify({ clientPerMinute: '0.10' }),
  );
  assert.equal(drafts.loadPhonePricingDraft('seller-e'), null);
});

test('oversized hand-edited values are capped on restore', () => {
  const picked = drafts.pickPhonePricingDraft({
    clientPerMinute: '9'.repeat(500), clientRent: '', markup: '',
  });
  assert.equal(picked.clientPerMinute.length, 32);
});

// ---- component wiring (static) ----

test('panel resolves seller identity itself; no unscoped draft before that', () => {
  assert.ok(panel.includes("import { getSellerId } from '../lib/data';"));
  assert.ok(panel.includes('loadPhonePricingDraft(sellerKey)'));
  assert.ok(panel.includes('savePhonePricingDraft(sellerKey, current, unchanged)'));
  // Autosave waits for restore for the same key, so the initial
  // blank form can never clear a stored draft before it is read.
  assert.ok(panel.includes('draftReadyKey !== sellerKey'));
});

test('account switch without unmount resets typed state before restore', () => {
  assert.ok(panel.includes('prevSellerKeyRef.current !== sellerKey'));
});

test('server pricing load never overwrites typed or restored unsaved pricing', () => {
  assert.ok(panel.includes(
    'if (!pricingTypedRef.current && !pricingDraftActiveRef.current)',
  ));
  // All three pricing inputs mark the form as typed.
  assert.equal(panel.split('pricingTypedRef.current = true;').length - 1, 3);
});

test('draft is kept only while fields differ from loaded/saved baseline', () => {
  assert.ok(panel.includes('pricingBaselineRef'));
  assert.ok(panel.includes('current.clientPerMinute === base.clientPerMinute'));
});

test('save claims success only after reload confirms stored values match', () => {
  const saveStart = panel.indexOf('async function savePricing()');
  const saveBody = panel.slice(saveStart, panel.indexOf('return (', saveStart));
  const confirmIdx = saveBody.indexOf('const confirmed =');
  const msgIdx = saveBody.indexOf("setPricingMsg('Client pricing saved.");
  assert.ok(confirmIdx > -1 && msgIdx > confirmIdx);
  assert.ok(saveBody.includes('(saved.clientPerMinuteCents ?? null) === perMinute'));
  assert.ok(saveBody.includes('(saved.clientNumberRentCents ?? null) === rent'));
  assert.ok(saveBody.includes('(saved.markupPercent ?? null) === markupNum'));
  assert.ok(saveBody.includes('could not be confirmed as saved'));
  // Draft clears only on the confirmed path, after the check.
  const clearIdx = saveBody.indexOf('clearPhonePricingDraft(sellerKey)');
  assert.ok(clearIdx > confirmIdx && clearIdx < msgIdx);
});

test('demo save stays preview-only and does not clear the draft', () => {
  const saveStart = panel.indexOf('async function savePricing()');
  const saveBody = panel.slice(saveStart, panel.indexOf('return (', saveStart));
  assert.ok(saveBody.includes("setPricingMsg('Demo mode: pricing is preview-only, not saved.');"));
  assert.equal(saveBody.split('clearPhonePricingDraft').length - 1, 1);
});
