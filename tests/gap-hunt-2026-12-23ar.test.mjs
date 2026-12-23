// Gap-hunt 2026-12-23ar (batch A): brain/chatbot quality guards.
// Probe-confirmed before the fix:
// - Negated booking/contact started collection: "I don't want to
//   book, just asking the price", "booking nahi karni, sirf price
//   batao", "please don't call me" all read as booking/lead intent.
// - Negated escalation escalated: "No refund needed, just book",
//   "I don't want a refund", "shikayat nahi hai" and "Don't connect
//   me to a manager, just book" routed to apology + human route.
// - Rupee-sign prices escaped the grounding guard: facts "Haircut
//   Rs 800", reply "Haircut is ₹999 today" passed unguarded (₹/₨
//   were not price tokens at all).
// - Duplicate knowledge lines listed the same price twice in the
//   bare "price?" answer and reached the brain prompt twice.
// - needsLeadForAiAnswer false-fired on the statement "Your name
//   and number will appear on the invoice", restarting collection.
// - An empty/blank AI reply passed the guard as an empty bubble.
// - Corrupt types threw across brain/chatbot/gemini: numeric
//   llmModel (resolveGeminiModel), numeric firstMessage/shade/
//   website/offline message (widget crash), null/number knowledge,
//   sources, dataFields, field values, history entries, payload
//   fields; a numeric-string widget width silently reset to 360.
// Run: node --test tests/gap-hunt-2026-12-23ar.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const brain = await import('../src/lib/brain.ts');
const chat = await import('../src/lib/chatbot.ts');
const gem = await import('../src/lib/gemini.ts');

const K = 'Haircut Rs 800\nFacial Rs 1500\nOpen Mon-Sat 9am-9pm\nParking is free';

// ---- negated booking / contact ----

test('refused booking never starts collection', () => {
  for (const q of [
    "I don't want to book, just asking the price",
    'No booking please, just tell me the price',
    'booking nahi karni, sirf price batao',
    'I do not want an appointment, what are your hours?',
    "Don't book anything, I just want information",
    'mujhe booking nahi chahiye, price bata dein',
  ]) {
    assert.equal(chat.isBookingIntent(q), false, q);
    assert.equal(chat.isLeadIntent(q), false, q);
  }
});

test('refused contact never starts collection; real requests still do', () => {
  assert.equal(chat.isLeadIntent("please don't call me, just tell me the price"), false);
  assert.equal(chat.isLeadIntent('do not contact me, what are your hours?'), false);
  assert.equal(chat.isLeadIntent('call me please'), true);
  assert.equal(chat.isBookingIntent('I want to book a haircut'), true);
  assert.equal(chat.isBookingIntent('booking karni hai'), true);
  // Refusing one action beside requesting the other still works.
  assert.equal(chat.isLeadIntent("don't call me, book a haircut online please"), true);
  // Uncertainty is not refusal.
  assert.equal(chat.isBookingIntent("I'm not sure about the time, but book a haircut please"), true);
});

// ---- negated escalation ----

test('negated refund/complaint/human demands do not escalate', () => {
  assert.equal(brain.classifyIntent('No refund needed, I just want to book a haircut'), 'booking');
  assert.equal(brain.classifyIntent("I don't want a refund, just book me in"), 'booking');
  assert.equal(brain.classifyIntent('ye shikayat nahi hai, sirf price batao'), 'price');
  assert.equal(brain.classifyIntent("Don't connect me to a manager, just book a haircut"), 'booking');
  // Real demands still escalate.
  assert.equal(brain.classifyIntent('I want a refund, no excuses'), 'escalation');
  assert.equal(brain.classifyIntent('connect me to the manager'), 'escalation');
});

// ---- rupee-sign price grounding ----

test('rupee-sign price claims are grounded like Rs claims', () => {
  assert.deepEqual(
    brain.extractPriceTokens('Haircut ₹800').map((t) => [t.currency, t.amount]),
    [['PKR', '800']],
  );
  const invented = brain.guardUngroundedPriceReply(
    'Haircut is ₹999 today.', K, { businessName: 'Salon' });
  assert.equal(invented.guarded, true);
  const grounded = brain.guardUngroundedPriceReply(
    'Haircut is ₹800.', K, { businessName: 'Salon' });
  assert.equal(grounded.guarded, false);
  // Facts written with the sign ground an Rs reply (same currency).
  const fromSign = brain.guardUngroundedPriceReply(
    'Haircut is Rs 800.', 'Haircut ₹800', { businessName: 'Salon' });
  assert.equal(fromSign.guarded, false);
});

// ---- duplicate knowledge lines ----

test('duplicate fact lines answer and prompt once', () => {
  const dup = 'Haircut Rs 800\nHaircut Rs 800\nFacial Rs 1500';
  assert.equal(
    chat.answerQuestion('price?', dup, 'Salon'),
    'Here are our services and prices: Haircut Rs 800 • Facial Rs 1500',
  );
  assert.deepEqual(brain.extractBusinessFacts(dup).prices, ['Haircut Rs 800', 'Facial Rs 1500']);
  assert.equal(chat.parseKnowledge(dup).length, 2);
});

// ---- lead-capture false positive ----

