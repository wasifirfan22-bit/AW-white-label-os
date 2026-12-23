// Gap-hunt 2026-12-23m (batch A, brain quality): probe-confirmed —
// 1. Spelled clock times never parsed ("tomorrow at four pm",
//    "four thirty pm", "kal shaam chaar baje", "کل شام چار بجے")
//    so the appointment field re-asked forever, although the
//    visitor had given an exact day and time. Unambiguous spelled
//    forms now parse (English needs am/pm, Roman Urdu/Urdu script
//    needs a day part); ambiguous spelled forms still reject and
//    the field clarifies am/pm or subah/shaam — never a guess.
// 2. Modifier grounding: "kids haircut price?" / "bridal facial
//    price?" answered with the BASE price line, and an AI reply
//    "Kids haircut is Rs 800" passed the price guard on base-only
//    facts. A variant price now needs a fact line naming that
//    variant; exact variant lines still answer (incl. cross-
//    language bachon->kids, dulhan->bridal), base prices still pass.
// Run: node --test tests/gap-hunt-2026-12-23m.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  extractGivenDetails, guardUngroundedPriceReply, ungroundedPriceTokens,
} from '../src/lib/brain.ts';
import { answerQuestion, validateField } from '../src/lib/chatbot.ts';
import { parseAppointmentDateTime } from '../src/lib/bookings.ts';

const now = new Date('2026-12-23T05:00:00Z'); // Wed 10:00 PKT
const opts = { timezone: 'Asia/Karachi', now };
const at = (s) => parseAppointmentDateTime(s, opts)?.appointmentAt ?? null;

test('spelled English times parse with am/pm, exact instant', () => {
  assert.equal(at('tomorrow at four pm'), '2026-12-24T11:00:00.000Z');
  assert.equal(at('tomorrow four thirty pm'), '2026-12-24T11:30:00.000Z');
  assert.equal(at('tomorrow four twenty-five pm'), '2026-12-24T11:25:00.000Z');
  assert.equal(at('tomorrow four oh five pm'), '2026-12-24T11:05:00.000Z');
  assert.equal(at("tomorrow four o'clock pm"), '2026-12-24T11:00:00.000Z');
  assert.equal(at('tomorrow at nine am'), '2026-12-24T04:00:00.000Z');
  assert.equal(at('tomorrow twelve thirty pm'), '2026-12-24T07:30:00.000Z');
  assert.equal(at('Friday four pm'), '2026-12-25T11:00:00.000Z');
  assert.equal(at('tomorrow half past four pm'), '2026-12-24T11:30:00.000Z');
  assert.equal(at('tomorrow quarter past four pm'), '2026-12-24T11:15:00.000Z');
  assert.equal(at('tomorrow quarter to five pm'), '2026-12-24T11:45:00.000Z');
  // Marker names the target hour: quarter to twelve pm = 11:45.
  assert.equal(at('tomorrow quarter to twelve pm'), '2026-12-24T06:45:00.000Z');
  // Noon wording keeps working beside the spelled checks.
  assert.equal(at('tomorrow at twelve noon'), '2026-12-24T07:00:00.000Z');
  // Spelled party size is not a time.
  assert.equal(at('table for four tomorrow at 5 pm'), '2026-12-24T12:00:00.000Z');
});

test('spelled Roman Urdu / Urdu-script times parse with a day part', () => {
  assert.equal(at('kal shaam chaar baje'), '2026-12-24T11:00:00.000Z');
  assert.equal(at('kal chaar baje shaam'), '2026-12-24T11:00:00.000Z');
  assert.equal(at('kal saade chaar baje shaam'), '2026-12-24T11:30:00.000Z');
  assert.equal(at('kal paune paanch baje shaam'), '2026-12-24T11:45:00.000Z');
  assert.equal(at('kal subah nau baje'), '2026-12-24T04:00:00.000Z');
  assert.equal(at('kal dopahar ek baje'), '2026-12-24T08:00:00.000Z');
  assert.equal(at('kal raat das baje'), '2026-12-24T17:00:00.000Z');
  assert.equal(at('کل شام چار بجے'), '2026-12-24T11:00:00.000Z');
  assert.equal(at('کل ساڑھے چار بجے شام'), '2026-12-24T11:30:00.000Z');
});

test('ambiguous spelled times still reject, never guess am/pm', () => {
  for (const s of [
    'tomorrow at four', 'tomorrow four thirty', 'tomorrow half past four',
    'kal chaar baje', 'کل چار بجے',
    'tomorrow four pm or five pm', 'tomorrow between four and five pm',
    'tomorrow four to five pm', 'kal chaar se paanch baje shaam',
    'tomorrow at twenty pm', 'tomorrow at four sixty pm',
    'kal shaam baarah baje', // outside the shaam window, like digit form
    'tomorrow four pm, actually five pm',
  ]) {
    assert.equal(at(s), null, s);
  }
  const field = { key: 'appointment', label: 'Appointment', enabled: true };
  assert.equal(validateField(field, 'tomorrow at four pm', opts), null);
  assert.equal(validateField(field, 'kal shaam chaar baje', opts), null);
  assert.match(validateField(field, 'tomorrow at four', opts), /am or pm/);
  assert.match(validateField(field, 'tomorrow four thirty', opts), /am or pm/);
  assert.match(validateField(field, 'kal chaar baje', opts), /subah ya shaam/);
});

