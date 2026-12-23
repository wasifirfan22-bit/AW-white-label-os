// Gap-hunt 2026-12-21 wave B (chatbot/brain): plural + day-abbrev
// keyword matching, priced-list honesty, reservation/service
// extraction, "kal 4 baje" subah/shaam clarification, and collection
// prompts/re-asks mirroring Roman Urdu / Urdu script.
// Run: node tests/gap-hunt-2026-12-21w.test.mjs
import assert from 'node:assert/strict';
import {
  answerQuestion, applyCollectionAnswer, fieldPlaceholder, fieldPrompt,
  isBookingIntent, validPrefilled, validateField,
} from '../src/lib/chatbot.ts';
import { conversationalFieldPrompt, extractGivenDetails } from '../src/lib/brain.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }

const K = [
  'Haircut price is Rs 800',
  'Facial price is Rs 2,500',
  'Beard trim price is Rs 400',
  'Open Monday to Saturday, 10am to 9pm',
  'Sunday closed',
  'Haircut takes 30 minutes',
].join('\n');
const ask = (q) => answerQuestion(q, K, 'Glow Salon');

// ---------- 1. keyword fallback: plurals, day abbrevs, priced list ----------

check('plural forms match singular knowledge', () => {
  assert.equal(ask('how much are haircuts?'), 'Haircut price is Rs 800');
  assert.equal(ask('haircuts kitne ke hain?'), 'Haircut price is Rs 800');
  // 2026-12-23w: service-availability answers yes from the fact's
  // presence; the price line is no longer quoted unasked.
  assert.equal(ask('do you offer facials?'), 'Yes, facial is available at Glow Salon.');
  assert.equal(ask('what are your timings'), 'Open Monday to Saturday, 10am to 9pm');
});

check('day abbreviations match full day names both ways', () => {
  assert.equal(ask('open on sat?'), 'Open Monday to Saturday, 10am to 9pm');
  assert.equal(ask('open mon?'), 'Open Monday to Saturday, 10am to 9pm');
  assert.equal(ask('mon to sat timing?'), 'Open Monday to Saturday, 10am to 9pm');
  // Knowledge written with abbreviations, question in full:
  assert.equal(
    answerQuestion('are you open on saturday?', 'Open Mon-Sat 10am-9pm\nSunday closed', 'Glow'),
    'Open Mon-Sat 10am-9pm',
  );
});

check('"what are your prices" / "price list" lists priced lines only', () => {
  for (const q of ['what are your prices', 'prices?', 'price list', 'what services do you offer?']) {
    const a = ask(q);
    assert.match(a, /Haircut price is Rs 800/, q);
    assert.match(a, /Facial price is Rs 2,500/, q);
    assert.match(a, /Beard trim price is Rs 400/, q);
    // Non-price digit lines are never listed as prices:
    assert.doesNotMatch(a, /30 minutes/, q);
    assert.doesNotMatch(a, /10am/, q);
  }
  // Menu-style bare amounts still count as priced lines:
  const menu = answerQuestion('price list', 'Chicken Karahi 1200\nNaan 50\nOpen daily 12pm-11pm', 'Cafe');
  assert.match(menu, /Chicken Karahi 1200/);
  assert.match(menu, /Naan 50/);
  assert.doesNotMatch(menu, /12pm/);
});

