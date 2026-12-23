// Gap-hunt 2026-12-23w (batch B, info-matching brain gaps).
// Probe-confirmed before the fix (keyword answerQuestion, salon
// fixture with "Facial Rs 1500" + "Parking is free"):
// - "Kya facial available hai?" / "Is facial available?" /
//   "Kya facial milta hai?" / "Do you offer facial?" quoted only
//   the price line "Facial Rs 1500" — no yes, price unasked.
//   Urdu script "کیا فیشل دستیاب ہے؟" got honest-unknown although
//   the facts name facial.
// - "Is consultation free?" / "Consultation free hai?" quoted
//   "Parking is free" — even with "Consultation Rs 500" added.
//   Same for "Is wifi free?". "Is haircut free?" quoted the price
//   line without saying it is not free.
// - LLM side: "Yes, facial is available." / "Ji haan, facial
//   available hai." was replaced by the live-availability guard,
//   and "Haircut is not free; it is Rs 800." by the price guard.
// Fix: service-availability and "is X free" answer from the
// subject's own fact line only (yes without unasked price, free
// grounded per-subject, priced => not free + price, absent =>
// honest unknown); prompt rule client + server; guard exemptions
// for fact-named service availability and negated free, ported
// to the gemini-proxy copy. Slot availability unchanged.
// Run: node --test tests/gap-hunt-2026-12-23w.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  buildBrainPrompt, claimsLiveAvailability, detectLanguageStyle,
  guardUngroundedPriceReply, isAvailabilityQuestion,
} from '../src/lib/brain.ts';
import { answerQuestion, isBookingIntent } from '../src/lib/chatbot.ts';

const K = [
  'Haircut Rs 800',
  'Facial Rs 1500',
  'Open Mon-Sat 9am-9pm',
  'Located at 12 Main Road Karachi',
  'Call us on 0300 1234567',
  'Booking policy: please book one day in advance',
  'Parking is free',
].join('\n');
const BIZ = 'Glow Salon';
const ask = (q, k = K) => answerQuestion(q, k, BIZ);

test('reported: service availability answers yes, price not quoted unasked', () => {
  assert.equal(ask('Kya facial available hai?'), 'Ji haan, facial available hai Glow Salon mein.');
  assert.equal(ask('Is facial available?'), 'Yes, facial is available at Glow Salon.');
  for (const q of ['Facial available hai?', 'Kya facial milta hai?', 'Facial milta hai kya?',
    'Facial hai aap ke paas?', 'Aap ke paas facial hai?']) {
    const a = ask(q);
    assert.match(a, /Ji haan, facial available hai/, q);
    assert.doesNotMatch(a, /1500|Rs/, q);
  }
  for (const q of ['Do you offer facial?', 'Do you have facial?', 'Is parking available?']) {
    assert.match(ask(q), /^Yes, (facial|parking) is available/, q);
  }
  // Urdu script mirrors, grounded in the English fact line.
  assert.equal(ask('کیا فیشل دستیاب ہے؟'), 'جی ہاں، فیشل دستیاب ہے۔');
  assert.equal(ask('کیا فیشل ملتا ہے؟'), 'جی ہاں، فیشل دستیاب ہے۔');
  // Qualifier on the fact line is kept, price line still unquoted.
  const qualified = ask('Facial available hai?', `${K}\nFacial available on weekends only`);
  assert.match(qualified, /weekends only/);
  assert.doesNotMatch(qualified, /1500/);
  // Explicit denial in facts wins over a bare yes.
  assert.equal(
    ask('Home service available hai?', `${K}\nQ: Do you offer home service? A: No, in-salon only.`),
    'No, in-salon only.',
  );
});

