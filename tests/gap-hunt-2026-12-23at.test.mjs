// Gap-hunt 2026-12-23at (batch A): knowledge / website-read / intent /
// share / webhook libs. Every bug below was probe-confirmed before fix:
// - knowledge: normalizeChannel('VOICE'/' voice ') -> 'both', leaking
//   voice-only facts into chat; items with undefined/uppercase channel
//   vanished from both channels; formatKnowledgeItem emitted a literal
//   [sms] tag; near-duplicate facts (extra spaces / full stop) taught
//   twice.
// - websiteText: a menu table/list collapsed into one >240-char
//   "sentence" that the junk rule dropped whole — all 15 prices lost,
//   pickKnowledgeLines returned only "Business: …". Struck-through old
//   prices (<del>Rs 1000</del> Rs 800) were taught alongside the new
//   price. "Dr. Ahmed" / "St. Mary Road" / "No. 5, Main Boulevard"
//   lost their first word to sentence splitting. A JS-only page's meta
//   description (prices/hours/phone) was thrown away.
// - websiteDemo: TEST-NET/documentation/Teredo/6to4/NAT64 hosts the
//   webhook guard refuses were allowed here; reader markdown tables
//   kept their pipes, ~~old price~~ survived, reference-link
//   definitions were saved as knowledge.
// - aiHomeIntent: "agent banao mat" opened a build; "agent bana sakte
//   ho?" / "kya aap agent bana sakte hain" never did; "build a chatbot
//   not a call agent" (no comma) detected 'both'; "call agent banao
//   chatbot nahi chahiye" was not a build at all.
// - clientShare: ";ext=89" / "extension 89" digits were appended to
//   the WhatsApp number, "(ext 89)" hid the button; referral id kept a
//   trailing #fragment; blank referral produced ?ref=%20%20.
// - webhooks: scrubWebhookData let sk-proj-/ghp_/xoxb-/AKIA keys, Basic
//   credentials, ?api_key= URL values and auth/session/otp/cvv/
//   card_number keys leave in the payload.
// Run: node --test tests/gap-hunt-2026-12-23at.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const K = await import('../src/lib/knowledge.ts');
const WT = await import('../src/lib/websiteText.ts');
const WD = await import('../src/lib/websiteDemo.ts');
const AH = await import('../src/lib/aiHomeIntent.ts');
const CS = await import('../src/lib/clientShare.ts');
const WH = await import('../src/lib/webhooks.ts');

// ---- knowledge ----

test('channel normalisation is case/padding tolerant, never widens to both', () => {
  assert.equal(K.normalizeChannel('VOICE'), 'voice');
  assert.equal(K.normalizeChannel(' voice '), 'voice');
  assert.equal(K.normalizeChannel('Chat'), 'chat');
  assert.equal(K.normalizeChannel('sms'), 'both');
  assert.equal(K.normalizeChannel(undefined), 'both');
  // Voice-only fact stays out of chat however the row was cased.
  const items = [{ question: 'Hours?', answer: '9 to 9', channel: 'VOICE' }];
  assert.equal(K.itemsForChannel(items, 'voice'), 'Q: Hours? A: 9 to 9');
  assert.equal(K.itemsForChannel(items, 'chat'), '');
  // Missing channel means both, not invisible.
  assert.equal(K.itemsForChannel([{ question: 'Hours?', answer: '9 to 9' }], 'chat'), 'Q: Hours? A: 9 to 9');
  assert.equal(K.formatKnowledgeItem({ question: 'Q?', answer: 'A', channel: 'sms' }), 'Q: Q? A: A');
  assert.equal(K.formatKnowledgeItem({ question: 'Q?', answer: 'A', channel: 'VOICE' }), '[voice] Q: Q? A: A');
});

test('near-duplicate facts are taught once', () => {
  assert.equal(K.knowledgeForChannel('Haircut Rs 800\nHaircut Rs 800.', 'chat'), 'Haircut Rs 800');
  assert.equal(K.knowledgeForChannel('Haircut  Rs   800\nHaircut Rs 800', 'chat'), 'Haircut  Rs   800');
});

// ---- websiteText ----

