// Gap-hunt 2026-12-22x (batch B): client-facing surfaces
// (ClientPortal, TestLinkPage, WidgetDemo, clientShare, demoLinks).
// Confirmed gaps fixed:
//  1. Test-link "Chat with …" opened a CLOSED widget FAB — a second
//     dead click (defaultOpen existed for the embed, never passed here);
//     save notice rendered under the fixed widget panel (covered on
//     mobile); branded paused/draft cards still offered platform
//     "Go to home"; loading state unannounced; toggle had no
//     aria-expanded; avatar initial read out by screen readers.
//  2. Portal subscription rows stay 'active' forever in the DB, so an
//     ended period read "Active · valid until <past date>" with no
//     renewal next step. Bookings showed only free-text appointment
//     ("Tomorrow at 4 PM") with no exact date/timezone even when the
//     structured instant was saved. "— · —" placeholder city/phone,
//     phone-usage copy blamed "your provider" (it is seller pricing),
//     leads empty-state ignored test-call leads, support 2000-char cap
//     truncated silently.
//  3. WidgetDemo claimed "no lead is ever missed" even with lead
//     capture OFF; same "— · —" placeholders.
//  4. waDigits folded extension digits into the WhatsApp number
//     (wrong wa.me link); signup link did not encode the seller id;
//     referralFromHash returned '' for ?ref= ; demoInviteText told
//     chat-only prospects to "Press Call".
//  5. Demo test-link snapshot dropped the seller's widget appearance
//     (position/theme/size/icon/colour) and Bot Builder personality /
//     additional info / answer style / bot goal — the shared sample
//     neither looked nor answered like the configured chatbot.
//     Demo pay snapshot mapped claimed/refunded/disputed to 'active',
//     reopening a claimed sample as a payable page.
// Run: node --test tests/gap-hunt-2026-12-22x.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { waDigits, clientSignupLink, referralFromHash, demoInviteText } from '../src/lib/clientShare.ts';

globalThis.window = { location: { origin: 'https://example.com', pathname: '/app' } };
const { demoTestLinkFor, decodeDemoTestSnapshot, demoPayLinkFor, decodeDemoPaySnapshot } =
  await import('../src/lib/demoLinks.ts');

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const portal = read('src/views/ClientPortal.tsx');
const testLink = read('src/views/TestLinkPage.tsx');
const widgetDemo = read('src/views/WidgetDemo.tsx');

// ---- 4. clientShare pure functions ----

test('waDigits strips extension digits instead of building a wrong number', () => {
  assert.equal(waDigits('+92 300 1234567 ext 89'), '923001234567');
  assert.equal(waDigits('+1 555 010 2030 x123'), '15550102030');
  assert.equal(waDigits('0300 1234567'), '923001234567');
});

test('signup link encodes the seller id; empty ref is null', () => {
  assert.ok(clientSignupLink('a/b?c').endsWith('#/join/a%2Fb%3Fc'));
  assert.equal(referralFromHash('#/checkout?ref='), null);
  assert.equal(referralFromHash('#/checkout?ref=%20'), null);
  assert.equal(referralFromHash('#/checkout?ref=seller-1'), 'seller-1');
});

test('demo invite never tells a chat-only prospect to press Call', () => {
  const text = demoInviteText('Bright Services', 'https://example.com/#/demo-test/x');
  assert.doesNotMatch(text, /Press Call/);
  assert.match(text, /try the agent yourself/);
});

// ---- 5. demoLinks snapshots ----

const agent = {
  id: 'a1', clientId: 'c1', name: 'Sam', greeting: 'Hello!', firstMessage: 'Hello!',
  knowledge: 'Q: Price? A: $50.', industry: 'Other', agentType: 'both',
  timezone: 'Asia/Karachi', language: 'English', voiceGoal: '', chatbotGoal: '',
  botGoal: 'Book appointments', botPersonality: 'Warm and brief',
  botAdditionalInfo: 'Parking is free behind the shop.', botAnswerStyle: 'Short answers',
  botLeadCapture: true, dataFields: [{ key: 'name', label: 'Name', enabled: true }],
  widget: {
    size: 'large', icon: 'phone', avatarUrl: 'data:image/png;base64,SECRET',
    shade: '#3f3f46', theme: 'Ocean', customColor: '', customWidth: 400,
    iconUrl: 'data:image/png;base64,SECRET', position: 'left',
  },
};
const client = { id: 'c1', businessName: 'Bright Services', type: 'other', city: 'Karachi', phone: '+92 300 0000000' };