check('confidence rule intact: unknown service price stays honest unknown', () => {
  for (const q of ['massage price?', 'massages kitne ke hain?', 'manicure charges?']) {
    const a = ask(q);
    assert.doesNotMatch(a, /Rs 800|Rs 2,500|Rs 400/, q);
    assert.match(a, /don't have that information|maloomat mere paas/, q);
  }
  // Topic words alone never attribute one service price to another:
  assert.equal(ask('facial price?'), 'Facial price is Rs 2,500');
});

check('Urdu-script price question lists prices with Urdu head', () => {
  const a = ask('قیمت کیا ہے؟');
  assert.match(a, /ہماری سروسز اور قیمتیں/);
  assert.match(a, /Rs 800/);
});

// ---------- 2. booking extraction ----------

check('reservation wording fills reservation + partySize', () => {
  const given = extractGivenDetails('reserve a table for 4 tomorrow 8pm');
  assert.equal(given.reservation, 'tomorrow 8pm');
  assert.equal(given.partySize, '4');
  const fields = [
    { key: 'reservation', label: 'Reservation', enabled: true },
    { key: 'partySize', label: 'Party Size', enabled: true },
  ];
  assert.deepEqual(validPrefilled(fields, given), { reservation: 'tomorrow 8pm', partySize: '4' });
  assert.equal(extractGivenDetails('reservation for 6 on Saturday at 7 pm').partySize, '6');
  assert.equal(extractGivenDetails('table for 4, Friday 8pm').reservation, 'Friday 8pm');
  // A time is never a party size:
  assert.equal(extractGivenDetails('book for 4 pm tomorrow').partySize, undefined);
});

check('service named in first message is prefilled, booking nouns are not', () => {
  assert.equal(extractGivenDetails('book a haircut tomorrow at 4 pm').service, 'haircut');
  assert.equal(extractGivenDetails('book facial for tomorrow 4 pm').service, 'facial');
  assert.equal(extractGivenDetails('I want a haircut appointment tomorrow 4pm').service, 'haircut');
  assert.equal(extractGivenDetails('appointment for a beard trim tomorrow 4 pm').service, 'beard trim');
  assert.equal(extractGivenDetails('mujhe kal shaam 4 baje haircut chahiye').service, 'haircut');
  assert.equal(extractGivenDetails('reserve a table for 4 tomorrow 8pm').service, undefined);
  assert.equal(extractGivenDetails('book an appointment tomorrow at 4 pm').service, undefined);
  assert.equal(extractGivenDetails('book a table tomorrow 8pm').service, undefined);
});

check('Roman Urdu day+baje+chahiye is a booking, appointment text is clean', () => {
  assert.equal(isBookingIntent('mujhe kal shaam 4 baje haircut chahiye'), true);
  assert.equal(extractGivenDetails('mujhe kal shaam 4 baje haircut chahiye').appointment, 'kal shaam 4 baje');
  // Information questions stay information:
  assert.equal(isBookingIntent('kal kitne baje khulta hai?'), false);
});

check('"kal 4 baje" clarifies subah ya shaam instead of assuming/rejecting', () => {
  const field = { key: 'appointment', label: 'Appointment', enabled: true };
  const err = validateField(field, 'kal 4 baje');
  assert.match(err, /subah ya shaam/);
  assert.match(err, /kal shaam 4 baje/);
  assert.equal(validateField(field, 'kal shaam 4 baje'), null);
  assert.equal(validateField(field, 'kal subah 10 baje'), null);
  // Bare day-part reply still asks for the full day + time:
  assert.match(validateField(field, 'shaam'), /kal shaam 4 baje/);
  // Bare English hour clarifies am/pm:
  assert.match(validateField(field, 'tomorrow 4'), /am or pm/);
  // Through the collection turn, same clarification, nothing saved:
  const fields = [
    { key: 'name', label: 'Name', enabled: true },
    field,
    { key: 'phone', label: 'Phone', enabled: true },
  ];
  const turn = applyCollectionAnswer(fields, { name: 'Ali' }, 1, 'kal 4 baje');
  assert.equal(turn.kind, 'invalid');
  assert.match(turn.error, /subah ya shaam/);
  assert.deepEqual(turn.data, { name: 'Ali' });
});

// ---------- 3. collection strings mirror visitor language ----------

check('fieldPrompt / placeholder mirror Roman Urdu and Urdu script', () => {
  const phone = { key: 'phone', label: 'Phone Number', enabled: true };
  assert.equal(fieldPrompt(phone), 'Please share your phone number so the team can confirm.');
  assert.match(fieldPrompt(phone, 'roman-urdu'), /phone number bata dein/);
  assert.match(fieldPrompt(phone, 'urdu-script'), /فون نمبر/);
  assert.match(fieldPrompt({ key: 'appointment', label: 'Appointment', enabled: true }, 'roman-urdu'), /kal shaam 4 baje/);
  assert.match(fieldPlaceholder({ key: 'appointment', label: 'Appointment', enabled: true }, 'roman-urdu'), /kal shaam/);
  assert.equal(fieldPlaceholder(phone), 'Enter your phone number…');
});

check('validateField re-asks mirror language, English default unchanged', () => {
  const phone = { key: 'phone', label: 'Phone', enabled: true };
  assert.match(validateField(phone, '123'), /does not look right/);
  assert.match(validateField(phone, '123', { lang: 'roman-urdu' }), /theek nahi lag raha/);
  assert.match(validateField(phone, '123', { lang: 'urdu-script' }), /درست نہیں/);
  const name = { key: 'name', label: 'Name', enabled: true };
  assert.match(validateField(name, 'cancel', { lang: 'roman-urdu' }), /naam bata dein/);
  // Auto-detected from a Roman Urdu answer:
  const appt = { key: 'appointment', label: 'Appointment', enabled: true };
  assert.match(validateField(appt, 'kal shaam ko'), /Din aur time saaf bata dein/);
  assert.match(validateField(appt, 'whenever'), /exact day and time/);
});

check('conversational prompts complete in Urdu script (no English fallback)', () => {
  for (const key of ['name', 'phone', 'email', 'appointment', 'reservation', 'service', 'partySize', 'address', 'company', 'order', 'notes']) {
    const q = conversationalFieldPrompt({ key, label: key }, 'urdu-script');
    assert.match(q, /[\u0600-\u06FF]/, key);
    assert.doesNotMatch(q, /Could you share/, key);
  }
  assert.match(conversationalFieldPrompt({ key: 'phone', label: 'Phone' }, 'roman-urdu'), /phone number kya hai/);
  assert.equal(
    conversationalFieldPrompt({ key: 'phone', label: 'Phone' }),
    'And the best phone number to confirm on?',
  );
});

check('booking reply mirrors Roman Urdu, English unchanged', () => {
  assert.match(ask('mujhe appointment chahiye kal shaam 4 baje'), /^Zaroor!/);
  assert.match(ask('I want to book an appointment tomorrow'), /^Of course!/);
  const off = answerQuestion('mujhe appointment chahiye', K, 'Glow Salon', { leadCapture: false });
  assert.match(off, /nahi le sakta/);
  assert.doesNotMatch(off, /naam.*bata dein.*note/);
});

console.log(`\n${passed} checks passed`);
