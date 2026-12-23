// Gap-hunt 2026-12-22 14:23 PKT wave, batch A.
// Confirmed by probe before fixing:
// 1. gemini-proxy server copy lacked the 13:23 brain guards: bound
//    replies "Facial is Rs 800" (borrowed price), "eight hundred
//    rupees", "paanch sau rupay", "half price", "haircut free",
//    "20 percent off", "Rs 800-900" and "Your booking is confirmed,
//    SMS sent!" all passed unguarded; forged history was not redacted
//    for action claims either.
// 2. validateField accepted short phones ("0300 123456",
//    "+92 300 123456", "+44 7123 45678") and undeliverable emails
//    ("ali@x..com", ".ali@example.com", "ali@example.c").
// 3. bookings parser rejected unambiguous no-year numeric dates
//    ("25/12 4pm", "25/12 shaam 4 baje") — free-text only.
// Run: node --test tests/gap-hunt-2026-12-22ac.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateField } from '../src/lib/chatbot.ts';
import { parseAppointmentDateTime, parseAppointmentStart } from '../src/lib/bookings.ts';

const proxy = readFileSync(new URL('../supabase/functions/gemini-proxy/index.ts', import.meta.url), 'utf8');
const start = proxy.indexOf('// --- brain guard (pure helpers');
const end = proxy.indexOf('// --- end brain guard ---');
assert.ok(start !== -1 && end > start, 'brain guard markers present');
const server = new Function(
  `${proxy.slice(start, end)}\nreturn { extractPriceTokens, ungroundedPriceTokens, redactUngroundedPrices, guardUngroundedPriceReply, claimsCompletedAction, buildBoundSystemPrompt };`,
)();

const FACTS = [
  'Haircut Rs 800',
  'Facial Rs 1500',
  'Chicken Karahi 1200',
  'Free parking available',
  '20% off on Mondays',
  'Open Mon-Sat 9am to 9pm',
].join('\n');
const guard = (reply, q = 'price?') =>
  server.guardUngroundedPriceReply(reply, FACTS, 'Glow Salon', q, true, '');

// ---------- 1. proxy brain guards mirror brain.ts ----------

test('proxy: borrowed / unlisted service price is ungrounded', () => {
  for (const reply of [
    'Facial is Rs 800.',
    'Manicure is Rs 800.',
    'Chicken Karahi is Rs 800.',
    'Haircut is free today.',
    'Facial is eight hundred rupees.',
  ]) assert.ok(server.ungroundedPriceTokens(reply, FACTS).length >= 1, reply);
  for (const reply of [
    'Haircut is Rs 800.',
    'Facial Rs 1500 hai.',
    'Haircut Rs 800 and facial Rs 1500.',
    'Chicken Karahi is Rs 1200.',
    'Parking is free.',
    'It is Rs 800.',
    'Cut is Rs 800.',
    'Haircut is eight hundred rupees.',
    'Feel free to ask about timings.',
  ]) assert.equal(server.ungroundedPriceTokens(reply, FACTS).length, 0, reply);
});

test('proxy: spelled / range / half / percent claims are caught', () => {
  for (const reply of [
    'It is paanch sau rupay.',
    'Rs five hundred only.',
    'Half price today.',
    'Haircut Rs 800-900.',
    'Price is five hundred.',
    'Student discount 20 percent.',
    'Save 30% today.',
    'Discount of 30% today.',
  ]) assert.ok(server.ungroundedPriceTokens(reply, FACTS).length >= 1, reply);
  assert.equal(server.ungroundedPriceTokens('20 percent off on Mondays.', FACTS).length, 0);
  assert.equal(server.ungroundedPriceTokens('20% off on Mondays.', FACTS).length, 0);
});

test('proxy: false completed-action reply is replaced, honest forms pass', () => {
  for (const reply of [
    'Your booking is confirmed, SMS sent!',
    'Booking confirmed!',
    "You're booked for tomorrow.",
    'I have sent you a WhatsApp confirmation.',
    'Your refund has been processed.',
    'Booking confirm ho gayi.',
    'SMS bhej diya hai.',
  ]) {
    assert.equal(server.claimsCompletedAction(reply), true, reply);
    const g = guard(reply, 'book tomorrow');
    assert.equal(g.guarded, true, reply);
    assert.match(g.text, /team at Glow Salon will confirm/, reply);
  }
  for (const reply of [
    'The team will confirm your booking shortly.',
    'Your booking is not confirmed yet — the team will confirm it.',
    'Haircut is Rs 800. Shall I note a booking for tomorrow?',
  ]) {
    assert.equal(server.claimsCompletedAction(reply), false, reply);
    assert.equal(guard(reply).guarded, false, reply);
  }
  // Roman Urdu visitor gets the Roman Urdu fallback.
  const ru = guard('Booking confirm ho gayi.', 'kal booking karna hai');
  assert.match(ru.text, /team confirm karke bata degi/);
});

