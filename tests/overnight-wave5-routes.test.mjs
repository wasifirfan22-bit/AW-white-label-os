// Overnight wave 5 batch A: hash-route audit + derived expiry status.
// Routes: malformed hashes land on not-found (never crash, never the
// wrong screen), shared-link query strings do not break param routes,
// #/login and #/dashboard are real routes, Back to the no-hash entry
// shows landing. Expiry: status is derived at read time — past
// period_end/expires_at reads Expired, within 30 days Expiring soon,
// never Active; date-only period ends stay live through that day.
// Pure helpers executed from the real source + static wiring checks.
// Run: node tests/overnight-wave5-routes.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const app = read('src/App.tsx');
const owner = read('src/views/OwnerDashboard.tsx');
const expirySrc = read('src/lib/expiry.ts');

async function loadModule(src) {
  const js = transformSync(src, { loader: 'ts' }).code;
  return import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`);
}

const routeBlock = app.slice(app.indexOf('type Screen ='), app.indexOf('// ---- end hash routing ----'));
assert.ok(routeBlock.includes('export function parseHashRoute'), 'route block present');
const { parseHashRoute } = await loadModule(routeBlock);
const expiry = await loadModule(expirySrc);

// ---------- routes: every handled hash ----------
check('all known routes resolve to their screen', () => {
  assert.equal(parseHashRoute(''), null);
  assert.equal(parseHashRoute('#'), null);
  assert.equal(parseHashRoute('#/'), null);
  assert.deepEqual(parseHashRoute('#/pricing'), { kind: 'pricing' });
  assert.deepEqual(parseHashRoute('#/checkout'), { kind: 'checkout' });
  assert.deepEqual(parseHashRoute('#/checkout?ref=seller-1'), { kind: 'checkout' });
  assert.deepEqual(parseHashRoute('#/login'), { kind: 'login' });
  assert.deepEqual(parseHashRoute('#/dashboard'), { kind: 'dashboard' });
  assert.deepEqual(parseHashRoute('#/owner'), { kind: 'owner' });
  assert.deepEqual(parseHashRoute('#/join/seller-1'), { kind: 'join', sellerId: 'seller-1' });
  assert.deepEqual(parseHashRoute('#/pay/tok123'), { kind: 'pay', token: 'tok123' });
  assert.deepEqual(parseHashRoute('#/test/agent-1'), { kind: 'test', agentId: 'agent-1' });
  assert.deepEqual(parseHashRoute('#/embed/agent-1'), { kind: 'embed', agentId: 'agent-1' });
  assert.deepEqual(parseHashRoute('#/portal/client-1'), { kind: 'portal', clientId: 'client-1' });
});

check('trailing/repeated slashes and route-name case do not break links', () => {
  assert.deepEqual(parseHashRoute('#/owner/'), { kind: 'owner' });
  assert.deepEqual(parseHashRoute('#//pay//tok123/'), { kind: 'pay', token: 'tok123' });
  assert.deepEqual(parseHashRoute('#/Pricing'), { kind: 'pricing' });
  // Prefix case is ignored but the id/token case is preserved exactly.
  assert.deepEqual(parseHashRoute('#/PAY/AbC123'), { kind: 'pay', token: 'AbC123' });
  assert.deepEqual(parseHashRoute('#/Portal/Client-9'), { kind: 'portal', clientId: 'Client-9' });
});

check('query strings from shared links do not pollute ids or 404 static routes', () => {
  assert.deepEqual(parseHashRoute('#/pay/tok123?utm_source=whatsapp'), { kind: 'pay', token: 'tok123' });
  assert.deepEqual(parseHashRoute('#/join/seller-1?x=1'), { kind: 'join', sellerId: 'seller-1' });
  assert.deepEqual(parseHashRoute('#/pricing?utm=x'), { kind: 'pricing' });
  assert.deepEqual(parseHashRoute('#/owner?x=1'), { kind: 'owner' });
  assert.deepEqual(parseHashRoute('#/test/agent-1?ref=share'), { kind: 'test', agentId: 'agent-1' });
});

check('malformed routes are not-found, never a crash or the wrong screen', () => {
  for (const bad of [
    '#/pay/%', // bad %-encoding: decodeURIComponent used to throw and blank the app
    '#/join/%E0%A4%A',
    '#/pay/', '#/pay', '#/join', '#/portal/', // empty id
    '#/pay/tok/extra', '#/portal/a/b', '#/owner/extra', '#/checkout/extra', // extra segments
    '#/pay/%20', '#/pay/a%20b', '#/pay/a%2Fb', '#/pay/a%3Fx', // decoded space/slash/question
    '#/checkoutfoo', '#/owners', '#/unknown', '#owner', '#pricing',
    '#access_token=xyz&type=recovery', // auth callback: handled before the router, not a route
  ]) {
    assert.deepEqual(parseHashRoute(bad), { kind: 'notfound' }, bad);
  }
});

check('encoded ids that are legitimately encoded still decode', () => {
  assert.deepEqual(parseHashRoute('#/join/seller%2D1'), { kind: 'join', sellerId: 'seller-1' });
});

check('checkout case-mangle is canonicalised so ?ref= survives', () => {
  assert.ok(app.includes("hash.match(/^#\\/checkout(\\?.*)?$/i)"));
  assert.ok(app.includes("#/checkout${checkout[1] ?? ''}"));
});

check('Back to the no-hash entry shows landing; login/recovery exempt', () => {
  const onHash = app.slice(app.indexOf('function onHash()'), app.indexOf("window.addEventListener('hashchange', onHash)"));
  assert.ok(onHash.includes("prev.kind === 'login' || prev.kind === 'landing' ? prev : { kind: 'landing' }"));
  // Auth callback still wins over the router in onHash.
  assert.ok(onHash.indexOf('parseAuthCallbackHash') < onHash.indexOf('screenFromHash()'));
});

check('internal transitions keep the hash in sync (refresh/back honest)', () => {
  assert.ok(app.includes("window.location.hash = '#/login';"), 'goLogin sets #/login');
  assert.ok(app.includes("window.location.hash = '#/dashboard';"), 'goSellerDashboard sets #/dashboard');
  assert.equal((app.match(/setScreen\(\{ kind: 'dashboard' \}\)/g) || []).length, 1, 'only goSellerDashboard sets dashboard directly');
  assert.ok(app.includes('onOpenPortal={(clientId) => { portalFromDashboardRef.current = true; window.location.hash = `#/portal/${clientId}`;'));
  assert.ok(app.includes('onOpenLanding={goHome}'), 'landing transition clears hash');
});