test('service availability: absent or variant-only service stays honest unknown', () => {
  for (const q of ['Kya threading available hai?', 'Is threading available?',
    'Threading milti hai?', 'Do you offer threading?', 'Kya wifi available hai?',
    'Is consultation available?', 'Bridal facial available hai?',
    'Kids haircut available hai?', 'Bachon ka haircut milta hai?']) {
    const a = ask(q);
    assert.match(a, /maloomat mere paas abhi nahi|don't have that information/, q);
    assert.doesNotMatch(a, /Ji haan|^Yes|1500|800/, q);
  }
  // Both named services known / one known one not.
  assert.match(ask('Haircut and facial available hain?'), /haircut and facial is available/);
  const partial = ask('Facial aur threading available hai?');
  assert.match(partial, /facial available hai/);
  assert.match(partial, /Doosri service ki confirm maloomat/);
});

test('reported: "is X free" grounds in X own line, never parking', () => {
  for (const q of ['Is consultation free?', 'Consultation free hai?', 'Kya consultation free hai?',
    'Consultation muft hai?', 'Is wifi free?', 'Wifi free hai?', 'Delivery free hai?']) {
    const a = ask(q);
    assert.doesNotMatch(a, /Parking is free/, q);
    assert.match(a, /maloomat mere paas abhi nahi|don't have that information/, q);
  }
  assert.doesNotMatch(ask('کیا کنسلٹیشن مفت ہے؟'), /Parking/);
  // Priced consultation: not free, own price repeated.
  const priced = `${K}\nConsultation Rs 500`;
  assert.equal(ask('Is consultation free?', priced), 'No, consultation is not free — Consultation Rs 500.');
  assert.equal(ask('Consultation free hai?', priced), 'Nahi, consultation free nahi hai — Consultation Rs 500.');
  // Grounded free service / amenity still answers its own line.
  assert.equal(ask('Is consultation free?', `${K}\nConsultation is free for new clients`),
    'Consultation is free for new clients');
  assert.equal(ask('Is parking free?'), 'Parking is free');
  assert.equal(ask('Is cancellation free?', `${K}\nFree cancellation up to 24 hours`),
    'Free cancellation up to 24 hours');
  // Priced service: explicit not-free, not a bare price quote.
  assert.equal(ask('Is haircut free?'), 'No, haircut is not free — Haircut Rs 800.');
  assert.equal(ask('Haircut free hai?'), 'Nahi, haircut free nahi hai — Haircut Rs 800.');
  // A free clause for another amenity on the same line never leaks.
  assert.doesNotMatch(
    ask('Is haircut free?', 'Haircut Rs 800, parking free\nFacial Rs 1500'),
    /^Haircut Rs 800, parking free$/,
  );
});

test('no regression: slot availability, price, multi-service, hours', () => {
  for (const q of ['Is tomorrow 4pm available?', 'Is haircut available tomorrow?',
    'Kal shaam 4 baje free hai?', 'Any free slots tomorrow?']) {
    assert.equal(isAvailabilityQuestion(q), true, q);
    assert.equal(isBookingIntent(q), true, q);
    assert.match(ask(q), /can't check live availability|check nahi kar sakta/, q);
  }
  assert.equal(isAvailabilityQuestion('Kya facial available hai?'), false);
  assert.equal(isBookingIntent('Is consultation free?'), false);
  assert.equal(ask('Facial price?'), 'Facial Rs 1500');
  assert.equal(ask('haircut price?'), 'Haircut Rs 800');
  assert.equal(ask('Do you offer haircut and facial?'), 'Haircut Rs 800 \u2022 Facial Rs 1500');
  assert.equal(ask('What are your opening hours?'), 'Open Mon-Sat 9am-9pm');
  assert.equal(detectLanguageStyle('Facial available hai?'), 'roman-urdu');
  assert.equal(detectLanguageStyle('Threading milti hai?'), 'roman-urdu');
});

test('LLM guard: service yes + negated free pass, invented slot/free still guarded', () => {
  for (const r of ['Yes, facial is available.', 'Ji haan, facial available hai.',
    'Haircut is not free; it is Rs 800.', 'Nahi, haircut free nahi hai — Haircut Rs 800.',
    'Parking is free.']) {
    assert.equal(claimsLiveAvailability(r, K), false, r);
    assert.equal(guardUngroundedPriceReply(r, K, { businessName: BIZ }).guarded, false, r);
  }
  for (const r of ['Yes, tomorrow 4pm is available.', 'Yes, it is available.',
    'Yes, facial is available tomorrow.', 'Consultation is free.', 'Facial is free.']) {
    assert.equal(guardUngroundedPriceReply(r, K, { businessName: BIZ }).guarded, true, r);
  }
  const prompt = buildBrainPrompt({ businessName: BIZ, knowledge: K, channel: 'chat' });
  assert.match(prompt, /Service questions are different from slot availability/);
  assert.match(prompt, /another amenity being free/);
});

test('gemini-proxy parity: prompt rule + guard exemptions ported', () => {
  const proxy = readFileSync(new URL('../supabase/functions/gemini-proxy/index.ts', import.meta.url), 'utf8');
  const start = proxy.indexOf('// --- brain guard (pure helpers');
  const end = proxy.indexOf('// --- end brain guard ---');
  assert.ok(start !== -1 && end > start, 'brain guard markers present');
  const server = new Function(
    `${proxy.slice(start, end)}\nreturn { ungroundedPriceTokens, guardUngroundedPriceReply, claimsLiveAvailability, buildBoundSystemPrompt };`,
  )();
  const guard = (reply) => server.guardUngroundedPriceReply(reply, K, BIZ, 'q?', true, '');
  for (const r of ['Yes, facial is available.', 'Ji haan, facial available hai.',
    'Haircut is not free; it is Rs 800.', 'Parking is free.']) {
    assert.equal(server.claimsLiveAvailability(r, K), false, r);
    assert.equal(guard(r).guarded, false, r);
  }
  for (const r of ['Yes, tomorrow 4pm is available.', 'Yes, it is available.', 'Consultation is free.']) {
    assert.equal(guard(r).guarded, true, r);
  }
  const prompt = server.buildBoundSystemPrompt({ businessName: BIZ, facts: K, channel: 'chat' });
  assert.match(prompt, /Service questions are different from slot availability/);
  assert.match(prompt, /another amenity being free/);
});