test('menu table/list prices survive extraction instead of dropping whole', () => {
  const rows = Array.from({ length: 15 }, (_, i) =>
    `<tr><td>Service number ${i + 1} deluxe treatment</td><td>Rs ${800 + i * 100}</td></tr>`).join('');
  const lines = WT.pickKnowledgeLines(
    WT.extractVisibleText(`<h1>Glow Salon</h1><table>${rows}</table><p>Open daily 9am to 9pm.</p>`),
    'Glow Salon',
  );
  assert.ok(lines.some((l) => l.includes('Rs 800')), lines.join(' | '));
  assert.ok(lines.some((l) => l.includes('Rs 1700')), lines.join(' | '));
  const lis = Array.from({ length: 15 }, (_, i) =>
    `<li>Service number ${i + 1} deluxe treatment Rs ${800 + i * 100}</li>`).join('');
  const listLines = WT.pickKnowledgeLines(
    WT.extractVisibleText(`<ul>${lis}</ul><p>Open daily 9am to 9pm.</p>`), 'Glow');
  assert.ok(listLines.length > 5, listLines.join(' | '));
});

test('struck-through old prices are not taught', () => {
  const text = WT.extractVisibleText(
    '<p>Haircut <del>Rs 1000</del> now Rs 800 only. Beard <s>Rs 500</s> Rs 300. Open daily 9am to 9pm.</p>');
  assert.ok(!text.includes('1000'), text);
  assert.ok(!text.includes('500'), text);
  assert.ok(text.includes('Rs 800'), text);
});

test('abbreviations do not split facts', () => {
  for (const fact of [
    'Dr. Ahmed sees patients Monday to Saturday at the clinic.',
    'We are at No. 5, Main Boulevard, Gulberg, Lahore.',
    'Visit our St. Mary Road branch for a free consultation.',
    'U.S. trained stylists work at our Clifton salon daily.',
  ]) {
    const lines = WT.pickKnowledgeLines(`${fact} Haircut Rs 800. Open 9am to 9pm daily.`, 'Glow');
    assert.ok(lines.includes(fact), `${fact} :: ${lines.join(' | ')}`);
  }
});

test('meta description rescues a JS-only page, normal pages unpolluted', () => {
  const metaOnly = WT.extractVisibleText(
    '<html><head><title>Glow Salon</title>'
    + '<meta name="description" content="Haircut Rs 800, open daily 9am-9pm in Clifton Karachi. Call 0300 1234567.">'
    + '</head><body><div id="root"></div></body></html>');
  assert.ok(metaOnly.includes('Haircut Rs 800'), metaOnly);
  assert.ok(metaOnly.includes('0300 1234567'), metaOnly);
  const body = `<p>${'Welcome to our salon with friendly staff and great service. '.repeat(12)}</p>`;
  const normal = WT.extractVisibleText(
    `<head><meta name="description" content="Marketing summary that should not duplicate the body copy here."></head><body>${body}</body>`);
  assert.ok(!normal.includes('Marketing summary'), normal);
});

// ---- websiteDemo ----

test('documentation/embedded-private hosts are blocked like the webhook guard', () => {
  for (const h of ['192.0.2.1', '198.51.100.1', '203.0.113.1', '[2001:db8::1]',
    '[2001:0:4136:e378:8000:63bf:3fff:fdd2]', '[2002:7f00:1::1]',
    '[64:ff9b::a9fe:a9fe]', '[64:ff9b:1:a9fe:a9fe::]']) {
    assert.equal(WD.isBlockedWebsiteHost(h), true, h);
  }
  for (const h of ['8.8.8.8', 'example.com', '[2002:808:808::1]', '[64:ff9b::808:808]']) {
    assert.equal(WD.isBlockedWebsiteHost(h), false, h);
  }
});

test('reader markdown: tables, struck prices, reference links cleaned', () => {
  const cleaned = WD.cleanReaderText(
    '| Service | Price |\n|---|---|\n| Haircut | Rs 800 |\n| Beard trim | Rs 300 |\nOpen daily 9am to 9pm');
  assert.ok(cleaned.includes('Haircut — Rs 800'), cleaned);
  assert.ok(!cleaned.includes('|'), cleaned);
  const struck = WD.cleanReaderText('Haircut ~~Rs 1000~~ now Rs 800 only\nOpen daily 9am to 9pm');
  assert.ok(!struck.includes('1000'), struck);
  assert.ok(struck.includes('Rs 800'), struck);
  const ref = WD.cleanReaderText('Haircut Rs 800 [book here][1] open daily 9am\n\n[1]: https://example.com/book');
  assert.ok(ref.includes('book here'), ref);
  assert.ok(!ref.includes('example.com/book'), ref);
  const lines = WT.pickKnowledgeLines(cleaned, 'Glow');
  assert.ok(lines.some((l) => l.includes('Haircut') && l.includes('Rs 800')), lines.join(' | '));
});

