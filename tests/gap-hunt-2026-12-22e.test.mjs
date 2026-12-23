// Gap-hunt 2026-12-22e (batch A): owner tab/selected-seller nav
// persistence + wallet withdrawal/owner-queue draft autosave (queued
// item), and client portal / test-link / embed-loader audit: preview
// toggle contradicting its banner, support draft loss, $0 monthly
// price, raw ISO dates, chat-only agent called "Phone Assistant",
// real lead called "demo lead", white-label Go-to-home leak, chat
// count never retrying, light-colour unreadable widget button,
// second-agent snippet silently ignored, large widget panel overlap.
// Run: node tests/gap-hunt-2026-12-22e.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};

const { loadOwnerNav, saveOwnerNav, isOwnerTab } = await import('../src/lib/navState.ts');
const {
  loadWithdrawalDraft, saveWithdrawalDraft, clearWithdrawalDraft,
  pickWithdrawalDraft, loadOwnerQueueDraft, saveOwnerQueueDraft,
  pickOwnerQueueDraft,
} = await import('../src/lib/drafts.ts');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (rel) => readFileSync(new URL(rel, import.meta.url), 'utf8');
const owner = read('../src/views/OwnerDashboard.tsx');
const wallet = read('../src/components/SellerEarningsWallet.tsx');
const portal = read('../src/views/ClientPortal.tsx');
const testLink = read('../src/views/TestLinkPage.tsx');
const widget = read('../public/widget.js');

// ---------- A1: owner nav persistence ----------
check('owner nav round-trips tab + selected seller/client', () => {
  saveOwnerNav({ tab: 'sellers', selectedSellerId: 's1', selectedClientId: 'c1' });
  assert.deepEqual(loadOwnerNav(), { tab: 'sellers', selectedSellerId: 's1', selectedClientId: 'c1' });
});
check('owner nav rejects junk tab/ids and orphan client', () => {
  store.set('aw-owner-nav-v1', JSON.stringify({ tab: 'nope', selectedSellerId: 42, selectedClientId: 'c1' }));
  assert.deepEqual(loadOwnerNav(), { tab: 'requests', selectedSellerId: null, selectedClientId: null });
  saveOwnerNav({ tab: 'audit', selectedSellerId: null, selectedClientId: 'c1' });
  assert.equal(loadOwnerNav().selectedClientId, null);
  assert.equal(isOwnerTab('withdrawals'), true);
  assert.equal(isOwnerTab('home'), false);
});
check('owner dashboard restores and saves nav', () => {
  assert.match(owner, /useState\(loadOwnerNav\)/);
  assert.match(owner, /saveOwnerNav\(\{ tab: activeTab, selectedSellerId, selectedClientId \}\)/);
  assert.match(owner, /useState<OwnerTab>\(initialNav\.tab\)/);
});

// ---------- A1: wallet drafts ----------
check('withdrawal draft round-trips and clears when empty/submitted', () => {
  saveWithdrawalDraft('seller', { amount: '200', method: 'jazzcash', title: 'Ali', account: '03001234567' });
  assert.deepEqual(loadWithdrawalDraft('seller'),
    { amount: '200', method: 'jazzcash', title: 'Ali', account: '03001234567' });
  saveWithdrawalDraft('seller', { amount: '', method: 'bank', title: '', account: '' });
  assert.equal(loadWithdrawalDraft('seller'), null);
  saveWithdrawalDraft('seller', { amount: '5', method: 'bank', title: 'A', account: 'PK1' });
  clearWithdrawalDraft('seller');
  assert.equal(loadWithdrawalDraft('seller'), null);
});
check('withdrawal picker allow-lists fields and method (no secrets)', () => {
  const picked = pickWithdrawalDraft({ amount: '5', method: 'bitcoin', title: 'A', account: 'PK1', apiKey: 'sk-x', password: 'p' });
  assert.deepEqual(picked, { amount: '5', method: 'bank', title: 'A', account: 'PK1' });
});
check('owner queue draft round-trips refs/nets, drops junk, clears empty', () => {
  saveOwnerQueueDraft({ refs: { w1: 'TXN-9', w2: '' }, nets: { t1: '55000', t2: 42 } });
  assert.deepEqual(loadOwnerQueueDraft(), { refs: { w1: 'TXN-9' }, nets: { t1: '55000' } });
  saveOwnerQueueDraft({ refs: {}, nets: {} });
  assert.deepEqual(loadOwnerQueueDraft(), { refs: {}, nets: {} });
  assert.deepEqual(pickOwnerQueueDraft(null), { refs: {}, nets: {} });
});
check('wallet component wires drafts and clears entries on success', () => {
  assert.match(wallet, /loadWithdrawalDraft\(draftKey\)/);
  assert.match(wallet, /saveWithdrawalDraft\(draftKey/);
  assert.match(wallet, /clearWithdrawalDraft\(draftKey\)/);
  assert.match(wallet, /loadOwnerQueueDraft/);
  assert.match(wallet, /delete next\[w\.id\]/);
  assert.match(wallet, /delete next\[t\.id\]/);
});

// ---------- A2: client portal ----------
check('portal preview cannot toggle (banner says changes disabled)', () => {
  assert.match(portal, /canToggleAgent && !preview/);
  assert.match(portal, /a\.status === 'active' \? 'Turn agent off'/);
});
check('portal support draft persists per client, clears on send', () => {
  assert.match(portal, /loadTabDraft<\{ text: string \}>\('portal-support', client\.id\)/);
  assert.match(portal, /saveTabDraft\('portal-support', client\.id/);
  assert.match(portal, /clearTabDraft\('portal-support', client\.id\)/);
});
check('portal billing never shows $0 monthly or raw ISO dates', () => {
  assert.match(portal, /Monthly price: not set yet/);
  assert.match(portal, /formatDateOnlyDisplay\(subscription\.periodEnd\)/);
  assert.match(portal, /formatAtDisplay\(l\.createdAt\)/);
  assert.doesNotMatch(portal, /Received \{String\(b\.at\)\.slice/);
  assert.doesNotMatch(portal, /telephony provider keys/);
});

// ---------- A2: test link ----------
check('test link lead line matches agent type', () => {
  assert.match(testLink, /Your AI Chat Assistant/);
  assert.match(testLink, /Your AI Phone & Chat Assistant/);
});
check('test link footer is honest about where details go', () => {
  assert.match(testLink, /saved as a lead for this business/);
  assert.doesNotMatch(testLink, /saved as a demo lead\./);
  assert.match(testLink, /Demo mode — your test details were saved in this browser/);
});
check('test link white-label: no platform home button under seller brand', () => {
  assert.match(testLink, /!sellerBrand\?\.isSellerBrand && <button className="btn ghost" onClick=\{onHome\}>Go to home<\/button>/);
});
check('chat count retries after a failed increment; errors use alert role', () => {
  assert.match(testLink, /countedChatAgentRef\.current = null/);
  assert.match(testLink, /role=\{saveNotice\.ok \? 'status' : 'alert'\}/);
});

// ---------- A2: embed loader ----------
check('widget button text readable on light colours', () => {
  assert.match(widget, /function textOn\(hex\)/);
  assert.match(widget, /color: buttonText/);
});
check('widget second different-agent snippet warns instead of silent ignore', () => {
  assert.match(widget, /Only one chat button is supported per page/);
  assert.match(widget, /__awWidgetAgent/);
});
check('widget panel clears large button and focus enters dialog', () => {
  assert.match(widget, /sizeAttr === 'large' \? '88px'/);
  assert.match(widget, /panelFrame\.focus\(\)/);
});

console.log(`\n${passed} checks passed`);
