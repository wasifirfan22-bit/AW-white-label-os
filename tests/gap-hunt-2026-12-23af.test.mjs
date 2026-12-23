// Gap-hunt 2026-12-23af (batch A): save-in-flight edits + wallet
// stale balances after a successful withdrawal.
// Trace-confirmed before the fix:
// 1. Bot Builder / studio inputs stay editable while save() awaits
//    onSave + applyClientEdits. The payload and currentSnapshot are
//    captured when Save is pressed, so an edit typed during the save
//    was not sent — yet completion cleared the autosaved draft
//    (which held that edit), showed "Studio settings saved", and
//    the Bot Builder modal closed on the true return as if all of
//    it saved. Publish had the same race. Cancel/Escape were
//    already guarded by savingRef; only editing raced.
// 2. SellerEarningsWallet submitWithdrawal awaited reload(), which
//    swallowed its own failure (loadError only). A withdrawal that
//    succeeded server-side but whose refresh failed still cleared
//    the form and showed "Processing" while the hero/stats kept
//    the pre-withdrawal available balance as current and the
//    Request button stayed enabled on that stale number (preview
//    and validation also used it). Owner decide/release shared
//    the pattern: saved decision, stale queue still actionable.
// Fix: snapshot-compare on save/publish completion (draft kept,
// honest message, modal stays open); wallet reload reports
// success/failure, stale balances are hidden like unknown ones,
// further withdrawals/decisions pause until a reload succeeds.
// Run: node --test tests/gap-hunt-2026-12-23af.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const studio = read('src/components/AgentStudio.tsx');
const wallet = read('src/components/SellerEarningsWallet.tsx');

const slice = (src, from, to) => {
  const a = src.indexOf(from);
  assert.ok(a >= 0, `marker not found: ${from}`);
  const b = src.indexOf(to, a);
  assert.ok(b > a, `end marker not found after ${from}: ${to}`);
  return src.slice(a, b);
};

test('latest snapshot is tracked in a ref an in-flight save can read', () => {
  assert.match(studio, /const currentSnapshotRef = useRef\(currentSnapshot\);\n\s*currentSnapshotRef\.current = currentSnapshot;/);
  // The ref is refreshed every render, after the snapshot is built.
  assert.ok(studio.indexOf('const currentSnapshot = editableSnapshot({')
    < studio.indexOf('currentSnapshotRef.current = currentSnapshot;'));
});

test('save() keeps in-flight edits, stays honest, modal stays open', () => {
  const save = slice(studio, 'async function save(): Promise<boolean>', 'async function publish()');
  const branch = slice(save, 'if (currentSnapshotRef.current !== currentSnapshot) {', "'Studio settings saved to your account.'");
  // Draft restored with the newer edits, not left cleared.
  assert.match(branch, /saveStudioDraft\(a\.id, studioDraftRef\.current\)/);
  assert.match(branch, /Edits you made while saving are NOT saved yet/);
  assert.match(branch, /press Save again to save them/);
  // False return: Bot Builder close-on-true keeps the modal open.
  assert.match(branch, /return false;/);
  assert.match(studio, /const saved = await save\(\);\n\s*if \(saved\) \{ setBotSnapshot\(null\); setBotOpen\(false\); \}/);
  // No-edit path unchanged: clear, snapshot, success, true.
  const order = [
    'clearStudioDraft(a.id);',
    'setLastSavedSnapshot(currentSnapshot);',
    'if (currentSnapshotRef.current !== currentSnapshot) {',
    "'Studio settings saved to your account.'",
    'return true;',
  ].map((m) => save.indexOf(m));
  assert.ok(order.every((i) => i >= 0));
  assert.deepEqual(order, [...order].sort((x, y) => x - y));
  // Cancel/Escape guard untouched.
  assert.match(studio, /if \(savingRef\.current\) \{ setMsg\('Save is already in progress — one moment\.'\); return; \}/);
});

