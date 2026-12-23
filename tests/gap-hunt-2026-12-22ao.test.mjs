// Gap-hunt 2026-12-22ao (part A): Dashboard — community waitlist
// outcome, notifications panel dismissal, Billing/announcements/
// sidebar micro-audit.
// Confirmed gaps fixed:
//  1. Waitlist join: a void/undefined outcome (fire-and-forget
//     caller in App) was treated as success — "You are on the
//     waitlist" claimed and persisted even when the server insert
//     failed invisibly. A failed localStorage persist (private
//     mode) also still claimed joined, so reload re-offered the
//     button and duplicate leads piled up. No re-entry guard
//     beyond the disabled attribute (double-click race).
//  2. Notifications panel: no Escape / outside-click close, no
//     aria-haspopup/controls. Mobile nav menu: same, no
//     aria-controls. Tab-change close from last wave kept.
//  3. Billing: zero clients rendered a blank list with no next
//     step; subscription showed the raw stored status ("active"
//     past period end, unlike Owner/portal which derive Expired);
//     the shown subscription was last-created, not furthest
//     period end; multi-agent clients showed only the first agent;
//     a Pending record was labelled "Last payment".
//  4. Announcements: dismissing unmounted the focused button and
//     dropped keyboard focus to the top of the page.
// Run: node --test tests/gap-hunt-2026-12-22ao.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { subscriptionStatusLabel } from '../src/lib/expiry.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dash = read('src/views/Dashboard.tsx');
const slice = (from, to) => dash.slice(dash.indexOf(from), dash.indexOf(to));

// ---- 1. waitlist join outcome ----

test('waitlist join claims success only on an explicit true', () => {
  const tab = slice('function ReferralsTab', 'function VideosTab');
  assert.ok(tab.includes('if (ok !== true) {'));
  assert.ok(!tab.includes('if (ok === false) {'));
  assert.ok(tab.includes('Waitlist signup could not be confirmed as saved — please try again.'));
  // Persist happens only after confirmed save, joined only after persist.
  const okIdx = tab.indexOf('if (ok !== true)');
  const persistIdx = tab.indexOf("window.localStorage.setItem(joinedKey, '1')");
  const joinedIdx = tab.indexOf('setJoined(true)');
  assert.ok(okIdx < persistIdx && persistIdx < joinedIdx);
});

test('waitlist persist failure is honest and latched against duplicates', () => {
  const tab = slice('function ReferralsTab', 'function VideosTab');
  assert.ok(tab.includes('joinUnremembered'));
  assert.ok(tab.includes('this browser could not remember it'));
  assert.ok(tab.includes('disabled={joining || joinUnremembered}'));
  // The old silent private-mode swallow is gone from the join handler.
  assert.ok(!tab.includes("catch { /* private mode */ } setJoined(true)"));
});

test('waitlist join has a re-entry guard beyond the disabled attribute', () => {
  const tab = slice('function ReferralsTab', 'function VideosTab');
  assert.ok(tab.includes('const joiningRef = useRef(false);'));
  assert.ok(tab.includes('if (joiningRef.current || joinUnremembered) return;'));
  assert.ok(tab.includes('joiningRef.current = false;'));
});

// ---- 2. notifications + mobile nav dismissal ----

test('notifications panel closes on Escape and outside click', () => {
  assert.ok(dash.includes("if (e.key !== 'Escape') return;"));
  assert.ok(dash.includes("document.addEventListener('pointerdown', onPointerDown)"));
  assert.ok(dash.includes('!notifWrapRef.current.contains(e.target as Node)'));
  assert.ok(dash.includes('notifButtonRef.current?.focus()'));
  // Listeners are cleaned up.
  assert.ok(dash.includes("document.removeEventListener('keydown', onKeyDown)"));
  assert.ok(dash.includes("document.removeEventListener('pointerdown', onPointerDown)"));
  // Tab-change close from the previous wave is intact.
  assert.ok(dash.includes('setShowNotifications(false);\n    setStudioId(null);'));
});

test('notifications toggle and panel are wired for assistive tech', () => {
  assert.ok(dash.includes('aria-haspopup="true"'));
  assert.ok(dash.includes('aria-controls="seller-notifications-panel"'));
  assert.ok(dash.includes('id="seller-notifications-panel" role="group" aria-label="Notifications"'));
  assert.ok(dash.includes('aria-expanded={showNotifications}'));
});

test('mobile nav menu closes on Escape and names its regions', () => {
  assert.ok(dash.includes('aria-controls="seller-nav-scroll seller-nav-bottom"'));
  assert.ok(dash.includes('id="seller-nav-scroll"'));
  assert.ok(dash.includes('id="seller-nav-bottom"'));
  assert.ok(dash.includes('navButtonRef.current?.focus()'));
});

// ---- 3. billing ----

test('billing empty state gives a next step', () => {
  const tab = slice('function BillingTab', 'function ReferralsTab');
  assert.ok(tab.includes('No clients yet — billing appears here'));
  assert.ok(tab.includes('Add your first client'));
  assert.ok(dash.includes("onOpenClients={() => selectTab('clients')}"));
});

test('billing subscription status is derived, not raw stored status', () => {
  assert.equal(subscriptionStatusLabel('active', '2020-01-01'), 'Expired');
  assert.equal(subscriptionStatusLabel('cancelled', '2999-01-01'), 'Cancelled');
  const tab = slice('function BillingTab', 'function ReferralsTab');
  assert.ok(tab.includes('subscriptionStatusLabel(sub.status, sub.periodEnd)'));
  assert.ok(!tab.includes('· {sub.status} ·'));
  // Furthest period end wins, not last created.
  assert.ok(tab.includes('.sort((a, b) => a.periodEnd.localeCompare(b.periodEnd))'));
});

test('billing shows all agents and labels pending records honestly', () => {
  const tab = slice('function BillingTab', 'function ReferralsTab');
  assert.ok(tab.includes('clientAgents.length > 1'));
  assert.ok(tab.includes('Last payment record:'));
  assert.ok(!tab.includes('· Last payment:'));
});

// ---- 4. announcements focus ----

test('announcement dismiss keeps keyboard focus in place', () => {
  assert.ok(dash.includes('data-announcement-dismiss="true"'));
  assert.ok(dash.includes("document.querySelector<HTMLElement>('.dash-main')?.focus()"));
  assert.ok(dash.includes('<main className="dash-main" tabIndex={-1}>'));
});