check('seller gate: expired blocks, suspended wins over expired', () => {
  assert.ok(app.includes("row.status === 'active' && isSellerExpired(row.expires_at) ? 'expired' : row.status"));
});

// ---------- expiry: derived status ----------
const NOW = new Date('2026-12-12T10:00:00Z');

check('expiryStatus: past = expired, within 30d = expiring-soon, later = active', () => {
  assert.equal(expiry.expiryStatus('2026-12-11T10:00:00Z', NOW), 'expired');
  assert.equal(expiry.expiryStatus('2026-12-12T09:00:00Z', NOW), 'expired', 'an hour ago');
  assert.equal(expiry.expiryStatus('2026-12-20T10:00:00Z', NOW), 'expiring-soon');
  assert.equal(expiry.expiryStatus('2027-01-11T10:00:00Z', NOW), 'expiring-soon', 'exactly 30 days');
  assert.equal(expiry.expiryStatus('2027-01-12T10:00:00Z', NOW), 'active', '31 days');
  assert.equal(expiry.expiryStatus(null, NOW), 'none');
  assert.equal(expiry.expiryStatus('not-a-date', NOW), 'none');
  assert.equal(expiry.isSellerExpired('2026-01-01T00:00:00Z', NOW), true);
  assert.equal(expiry.isSellerExpired(null, NOW), false, 'no expiry set stays live (by design)');
});

check('date-only period_end stays live through its last day', () => {
  // Subscription period_end / demo expiresAt are date-only: ending
  // today must not read Expired from 00:00 UTC that morning.
  assert.equal(expiry.expiryStatus('2026-12-12', NOW), 'expiring-soon');
  assert.equal(expiry.expiryStatus('2026-12-11', NOW), 'expired');
  assert.equal(expiry.expiryStatus('2027-06-01', NOW), 'active');
  assert.equal(expiry.expiryStatus('2026-02-30', NOW), 'none', 'impossible date rejected, not rolled over');
});

