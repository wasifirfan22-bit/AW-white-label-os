// Gap-hunt 2026-12-23x (batch A, multi-part mixes + Urdu-script subjects).
// Probe-confirmed before the fix (keyword answerQuestion):
// - "Is facial available and what are your opening hours?" /
//   "Facial available hai aur timings kya hain?" / avail+address /
//   avail+phone quoted only "Facial Rs 1500" — no yes, second part
//   dropped. "Facial price kya hai aur kya ye available hai?" and
//   "Facial ka price aur haircut available hai?" got honest-unknown.
// - "Is consultation free and what are your timings?" quoted
//   "Parking is free" again (the 23w leak, via the hours exclusion).
// - "Is wifi available and what are your hours?" unknowned the whole
//   message although the hours are in the facts.
// - "Is home delivery available and what are delivery charges?"
//   unknown; "Delivery free hai?" unknown (delivery was a topic
//   word, never the subject).
// - Info + booking in one message dropped the info part:
//   "What is facial price? I want to book an appointment" and
//   "Timings kya hain? Appointment book karna hai" only collected.
// - Urdu-script subjects beyond a dozen salon words honest-unknowned
//   (بریانی/پیزا/ایکسرے/الٹراساؤنڈ/داڑھی/بال کٹوانا...) and an Urdu
//   price question dumped the whole price list. "کیا ہیئر کلر دستیاب
//   ہے؟" was a SLOT question (کل inside کلر) and the grounded Urdu
//   yes-reply was live-availability-guarded for the same reason.
// Fix: one multi-part composer answers availability/free/price/
// hours/location/contact each from its own fact line, honest note
// for the ungrounded part, info part prepended before unchanged
// booking/slot collection; Urdu alias list widened (multi-token,
// longest phrase wins); Urdu day words script-boundaried in brain
// + gemini-proxy; prompt rule client + server. Keyword matcher is
// client-only; the LLM side gets the prompt rule + guard boundary.
// Run: node --test tests/gap-hunt-2026-12-23x.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  buildBrainPrompt, claimsLiveAvailability, isAvailabilityQuestion,
} from '../src/lib/brain.ts';
import { answerQuestion, isBookingIntent } from '../src/lib/chatbot.ts';

const K = [
  'Haircut Rs 800', 'Facial Rs 1500', 'Massage Rs 2000', 'Beard trim Rs 300',
  'Hair color Rs 2500', 'Open Mon-Sat 9am-9pm', 'Located at 12 Main Road Karachi',
  'Call us on 0300 1234567', 'Parking is free', 'Consultation Rs 500',
].join('\n');
const REST = [
  'Chicken karahi Rs 1200', 'Chicken biryani Rs 350', 'Pizza Rs 999',
  'Home delivery available', 'Delivery charges Rs 150', 'Open daily 12pm-12am',
].join('\n');
const CLINIC = [
  'Consultation Rs 500', 'X-ray Rs 1000', 'Ultrasound Rs 1500',
  'Blood test Rs 800', 'Dental cleaning Rs 2000', 'Open Mon-Fri 10am-8pm',
].join('\n');
const BIZ = 'Glow Salon';
const ask = (q, k = K) => answerQuestion(q, k, BIZ);

