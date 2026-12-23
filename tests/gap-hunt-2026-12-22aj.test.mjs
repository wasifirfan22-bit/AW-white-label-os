// Gap-hunt 2026-12-22aj (Part B): client portal / test-link demo /
// widget demo flow.
// Confirmed gaps fixed:
//  1. ClientPortal showed the SELLER's payment-link status label
//     ("Client says paid — verify it") to the client; a cancelled
//     subscription with a future period end read "valid until
//     <future date>", and a 0 amount rendered as "$0"; agent rows
//     showed a trailing "·" for empty industry and blank counts;
//     paused agents had no test-link next step; call summaries kept
//     the internal "Lead from test call:" prefix; lead tags showed
//     raw camelCase keys plus name/phone duplicates and empty values.
//  2. Portal Support: a thrown send left no error message at all,
//     and typing during a send was wiped by the success clear.
//  3. TestLinkPage: "Hide chat test" (and starting a test call)
//     unmounted the chat widget, wiping the typed draft and any
//     half-collected booking fields while the transcript stayed;
//     a stale "details saved" notice survived into the next test;
//     a thrown save left "Saving your details…" stuck forever (call)
//     or no failure notice (chat lead).
//  4. WidgetDemo invented services (every clinic = "Dental care",
//     every salon = "bridal packages") instead of the agent's real
//     industry; long business/agent names could overflow mobile.
// Run: node --test tests/gap-hunt-2026-12-22aj.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { subscriptionStatusLabel } from '../src/lib/expiry.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const portal = read('src/views/ClientPortal.tsx');
const testLink = read('src/views/TestLinkPage.tsx');
const widgetDemo = read('src/views/WidgetDemo.tsx');

// ---- 1. portal copy / wrong data ----

test('portal payment status speaks to the client, not the seller', () => {
  assert.ok(portal.includes('function clientPaymentStatusLabel'));
  assert.ok(portal.includes("case 'claimed': return 'Waiting for your seller to verify';"));
  assert.ok(!portal.includes('paymentLinkStatusLabel'));
  assert.ok(!portal.includes('Client says paid'));
});

test('cancelled subscription never reads "valid until", $0 never shown', () => {
  assert.ok(portal.includes("subscription.status !== 'active'"));
  assert.ok(portal.includes('subscriptionStatusLabel(subscription.status, subscription.periodEnd)'));
  assert.equal(subscriptionStatusLabel('cancelled', '2999-01-01'), 'Cancelled');
  // Every amount render is guarded on a recorded amount.
  assert.ok(!portal.includes('· {formatMoney(subscription.amountPkr'));
  assert.equal((portal.match(/subscription\.amountPkr > 0/g) ?? []).length, 3);
  // Ended branch wording kept for the earlier wave's test.
  assert.ok(portal.includes('Subscription: Ended {formatDateOnlyDisplay(subscription.periodEnd)}'));
});

test('agent rows: no trailing separator, no blank counts, paused next step', () => {
  assert.ok(portal.includes('a.industry?.trim()].filter(Boolean).join'));
  assert.ok(portal.includes('Chats: {a.chatsCount ?? 0} · Calls: {a.callsCount ?? 0}'));
  assert.ok(portal.includes('The test link opens once this agent is ON'));
});

test('call summary prefix and lead tags are client-readable', () => {
  assert.ok(portal.includes("c.summary.replace(/^Lead from test call: /, 'Test call — ')"));
  assert.ok(portal.includes('function collectedKeyLabel'));
  assert.ok(portal.includes("!['name', 'phone'].includes(k.toLowerCase())"));
  assert.ok(portal.includes('v?.trim()'));
});

// ---- 2. portal support send ----

test('support send failure is shown and typing survives a send', () => {
  assert.ok(portal.includes('} catch {'));
  assert.ok(portal.includes('Message could not be sent — your text is still here.'));
  assert.ok(portal.includes('value={supportDraft} disabled={supportSending}'));
});

// ---- 3. test-link chat state / save honesty ----

test('chat widget stays mounted across Hide and test calls', () => {
  assert.ok(testLink.includes('const [chatMounted, setChatMounted] = useState(false);'));
  assert.ok(testLink.includes('const chatBox = chatMounted'));
  assert.ok(testLink.includes("display: chatting && !calling ? undefined : 'none'"));
  // Rendered as a stable sibling in both branches, placeholder in card.
  assert.equal((testLink.match(/\{chatBox\}/g) ?? []).length, 2);
  assert.ok(testLink.includes('<div style={{ minHeight: 420, marginTop: 12 }} aria-hidden="true" />'));
  assert.ok(testLink.includes('setChatMounted(true)'));
});

test('stale save notice clears when a new test starts', () => {
  assert.ok(testLink.includes('onClick={() => { setSaveNotice(null); setCalling(true); }}'));
  assert.ok(testLink.includes('if (!chatting) { setChatMounted(true); setSaveNotice(null); }'));
});

test('thrown saves report failure instead of sticking on Saving', () => {
  assert.ok(testLink.includes('})().catch((e) => {'));
  assert.ok(testLink.includes("console.error('Test-link save failed:', e);"));
  assert.ok(testLink.includes('const promise = handleChatLeadInner(leadName, leadPhone, note, collectedData);')); // 23f: in-flight dedupe shape
  assert.ok(testLink.includes("console.error('Chat lead save failed:', e);"));
});

// ---- 4. widget demo honesty / mobile ----

test('widget demo shows the real industry, never invented services', () => {
  assert.ok(widgetDemo.includes('agent.industry?.trim()'));
  assert.ok(!widgetDemo.includes('Dental care'));
  assert.ok(!widgetDemo.includes('bridal'));
});

test('long names wrap instead of overflowing on mobile', () => {
  assert.ok(portal.includes("<h1 style={{ overflowWrap: 'anywhere' }}>{client.businessName}</h1>"));
  assert.ok(widgetDemo.includes("<h1 style={{ overflowWrap: 'anywhere' }}>{client.businessName}</h1>"));
  assert.ok(testLink.includes("overflowWrap: 'anywhere', maxWidth: '100%'"));
  assert.ok(testLink.includes("<h1 style={{ overflowWrap: 'anywhere' }}>Meet {realAgent.name}</h1>"));
});

test('sample/preview chat never claims details were sent', () => {
  const widget = read('src/components/ChatWidget.tsx');
  assert.ok(widget.includes('if (demoMode || preview) {'));
  assert.ok(widget.includes('This is a sample demo, so your details were not saved or sent anywhere'));
});