check('expiryLabel: honest for expired, invalid, singular and sub-day', () => {
  assert.match(expiry.expiryLabel('2026-12-01', NOW), /^Expired Dec 1, 2026$/);
  assert.equal(expiry.expiryLabel('garbage', NOW), 'Expiry date invalid');
  assert.equal(expiry.expiryLabel(null, NOW), 'No expiry set');
  assert.match(expiry.expiryLabel('2026-12-13T11:00:00Z', NOW), /\(1 day left\)$/);
  assert.match(expiry.expiryLabel('2026-12-12T20:00:00Z', NOW), /less than a day left/);
});

check('sellerDisplayStatus never shows Active past expiry; suspended wins', () => {
  assert.equal(expiry.sellerDisplayStatus('active', '2026-01-01', NOW), 'Expired');
  assert.equal(expiry.sellerDisplayStatus('active', '2026-12-25', NOW), 'Expiring soon');
  assert.equal(expiry.sellerDisplayStatus('active', '2027-12-01', NOW), 'Active');
  assert.equal(expiry.sellerDisplayStatus('active', null, NOW), 'Active');
  assert.equal(expiry.sellerDisplayStatus('suspended', '2026-01-01', NOW), 'Suspended');
});

check('subscriptionStatusLabel derives from period_end; stored non-active kept', () => {
  assert.equal(expiry.subscriptionStatusLabel('active', '2026-12-01', NOW), 'Expired');
  assert.equal(expiry.subscriptionStatusLabel('active', '2026-12-12', NOW), 'Expiring soon', 'ends today, still live');
  assert.equal(expiry.subscriptionStatusLabel('active', '2027-03-01', NOW), 'Active');
  assert.equal(expiry.subscriptionStatusLabel('cancelled', '2027-03-01', NOW), 'Cancelled');
  assert.equal(expiry.subscriptionStatusLabel('active', 'garbage', NOW), 'Expiry date invalid');
  assert.equal(expiry.isSubscriptionLive('active', '2026-12-01', NOW), false);
  assert.equal(expiry.isSubscriptionLive('active', '2026-12-12', NOW), true);
  assert.equal(expiry.isSubscriptionLive('cancelled', '2027-03-01', NOW), false);
});

// ---------- owner display wiring ----------
check('owner sellers: tag, detail, summary and CSV use derived status', () => {
  assert.ok(owner.includes('<span className="tag">{sellerDisplayStatus(s.status, s.expiresAt ?? null)}</span>'));
  assert.ok(owner.includes('Status: {sellerDisplayStatus(selectedSeller.status, selectedSeller.expiresAt ?? null)}'));
  assert.ok(owner.includes('derivedActiveSellers'), 'summary counts derived active');
  assert.ok(owner.includes("s.expiryStatus !== 'expired'"), 'expired excluded from active count');
  assert.ok(owner.includes('sellerDisplayStatus(s.status, s.expiresAt ?? null), s.joinedAt'), 'CSV status derived');
  assert.ok(!owner.includes("s.status === 'active' ? 'Active' : 'Suspended'"), 'no raw-status Active label left');
});

check('owner subscriptions: latest by period end, derived label, live-only active clients', () => {
  assert.ok(owner.includes('.sort((a, b) => b.periodEnd.localeCompare(a.periodEnd))'), 'latest subscription picked by period end');
  assert.ok(owner.includes('subscriptionStatusLabel(latest.status, latest.periodEnd)'));
  assert.ok(owner.includes('isSubscriptionLive(s.status, s.periodEnd)'), 'active-client count excludes past period_end');
  assert.ok(!owner.includes('Status: <strong>{latest.status}</strong>'), 'raw stored status no longer displayed');
});

check('owner seller detail shows platform subscription record honestly', () => {
  assert.ok(owner.includes("sub.kind === 'seller_platform'"));
  assert.ok(owner.includes('No platform subscription record for this seller yet'));
  assert.ok(owner.includes('no amount is recorded for those'), 'manual Add/Renew invents no amount');
});

check('no invented amounts: owner Add seller / Renew create no subscription row', () => {
  assert.ok(!owner.includes('recordSellerPlatformSubscription'), 'no subscription write from amount-less flows');
  assert.ok(!/\$\s?249/.test(owner.slice(owner.indexOf('async function renewSeller'), owner.indexOf('async function submitPromo'))), 'renew/add hardcode no fee');
});

console.log(`\n${passed} checks passed`);
