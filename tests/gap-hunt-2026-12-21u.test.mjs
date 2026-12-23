// Gap-hunt wave 2026-12-21u (batch B): informational questions must be
// ANSWERED, not hijacked into booking collection; callback asks in AI
// answers must start lead collection without false-firing on answers
// that merely mention the business phone number.
// Run: node tests/gap-hunt-2026-12-21u.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  answerQuestion, isBookingIntent, isLeadIntent, needsLeadForAiAnswer,
} from '../src/lib/chatbot.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

check('info questions: contact/order-policy/price/timing never start collection', () => {
  for (const q of [
    'What is your contact number?',
    'Do you take orders on Sunday?',
    'What is the minimum order?',
    'How do I contact you?',
    'How much is the booking fee?',
    'What are your booking timings?',
    'When can I book?',
    'Do you deliver orders?',
    'What is my order status?',
    'Can you tell me your contact details?',
    'Aapka contact number kya hai?',
    'Minimum order kitna hai?',
    'Kya aap Sunday ko order lete hain?',
    'Booking ki price kya hai?',
    'number dein',
  ]) {
    assert.equal(isLeadIntent(q), false, q);
    assert.equal(isBookingIntent(q), false, q);
  }
});

check('genuine action requests still start collection (EN + Roman Urdu)', () => {
  for (const q of [
    'I want to book an appointment',
    'booking please',
    'I would like to order',
    'I want to place an order',
    'Place an order please',
    'Can I book an appointment for tomorrow?',
    'Please book a table for 4',
    'I need an appointment',
    'contact me',
    'Please call me back',
    'booking karni hai',
    'order karna hai',
    'book karna hai',
    'appointment chahiye',
    'mujhe call karo',
    'mujh se rabta karein',
    'table book karni hai',
  ]) {
    assert.equal(isLeadIntent(q), true, q);
  }
  // Booking-action subset (contact-me is a lead, not a booking).
  assert.equal(isBookingIntent('booking karni hai'), true);
  assert.equal(isBookingIntent('order karna hai'), true);
  assert.equal(isBookingIntent('contact me'), false);
  assert.equal(isBookingIntent('cancel my booking'), false);
  assert.equal(isLeadIntent('cancel my booking'), false);
});

check('keyword brain ANSWERS the info questions from knowledge', () => {
  const knowledge = [
    'Contact number is +44 20 7946 0958. Call or WhatsApp us.',
    'We take orders on Sunday from 12 pm to 10 pm.',
    'Minimum order is $20 for delivery.',
  ].join('\n');
  const contact = answerQuestion('What is your contact number?', knowledge, 'Glow Salon');
  assert.ok(contact.includes('+44 20 7946 0958'), contact);
  const sunday = answerQuestion('Do you take orders on Sunday?', knowledge, 'Glow Salon');
  assert.ok(/sunday/i.test(sunday) && !/share your name/i.test(sunday), sunday);
  const minimum = answerQuestion('What is the minimum order?', knowledge, 'Glow Salon');
  assert.ok(minimum.includes('$20'), minimum);
  for (const reply of [contact, sunday, minimum]) {
    assert.ok(!/please share your name, phone/i.test(reply), reply);
  }
});

check('needsLead: callback/detail asks in AI answers start collection', () => {
  for (const reply of [
    'Please share your contact details and our team will get back to you.',
    'Leave your details and we will call back.',
    'Kindly provide your phone number.',
    'May I take your name and number?',
    'Give me your number and we will confirm.',
    'Apna number dein, hum call karenge.',
    'Apna naam aur phone number bata dein, team rabta karegi.',
    'Baraye meharbani apni details share karein.',
  ]) {
    assert.equal(needsLeadForAiAnswer('general', reply, true), true, reply);
  }
});

check('needsLead: informational answers mentioning a phone never false-fire', () => {
  for (const reply of [
    'Our contact number is +44 20 7946 0958 — call us anytime.',
    'You can call us back on +44 20 7946 0958.',
    'Haircut is $25. Please share this offer with your friends.',
    'Please provide your feedback after your visit.',
    'Hamara number +44 20 7946 0958 hai, aap call kar lein.',
    'We will call you back on the number you provided.',
  ]) {
    assert.equal(needsLeadForAiAnswer('general', reply, true), false, reply);
  }
  // Lead capture OFF always wins; change/escalation still collect.
  assert.equal(needsLeadForAiAnswer('general', 'Please share your contact details.', false), false);
  assert.equal(needsLeadForAiAnswer('change', 'Sure, I can help with that.', true), true);
});

check('source: widget still gates collection on isLeadIntent before brain', () => {
  const widget = read('src/components/ChatWidget.tsx');
  assert.ok(widget.includes('isLeadIntent(text)'));
  assert.ok(widget.includes("intentNow !== 'change' && intentNow !== 'escalation'"));
});

console.log(`\n${passed} checks passed`);
