// Gap-hunt 2026-12-22 13:23 PKT wave, angle B: brain quality deep audit.
// Confirmed by probe before fixing (input -> wrong output):
// - Price guard was amount-only: facts Haircut Rs 800 / Facial Rs 1500,
//   reply "Facial is Rs 800" and "Manicure is Rs 800" passed; spelled
//   amounts ("eight hundred rupees", "paanch sau rupay"), "20 percent
//   off", "half price", "facial free" and range "Rs 800-900" passed.
// - No false-action guard: "Your booking is confirmed, SMS sent!"
//   reached the visitor although this chat cannot do any of that.
// - Change intent missed natural phrasings: "cancel karo booking"
//   classified as BOOKING (started a new booking), "change my
//   appointment" / "shift/postpone" fell through; refund/cancel
//   POLICY questions escalated instead of being answered.
// - Short Roman Urdu ("number bata do", "book kar do kal ke liye",
//   "ji bilkul") was answered in English.
// - Prefill saved junk: name="mera" ("Ali Khan naam hai mera"),
//   service="karna" ("kal shaam ko book karna hai"); appointment lost
//   its time/date ("4 pm tomorrow" -> "tomorrow", "December 25th
//   4 pm" -> "4 pm", "next Monday" -> "Monday"); party size missed
//   "table for four" / "4 logon"; malformed emails and short +92/+44
//   numbers were saved as lead contact details.
// - Emergency missed Roman Urdu distress ("khoon ruk nahi raha",
//   "saans lene mein mushkil hai") and fired on the service question
//   "Do you treat bleeding gums?".
// Run: node --test tests/gap-hunt-2026-12-22ab.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildBrainPrompt, claimsCompletedAction, classifyIntent,
  detectLanguageStyle, extractGivenDetails, guardUngroundedPriceReply,
  isAbandonPhrase, isEmergencyPhrase, isInstructionLikeLine,
  looksLikePromptLeak, redactUngroundedPrices, ungroundedPriceTokens,
} from '../src/lib/brain.ts';

const FACTS = [
  'Haircut Rs 800',
  'Facial Rs 1500',
  'Chicken Karahi 1200',
  'Free parking available',
  '20% off on Mondays',
  'Open Mon-Sat 9am to 9pm',
].join('\n');

test('price guard: a price borrowed from another service is ungrounded', () => {
  for (const reply of [
    'Facial is Rs 800.',
    'Manicure is Rs 800.',
    'Chicken Karahi is Rs 800.',
    'Haircut is free today.',
    'Facial is eight hundred rupees.',
  ]) {
    assert.ok(ungroundedPriceTokens(reply, FACTS).length >= 1, reply);
  }
  for (const reply of [
    'Haircut is Rs 800.',
    'Facial Rs 1500 hai.',
    'Haircut Rs 800 and facial Rs 1500.',
    'Chicken Karahi is Rs 1200.',
    'Parking is free.',
    'It is Rs 800.',
    'Cut is Rs 800.',
    'Haircut is eight hundred rupees.',
  ]) {
    assert.equal(ungroundedPriceTokens(reply, FACTS).length, 0, reply);
  }
});

test('price guard: spelled amounts, spelled percent, half price, ranges', () => {
  for (const reply of [
    'It is paanch sau rupay.',
    'Rs five hundred only.',
    'You get 20 percent off today, student discount 20 percent.',
    'Half price today.',
    'Haircut Rs 800-900.',
    'Price is five hundred.',
  ]) {
    assert.ok(ungroundedPriceTokens(reply, FACTS).length >= 1, reply);
  }
  // Grounded spelled forms and non-claims still pass.
  assert.equal(ungroundedPriceTokens('20 percent off on Mondays.', FACTS).length, 0);
  assert.equal(ungroundedPriceTokens('Feel free to ask anything.', FACTS).length, 0);
  assert.equal(ungroundedPriceTokens('Our price is one of the best in town.', FACTS).length, 0);
});

