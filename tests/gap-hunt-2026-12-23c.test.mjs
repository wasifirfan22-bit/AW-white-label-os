// Gap-hunt 2026-12-23c (batch A): sample wallet dates, dialer key
// theme tokens, studio sub-tab persistence.
// Confirmed gaps fixed:
//  1. DEMO_WALLET_TRANSACTIONS / DEMO_WITHDRAWALS dates were frozen
//     at 2026-12-15/17/18, so the labelled sample wallet looked
//     staler every day. Now relative to today (received -> available
//     -> withdrawal requested, newest payment still settling),
//     amounts/statuses unchanged, never future-dated.
//  2. .dialer-key used hard-coded #fff / #f0f0f0 hover. The dialer
//     card is always light today (no dark theme in the app), but the
//     key now uses the --card/--ink/--bg tokens like the rest of the
//     UI, so it follows the theme if one ever lands; light look is
//     unchanged (--card is #fff).
//  3. Studio sub-tab lived only in the unsaved-edit draft, which Save
//     clears — saving on Chatbot Builder, going back and returning
//     reset to the Agent tab. The tab is now also kept in its own
//     per-agent tab-draft scope, written on every tab click.
// Run: node --test tests/gap-hunt-2026-12-23c.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEMO_WALLET_TRANSACTIONS, DEMO_WITHDRAWALS } from '../src/lib/sellerWallet.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const walletLib = read('src/lib/sellerWallet.ts');
const styles = read('src/styles.css');
const studio = read('src/components/AgentStudio.tsx');

const DAY = 24 * 60 * 60 * 1000;

// ---- 1. sample wallet dates are relative, ordered, never future ----
test('demo wallet sample dates are recent and consistently ordered', () => {
  const now = Date.now();
  const [tx1, tx2] = DEMO_WALLET_TRANSACTIONS;
  const [w] = DEMO_WITHDRAWALS;
  const received1 = Date.parse(tx1.receivedAt);
  const available1 = Date.parse(tx1.availableAt);
  const received2 = Date.parse(tx2.receivedAt);
  const requested = Date.parse(w.requestedAt);
  for (const t of [received1, available1, received2, requested]) {
    assert.ok(Number.isFinite(t), 'sample stamp parses');
    assert.ok(t <= now, 'never future-dated');
    assert.ok(now - t < 7 * DAY, 'sample stays recent, not frozen in Dec 2026');
  }
  // Story order: received -> available -> withdrawal requested, and
  // the still-settling payment is the newest transaction.
  assert.ok(received1 < available1, 'received before available');
  assert.ok(available1 < requested, 'withdrawal requested after available');
  assert.ok(received1 < received2, 'pending payment is the latest');
  assert.ok(received2 < requested, 'withdrawal after latest payment');
  // Amounts/statuses untouched by the date change.
  assert.equal(tx1.usdGrossMinor, 59900);
  assert.equal(tx1.status, 'available');
  assert.equal(tx2.usdGrossMinor, 29900);
  assert.equal(tx2.status, 'pending_settlement');
  assert.equal(tx2.availableAt, null);
  assert.equal(w.amountUsdMinor, 20000);
  assert.equal(w.status, 'processing');
  // No frozen sample dates left in the demo block.
  assert.ok(!/receivedAt: '20\d\d-/.test(walletLib), 'no frozen receivedAt');
  assert.ok(!/requestedAt: '20\d\d-/.test(walletLib), 'no frozen requestedAt');
});

// ---- 2. dialer key is token-based, light look unchanged ----
test('dialer key uses theme tokens instead of hard-coded white', () => {
  const key = styles.match(/\.dialer-key \{[^}]*\}/)?.[0] ?? '';
  assert.match(key, /background: var\(--card\)/);
  assert.match(key, /color: var\(--ink\)/);
  assert.ok(!key.includes('#fff'), 'no hard-coded #fff on the key');
  const hover = styles.match(/\.dialer-key:hover \{[^}]*\}/)?.[0] ?? '';
  assert.match(hover, /background: var\(--bg\)/);
  assert.ok(!hover.includes('#f0f0f0'), 'no hard-coded hover grey');
  // --card really is the same white the key had, so light mode is
  // pixel-identical; there is no dark theme for the dialer to miss.
  assert.match(styles, /--card: #ffffff;/);
  assert.ok(!styles.includes('prefers-color-scheme'), 'no dark theme exists yet');
});

// ---- 3. studio sub-tab persists outside the cleared-on-save draft ----
test('studio sub-tab is kept per agent in its own tab-draft scope', () => {
  // Restored on return: draft tab wins, persisted tab is the fallback
  // (the post-Save path, where the draft was cleared), else Agent.
  assert.ok(studio.includes("loadTabDraft<{ studioTab?: string }>('studio-tab', a.id)"));
  assert.ok(studio.includes("if (draftTab !== undefined) return valid(draftTab) ? draftTab : 'agent';"));
  assert.ok(studio.includes("return valid(persistedTab) ? persistedTab : 'agent';"));
  // Written immediately on click, so leaving right after Save (or
  // within the autosave debounce) cannot lose it.
  assert.ok(studio.includes("saveTabDraft('studio-tab', a.id, { studioTab: tab }, false);"));
  assert.ok(studio.includes('onClick={() => selectStudioTab(t.tab)}'));
  assert.ok(studio.includes("onClick={() => selectStudioTab('conversations')}"));
  // No raw setStudioTab click sites left that would skip persisting.
  assert.ok(!studio.includes('onClick={() => setStudioTab('));
  // Save still clears only the edit draft, never the tab scope.
  assert.ok(!studio.includes("clearTabDraft('studio-tab'"));
});