test('publish() applies the same in-flight edit guard', () => {
  const pub = slice(studio, 'async function publish()', 'function regenPrompt()');
  const branch = slice(pub, 'if (currentSnapshotRef.current !== currentSnapshot) {', '} finally {');
  assert.match(branch, /saveStudioDraft\(a\.id, studioDraftRef\.current\)/);
  assert.match(branch, /Edits you made while publishing are NOT saved yet/);
  assert.match(branch, /press Save to save them/);
  // The check runs after the status write, so edits during any of
  // the three awaits are caught.
  assert.ok(pub.indexOf("const statusResult = await p.onSetStatus(a.id, 'active');")
    < pub.indexOf('if (currentSnapshotRef.current !== currentSnapshot) {'));
});

test('seller wallet reload reports failure and stale balances hide', () => {
  const seller = slice(wallet, 'export default function SellerEarningsWallet', 'export function OwnerWithdrawQueue');
  assert.match(seller, /async function reload\(\): Promise<boolean \| undefined> \{/);
  assert.match(seller, /setBalancesStale\(false\);\n\s*return true;/);
  assert.match(seller, /setLoadError\(e instanceof Error \? e\.message : 'Wallet could not be loaded\.'\);\n\s*return false;/);
  // Stale folds into balanceUnknown: hero shows —, button disabled.
  assert.match(seller, /const balanceUnknown = realWallet && \(balancesStale/);
  assert.ok(seller.includes("balanceUnknown ? (loading ? 'Loading…' : '—')"));
  assert.ok(seller.includes('disabled={submitting || balanceUnknown}'));
  // Stats/total/preview no longer present stale numbers as current.
  assert.equal((seller.match(/balanceUnknown \? '—' : formatUsdMinor/g) ?? []).length, 3);
  assert.match(seller, /Amounts are hidden until the wallet loads/);
  assert.match(seller, /previewPkrMinor !== null && !balanceUnknown/);
  assert.match(seller, /Balance could not be refreshed after your withdrawal — tap Retry below/);
  // Existing Retry banner is the way back; success clears stale.
  assert.match(seller, /<button type="button" className="btn small" onClick=\{\(\) => void reload\(\)\}>Retry<\/button>/);
});

test('withdrawal success + refresh failure cannot double-withdraw', () => {
  const submit = slice(wallet, 'async function submitWithdrawal()', 'return (\n    <section className="wallet-premium"');
  assert.match(submit, /refreshFailed = \(await reload\(\)\) === false;\n\s*if \(refreshFailed\) setBalancesStale\(true\);/);
  assert.match(submit, /Withdrawal request sent — do not submit it again\./);
  assert.match(submit, /new withdrawals are paused until you tap Retry/);
  // Entry guard refuses a fresh submit while stale, before any
  // validation against the stale balance runs.
  const guard = slice(submit, 'if (balancesStale) {', 'const amountProblem');
  assert.match(guard, /do not submit again on the old balance/);
  assert.match(guard, /return;/);
  // Normal success wording and draft clearing unchanged.
  assert.match(submit, /Withdrawal request sent — status Processing\./);
  assert.match(submit, /clearWithdrawalDraft\(draftKey\);/);
});

test('owner queue decisions pause when the post-decision reload fails', () => {
  const owner = wallet.slice(wallet.indexOf('export function OwnerWithdrawQueue'));
  assert.match(owner, /const \[queueStale, setQueueStale\] = useState\(false\);/);
  assert.match(owner, /const deciding = decidingBusy \|\| queueStale;/);
  assert.ok(owner.includes('disabled={deciding}'));
  assert.equal((owner.match(/refreshFailed = \(await reload\(\)\) === false;/g) ?? []).length, 2);
  assert.equal((owner.match(/if \(refreshFailed\) setQueueStale\(true\);/g) ?? []).length, 2);
  assert.match(owner, /Decision saved on the server — do not decide this item again\./);
  assert.match(owner, /Settlement released on the server — do not release it again\./);
  assert.equal((owner.match(/if \(ownerDecisionInFlight \|\| queueStale\) return;/g) ?? []).length, 2);
  // Stale banner carries its own Retry; a successful reload clears it.
  assert.match(owner, /Decisions are paused until it loads\./);
  assert.match(owner, /setQueueStale\(false\);\n\s*return true;/);
});
