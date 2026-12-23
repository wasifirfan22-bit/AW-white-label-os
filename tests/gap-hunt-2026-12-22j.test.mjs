// Gap-hunt 2026-12-22 batch B: brain quality deep audit.
// Confirmed by probe before fixing: emergency messages got the honest-
// unknown + lead ask; bare owner/manager/human and negated angry/
// complaint escalated; greetings/thanks/emoji got unknown + lead ask;
// price guard missed "costs N", "N rs", "discount of N%"; multi-topic
// and multi-service questions answered one part or none; negated
// service/name corrections prefilled the wrong value.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  classifyIntent, extractGivenDetails, isEmergencyPhrase,
  ungroundedPriceTokens,
} from '../src/lib/brain.ts';
import {
  answerQuestion, applyCollectionAnswer, needsLeadForAiAnswer,
} from '../src/lib/chatbot.ts';

const K = [
  'Business: Glow Salon',
  'Haircut price is Rs 800',
  'Facial price is Rs 1500',
  'Open Mon-Sat, 9am to 9pm',
  'Located at 12 Mayfair Street, Karachi',
  'Call us on 0300 1234567',
].join('\n');

test('emergency routes to urgent help, never unknown + lead ask', () => {
  for (const q of [
    'I am bleeding badly, please help',
    'My child swallowed medicine, this is an emergency',
    'severe chest pain, need a doctor now',
    'allergic reaction, face swelling',
  ]) {
    assert.equal(isEmergencyPhrase(q), true, q);
    const a = answerQuestion(q, K, 'Glow Salon', { transferPhone: '0300 1234567' });
    assert.match(a, /emergency/i, q);
    assert.match(a, /0300 1234567/, q);
    assert.doesNotMatch(a, /don't want to guess/, q);
  }
  // Info question about emergency appointments is not an emergency.
  assert.equal(isEmergencyPhrase('Do you take emergency appointments?'), false);
  assert.equal(isEmergencyPhrase('emergency appointment chahiye kal'), false);
});

test('escalation needs a human-request, not a bare owner/manager/human word', () => {
  assert.notEqual(classifyIntent('Who is the owner of this salon?'), 'escalation');
  assert.notEqual(classifyIntent('Is the manager available on Sunday?'), 'escalation');
  assert.notEqual(classifyIntent('Do you sell human hair wigs?'), 'escalation');
  assert.notEqual(classifyIntent('I am not angry, just asking the price'), 'escalation');
  assert.notEqual(classifyIntent('No complaint, just want a haircut price'), 'escalation');
  // Real escalation still fires.
  assert.equal(classifyIntent('I want a refund, let me talk to the manager'), 'escalation');
  assert.equal(classifyIntent('manager se baat karni hai'), 'escalation');
  assert.equal(classifyIntent('I want to speak to a human'), 'escalation');
  assert.equal(classifyIntent('connect me to the owner please'), 'escalation');
  assert.equal(classifyIntent('this is terrible, worst experience'), 'escalation');
});

test('greeting / thanks / emoji gets a friendly reply, no lead ask', () => {
  for (const q of ['hello', 'hi', 'Assalam o alaikum', 'thanks', 'thank you so much', 'ok', '😀😀', '👍', 'shukriya']) {
    const a = answerQuestion(q, K, 'Glow Salon');
    assert.doesNotMatch(a, /Leave your name|don't want to guess/, q);
  }
  assert.match(answerQuestion('Assalam o alaikum', K, 'Glow Salon'), /Walaikum assalam/);
  // Greeting + real question still answers the question.
  assert.match(answerQuestion('hi, haircut price?', K, 'Glow Salon'), /Rs 800/);
});

test('price guard catches costs N, N rs, discount of N%', () => {
  const facts = 'Haircut price is Rs 800';
  for (const r of ['Haircut costs 900', 'Haircut 900 rs', 'Discount of 20% today', 'Save 20% today', 'Haircut costing 900']) {
    assert.ok(ungroundedPriceTokens(r, facts).length >= 1, r);
  }
  // Grounded forms stay grounded.
  assert.equal(ungroundedPriceTokens('Haircut costs Rs 800', facts).length, 0);
  assert.equal(ungroundedPriceTokens('Haircut 800 rs', facts).length, 0);
  assert.equal(ungroundedPriceTokens('Haircut price is Rs 800', facts).length, 0);
});

test('multi-topic question answers each part from its own line', () => {
  const a = answerQuestion('What are your hours and where are you located?', K, 'Glow Salon');
  assert.match(a, /9am to 9pm/);
  assert.match(a, /Mayfair Street/);
});

test('multi-service price question lists each priced line', () => {
  const a = answerQuestion('haircut and facial price?', K, 'Glow Salon');
  assert.match(a, /Rs 800/);
  assert.match(a, /Rs 1500/);
  // Unknown service in the mix: never invent its price.
  const b = answerQuestion('haircut and manicure price?', K, 'Glow Salon');
  assert.doesNotMatch(b, /manicure[^.]*Rs/i);
});

test('negated corrections never prefill the rejected value', () => {
  assert.notEqual(extractGivenDetails('mujhe haircut nahi chahiye, facial chahiye').service, 'haircut nahi');
  assert.equal(extractGivenDetails('actually haircut nahi, facial chahiye').service, 'facial');
  assert.equal(extractGivenDetails("my name is not Ali, it's Ahmed").name, 'Ahmed');
  assert.equal(extractGivenDetails('my name is Ahmed not Ali').name, 'Ahmed');
  const fields = [
    { key: 'name', label: 'Name', enabled: true },
    { key: 'service', label: 'Service', enabled: true },
    { key: 'phone', label: 'Phone Number', enabled: true },
  ];
  const turn = applyCollectionAnswer(fields, { name: 'Ali' }, 1, 'actually haircut nahi, facial chahiye');
  assert.equal(turn.data.service, 'facial');
});

test('AI answer routing details elsewhere does not false-fire collection', () => {
  assert.equal(needsLeadForAiAnswer('general', 'You can leave your number at the reception desk when you visit.', true), false);
  assert.equal(needsLeadForAiAnswer('general', 'Please share your details with our team on WhatsApp.', true), false);
  assert.equal(needsLeadForAiAnswer('general', 'Please leave your name and number and we will call you back.', true), true);
});
