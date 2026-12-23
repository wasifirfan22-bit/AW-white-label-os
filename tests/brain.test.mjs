// Agent brain tests (Wasif 2026-12-12): grounded, honest, escalates.
// Run: node tests/brain.test.mjs
import assert from 'node:assert/strict';
import {
  bookingSummary, buildBrainPrompt, classifyIntent, escalationReply,
  extractBusinessFacts, trainingChecklist, unknownReply,
} from '../src/lib/brain.ts';
import { pickKnowledgeLines } from '../src/lib/websiteText.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }

const KNOWLEDGE = [
  'Business: Glow Salon',
  'Haircut service for men and women',
  'Haircut price is $25',
  'Facial treatment $40',
  'Open Mon-Sat, 9am to 9pm',
  'Located at 12 Mayfair Street, London',
].join('\n');

check('intent: escalation beats booking', () => {
  assert.equal(classifyIntent('I want a refund, let me talk to the manager'), 'escalation');
  assert.equal(classifyIntent('I want to book an appointment'), 'booking');
  assert.equal(classifyIntent('how much is a haircut?'), 'price');
  assert.equal(classifyIntent('when do you open?'), 'timing');
});

check('facts are grouped for the brain', () => {
  const f = extractBusinessFacts(KNOWLEDGE);
  assert.ok(f.prices.some((l) => l.includes('$25')));
  assert.ok(f.timings.some((l) => l.includes('9am')));
  assert.ok(f.contact.some((l) => l.includes('Mayfair')));
});

check('brain prompt is grounded, prices exact as written', () => {
  const p = buildBrainPrompt({ businessName: 'Glow Salon', agentName: 'Ava', knowledge: KNOWLEDGE, channel: 'voice', bookingFields: ['Name', 'Phone Number'], transferPhone: '+44 20 7946 0958' });
  assert.ok(p.includes('ONLY from the business facts'));
  assert.ok(p.includes('Never invent'));
  assert.ok(p.includes('$25'));
  assert.ok(p.includes('exactly as written')); assert.ok(!p.includes('Prices are in US dollars'));
  assert.ok(p.includes('+44 20 7946 0958'));
  assert.ok(p.includes('one question at a time'));
});

check('empty knowledge = honest callback, no invented facts', () => {
  const p = buildBrainPrompt({ businessName: 'New Biz', knowledge: '', channel: 'chat' });
  assert.ok(p.includes('No business facts have been added yet'));
  assert.ok(unknownReply('New Biz').includes("don't want to guess"));
});

check('escalation reply routes to a human', () => {
  assert.ok(escalationReply('Glow Salon', '+1 555 0100').includes('+1 555 0100'));
  assert.ok(escalationReply('Glow Salon').includes('call you back'));
});

check('booking summary reads back collected details', () => {
  const s = bookingSummary(
    [{ key: 'name', label: 'Name' }, { key: 'phone', label: 'Phone Number' }],
    { name: 'Ahmed', phone: '+44 20 7946 0958' },
  );
  assert.equal(s, 'Name: Ahmed · Phone Number: +44 20 7946 0958');
});

check('training checklist scores gaps honestly', () => {
  const empty = trainingChecklist({ knowledge: '', bookingFieldCount: 0 });
  assert.ok(empty.score < 50);
  const full = trainingChecklist({ knowledge: KNOWLEDGE, firstMessage: 'Hello!', transferPhone: '+1 555 0100', bookingFieldCount: 3 });
  assert.equal(full.score, 100);
});

check('website knowledge puts prices and timings first', () => {
  const text = 'Welcome to our lovely salon in the heart of the city centre today. '
    + 'Our haircut price is $25 for every customer who visits us. '
    + 'We are open Monday to Saturday from 9am until 9pm every week.';
  const lines = pickKnowledgeLines(text, 'Glow Salon', 2);
  assert.ok(lines[1].includes('$25'), lines.join(' | '));
});

console.log(`\n${passed} tests passed`);
