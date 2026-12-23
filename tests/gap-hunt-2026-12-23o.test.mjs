// Gap-hunt 2026-12-23o (batch A): probe-confirmed —
// 1. The gemini-proxy server copy still lacked the 2026-12-23m
//    modifier/variant price guard and the prompt variant rule, so a
//    server reply "Kids haircut is Rs 800" passed on base-only facts
//    (client guarded it) and forged history kept the claim. Ported
//    to the server copy; parity corpus below compares both guards.
// 2. English day-part times never parsed ("tomorrow at four in the
//    evening", "eight at night", "seven in the morning", digit
//    forms too) so the appointment field re-asked am/pm although the
//    visitor gave an exact time; "four am in the evening" even
//    parsed as 4 am, ignoring the conflict. Day parts now act as
//    the am/pm marker with the same sane windows as the Roman Urdu
//    parts (morning 1-11, afternoon 12-17, evening 15-21, night
//    19-23); out-of-window or conflicting forms still reject and
//    re-ask — am/pm is never guessed.
// Run: node --test tests/gap-hunt-2026-12-23o.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  extractGivenDetails,
  ungroundedPriceTokens as clientUngrounded,
} from '../src/lib/brain.ts';
import { parseAppointmentDateTime } from '../src/lib/bookings.ts';
import { validateField } from '../src/lib/chatbot.ts';

const proxy = readFileSync(new URL('../supabase/functions/gemini-proxy/index.ts', import.meta.url), 'utf8');
const start = proxy.indexOf('// --- brain guard (pure helpers');
const end = proxy.indexOf('// --- end brain guard ---');
assert.ok(start !== -1 && end > start, 'brain guard markers present');
const server = new Function(
  `${proxy.slice(start, end)}\nreturn { ungroundedPriceTokens, redactUngroundedPrices, guardUngroundedPriceReply, buildBoundSystemPrompt };`,
)();

const K = ['Haircut Rs 800', 'Facial Rs 1500', 'Open Mon-Sat 9am-9pm'].join('\n');
const K2 = [
  'Haircut Rs 800', 'Kids haircut Rs 500', 'Bridal facial Rs 5000',
  'Facial Rs 1500', 'Open Mon-Sat 9am-9pm',
].join('\n');

test('proxy: variant claim on base-only facts is guarded server-side', () => {
  for (const reply of [
    'Kids haircut is Rs 800.', 'Bridal facial is Rs 1500.',
    'Student haircut is Rs 800.', 'Ladies haircut is Rs 800.',
    'Home haircut is Rs 800.', 'Senior haircut is Rs 800.',
    'Premium facial is Rs 1500.', 'Haircut is Rs 800 for students.',
    'Kids haircut free today.', 'Bachon ka haircut Rs 800 hai.',
  ]) {
    assert.ok(server.ungroundedPriceTokens(reply, K).length >= 1, reply);
    assert.equal(
      server.guardUngroundedPriceReply(reply, K, 'Glow Salon', 'price?', true, '').guarded,
      true, reply,
    );
  }
  // Wrong variant amount on variant facts also guards.
  assert.ok(server.ungroundedPriceTokens('Kids haircut is Rs 800.', K2).length >= 1);
  // Forged history with a variant claim is redacted.
  const out = server.redactUngroundedPrices('Kids haircut is Rs 800.', K);
  assert.ok(!out.includes('800'), out);
  assert.match(out, /\[unconfirmed price removed\]/);
});

test('proxy: grounded variant and base prices still pass', () => {
  for (const [reply, facts] of [
    ['Haircut is Rs 800.', K], ['Facial is Rs 1500.', K],
    ['Kids haircut is Rs 500.', K2], ['Bridal facial is Rs 5000.', K2],
    ['Bachon ka haircut Rs 500 hai.', K2],
    ['Haircut is Rs 800, and kids haircut is Rs 500.', K2],
    ['Haircut price is 800.', K],
  ]) {
    assert.equal(server.ungroundedPriceTokens(reply, facts).length, 0, reply);
    assert.equal(
      server.guardUngroundedPriceReply(reply, facts, 'Glow Salon', 'price?', true, '').guarded,
      false, reply,
    );
  }
});

test('proxy: server guard agrees with client guard on variant corpus', () => {
  const corpus = [
    'Kids haircut is Rs 800.', 'Bridal facial is Rs 1500.',
    'Student haircut is Rs 800.', 'Ladies haircut is Rs 800.',
    'Home haircut is Rs 800.', 'Haircut is Rs 800 for students.',
    'Kids haircut free today.', 'Haircut is Rs 800.', 'Facial is Rs 1500.',
    'Kids haircut is Rs 500.', 'Bridal facial is Rs 5000.',
    'Bachon ka haircut Rs 500 hai.', 'Dulhan facial Rs 5000 hai.',
    'Haircut is Rs 800, and kids haircut is Rs 500.',
    'Facial is Rs 800.', 'Manicure is Rs 800.', 'Haircut price is 800.',
  ];
  for (const facts of [K, K2]) {
    for (const reply of corpus) {
      assert.equal(
        server.ungroundedPriceTokens(reply, facts).length > 0,
        clientUngrounded(reply, facts).length > 0,
        `parity: ${reply} / ${facts === K ? 'base' : 'variant'} facts`,
      );
    }
  }
});