// ---- aiHomeIntent ----

test('trailing negation cancels, bana-sakte requests build', () => {
  assert.equal(AH.isBuildIntent('agent banao mat'), false);
  assert.equal(AH.isBuildIntent('chatbot bana do mat'), false);
  assert.equal(AH.isBuildIntent('ایجنٹ بناؤ مت'), false);
  assert.equal(AH.isBuildIntent('agent bana sakte ho?'), true);
  assert.equal(AH.isBuildIntent('kya aap agent bana sakte hain'), true);
  assert.equal(AH.isBuildIntent('کیا آپ ایجنٹ بنا سکتے ہیں'), true);
  assert.equal(AH.isBuildIntent('call agent banao chatbot nahi chahiye'), true);
  assert.equal(AH.isBuildIntent('chatbot nahi chahiye'), false);
  // Unchanged behaviour around the fix.
  assert.equal(AH.isBuildIntent('agent banao'), true);
  assert.equal(AH.isBuildIntent('how do I build an agent'), false);
  assert.equal(AH.isBuildIntent('build an agent that does not miss calls'), true);
});

test('negated type segment does not count, with or without a comma', () => {
  assert.equal(AH.detectAgentType('build a chatbot not a call agent'), 'chat');
  assert.equal(AH.detectAgentType('build a call agent not a chatbot'), 'voice');
  assert.equal(AH.detectAgentType('build a chatbot, not a call agent'), 'chat');
  assert.equal(AH.detectAgentType('call agent nahi chahiye, chatbot banao'), 'chat');
  assert.equal(AH.detectAgentType('call agent banao chatbot nahi chahiye'), 'voice');
  assert.equal(AH.detectAgentType('build both call and chat agent'), 'both');
  assert.equal(AH.detectAgentType('build an agent that does not miss calls'), 'voice');
});

// ---- clientShare ----

test('extension forms never append digits to the WhatsApp number', () => {
  assert.equal(CS.waDigits('+92 300 1234567;ext=89'), '923001234567');
  assert.equal(CS.waDigits('+92 300 1234567 extension 89'), '923001234567');
  assert.equal(CS.waDigits('0300 1234567 (ext 89)'), '923001234567');
  assert.equal(CS.waDigits('0300 1234567'), '923001234567');
});

test('referral/link ids are trimmed and fragment-free', () => {
  assert.equal(CS.referralFromHash('#/checkout?ref=seller-1#top'), 'seller-1');
  assert.ok(CS.checkoutLink('  ').endsWith('#/checkout'));
  assert.ok(CS.checkoutLink(' seller-1 ').endsWith('#/checkout?ref=seller-1'));
});

// ---- webhooks ----

test('scrub removes other providers keys, URL secrets and payment keys', () => {
  const out = WH.scrubWebhookData({
    note: 'keys sk-proj-abcdefgh12345678 and ghp_abcdefgh1234567890 and xoxb-1234567890-abcdefgh',
    aws: 'AKIAIOSFODNN7EXAMPLE',
    basic: 'Basic dXNlcjpwYXNzd29yZA==',
    url: 'https://example.com/cb?api_key=abcdefgh12345678&x=1',
    auth: 'x', bearer: 'y', session: 'z', sessionId: 's', otp: '1',
    pin: '2', cvv: '3', card_number: '4', name: 'Ali', author: 'Sara',
  });
  const flat = JSON.stringify(out);
  for (const secret of ['sk-proj-', 'ghp_', 'xoxb-', 'AKIA', 'dXNlcjpwYXNzd29yZA', 'abcdefgh12345678&']) {
    assert.ok(!flat.includes(secret), secret);
  }
  assert.deepEqual(Object.keys(out).sort(), ['aws', 'basic', 'name', 'author', 'note', 'url'].sort());
  assert.equal(out.name, 'Ali');
  assert.equal(out.author, 'Sara');
});
