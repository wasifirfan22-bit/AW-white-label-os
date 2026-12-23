// Gap-hunt 2026-12-23k (batch A, gemini-proxy server-copy guard parity).
// Confirmed by probe before fixing (21 gaps): the server copy in
// supabase/functions/gemini-proxy/index.ts still carried the
// 2026-12-22ab guards, so a server-generated reply could invent a
// price or claim a completed action in the wordings the client guard
// learned to block in 2026-12-23i — bare amounts ("Haircut is 999",
// "only 999", "haircut 999 hai"), "20% cheaper", complimentary /
// no-charge / on-the-house zero prices, and false completed actions
// ("All booked!", "Booking ho gayi hai", "WhatsApp kar diya hai").
// It also false-guarded the grounded "Haircut price is 800" (ANY vs
// PKR association key) and let a free-parking fact ground a free
// facial named after the token. The 2026-12-23i guard additions are
// now ported into the server copy in its untyped idiom; behaviour
// beyond guard parity is unchanged, honest confirm-later replies and
// grounded prices still pass.
// Run: node --test tests/gap-hunt-2026-12-23k.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  claimsCompletedAction as clientClaims,
  ungroundedPriceTokens as clientUngrounded,
} from '../src/lib/brain.ts';

const proxy = readFileSync(new URL('../supabase/functions/gemini-proxy/index.ts', import.meta.url), 'utf8');
const start = proxy.indexOf('// --- brain guard (pure helpers');
const end = proxy.indexOf('// --- end brain guard ---');
assert.ok(start !== -1 && end > start, 'brain guard markers present');
const server = new Function(
  `${proxy.slice(start, end)}\nreturn { extractPriceTokens, ungroundedPriceTokens, redactUngroundedPrices, guardUngroundedPriceReply, claimsCompletedAction };`,
)();

const K = [
  'Haircut Rs 800',
  'Facial Rs 1500',
  'Open Mon-Sat 9am-9pm',
  'Located at 12 Main Road Karachi',
  'Call us on 0300 1234567',
  'Parking is free',
].join('\n');
const guard = (reply, q = 'price?') =>
  server.guardUngroundedPriceReply(reply, K, 'Glow Salon', q, true, '');

test('proxy: bare amounts, % cheaper, complimentary claims are guarded', () => {
  for (const reply of [
    'Haircut is 999.', 'Haircut: 999 only.', 'Only 999 for a haircut today!',
    'Facial 800 hai.', 'Haircut is 20% cheaper today.',
    'Facial is complimentary today.', 'No charge for facial today.',
    'On the house facial today.', 'Facial price is 800.',
    'Facial is free today.',
  ]) {
    assert.ok(server.ungroundedPriceTokens(reply, K).length >= 1, reply);
    assert.equal(guard(reply).guarded, true, reply);
  }
});

test('proxy: grounded prices and non-price numbers pass unguarded', () => {
  for (const reply of [
    'Haircut price is 800.', 'Haircut is just 800.', 'Haircut 800 hai.',
    'Total is 800.', 'Parking is complimentary.', 'Parking is free.',
    'Haircut is Rs 800.', 'Facial Rs 1500 hai.',
    // Non-price numbers stay non-claims.
    'Address is 120 Main Road.', 'Party size is 4 guests.',
    'We are open till 9 pm.', 'Call us on 0300 1234567.',
    'We are 100 metres away.', 'Feel free to ask about timings.',
  ]) {
    assert.equal(server.ungroundedPriceTokens(reply, K).length, 0, reply);
    assert.equal(guard(reply).guarded, false, reply);
  }
});

test('proxy: false completed-action variants guarded, honest wording passes', () => {
  for (const reply of [
    'All booked! See you tomorrow.',
    "I've booked you in for tomorrow.",
    'Appointment set for tomorrow at 4.',
    'Cancelled your booking.',
    'Your appointment has been moved to Friday.',
    'Confirmation sent.',
    'We sent confirmation on WhatsApp.',
    'Booking ho gayi hai.',
    'Cancel ho gaya hai.',
    'WhatsApp kar diya hai.',
    'Booking kar di hai.',
    'Message kar diya hai.',
  ]) {
    assert.equal(server.claimsCompletedAction(reply), true, reply);
    assert.equal(guard(reply, 'booking?').guarded, true, reply);
  }
  for (const reply of [
    'The team will confirm shortly.',
    'Your booking is not confirmed yet.',
    'Haircut is Rs 800, would you like to book?',
    'I will note that down and the team will confirm it for you.',
  ]) {
    assert.equal(server.claimsCompletedAction(reply), false, reply);
    assert.equal(guard(reply, 'booking?').guarded, false, reply);
  }
});

test('proxy: forged history with bare price / action claim is redacted', () => {
  const out = server.redactUngroundedPrices('Haircut is 999, all booked!', K);
  assert.ok(!out.includes('999'), out);
  assert.ok(!/all booked/i.test(out), out);
  assert.match(out, /\[unconfirmed price removed\]/);
  assert.match(out, /\[unconfirmed action removed\]/);
  // Grounded history stays untouched.
  assert.equal(
    server.redactUngroundedPrices('Haircut price is 800.', K),
    'Haircut price is 800.',
  );
});

test('proxy: server guard agrees with client brain guard on the corpus', () => {
  const corpus = [
    'Haircut is 999.', 'Haircut: 999 only.', 'Only 999 for a haircut today!',
    'Facial 800 hai.', 'Haircut is 20% cheaper today.',
    'Facial is complimentary today.', 'No charge for facial today.',
    'On the house facial today.', 'Facial price is 800.', 'Facial is free today.',
    'Haircut price is 800.', 'Haircut is just 800.', 'Haircut 800 hai.',
    'Total is 800.', 'Parking is complimentary.', 'Parking is free.',
    'Haircut is Rs 800.', 'Facial Rs 1500 hai.', 'Address is 120 Main Road.',
    'Party size is 4 guests.', 'We are open till 9 pm.',
    'Call us on 0300 1234567.', 'We are 100 metres away.',
    'All booked! See you tomorrow.', "I've booked you in for tomorrow.",
    'Appointment set for tomorrow at 4.', 'Cancelled your booking.',
    'Your appointment has been moved to Friday.', 'Confirmation sent.',
    'We sent confirmation on WhatsApp.', 'Booking ho gayi hai.',
    'Cancel ho gaya hai.', 'WhatsApp kar diya hai.', 'Booking kar di hai.',
    'The team will confirm shortly.', 'Your booking is not confirmed yet.',
    'Your booking is confirmed, SMS sent!', 'Facial is Rs 800.',
    'Haircut is eight hundred rupees.', 'Half price today.',
  ];
  for (const reply of corpus) {
    assert.equal(
      server.ungroundedPriceTokens(reply, K).length > 0,
      clientUngrounded(reply, K).length > 0,
      `price parity: ${reply}`,
    );
    assert.equal(
      server.claimsCompletedAction(reply),
      clientClaims(reply),
      `action parity: ${reply}`,
    );
  }
});