test('proxy: bound prompt carries the variant price rule', () => {
  const prompt = server.buildBoundSystemPrompt({ businessName: 'Glow Salon', facts: K });
  assert.match(prompt, /A variant price \(kids, bridal, senior, student, ladies\/gents, premium, home service\) is only known when the facts price that exact variant/);
  assert.match(prompt, /never present the regular\/base price as the variant price/);
});

const opts = { timezone: 'Asia/Karachi', now: new Date('2026-12-23T05:00:00Z') };
const at = (s) => parseAppointmentDateTime(s, opts)?.appointmentAt ?? null;

test('spelled day-part times parse to the exact instant', () => {
  assert.equal(at('tomorrow at four in the evening'), '2026-12-24T11:00:00.000Z');
  assert.equal(at('tomorrow four in the evening'), '2026-12-24T11:00:00.000Z');
  assert.equal(at('tomorrow at four thirty in the evening'), '2026-12-24T11:30:00.000Z');
  assert.equal(at("tomorrow at four o'clock in the evening"), '2026-12-24T11:00:00.000Z');
  assert.equal(at('tomorrow four in the afternoon'), '2026-12-24T11:00:00.000Z');
  assert.equal(at('tomorrow at eight at night'), '2026-12-24T15:00:00.000Z');
  assert.equal(at('tomorrow seven in the morning'), '2026-12-24T02:00:00.000Z');
  assert.equal(at('tomorrow at four in the morning'), '2026-12-23T23:00:00.000Z');
  assert.equal(at('tomorrow half past four in the evening'), '2026-12-24T11:30:00.000Z');
  assert.equal(at('tomorrow quarter to five in the evening'), '2026-12-24T11:45:00.000Z');
  assert.equal(at('tomorrow quarter to twelve in the morning'), '2026-12-24T06:45:00.000Z');
  assert.equal(at('tomorrow quarter to twelve at night'), '2026-12-24T18:45:00.000Z');
  assert.equal(at('tomorrow half past twelve in the afternoon'), '2026-12-24T07:30:00.000Z');
  assert.equal(at('tomorrow at twelve in the afternoon'), '2026-12-24T07:00:00.000Z');
  assert.equal(at('Friday at four in the evening'), '2026-12-25T11:00:00.000Z');
  // Leading day part, digit forms, agreeing am/pm + day part.
  assert.equal(at('tomorrow evening at four'), '2026-12-24T11:00:00.000Z');
  assert.equal(at('tomorrow in the evening at four thirty'), '2026-12-24T11:30:00.000Z');
  assert.equal(at('tomorrow night at eight'), '2026-12-24T15:00:00.000Z');
  assert.equal(at('tomorrow at 4 in the evening'), '2026-12-24T11:00:00.000Z');
  assert.equal(at('tomorrow 4:30 in the evening'), '2026-12-24T11:30:00.000Z');
  assert.equal(at('tomorrow at 8 at night'), '2026-12-24T15:00:00.000Z');
  assert.equal(at('tomorrow at four pm in the evening'), '2026-12-24T11:00:00.000Z');
  assert.equal(at('tomorrow at eight pm at night'), '2026-12-24T15:00:00.000Z');
  assert.equal(at('tomorrow at 20:00 at night'), '2026-12-24T15:00:00.000Z');
  // Party size is not a time; the real time still reads.
  assert.equal(at('table for four tomorrow at seven in the evening'),
    '2026-12-24T14:00:00.000Z');
  // Greeting is not a marker; the explicit time still reads.
  assert.equal(at('good evening, tomorrow at 4 pm'), '2026-12-24T11:00:00.000Z');
});

test('ambiguous or conflicting day-part times still reject', () => {
  for (const s of [
    'tomorrow at four', 'tomorrow evening', 'tomorrow in the evening',
    'tomorrow at twelve in the morning', 'tomorrow at twelve at night',
    'tomorrow at ten in the evening', 'tomorrow at two in the evening',
    'tomorrow at six in the afternoon', 'tomorrow at six at night',
    'tomorrow at four at night', 'tomorrow at one at night',
    'tomorrow at four am in the evening', 'tomorrow at eight am at night',
    'tomorrow at four in the evening am', 'tomorrow morning at 4 pm',
    'tomorrow between four and five in the evening',
    'tomorrow four to five in the evening',
    'tomorrow four or five in the evening',
    'tomorrow 4-5 in the evening',
    'table for four in the evening tomorrow',
    'good evening, tomorrow at four',
  ]) {
    assert.equal(at(s), null, s);
  }
  const field = { key: 'appointment', label: 'Appointment', enabled: true };
  assert.equal(validateField(field, 'tomorrow at four in the evening', opts), null);
  assert.equal(validateField(field, 'tomorrow at eight at night', opts), null);
  assert.match(validateField(field, 'tomorrow at four', opts), /am or pm/);
  assert.match(validateField(field, 'tomorrow evening', opts), /exact day and time/);
});

test('day-part appointment prefill keeps the whole phrase', () => {
  assert.equal(extractGivenDetails('book tomorrow at four in the evening').appointment,
    'tomorrow at four in the evening');
  assert.equal(extractGivenDetails('book four in the evening tomorrow').appointment,
    'four in the evening tomorrow');
  assert.equal(extractGivenDetails('book tomorrow evening at four').appointment,
    'tomorrow evening at four');
  assert.equal(extractGivenDetails('book tomorrow at eight at night').appointment,
    'tomorrow at eight at night');
  assert.equal(extractGivenDetails('next Friday four in the evening haircut').appointment,
    'next Friday four in the evening');
});
