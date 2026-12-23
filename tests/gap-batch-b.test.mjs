// Gap fix batch B (2026-12-12 audit items 6, 7, 23, 24-copy, 25):
// small UI/honesty fixes.
// Run: node tests/gap-batch-b.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

// (6) Public test-link: call count is not in the visitor success jobs.
check('test-link visitor success excludes call count; bump is silent best-effort', () => {
  const t = read('src/views/TestLinkPage.tsx');
  assert.ok(!t.includes("label: 'the call count'"), 'call count still a visitor job');
  // Lead + call record (+ booking) remain the success criteria.
  assert.ok(t.includes("label: 'your contact details'"));
  assert.ok(t.includes("label: 'the call record'"));
  assert.ok(t.includes("label: 'your appointment booking'"));
  // Best-effort attempt kept, result ignored, rejection swallowed.
  assert.ok(t.includes('void incrementAgentCalls(bundle.agent.id'));
  assert.ok(t.includes('.catch(() => {})'));
  // The increment call sits outside the jobs array.
  const jobsEnd = t.indexOf('Promise.allSettled(jobs');
  assert.ok(t.indexOf('void incrementAgentCalls') < jobsEnd);
  assert.ok(t.indexOf('void incrementAgentCalls') > t.indexOf('const jobs'));
});

// (7) Client-portal agent toggle: zero-row update is a failure.
check('setAgentActive selects id and treats zero rows as failure', () => {
  const r = read('src/lib/realData.ts');
  const fn = r.slice(r.indexOf('export async function setAgentActive'));
  const body = fn.slice(0, fn.indexOf('\n}\n'));
  assert.ok(body.includes(".select('id')"), 'no row check on update');
  assert.ok(body.includes('data.length === 0'), 'zero rows not treated as failure');
  assert.ok(body.includes('does not have permission'));
  // App surfaces the failure and does not flip UI state on error.
  const app = read('src/App.tsx');
  const toggle = app.slice(app.indexOf('async function portalToggleAgent'));
  const toggleBody = toggle.slice(0, toggle.indexOf('async function portalSupportSend'));
  assert.ok(toggleBody.includes('setToggleError('));
  assert.ok(toggleBody.indexOf('if (error)') < toggleBody.indexOf('setPortalBundle(updated)'));
  assert.ok(toggleBody.includes('Agent status was not changed'));
  // ClientPortal renders the error.
  assert.ok(read('src/views/ClientPortal.tsx').includes('{toggleError && <p className="err" role="alert">{toggleError}</p>}'));
});

// (23) AI Home renders the usage summary Dashboard computes/passes.
check('usage lives in Advanced Dashboard, not on the empty first screen', () => {
  const d = read('src/views/Dashboard.tsx');
  assert.ok(d.includes('usageSummary'), 'usage still computed for Advanced Dashboard');
  const h = read('src/views/AIHome.tsx');
  assert.ok(!h.includes('Usage — {p.usageSummary}'), 'usage line off the first screen');
});

// (25) Sign-out clears seller-scoped localStorage, keeps prefs/demo.
check('sign-out clears seller-scoped keys and keeps non-sensitive prefs', () => {
  const a = read('src/lib/auth.ts');
  for (const key of [
    'aw-ai-home-chats:',
    'awsp_guided_draft_v1',
    'awsp_form_draft_v1',
    'aw_phone_setups',
    'aw_owner_audit_log',
  ]) {
    assert.ok(a.includes(`'${key}'`), `missing scoped key ${key}`);
  }
  // Currency pref and demo state are NOT in the removal lists.
  const lists = a.slice(a.indexOf('SELLER_SCOPED_KEY_PREFIXES'), a.indexOf('export function clearSellerScopedLocalStorage'));
  assert.ok(!lists.includes('aw_seller_currency'));
  assert.ok(!lists.includes('awsp_state_v1'));
  // signOut clears even if the network sign-out throws; demo mode untouched.
  assert.ok(a.includes('} finally {\n    clearSellerScopedLocalStorage();'));
  // Updated 2026-12-23v: signOut now returns { error } (server failure
  // was previously ignored); demo mode still returns before any clear.
  assert.ok(a.includes('if (!supabase) return { error: null }; // demo mode'));
  // App sweeps again after leaving the dashboard (pending autosave timers).
  const app = read('src/App.tsx');
  assert.ok(app.includes('if (isRealMode) clearSellerScopedLocalStorage();'));

  // Behavioural check of the same prefix/exact rules against a fake store.
  const prefixes = ['aw-ai-home-chats:', 'awsp_guided_draft_v1', 'awsp_form_draft_v1'];
  const exact = ['aw_phone_setups', 'aw_owner_audit_log'];
  const store = new Map([
    ['aw-ai-home-chats:seller-1', '[]'],
    ['aw-ai-home-chats:demo', '[]'],
    ['awsp_guided_draft_v1:seller-1', '{}'],
    ['awsp_form_draft_v1:seller-1', '{}'],
    ['aw_phone_setups', '[]'],
    ['aw_owner_audit_log', '[]'],
    ['aw_seller_currency', 'USD'],
    ['awsp_state_v1', '{}'],
    ['unrelated', 'x'],
  ]);
  for (const key of [...store.keys()]) {
    if (exact.includes(key) || prefixes.some((p) => key.startsWith(p))) store.delete(key);
  }
  assert.deepEqual([...store.keys()].sort(), ['aw_seller_currency', 'awsp_state_v1', 'unrelated']);
});

// (24-copy) Dishonest copy fixed.
check('playbook and app-picker copy is honest', () => {
  const d = read('src/views/Dashboard.tsx');
  assert.ok(!d.includes('Offer a 14-day trial'), 'automatic 14-day trial still claimed');
  assert.ok(d.includes('no automatic trial switch in the app yet'));
  assert.ok(!d.includes('bookings land on their calendar'), 'calendar sync still claimed');
  assert.ok(d.includes('live Google Calendar sync is Setup pending'));
  const s = read('src/components/AgentStudio.tsx');
  assert.ok(!s.includes('2,000+ apps'), 'app count still claimed');
  assert.ok(s.includes('placeholder="Search planned apps (Calendly, HubSpot, Shopify...)"'));
});

// Webhook integration in App/Dashboard preserved untouched.
check('webhook integration preserved', () => {
  assert.ok(read('src/App.tsx').includes("import { fireWebhookEvent } from './lib/webhooks';"));
  assert.ok(read('src/views/Dashboard.tsx').includes("import { fireWebhookEvent, isSafeWebhookUrl } from '../lib/webhooks';"));
});

console.log(`\n${passed}/6 PASS`);