test('demo test snapshot carries widget appearance + bot builder fields, no data URLs', () => {
  const link = demoTestLinkFor(agent, client);
  assert.ok(!link.includes('SECRET'));
  const snap = decodeDemoTestSnapshot(link.split('#/demo-test/')[1]);
  assert.equal(snap.agent.widget.position, 'left');
  assert.equal(snap.agent.widget.theme, 'Ocean');
  assert.equal(snap.agent.widget.size, 'large');
  assert.equal(snap.agent.widget.icon, 'phone');
  assert.equal(snap.agent.widget.shade, '#3f3f46');
  assert.equal(snap.agent.widget.customWidth, 400);
  assert.equal(snap.agent.widget.avatarUrl, '');
  assert.equal(snap.agent.botPersonality, 'Warm and brief');
  assert.equal(snap.agent.botAdditionalInfo, 'Parking is free behind the shop.');
  assert.equal(snap.agent.botAnswerStyle, 'Short answers');
  assert.equal(snap.agent.botGoal, 'Book appointments');
});

test('demo test snapshot whitelists hand-edited widget values', () => {
  const evil = { ...agent, widget: { size: 'huge', icon: 'upload', shade: 'red;}', theme: 'Evil', customColor: 'url(x)', customWidth: 99999, position: 'middle' } };
  const snap = decodeDemoTestSnapshot(demoTestLinkFor(evil, client).split('#/demo-test/')[1]);
  assert.equal(snap.agent.widget.size, 'normal');
  assert.equal(snap.agent.widget.icon, 'bubbles');
  assert.equal(snap.agent.widget.shade, '#111111');
  assert.equal(snap.agent.widget.theme, 'Classic');
  assert.equal(snap.agent.widget.customColor, '');
  assert.equal(snap.agent.widget.customWidth, 480);
  assert.equal(snap.agent.widget.position, 'right');
});

test('demo test snapshot still works for agents with no widget object', () => {
  const bare = { ...agent, widget: undefined };
  const snap = decodeDemoTestSnapshot(demoTestLinkFor(bare, client).split('#/demo-test/')[1]);
  assert.equal(snap.agent.widget.position, 'right');
  assert.equal(snap.agent.name, 'Sam');
});

test('demo pay snapshot preserves claimed/refunded/disputed status', () => {
  for (const status of ['claimed', 'refunded', 'disputed', 'paid', 'cancelled', 'active']) {
    const link = demoPayLinkFor(
      { id: 'l1', token: 't', clientId: 'c1', label: 'Fee', amountPkr: 50, method: 'Bank', status, demo: true },
      'Bright Services',
    );
    assert.equal(decodeDemoPaySnapshot(link.split('#/demo-pay/')[1]).status, status, status);
  }
});

// ---- 1. TestLinkPage ----

test('test-link chat opens directly, toggle announced, notice above widget', () => {
  assert.match(testLink, /defaultOpen\s*\n\s*\/>/);
  assert.match(testLink, /aria-expanded=\{chatting\}/);
  assert.match(testLink, /<p className="muted" role="status">Loading demo…<\/p>/);
  assert.match(testLink, /className="call-avatar"[^>]*aria-hidden="true"/);
  // Save notice must precede the chat frame in source order.
  assert.ok(testLink.indexOf('saveNotice && <p') < testLink.indexOf('chatting && realAgent.agentType'));
});

test('branded paused/draft cards never offer the platform home', () => {
  const guards = testLink.match(/!sellerBrand\?\.isSellerBrand && <button/g) ?? [];
  assert.equal(guards.length, 3); // paused + draft + main card
});

// ---- 2. ClientPortal ----

test('ended subscription reads ended with a renewal next step', () => {
  assert.match(portal, /function subscriptionEnded\(periodEnd: string\): boolean/);
  assert.match(portal, /Subscription: Ended \{formatDateOnlyDisplay\(subscription\.periodEnd\)\}/);
  assert.match(portal, /ask your seller in Support below about renewing/);
});

test('booking shows structured appointment time with timezone when saved', () => {
  assert.match(portal, /formatAppointmentAt\(b\.appointmentAt, b\.appointmentTimezone\)/);
  assert.match(portal, /Appointment time:/);
});

test('portal placeholders, phone-usage copy, leads empty state, support counter', () => {
  assert.match(portal, /filter\(\(v\) => v && v\.trim\(\) && v\.trim\(\) !== '—'\)/);
  assert.doesNotMatch(portal, /charged by your provider/);
  assert.match(portal, /at your seller's per-minute rate/);
  assert.match(portal, /chat widget or a test call, the lead will appear here/);
  assert.match(portal, /supportDraft\.length > 1800/);
  assert.match(portal, /maximum reached, extra text will not be added/);
});

// ---- 3. WidgetDemo ----

test('widget demo never claims no missed lead when capture is off', () => {
  assert.doesNotMatch(widgetDemo, /no lead is ever missed/);
  assert.match(widgetDemo, /with lead capture off, they are routed to contact the business directly/);
  assert.match(widgetDemo, /filter\(\(v\) => v && v\.trim\(\) && v\.trim\(\) !== '—'\)/);
});
