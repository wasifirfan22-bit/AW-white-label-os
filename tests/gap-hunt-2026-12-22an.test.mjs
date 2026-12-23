// Gap-hunt 2026-12-22an (batch B): seller Agents list + Clients tab
// management, plus Notifications / Support / Referrals.
// Confirmed gaps fixed:
//  1. Agents search: padded query (" rose ") matched nothing; the
//     client phone shown on the card was not searchable; status/type
//     words ("paused", "chatbot") found nothing. Empty state said
//     "No agents match this filter" even with zero agents and gave
//     no way to clear a filter. Emoji-first names broke initials.
//  2. Agents menu Publish/Pause/Delete: no busy lock (reopen menu,
//     double-fire), a thrown save was silent and left the previous
//     action's success banner standing; failures rendered as ok.
//  3. Clients: contact email regex accepted a@b..com (portal invite
//     + sign-in can never work); placeholder phones (+92 300
//     0000000) saved as real numbers; a thrown add/edit save stuck
//     the Saving latch or stayed silent; Approve/Reject had no busy
//     lock and reported into the off-screen form card; empty client
//     list had no next step; PriceEditor stuck on "Saving…" when
//     the save threw and overwrote typing during a save.
//  4. Client access: any saved email (incl. ?/& header-smuggling
//     junk) became a mailto invite; an unusable WhatsApp number
//     silently hid its button with no reason.
//  5. Referrals: commission total counted signed-up (unpaid)
//     referrals as recorded money; community waitlist "joined" was
//     memory-only, so reload re-offered the button and duplicate
//     waitlist leads piled up; copy timer could clear a fresh
//     "Copied" early.
//  6. Support: threads in client order buried fresh messages; a
//     thrown reply was silent; text typed while sending was wiped
//     on success; platform support email went into mailto unchecked.
//  7. Notifications: a future-dated lead/message kept the badge
//     lit forever (seen stamp could never pass it); the panel
//     stayed open after picking another tab.
// Run: node --test tests/gap-hunt-2026-12-22an.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  agentInitials, agentMatchesSearch, contactPhoneValid,
  isNotificationNewer, referralCommissionTotal, sortByLatestMessage,
  strictEmailUsable,
} from '../src/lib/dashboardGuard.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dash = read('src/views/Dashboard.tsx');
const slice = (from, to) => dash.slice(dash.indexOf(from), dash.indexOf(to));

// ---- 1. agents search / initials / empty states ----

test('agent search trims, matches status/type/client and phone digits', () => {
  const a = { name: 'Rosé Assistant', industry: 'Salon', status: 'Paused', typeLabel: 'Voice + Chatbot' };
  assert.equal(agentMatchesSearch(a, 'Bright Salon', '+92 300 1234567', '  rose '), true);
  assert.equal(agentMatchesSearch(a, 'Bright Salon', '+92 300 1234567', 'PAUSED'), true);
  assert.equal(agentMatchesSearch(a, 'Bright Salon', '+92 300 1234567', 'chatbot'), true);
  assert.equal(agentMatchesSearch(a, 'Bright Salon', '+92 300 1234567', 'bright'), true);
  assert.equal(agentMatchesSearch(a, 'Bright Salon', '+92 300 1234567', '0300'), true);
  assert.equal(agentMatchesSearch(a, 'Bright Salon', '+92 300 1234567', '+92 300'), true);
  assert.equal(agentMatchesSearch(a, 'Bright Salon', '+92 300 1234567', '0321'), false);
  assert.equal(agentMatchesSearch(a, 'Bright Salon', '', 'dentist'), false);
  assert.equal(agentMatchesSearch(a, 'Bright Salon', '', '   '), true);
});

test('agent initials survive emoji and blank names', () => {
  assert.equal(agentInitials('😀 Rose'), '😀R');
  assert.equal(agentInitials('rose assistant'), 'RA');
  assert.equal(agentInitials('  '), '?');
});

test('agents empty states distinguish none vs filtered, with clear action', () => {
  const tab = slice('function AgentsTab', 'function FormBuilder');
  assert.ok(tab.includes('No agents yet'));
  assert.ok(tab.includes('Clear search &amp; filters'));
  assert.ok(!tab.includes('No agents match this filter.'));
  assert.ok(tab.includes('agentMatchesSearch('));
  assert.ok(tab.includes('agentInitials(a.name)'));
});

// ---- 2. agents menu busy / throw / stale feedback ----

test('agent publish/pause/delete share a busy lock and honest feedback', () => {
  const tab = slice('function AgentsTab', 'function FormBuilder');
  assert.ok(tab.includes('async function agentAction('));
  assert.ok(tab.includes('if (agentBusyId) return;'));
  assert.ok(tab.includes("agentFeedback('');")); // stale success cleared up front
  assert.ok(tab.includes('} catch {'));
  assert.ok(tab.includes("role={copiedFailed ? 'alert' : 'status'}"));
  assert.equal(tab.split('disabled={agentBusyId === a.id}').length - 1, 3);
});

