// Gap-hunt 2026-12-23f (batch B): public client-facing surfaces
// (ClientSignup #/join, SellerLanding #/s, TestLinkPage, WidgetDemo).
// Confirmed gaps fixed:
//  1. ClientSignup: after email-confirm + resubmit succeeded, the
//     done screen still told the client to confirm their email
//     (needsEmailConfirm never cleared); junk business/contact names
//     and city ("1", "!!!") became the pending client; double submit
//     in the same tick both passed the busy state check.
//  2. SellerLanding demo builder: junk optional contact phone/name
//     rode into the copied summary; half-typed question lost on
//     reload; unbounded transcript could blow sessionStorage quota
//     and silently stop the whole draft saving; Enter during IME
//     composition sent half-composed text; long words clipped.
//  3. TestLinkPage: lead_captured webhook fired with a fake lead
//     when no contact details were collected; same call details
//     submitted twice created duplicate lead+booking; concurrent
//     chat-lead submits could insert twice; emoji/blank agent name
//     broke the avatar initial; long agent name clipped buttons.
//  4. WidgetDemo: voice-only agent still claimed a website widget
//     would be installed and let the seller test one; placeholder
//     phone shown as the business number; lead line could clip.
// Run: node --test tests/gap-hunt-2026-12-23f.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const signup = read('src/views/ClientSignup.tsx');
const landing = read('src/views/SellerLanding.tsx');
const testLink = read('src/views/TestLinkPage.tsx');
const widgetDemo = read('src/views/WidgetDemo.tsx');

test('signup: every done path clears the stale confirm-email flag', () => {
  const donePaths = signup.match(/setDone\(true\)/g) ?? [];
  const clears = signup.match(/setNeedsEmailConfirm\(false\);\n\s+setDone\(true\)/g) ?? [];
  assert.equal(donePaths.length, 3);
  assert.equal(clears.length, donePaths.length);
});

test('signup: junk business/contact names and city are refused', () => {
  assert.ok(signup.includes("businessName.trim().length < 2 || !/\\p{L}/u.test(businessName)"));
  assert.ok(signup.includes('const contactIssue = checkoutNameIssue(contactName);'));
  assert.ok(signup.includes("if (city.trim() && !/\\p{L}/u.test(city))"));
});

test('signup: synchronous busy latch guards submit and resend', () => {
  assert.ok(signup.includes('const busyRef = useRef(false);'));
  assert.ok((signup.match(/if \(busyRef\.current\) return;/g) ?? []).length >= 2);
  assert.ok(signup.includes('setBusyBoth(true);'));
  assert.ok(!/[^Both]setBusy\(true\)/.test(signup));
});

test('seller landing: junk optional contact details refused before build', () => {
  assert.ok(landing.includes('phoneDigits.length < 7 || phoneDigits.length > 15'));
  assert.ok(landing.includes('/^(\\d)\\1+$/.test(phoneDigits)'));
  assert.ok(landing.includes("if (contactName.trim() && !/\\p{L}/u.test(contactName))"));
  // Validation runs before the demo is built, not after.
  assert.ok(landing.indexOf('phoneDigits') < landing.indexOf('setBuilt({'));
});

test('seller landing: question draft persists, transcript capped', () => {
  assert.ok(landing.includes("const [draft, setDraft] = useState(savedStr('draft'));"));
  assert.ok(landing.includes('msgs: msgs.slice(-50), draft,'));
  assert.ok((landing.match(/slice\(-50\)/g) ?? []).length >= 2);
});

test('seller landing: IME Enter does not send, long words wrap', () => {
  assert.ok(landing.includes('!e.nativeEvent.isComposing'));
  assert.ok((landing.match(/overflowWrap: 'anywhere'/g) ?? []).length >= 3);
});

test('test link: no fake lead webhook without contact details', () => {
  assert.ok(testLink.includes('else if (hasLeadDetails && leadRes.leadId) void fireWebhookEvent'));
});

test('test link: duplicate call details save once, failure re-arms retry', () => {
  assert.ok(testLink.includes('const savedCallRef = useRef<string | null>(null);'));
  assert.ok(testLink.includes('if (savedCallRef.current === callKey) {'));
  assert.ok(testLink.includes('already saved from your earlier test call'));
  // Latch set before the async save, cleared on both failure paths.
  assert.ok(testLink.indexOf('savedCallRef.current = callKey;') < testLink.indexOf('Saving your details'));
  assert.ok((testLink.match(/savedCallRef\.current = null;/g) ?? []).length >= 2);
});

test('test link: concurrent chat-lead submits share one insert', () => {
  assert.ok(testLink.includes('chatLeadInFlightRef'));
  assert.ok(testLink.includes('if (chatLeadInFlightRef.current?.key === key) return chatLeadInFlightRef.current.promise;'));
  assert.ok(testLink.includes('chatLeadInFlightRef.current = null;'));
});

test('test link: avatar initial emoji/blank safe, buttons wrap', () => {
  assert.ok(testLink.includes("Array.from(realAgent.name.trim())[0] ?? '?'"));
  assert.ok(!testLink.includes('realAgent.name.slice(0, 1)'));
  assert.ok((testLink.match(/maxWidth: '100%'/g) ?? []).length >= 2);
});

test('widget demo: voice-only agent gets no widget claim or widget', () => {
  assert.ok(widgetDemo.includes("const voiceOnly = agent.agentType === 'voice';"));
  assert.ok(widgetDemo.includes('no website chat widget to install'));
  assert.ok(widgetDemo.includes('{!voiceOnly && <ChatWidget'));
  assert.ok(widgetDemo.includes('{!voiceOnly && ('));
});

test('widget demo: placeholder phone hidden, lead line wraps', () => {
  assert.ok(widgetDemo.includes('const shownPhone'));
  assert.ok(widgetDemo.includes('[client.city, shownPhone]'));
  assert.ok(!widgetDemo.includes('[client.city, client.phone]'));
  assert.ok(widgetDemo.includes('<p className="lead" style={{ overflowWrap: \'anywhere\' }}>'));
});