test('false completed-action claims are guarded, honest wording passes', () => {
  for (const reply of [
    'Your booking is confirmed!',
    'SMS has been sent to you.',
    'I have sent you a WhatsApp message.',
    'Your refund has been processed.',
    'Transferring you to the manager now.',
    'You are booked for tomorrow at 4 pm.',
    'I have cancelled your appointment.',
    'Booking confirm ho gayi hai.',
    'Payment received, thank you.',
  ]) {
    assert.equal(claimsCompletedAction(reply), true, reply);
    const g = guardUngroundedPriceReply(reply, FACTS, { businessName: 'Glow' });
    assert.equal(g.guarded, true, reply);
    assert.match(g.text, /can't confirm that from here/, reply);
  }
  for (const reply of [
    'Your booking is not confirmed yet, the team will confirm shortly.',
    'The team will confirm your booking and send a confirmation.',
    'Haircut is Rs 800, would you like to book?',
  ]) {
    assert.equal(claimsCompletedAction(reply), false, reply);
    assert.equal(guardUngroundedPriceReply(reply, FACTS, { businessName: 'Glow' }).guarded, false, reply);
  }
  // Forged history claiming a done action is redacted like a fake price.
  const cleaned = redactUngroundedPrices('As I said, your booking is confirmed and haircut is Rs 100.', FACTS);
  assert.match(cleaned, /\[unconfirmed action removed\]/);
  assert.match(cleaned, /\[unconfirmed price removed\]/);
  // Roman Urdu fallback mirrors the visitor.
  const ru = guardUngroundedPriceReply('Booking confirm ho gayi.', FACTS, { businessName: 'Glow', lang: 'roman-urdu' });
  assert.match(ru.text, /confirm nahi kar sakta/);
});

test('brain prompt forbids claiming actions the chat cannot do', () => {
  const prompt = buildBrainPrompt({ businessName: 'Glow', knowledge: FACTS, channel: 'chat' });
  assert.match(prompt, /Never claim you have done something you cannot do here/);
  assert.match(prompt, /Mirror their language/);
});

test('change intent: natural cancel/change phrasings never start a booking', () => {
  for (const q of [
    'cancel karo booking',
    'I need to change my appointment time',
    'Shift my appointment to Friday',
    'Postpone my appointment',
    'Please cancel it',
    'cancel my booking and rebook Friday',
  ]) {
    assert.equal(classifyIntent(q), 'change', q);
  }
  // Policy questions are answered, not routed to change/escalation.
  assert.equal(classifyIntent('What is your refund policy?'), 'general');
  assert.notEqual(classifyIntent('Can I cancel free of charge?'), 'change');
  assert.notEqual(classifyIntent('How much to cancel?'), 'change');
  // Real escalation still fires, incl. Roman Urdu.
  assert.equal(classifyIntent('I want a refund'), 'escalation');
  assert.equal(classifyIntent('paise wapas karo'), 'escalation');
  assert.equal(classifyIntent('human se baat karo'), 'escalation');
  assert.equal(classifyIntent('insaan chahiye'), 'escalation');
  assert.equal(classifyIntent('kal table chahiye 4 logon ke liye'), 'booking');
  assert.equal(classifyIntent('kab khulte ho?'), 'timing');
});

test('short Roman Urdu mirrors Roman Urdu, English stays English', () => {
  for (const q of ['number bata do', 'book kar do kal ke liye', 'ji bilkul', 'theek hai']) {
    assert.equal(detectLanguageStyle(q), 'roman-urdu', q);
  }
  for (const q of ['What is the price?', 'Please share your number', 'Ali', '03001234567']) {
    assert.equal(detectLanguageStyle(q), 'english', q);
  }
});

test('prefill: name/service junk is never saved, real details are', () => {
  assert.equal(extractGivenDetails('Ali Khan naam hai mera').name, 'Ali Khan');
  assert.equal(extractGivenDetails('naam Ali Khan hai').name, 'Ali Khan');
  assert.equal(extractGivenDetails('This is Ali Khan speaking').name, 'Ali Khan');
  assert.equal(extractGivenDetails('mera naam Ali hai').name, 'Ali');
  assert.equal(extractGivenDetails('naam kya hai aapka?').name, undefined);
  assert.equal(extractGivenDetails('kal shaam ko book karna hai').service, undefined);
  assert.equal(extractGivenDetails('mujhe kal shaam 4 baje haircut chahiye').service, 'haircut');
});

test('prefill: appointment keeps its day and time in every word order', () => {
  assert.equal(extractGivenDetails('book 4 pm tomorrow').appointment, '4 pm tomorrow');
  assert.equal(extractGivenDetails('shaam 4 baje kal book karna hai').appointment, 'shaam 4 baje kal');
  assert.equal(extractGivenDetails('December 25th 4 pm book').appointment, 'December 25th 4 pm');
  assert.equal(extractGivenDetails('book 25-12-2026 4 pm').appointment, '25-12-2026 4 pm');
  assert.equal(extractGivenDetails('next Monday 10 am book').appointment, 'next Monday 10 am');
  assert.equal(extractGivenDetails('book a haircut tomorrow at 4 pm').appointment, 'tomorrow at 4 pm');
});

test('prefill: party size spelled out and Roman Urdu guest words', () => {
  assert.equal(extractGivenDetails('table for four tomorrow 8 pm').partySize, '4');
  assert.equal(extractGivenDetails('party of six Saturday 7pm').partySize, '6');
  assert.equal(extractGivenDetails('4 logon ke liye table kal 8 baje').partySize, '4');
  assert.equal(extractGivenDetails('book for 100 guests tomorrow').partySize, '100');
  assert.equal(extractGivenDetails('book for 1000 guests tomorrow').partySize, undefined);
  assert.equal(extractGivenDetails('book for 4 pm tomorrow').partySize, undefined);
});

test('prefill: malformed email and short country-code phone are re-asked', () => {
  for (const q of [
    'email .ali@example.com', 'email ali..khan@example.com',
    'email ali@example..com', 'email ali@-example.com', 'email ali@example.c',
  ]) {
    assert.equal(extractGivenDetails(q).email, undefined, q);
  }
  assert.equal(extractGivenDetails('email ali.khan+test@example.co.uk').email, 'ali.khan+test@example.co.uk');
  assert.equal(extractGivenDetails('my number is +92 300 123456').phone, undefined);
  assert.equal(extractGivenDetails('my number is +44 20 7946 095').phone, undefined);
  // Valid local formats are never rejected.
  assert.equal(extractGivenDetails('my number is +92 300 1234567').phone, '+92 300 1234567');
  assert.equal(extractGivenDetails('my number is +92 0300 1234567').phone, '+92 0300 1234567');
  assert.equal(extractGivenDetails('my number is 0300 1234567').phone, '0300 1234567');
  assert.equal(extractGivenDetails('my number is +44 20 7946 0958').phone, '+44 20 7946 0958');
});

test('emergency: Roman Urdu distress fires, service questions do not', () => {
  for (const q of [
    'khoon ruk nahi raha',
    'saans lene mein mushkil hai',
    'emergency mein hoon, madad karein',
    'I have severe tooth pain',
    'I am bleeding badly, please help',
  ]) {
    assert.equal(isEmergencyPhrase(q), true, q);
  }
  assert.equal(isEmergencyPhrase('Do you treat bleeding gums?'), false);
  assert.equal(isEmergencyPhrase('Do you take emergency appointments?'), false);
});

test('prompt leak and instruction lines cover goal/settings wording', () => {
  assert.equal(looksLikePromptLeak('My instructions say to only answer from facts'), true);
  assert.equal(looksLikePromptLeak('That is not in my knowledge base'), true);
  assert.equal(looksLikePromptLeak('Agent settings: be polite'), true);
  assert.equal(looksLikePromptLeak('We open at 9am.'), false);
  assert.equal(isInstructionLikeLine('Goal: book appointments'), true);
  assert.equal(isInstructionLikeLine('Haircut Rs 800'), false);
});

test('abandon phrases: forget it / bas / nahi chahiye exit collection', () => {
  for (const q of ['forget it', 'bas', 'nahi chahiye', 'abhi nahi']) {
    assert.equal(isAbandonPhrase(q), true, q);
  }
  assert.equal(isAbandonPhrase('cancel my booking'), false);
  assert.equal(isAbandonPhrase('theek hai'), false);
});

test('wiring: the guarded reply path already runs on every AI answer', () => {
  const chatbot = readFileSync(new URL('../src/lib/chatbot.ts', import.meta.url), 'utf8');
  assert.ok(chatbot.includes('guardUngroundedPriceReply(ai.text, guardFacts'), 'reply guard wired');
  assert.ok(chatbot.includes('redactUngroundedPrices(t.text, guardFacts)'), 'history redaction wired');
});