// ---- 3. clients validation + save throws + approve/reject ----

test('strict email and placeholder phone rejection', () => {
  assert.equal(strictEmailUsable('owner@bright-salon.com'), true);
  assert.equal(strictEmailUsable('a@b..com'), false);
  assert.equal(strictEmailUsable('a@b.com?subject=x&bcc=evil@x.com'), false);
  assert.equal(strictEmailUsable('.ali@x.com'), false);
  assert.equal(strictEmailUsable('ali@x.c'), false);
  assert.equal(contactPhoneValid('+92 300 1234567'), true);
  assert.equal(contactPhoneValid('0300 1234567'), true);
  assert.equal(contactPhoneValid('+92 300 0000000'), false);
  assert.equal(contactPhoneValid('+1 555 000 0000'), false);
  assert.equal(contactPhoneValid('0000000'), false);
  assert.ok(dash.includes('return strictEmailUsable(v);'));
  assert.ok(dash.includes('return contactPhoneValid(v);'));
});

test('client add/edit thrown saves release the latch with an error', () => {
  const tab = slice('function ClientsTab', 'function PriceEditor');
  assert.ok(tab.includes("setErr('Client could not be saved — your edits are still here. Please try again.');"));
  assert.ok(tab.includes("setErr('Client could not be added — your entries are still here. Please try again.');"));
  assert.ok(tab.includes('let created: CreatedRecord;'));
});

test('approve/reject busy-locked with feedback in the pending card', () => {
  const tab = slice('function ClientsTab', 'function PriceEditor');
  assert.ok(tab.includes('pendingBusyId'));
  assert.ok(tab.includes('{pendingMsg && <p className="ok feedback-banner" role="status">{pendingMsg}</p>}'));
  assert.ok(tab.includes('No clients yet — add your first client'));
});

test('price editor recovers from a thrown save and locks input', () => {
  const ed = slice('function PriceEditor', 'function statusBadge');
  assert.ok(ed.includes("disabled={state === 'saving'}"));
  assert.ok(ed.includes('} catch {'));
});

// ---- 4. client access invite guards ----

test('client access: unusable email/WhatsApp explained, no dead mailto', () => {
  const box = slice('function ClientAccessBox', 'function SettingsTab');
  assert.ok(box.includes("const canEmail = strictEmailUsable(client.contactEmail ?? '');"));
  assert.ok(box.includes('emailUnusable'));
  assert.ok(box.includes('WhatsApp needs the number with its country code'));
});

// ---- 5. referrals ----

test('commission total counts paid referrals only', () => {
  assert.equal(referralCommissionTotal([
    { status: 'paid', commissionPkr: 5000 },
    { status: 'signed_up', commissionPkr: 5000 },
    { status: 'paid', commissionPkr: Number.NaN },
  ]), 5000);
  const tab = slice('function ReferralsTab', 'function VideosTab');
  assert.ok(tab.includes('referralCommissionTotal(referrals)'));
  assert.ok(tab.includes('counts only after they pay'));
  assert.ok(tab.includes('aw-community-waitlist-v1:'));
  assert.ok(tab.includes('window.clearTimeout(copyTimerRef.current)'));
});

// ---- 6. support ----

test('support threads newest-first; reply throw/draft handled', () => {
  const threads = [
    { id: 'old', at: 100 }, { id: 'new', at: 300 }, { id: 'mid', at: 200 },
  ];
  assert.deepEqual(sortByLatestMessage(threads, (t) => t.at).map((t) => t.id), ['new', 'mid', 'old']);
  const tab = slice('function SupportTab', 'function SupportTab') || dash.slice(dash.indexOf('function SupportTab'));
  assert.ok(tab.includes('sortByLatestMessage('));
  assert.ok(tab.includes("strictEmailUsable(p.state.settings.supportEmail ?? '')"));
  assert.ok(tab.includes('Reply was NOT sent — your text is still here. Please send again.'));
  assert.ok(tab.includes("disabled={replyingId === client.id}"));
});

// ---- 7. notifications ----

test('future-dated items cannot pin the notification badge', () => {
  const seen = Date.parse('2026-12-22T10:00:00Z');
  const future = Date.parse('2027-01-01T00:00:00Z');
  const now = Date.parse('2026-12-22T11:00:00Z');
  // Before opening: counts as new. After marking seen at `now`: clears.
  assert.equal(isNotificationNewer(future, seen, false, now), true);
  assert.equal(isNotificationNewer(future, now, false, now), false);
  // Normal past item after seen: not new. Date-only today: still new.
  assert.equal(isNotificationNewer(seen - 1000, seen, false, now), false);
  const todayMidnight = new Date(2026, 11, 22).getTime();
  assert.equal(isNotificationNewer(todayMidnight, todayMidnight + 3600e3, true, todayMidnight + 7200e3), true);
  assert.ok(dash.includes('isNotificationNewer(parseNotificationAt(at)'));
  assert.ok(dash.includes('setShowNotifications(false);\n    setStudioId(null);'));
});