test('statement about name/number is not a lead ask; asks still are', () => {
  assert.equal(chat.needsLeadForAiAnswer('general',
    'Your name and number will appear on the invoice we print at the counter.', true), false);
  for (const reply of [
    'Please share your name and phone number.',
    'Could I get your name and number?',
    'What is your name and phone number?',
    'May I take your name and number?',
    'Leave your name and phone number and we will call you back.',
  ]) {
    assert.equal(chat.needsLeadForAiAnswer('general', reply, true), true, reply);
  }
});

// ---- empty AI reply ----

test('empty or blank AI reply is replaced, never shown as a bubble', () => {
  for (const reply of ['', '   ', null, 42]) {
    const r = brain.guardUngroundedPriceReply(reply, K, { businessName: 'Salon' });
    assert.equal(r.guarded, true);
    assert.ok(r.text.trim().length > 0);
  }
});

// ---- corrupt-type hardening ----

test('brain helpers survive corrupt types', () => {
  assert.equal(brain.classifyIntent(123), 'general');
  assert.deepEqual(brain.extractGivenDetails(123), {});
  assert.deepEqual(brain.extractBusinessFacts(123),
    { prices: [], timings: [], contact: [], services: [], other: [] });
  assert.equal(brain.isAbandonPhrase(123), false);
  assert.equal(brain.bookingSummary([{ key: 'name', label: 'Name' }], { name: 123 }), '');
  assert.equal(brain.conversationalFieldPrompt(null), 'Could you share your details?');
  assert.equal(brain.trainingChecklist({ knowledge: 123 }).score, 0);
  assert.match(brain.buildBrainPrompt(
    { businessName: 'S', knowledge: 123, channel: 'chat', bookingFields: 'name, phone' }),
    /You are the AI receptionist for S/);
  assert.equal(brain.redactUngroundedPrices(null, K), '');
});

test('chatbot helpers survive corrupt types', () => {
  assert.equal(chat.widgetGreeting({ firstMessage: 123 }), chat.DEFAULT_GREETING);
  assert.equal(chat.safeWidgetColor(123), '#111111');
  assert.equal(chat.safeWidgetColor('junk', 42), '#111111');
  assert.equal(chat.savedWebsiteUrl(123), '');
  assert.equal(chat.offlineState({ status: 'paused', botOfflineMessage: 42 }).message,
    chat.DEFAULT_OFFLINE_MESSAGE);
  assert.deepEqual(chat.parseKnowledge(null), []);
  assert.match(chat.answerQuestion('haircut price?', null, 'Salon'), /don't have that information/);
  assert.match(chat.answerQuestion(123, K, 'Salon'), /don't have that information/);
  assert.equal(chat.buildKnowledge({ id: 'a', knowledge: K }, null), K);
  assert.equal(chat.buildKnowledge({ id: 'a', knowledge: K },
    [{ agentId: 'a', enabled: true, content: 42 }]), K);
  assert.deepEqual(chat.enabledFields({}).map((f) => f.key), ['name', 'phone']);
  assert.deepEqual(chat.enabledFields({ dataFields: 'name' }).map((f) => f.key), ['name', 'phone']);
  assert.deepEqual(chat.enabledFields({ dataFields: [
    { key: 'name', label: 'Name', enabled: true },
    { key: 'name', label: 'Name again', enabled: true },
    null,
  ] }).map((f) => f.key), ['name', 'phone']);
  assert.match(chat.validateField({ key: 'name', label: 'Name', enabled: true }, 123), /required/);
  assert.equal(chat.applyCollectionAnswer(
    [{ key: 'name', label: 'Name', enabled: true }], {}, 0, null).kind, 'invalid');
  assert.equal(chat.conversationLanguage(null), 'english');
  assert.match(chat.buildAgentSystemPrompt({ systemPrompt: 42, voiceGoal: 7 }), /Personality/);
  assert.equal(chat.fieldPrompt(null), 'Please share: details.');
  assert.equal(chat.clampCustomWidth('420'), 420);
  assert.equal(chat.clampCustomWidth('junk'), 360);
});

test('gemini helpers survive corrupt types', () => {
  assert.equal(gem.resolveGeminiModel(123), gem.DEFAULT_GEMINI_MODEL);
  assert.equal(gem.capBrainPrompt(null), '');
  const capped = gem.capProxyPayload({
    question: 5, knowledge: null, businessName: 'S', model: 9,
    temperature: NaN, history: [null, { role: 'x', text: 'hi' }], brainPrompt: null,
  });
  assert.equal(capped.question, '');
  assert.equal(capped.model, gem.DEFAULT_GEMINI_MODEL);
  assert.equal(capped.temperature, 0.3);
  assert.deepEqual(capped.history, [{ role: 'user', text: 'hi' }]);
  assert.equal(gem.isTerminalProxyFailureCode(null), false);
  assert.equal(gem.proxyCooldownMs('429'), 10000);
});

// ---- working behaviour preserved ----

test('normal answers unchanged', () => {
  assert.equal(chat.answerQuestion('haircut price?', K, 'Salon'), 'Haircut Rs 800');
  assert.equal(brain.guardUngroundedPriceReply(
    'Haircut is Rs 800.', K, { businessName: 'Salon' }).guarded, false);
  assert.equal(gem.resolveGeminiModel('gemini-3.1-flash-lite'), 'gemini-3.1-flash-lite');
});