test('spelled appointment prefill keeps am/pm and day part whole', () => {
  assert.equal(extractGivenDetails('book tomorrow at four pm').appointment,
    'tomorrow at four pm');
  assert.equal(extractGivenDetails('four pm tomorrow').appointment,
    'four pm tomorrow');
  assert.equal(extractGivenDetails('kal chaar baje shaam haircut chahiye').appointment,
    'kal chaar baje shaam');
  assert.equal(extractGivenDetails('kal saade chaar baje shaam').appointment,
    'kal saade chaar baje shaam');
  assert.equal(extractGivenDetails('کل شام چار بجے').appointment, 'کل شام چار بجے');
});

const K = ['Haircut Rs 800', 'Facial Rs 1500', 'Open Mon-Sat 9am-9pm'].join('\n');
const K2 = [
  'Haircut Rs 800', 'Kids haircut Rs 500', 'Bridal facial Rs 5000',
  'Facial Rs 1500', 'Open Mon-Sat 9am-9pm',
].join('\n');

test('variant price question never gets the base price', () => {
  for (const q of [
    'kids haircut price?', 'bridal facial price?', 'senior haircut price?',
    'student haircut price?', 'ladies haircut price?', 'home haircut price?',
    'premium facial price?', 'do you offer kids haircut?',
  ]) {
    const a = answerQuestion(q, K, 'Glow Salon');
    assert.ok(!a.includes('Rs 800') && !a.includes('Rs 1500'), `${q}: ${a}`);
    assert.match(a, /don't have that information/, q);
  }
  // Roman Urdu variant ask, Roman Urdu honest reply.
  const ru = answerQuestion('bachon ka haircut kitna hai?', K, 'Glow Salon');
  assert.ok(!ru.includes('800'), ru);
  assert.match(ru, /maloomat mere paas abhi nahi/);
  // Lead capture off: honest unknown, no lead ask, still no base price.
  const off = answerQuestion('kids haircut price?', K, 'Glow Salon', { leadCapture: false });
  assert.ok(!off.includes('800') && !off.includes('Leave your name'), off);
});

test('exact variant price in knowledge still answers, base stays separate', () => {
  assert.equal(answerQuestion('kids haircut price?', K2, 'Glow Salon'),
    'Kids haircut Rs 500');
  assert.equal(answerQuestion('bridal facial price?', K2, 'Glow Salon'),
    'Bridal facial Rs 5000');
  // Cross-language aliases find the variant line.
  assert.equal(answerQuestion('bachon ka haircut kitna hai?', K2, 'Glow Salon'),
    'Kids haircut Rs 500');
  assert.equal(answerQuestion('dulhan facial price?', K2, 'Glow Salon'),
    'Bridal facial Rs 5000');
  // Base questions unchanged.
  assert.equal(answerQuestion('haircut price?', K2, 'Glow Salon'), 'Haircut Rs 800');
  assert.equal(answerQuestion('haircut and facial price?', K2, 'Glow Salon'),
    'Haircut Rs 800 • Facial Rs 1500');
  // Multi-part: variant + other service, variant + topic.
  assert.equal(answerQuestion('kids haircut and facial price?', K2, 'Glow Salon'),
    'Kids haircut Rs 500 • Facial Rs 1500');
  assert.equal(answerQuestion('kids haircut price and opening hours?', K2, 'Glow Salon'),
    'Kids haircut Rs 500 • Open Mon-Sat 9am-9pm');
  // Variant priced, other service not: known part + honest note.
  const mixed = answerQuestion('kids haircut and manicure price?', K2, 'Glow Salon');
  assert.match(mixed, /Kids haircut Rs 500/);
  assert.match(mixed, /don't have a confirmed price for the other service/);
});

test('price guard: variant claim needs a variant fact line', () => {
  for (const r of [
    'Kids haircut is Rs 800.', 'Bridal facial is Rs 1500.',
    'Student haircut is Rs 800.', 'Haircut is Rs 800 for students.',
    'Kids haircut free today.',
  ]) {
    assert.ok(ungroundedPriceTokens(r, K).length >= 1, r);
    assert.equal(guardUngroundedPriceReply(r, K, { businessName: 'Glow' }).guarded,
      true, r);
  }
  // Wrong variant amount on variant facts also guards.
  assert.ok(ungroundedPriceTokens('Kids haircut is Rs 800.', K2).length >= 1);
  for (const r of [
    'Haircut is Rs 800.', 'Facial is Rs 1500.',
    'Kids haircut is Rs 500.', 'Bridal facial is Rs 5000.',
    'Bachon ka haircut Rs 500 hai.',
    'Haircut is Rs 800, and kids haircut is Rs 500.',
  ]) {
    assert.equal(ungroundedPriceTokens(r, K2).length, 0, r);
  }
  assert.equal(ungroundedPriceTokens('Haircut is Rs 800.', K).length, 0);
});

test('explicit variant Q&A denial still answers, not honest-unknown', () => {
  const k = `${K}\nQ: Do you offer home service? A: No, in-salon only.`;
  assert.equal(answerQuestion('Kya aap home service dete hain, price batao?', k, 'Glow'),
    'No, in-salon only.');
  // A bare yes Q&A does not answer a variant price question.
  const k2 = `${K}\nQ: Do you do kids haircuts? A: Yes, we do.`;
  const a = answerQuestion('kids haircut price?', k2, 'Glow');
  assert.ok(!a.includes('800') && !a.includes('Yes'), a);
});
