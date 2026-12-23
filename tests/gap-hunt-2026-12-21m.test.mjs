// Gap-hunt 2026-12-21 14:23 PKT — keyword-fallback price guard + short
// Roman Urdu mirror + vague booking time + payment-link dead WhatsApp /
// pay-page copy buttons. Fresh audit found the fallback attributing the
// haircut price to facial/manicure/parking (topic synonyms + digit boost
// cleared confidence with zero service overlap), short Roman Urdu
// answered in English, and vague appointment times saved as bookings.
// Run: node tests/gap-hunt-2026-12-21m.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion, validateField } from '../src/lib/chatbot.ts';
import { detectLanguageStyle } from '../src/lib/brain.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const K = [
  'Haircut service for men and women, price Rs 800',
  'Beard trim Rs 400',
  'Open Mon-Sat 9am-9pm',
  'Located on Main Street, Karachi',
  'Q: Do you offer home service? A: No, in-salon only.',
].join('\n');

check('unknown service price is honest unknown, never another service price', () => {
  for (const q of [
    'What is the price of a facial?',
    'price of manicure please',
    'What is the cost of parking near you?',
  ]) {
    const a = answerQuestion(q, K, 'Glow');
    assert.ok(!a.includes('Rs 800') && !a.includes('Rs 400'), `${q} => ${a}`);
    assert.match(a, /don't have that information/);
  }
});

check('unknown service price in Roman Urdu mirrors language, no price invented', () => {
  const a = answerQuestion('Facial ka price kitna hai?', K, 'Glow');
  assert.ok(!a.includes('Rs'), a);
  assert.match(a, /maloomat/);
});

check('known service price still exact', () => {
  assert.match(answerQuestion('Haircut price?', K, 'Glow'), /Rs 800/);
  assert.equal(answerQuestion('Beard trim kitne ka hai?', K, 'Glow'), 'Beard trim Rs 400');
});

check('bare services/price question lists priced lines, not one attribution', () => {
  const a = answerQuestion('What services do you offer?', K, 'Glow');
  assert.ok(a.includes('Rs 800') && a.includes('Rs 400'), a);
  const b = answerQuestion('price kitna', K, 'Glow');
  assert.ok(b.includes('Rs 800') && b.includes('Rs 400'), b);
  assert.match(b, /Hamari services/);
});

check('topic-only questions still answered (timings, location)', () => {
  assert.equal(answerQuestion('What time do you close?', K, 'Glow'), 'Open Mon-Sat 9am-9pm');
  assert.equal(answerQuestion('opening hours', K, 'Glow'), 'Open Mon-Sat 9am-9pm');
  assert.match(answerQuestion('where are you located?', K, 'Glow'), /Main Street/);
});

check('content question with topic words still matches its Q&A', () => {
  assert.equal(answerQuestion('Kya aap home service dete hain, price batao?', K, 'Glow'), 'No, in-salon only.');
});

check('short Roman Urdu is mirrored, plain English stays English', () => {
  for (const q of ['price kitna', 'kahan hai?', 'address bata dein', 'number do', 'kaunsi service hai']) {
    assert.equal(detectLanguageStyle(q), 'roman-urdu', q);
  }
  for (const q of ['What is the price?', 'Where are you located?', 'Please share your number']) {
    assert.equal(detectLanguageStyle(q), 'english', q);
  }
});

check('vague appointment times are re-asked, exact future times pass', () => {
  const field = { key: 'appointment', label: 'Appointment', enabled: true };
  const opts = { timezone: 'Asia/Karachi', now: new Date('2026-12-21T09:00:00Z') };
  for (const v of ['whenever', 'tomorrow evening', 'next week', 'sometime', 'jab free ho', 'tomorrow']) {
    assert.match(validateField(field, v, opts) ?? '', /exact day and time/, v);
  }
  assert.equal(validateField(field, 'tomorrow at 4 pm', opts), null);
  assert.equal(validateField(field, 'kal shaam 4 baje', opts), null);
  assert.match(validateField(field, 'yesterday at 5pm', opts) ?? '', /already passed|exact day/);
});

check('payment-link WhatsApp gated on a real number, hint otherwise', () => {
  const dash = src('src/views/Dashboard.tsx');
  assert.ok(dash.includes("waDigits(client.contactPhone || client.phone || '').length >= 7"));
  assert.ok(dash.includes('Add a WhatsApp number in Clients to send this link on WhatsApp.'));
  assert.ok(!dash.includes('{client && (client.contactPhone || client.phone) && ('));
});

check('pay page account/JazzCash/Easypaisa numbers have copy buttons', () => {
  const pay = src('src/views/PayPage.tsx');
  assert.ok(pay.includes('Copy account number'));
  assert.ok(pay.includes("copyDetail('JazzCash number'"));
  assert.ok(pay.includes("copyDetail('Easypaisa number'"));
  assert.ok(pay.includes('Copy failed — please type the'));
});

console.log(`\n${passed} tests passed`);