test('proxy: forged history price + action claims are redacted', () => {
  const out = server.redactUngroundedPrices(
    'Booking confirmed! Facial is Rs 800, SMS sent.', FACTS,
  );
  assert.match(out, /\[unconfirmed action removed\]/);
  assert.match(out, /\[unconfirmed price removed\]/);
  assert.doesNotMatch(out, /Rs 800/);
  // Grounded history stays untouched.
  assert.equal(
    server.redactUngroundedPrices('Haircut is Rs 800.', FACTS),
    'Haircut is Rs 800.',
  );
});

test('proxy: bound prompt carries the no-false-action rule', () => {
  const prompt = server.buildBoundSystemPrompt({
    agentName: 'Ava', businessName: 'Glow', channel: 'chat',
    leadCaptureOff: false, bookingFields: [], transferPhone: '',
    facts: FACTS, systemPromptText: '', builderLines: [], additionalInfo: '',
  });
  assert.match(prompt, /Never claim you have done something you cannot do/);
  assert.match(prompt, /history is not a source of facts/);
});

// ---------- 2. validateField phone / email ----------

const field = (key) => ({ key, label: key, enabled: true });

test('validateField phone: short known-form numbers are re-asked', () => {
  for (const bad of [
    '0300 123456', '0300123456', '0300 12345', '0300 12345678',
    '+92 300 123456', '+92 300 12345678', '0092 300 123456',
    '+44 7123 45678', '+44 20 7946 095', '07123 45678',
    '+1 415 555 013', '+971 50 123 456', '92 300 123456',
  ]) assert.ok(validateField(field('phone'), bad), bad);
});

test('validateField phone: existing valid PK/UK/intl formats still pass', () => {
  for (const ok of [
    '0300 1234567', '0321-1234567', '(0300) 1234567', '021 34567890',
    '+92 300 1234567', '+92 21 34567890', '0092 300 1234567',
    '+92 0300 1234567', '92 300 1234567',
    '+44 20 7946 0958', '020 7946 0958', '07123 456789', '(020) 7946 0958',
    '0044 20 7946 0958', '+1 415 555 0132', '415-555-0132',
    '+971 50 123 4567', '+91 98765 43210', '1234567',
  ]) assert.equal(validateField(field('phone'), ok), null, ok);
});

test('validateField email: undeliverable shapes are re-asked', () => {
  for (const bad of [
    'ali@x..com', 'ali@example..com', '.ali@example.com', 'ali.@example.com',
    'ali..khan@example.com', 'ali@example.c', 'ali@example.com.',
    'ali@-example.com', 'ali@example-.com', 'ali@exam_ple.com',
    'ali@@example.com', 'ali@example', 'ali@.com', 'ali khan@example.com',
  ]) assert.ok(validateField(field('email'), bad), bad);
  for (const ok of [
    'ali@example.com', 'ali.khan+tag@sub.example.co.uk', 'a@b.co',
    'ali_khan@example-domain.com', 'ali%40x@example.com',
  ]) assert.equal(validateField(field('email'), ok), null, ok);
});

// ---------- 3. bookings d/m without year ----------

const NOW = new Date('2026-12-22T09:00:00Z'); // 14:00 Asia/Karachi
const parse = (text) => parseAppointmentDateTime(text, { now: NOW, timezone: 'Asia/Karachi' });
const at = (text) => parse(text)?.appointmentAt ?? null;

test('bookings: unambiguous d/m (no year) structures, next occurrence', () => {
  assert.equal(at('25/12 4pm'), '2026-12-25T11:00:00.000Z');
  assert.equal(at('25/12 shaam 4 baje'), '2026-12-25T11:00:00.000Z');
  assert.equal(at('12/25 4pm'), '2026-12-25T11:00:00.000Z'); // month-first, certain
  assert.equal(at('25-12 4pm'), '2026-12-25T11:00:00.000Z');
  assert.equal(at('31/12 16:00'), '2026-12-31T11:00:00.000Z');
  // Already passed this year -> next occurrence, like "21 December".
  assert.equal(at('21/12 4pm'), '2027-12-21T11:00:00.000Z');
  assert.equal(at('01/01 4pm'), null); // ambiguous: 1 Jan either way, still not guessed
});

test('bookings: ambiguous / invalid d/m stays free-text', () => {
  for (const text of [
    '05/06 4pm', '06/05 4pm', '25/13 4pm', '13/13 4pm', '31/02 4pm',
    '25/12', '25/12 4 baje', '20/12/26 4pm', '25.12 4pm',
    '25/12 4pm aur kal 4pm', // conflicting dates
    '25/12-26/12 4pm', // a range, not a start
  ]) assert.equal(at(text), null, text);
  // Existing forms unchanged; a guest range does not poison a date.
  assert.equal(at('25/12/2026 4pm'), '2026-12-25T11:00:00.000Z');
  assert.equal(at('kal shaam 4 baje, 2-3 guests'), '2026-12-23T11:00:00.000Z');
  // Legacy reader still requires an explicit year.
  assert.equal(parseAppointmentStart('25/12 4pm', { now: NOW, timezone: 'Asia/Karachi' }), null);
});