test('multi-part: availability + hours/address/phone answers both parts', () => {
  assert.equal(ask('Is facial available and what are your opening hours?'),
    'Yes, facial is available at Glow Salon. Open Mon-Sat 9am-9pm');
  assert.equal(ask('Facial available hai aur timings kya hain?'),
    'Ji haan, facial available hai Glow Salon mein. Open Mon-Sat 9am-9pm');
  assert.equal(ask('What are your hours and is facial available?'),
    'Yes, facial is available at Glow Salon. Open Mon-Sat 9am-9pm');
  assert.match(ask('Is facial available and where are you located?'),
    /Yes, facial is available.*Located at 12 Main Road Karachi/);
  assert.match(ask('Facial available hai aur phone number kya hai?'),
    /Ji haan, facial available hai.*Call us on 0300 1234567/);
  assert.equal(ask('کیا فیشل دستیاب ہے اور اوقات کیا ہیں؟'),
    'جی ہاں، فیشل دستیاب ہے۔ Open Mon-Sat 9am-9pm');
  // Absent service + known hours: hours answered, service honest.
  const partial = ask('Is wifi available and what are your hours?');
  assert.match(partial, /Open Mon-Sat 9am-9pm/);
  assert.match(partial, /don't have confirmed information about the other service/);
  assert.doesNotMatch(partial, /^Yes/);
  // Person availability never invented; the hours part still answers.
  const person = ask('Is manager available and what are your hours?');
  assert.match(person, /Open Mon-Sat 9am-9pm/);
  assert.doesNotMatch(person, /manager is available/i);
});

test('multi-part: availability + price, free + hours (no parking leak)', () => {
  assert.equal(ask('Facial available hai? Aur price kya hai?'),
    'Ji haan, facial available hai Glow Salon mein. Facial Rs 1500');
  assert.equal(ask('Is facial available? How much does it cost?'),
    'Yes, facial is available at Glow Salon. Facial Rs 1500');
  assert.equal(ask('Facial price kya hai aur kya ye available hai?'),
    'Ji haan, facial available hai Glow Salon mein. Facial Rs 1500');
  assert.match(ask('Facial ka price aur haircut available hai?'),
    /facial and haircut available hai.*Facial Rs 1500.*Haircut Rs 800/);
  assert.equal(ask('Is consultation free and what are your timings?'),
    'No, consultation is not free — Consultation Rs 500. Open Mon-Sat 9am-9pm');
  assert.equal(ask('Parking free hai aur timings kya hain?'),
    'Parking is free • Open Mon-Sat 9am-9pm');
  assert.doesNotMatch(ask('Is consultation free and what is your booking policy?'),
    /Parking is free/);
  assert.equal(isBookingIntent('What is your booking policy?'), false);
  // Delivery is a subject, charges price from their own line.
  assert.equal(ask('Is home delivery available and what are delivery charges?', REST),
    'Yes, home delivery is available at Glow Salon. Delivery charges Rs 150');
  assert.equal(ask('Delivery free hai?', REST),
    'Nahi, delivery free nahi hai — Delivery charges Rs 150.');
  assert.equal(ask('Is x-ray available and what are your timings?', CLINIC),
    'Yes, x-ray is available at Glow Salon. Open Mon-Fri 10am-8pm');
});

test('multi-part: info + booking answers info, collection unchanged', () => {
  const priceBook = ask('What is facial price? I want to book an appointment');
  assert.match(priceBook, /^Facial Rs 1500 • Of course! To book with Glow Salon, please share your name/);
  assert.equal(isBookingIntent('What is facial price? I want to book an appointment'), true);
  assert.match(ask('Timings kya hain? Appointment book karna hai'),
    /^Open Mon-Sat 9am-9pm • Zaroor! Glow Salon mein booking ke liye apna naam/);
  assert.match(ask('Is facial available, and can I book an appointment?'),
    /^Yes, facial is available at Glow Salon\. I can't check live availability/);
  assert.match(ask('Facial available hai? Booking karni hai'),
    /^Ji haan, facial available hai Glow Salon mein\. Live availability main yahan se check nahi kar sakta/);
  // Pure slot / pure booking replies byte-identical to before.
  assert.match(ask('Is tomorrow 4pm available?'), /^I can't check live availability/);
  assert.match(ask('I want to book a facial tomorrow'), /^Of course! To book with Glow Salon/);
  assert.equal(isAvailabilityQuestion('Is tomorrow 4pm available?'), true);
  assert.equal(isAvailabilityQuestion('کل شام 4 بجے خالی ہے؟'), true);
});

test('Urdu-script subjects: salon/clinic/restaurant names ground in English facts', () => {
  assert.equal(ask('کیا بال کٹوانا دستیاب ہے؟'), 'جی ہاں، بال کٹوانا دستیاب ہے۔');
  assert.equal(ask('بال کٹائی کی قیمت کیا ہے؟'), 'Haircut Rs 800');
  assert.equal(ask('کیا داڑھی دستیاب ہے؟'), 'جی ہاں، داڑھی دستیاب ہے۔');
  assert.equal(ask('داڑھی کی قیمت کتنی ہے؟'), 'Beard trim Rs 300');
  assert.equal(ask('کیا ہیئر کلر دستیاب ہے؟'), 'جی ہاں، ہیئر کلر دستیاب ہے۔');
  assert.equal(ask('بالوں کا رنگ دستیاب ہے؟'), 'جی ہاں، بالوں کا رنگ دستیاب ہے۔');
  assert.equal(ask('کیا ایکسرے دستیاب ہے؟', CLINIC), 'جی ہاں، ایکسرے دستیاب ہے۔');
  assert.equal(ask('ایکسرے کی قیمت کیا ہے؟', CLINIC), 'X-ray Rs 1000');
  assert.equal(ask('کیا الٹراساؤنڈ دستیاب ہے؟', CLINIC), 'جی ہاں، الٹراساؤنڈ دستیاب ہے۔');
  assert.equal(ask('کیا خون کا ٹیسٹ دستیاب ہے؟', CLINIC), 'جی ہاں، خون کا ٹیسٹ دستیاب ہے۔');
  assert.equal(ask('کیا دانتوں کی صفائی دستیاب ہے؟', CLINIC), 'جی ہاں، دانتوں کی صفائی دستیاب ہے۔');
  assert.equal(ask('کیا بریانی دستیاب ہے؟', REST), 'جی ہاں، بریانی دستیاب ہے۔');
  assert.equal(ask('بریانی کی قیمت کیا ہے؟', REST), 'Chicken biryani Rs 350');
  assert.equal(ask('کیا پیزا ملتا ہے؟', REST), 'جی ہاں، پیزا دستیاب ہے۔');
  assert.equal(ask('کیا کڑاہی دستیاب ہے؟', REST), 'جی ہاں، کڑاہی دستیاب ہے۔');
  assert.equal(ask('کیا ہوم ڈیلیوری دستیاب ہے؟', REST), 'جی ہاں، ہوم ڈیلیوری دستیاب ہے۔');
  assert.equal(ask('ڈیلیوری مفت ہے؟', REST), 'نہیں، ڈیلیوری مفت نہیں ہے — Delivery charges Rs 150۔');
  // Urdu price question answers the named service, not the whole list.
  assert.equal(ask('فیشل کی قیمت کتنی ہے؟'), 'Facial Rs 1500');
  assert.equal(ask('مساج کی قیمت کتنی ہے؟'), 'Massage Rs 2000');
  // Two Urdu subjects, one absent: yes for known, honest note, no borrow.
  const partial = ask('فیشل اور تھریڈنگ دستیاب ہیں؟');
  assert.match(partial, /جی ہاں، فیشل دستیاب ہے۔/);
  assert.match(partial, /دوسری سروس کی تصدیق شدہ معلومات/);
  // Absent Urdu subject stays honest unknown, never a borrowed yes/price.
  assert.doesNotMatch(ask('کیا برگر دستیاب ہے؟', REST), /جی ہاں/);
  assert.doesNotMatch(ask('برگر کی قیمت کیا ہے؟', REST), /Rs/);
});

test('کل inside کلر/کلینک is not tomorrow; grounded Urdu yes passes the guard', () => {
  assert.equal(isAvailabilityQuestion('کیا ہیئر کلر دستیاب ہے؟'), false);
  assert.equal(isBookingIntent('کیا ہیئر کلر دستیاب ہے؟'), false);
  assert.equal(claimsLiveAvailability('جی ہاں، ہیئر کلر دستیاب ہے۔', K), false);
  assert.equal(claimsLiveAvailability('کل شام دستیاب ہے۔', K), true);
  const prompt = buildBrainPrompt({ businessName: BIZ, knowledge: K, channel: 'chat' });
  assert.match(prompt, /When one message asks two things/);
  assert.match(prompt, /never drop a part silently/);
  assert.match(prompt, /name a service in Urdu script/);
});

test('gemini-proxy parity: prompt rule + Urdu day boundary ported', () => {
  const proxy = readFileSync(new URL('../supabase/functions/gemini-proxy/index.ts', import.meta.url), 'utf8');
  const start = proxy.indexOf('// --- brain guard (pure helpers');
  const end = proxy.indexOf('// --- end brain guard ---');
  assert.ok(start !== -1 && end > start, 'brain guard markers present');
  const server = new Function(
    `${proxy.slice(start, end)}\nreturn { claimsLiveAvailability, buildBoundSystemPrompt };`,
  )();
  assert.equal(server.claimsLiveAvailability('جی ہاں، ہیئر کلر دستیاب ہے۔', K), false);
  assert.equal(server.claimsLiveAvailability('کل شام دستیاب ہے۔', K), true);
  const prompt = server.buildBoundSystemPrompt({ businessName: BIZ, facts: K, channel: 'chat' });
  assert.match(prompt, /When one message asks two things/);
  assert.match(prompt, /name a service in Urdu script/);
});
