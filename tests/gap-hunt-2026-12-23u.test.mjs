// Gap-hunt 2026-12-23u (batch C, gemini-proxy availability parity +
// booking-opening honesty). Probe-confirmed before the fix:
// - The server copy still lacked the 2026-12-23s client availability
//   guard, so a server reply inventing live availability passed
//   unguarded ("Yes, tomorrow 4pm is available.", "Friday is fully
//   booked.", "Kal shaam 4 baje khali hai, book kar diya.",
//   "The slot is yours."), forged history kept the claim, and the
//   bound prompt had no availability rule / booking trigger.
// - The honest "team will confirm whether 4pm is free" was replaced
//   server-side by the unconfirmed-PRICE fallback ("free" read as a
//   price claim) — the diary-free exemption was client-only.
// - ChatWidget / TestCall booking collection opened with the generic
//   "Of course, let's get you booked." even when the visitor only
//   asked whether a time was available, implying the slot was theirs.
// Fix: 2026-12-23s availability guard + diary-free exemption + extra
// completed-action wordings + prompt rule ported into the server
// copy in its untyped idiom; availability-triggered collection now
// opens with the honest availabilityReply first sentence (requested
// time acknowledged, team confirms) before already/heard + field
// prompt. Normal booking opening and lead-capture OFF unchanged.
// Run: node --test tests/gap-hunt-2026-12-23u.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  availabilityReply,
  claimsCompletedAction as clientClaimsAction,
  claimsLiveAvailability as clientClaimsAvail,
  extractGivenDetails,
  guardUngroundedPriceReply as clientGuard,
  isAvailabilityQuestion,
  ungroundedPriceTokens as clientUngrounded,
} from '../src/lib/brain.ts';

const proxy = readFileSync(new URL('../supabase/functions/gemini-proxy/index.ts', import.meta.url), 'utf8');
const start = proxy.indexOf('// --- brain guard (pure helpers');
const end = proxy.indexOf('// --- end brain guard ---');
assert.ok(start !== -1 && end > start, 'brain guard markers present');
const server = new Function(
  `${proxy.slice(start, end)}\nreturn { extractPriceTokens, ungroundedPriceTokens, redactUngroundedPrices, guardUngroundedPriceReply, claimsCompletedAction, claimsLiveAvailability, buildBoundSystemPrompt };`,
)();

const K = [
  'Haircut Rs 800',
  'Facial Rs 1500',
  'Open Mon-Sat 9am-9pm',
  'Located at 12 Main Road Karachi',
  'Call us on 0300 1234567',
  'Booking policy: please book one day in advance',
  'Parking is free',
].join('\n');
const guard = (reply, q = 'Is tomorrow 4pm available?', facts = K) =>
  server.guardUngroundedPriceReply(reply, facts, 'Glow Salon', q, true, '');

test('proxy: invented live availability is guarded server-side', () => {
  for (const reply of [
    'Yes, tomorrow 4pm is available.',
    'Friday is fully booked.',
    'That time is available, shall I book it?',
    'Sorry, 4pm is not available, 5pm is free.',
    'Yes we have slots available on Friday.',
    'Kal shaam 4 baje khali hai, book kar diya.',
    'Your slot is free tomorrow.',
    'Saturday 4pm is available.',
    'The slot is yours.',
    'Booked that for you.',
    'Reserved your slot for you.',
    'Book kar di hai aap ki appointment.',
  ]) {
    assert.equal(guard(reply).guarded, true, reply);
    assert.match(guard(reply).text, /can't confirm that from here/, reply);
  }
  // Availability claims themselves (action wordings guard via the
  // completed-action list, exactly like the client).
  for (const reply of [
    'Yes, tomorrow 4pm is available.', 'Friday is fully booked.',
    'Kal shaam 4 baje khali hai, book kar diya.',
  ]) {
    assert.equal(server.claimsLiveAvailability(reply, K), true, reply);
  }
  for (const reply of [
    'Kal shaam 4 baje khali hai, book kar diya.',
    'Booked that for you.', 'Reserved your slot for you.',
    'The slot is yours.', 'Book kar diya hai.',
  ]) {
    assert.equal(server.claimsCompletedAction(reply), true, reply);
  }
});

test('proxy: honest confirm-later and grounded availability pass', () => {
  for (const reply of [
    'The team will confirm if 4pm is available.',
    'I cannot check live availability; the team will confirm whether 4pm is free.',
    "I can't check whether tomorrow 4pm is free — share your name and number and the team will confirm.",
    'The team will confirm if there are free slots on Friday.',
    'Parking is free.',
    'Haircut is Rs 800.',
    'We are open Mon-Sat 9am-9pm.',
  ]) {
    assert.equal(server.claimsLiveAvailability(reply, K), false, reply);
    assert.equal(guard(reply).guarded, false, reply);
    assert.equal(guard(reply).text, reply, reply);
  }
  // Opening hours never ground a free slot; a fact stating the
  // availability for that day does.
  assert.equal(server.claimsLiveAvailability('Saturday 4pm is available.', K), true);
  assert.equal(
    server.claimsLiveAvailability('Friday slots are available.', 'Friday slots available\nHaircut Rs 800'),
    false,
  );
  assert.equal(
    guard('Friday slots are available.', 'q?', 'Friday slots available\nHaircut Rs 800').guarded,
    false,
  );
});

test('proxy: diary-free is not price-free, service-free still guards', () => {
  // Honest availability wording is not replaced by the price fallback.
  const honest = 'I cannot check live availability; the team will confirm whether 4pm is free.';
  assert.equal(server.ungroundedPriceTokens(honest, K).length, 0);
  assert.equal(guard(honest).guarded, false);
  // A service claimed free stays a price claim.
  for (const reply of ['Haircut is free today.', 'Facial is free.']) {
    assert.equal(guard(reply, 'price?').guarded, true, reply);
  }
  assert.ok(server.ungroundedPriceTokens('Facial is free.', K).length >= 1);
  // Diary-free window must not cross a fact line: hours on the line
  // above must not swallow a grounded "Parking is free" token.
  const closeFacts = 'Open Mon-Sat 9am-9pm\nParking is free\nHaircut Rs 800';
  assert.equal(server.ungroundedPriceTokens('Parking is free.', closeFacts).length, 0);
  assert.equal(clientUngrounded('Parking is free.', closeFacts).length, 0);
  assert.equal(guard('Parking is free.', 'parking?', closeFacts).guarded, false);
});

test('proxy: forged history availability/action claims are redacted', () => {
  const out = server.redactUngroundedPrices(
    'Yes, tomorrow 4pm is available. Haircut is Rs 800.', K,
  );
  assert.match(out, /\[unconfirmed availability removed\]/);
  assert.match(out, /Haircut is Rs 800/);
  const out2 = server.redactUngroundedPrices('Kal shaam 4 baje khali hai, book kar diya.', K);
  assert.match(out2, /\[unconfirmed (availability|action) removed\]/);
  assert.ok(!/book kar diya/i.test(out2), out2);
  // Honest / grounded history stays untouched.
  const honest = 'The team will confirm whether 4pm is free. Haircut is Rs 800.';
  assert.equal(server.redactUngroundedPrices(honest, K), honest);
});

test('proxy: server guard agrees with client brain guard on the corpus', () => {
  const corpus = [
    'Yes, tomorrow 4pm is available.', 'Friday is fully booked.',
    'That time is available, shall I book it?',
    'Sorry, 4pm is not available, 5pm is free.',
    'Yes we have slots available on Friday.',
    'Kal shaam 4 baje khali hai, book kar diya.',
    'Your slot is free tomorrow.', 'Saturday 4pm is available.',
    'The slot is yours.', 'Booked that for you.',
    'Reserved your slot for you.', 'Book kar diya hai.',
    'The team will confirm if 4pm is available.',
    'I cannot check live availability; the team will confirm whether 4pm is free.',
    "I can't check whether tomorrow 4pm is free — share your name and number and the team will confirm.",
    'The team will confirm if there are free slots on Friday.',
    'Parking is free.', 'Haircut is Rs 800.', 'We are open Mon-Sat 9am-9pm.',
    'Haircut is free today.', 'Facial is free.', 'Facial is Rs 800.',
    'All booked! See you tomorrow.', 'The team will confirm shortly.',
  ];
  for (const reply of corpus) {
    assert.equal(
      server.claimsLiveAvailability(reply, K),
      clientClaimsAvail(reply, K),
      `availability parity: ${reply}`,
    );
    assert.equal(
      server.claimsCompletedAction(reply),
      clientClaimsAction(reply),
      `action parity: ${reply}`,
    );
    assert.equal(
      server.ungroundedPriceTokens(reply, K).length > 0,
      clientUngrounded(reply, K).length > 0,
      `price parity: ${reply}`,
    );
    assert.equal(
      guard(reply).guarded,
      clientGuard(reply, K, { businessName: 'Glow Salon' }).guarded,
      `guard parity: ${reply}`,
    );
  }
});

test('proxy: bound prompt carries the availability rule (lead on and off)', () => {
  const prompt = server.buildBoundSystemPrompt({ businessName: 'Glow Salon', facts: K });
  assert.match(prompt, /Availability questions \("Is tomorrow 4pm available\?", "Kal shaam 4 baje free hai\?", "any free slots\?"\)/);
  assert.match(prompt, /never claim a day, time or slot is free, available, booked or fully booked unless the business facts state that exact availability/);
  assert.match(prompt, /opening hours in the facts do not prove a slot is free/);
  assert.match(prompt, /Acknowledge the exact day\/time they asked about, say plainly you cannot check live availability here, then collect their details for that time and say the team will confirm it/);
  assert.match(prompt, /BOOKING: when the visitor wants to book, reserve or order — or asks whether a day, time or slot is available — collect/);

  const off = server.buildBoundSystemPrompt({
    businessName: 'Glow Salon', facts: K, leadCaptureOff: true, transferPhone: '0300 1234567',
  });
  assert.match(off, /Availability questions/);
  assert.match(off, /cannot check live availability here, then give the direct-contact route/);
  assert.doesNotMatch(off, /then collect their details for that time/);
  assert.match(off, /or asks whether a day, time or slot is available — do not ask for their name/);
});

test('booking opening: availability question gets honest opening, normal unchanged', () => {
  // The exact first-sentence extraction both components use.
  const openingOf = (q, lang) => (isAvailabilityQuestion(q)
    ? availabilityReply('Glow Salon', {
      lang, leadCapture: true, requestedTime: extractGivenDetails(q).appointment,
    }).split(/ (?=Share your name|Apna naam|اپنا نام)/)[0]
    : null);

  assert.equal(
    openingOf('Is tomorrow 4pm available?', 'english'),
    "I can't check live availability from here, so I won't guess whether tomorrow 4pm is free.",
  );
  assert.equal(
    openingOf('Kal shaam 4 baje free hai?', 'roman-urdu'),
    'Live availability main yahan se check nahi kar sakta, is liye andaza nahi lagaunga ke Kal shaam 4 baje khali hai ya nahi.',
  );
  assert.match(openingOf('کل شام ۴ بجے خالی ہے؟', 'urdu-script'), /لائیو دستیابی میں یہاں سے چیک نہیں کر سکتا/);
  assert.match(openingOf('Any free slots?', 'english'), /whether that slot is free/);
  // Normal booking / information questions never take this opening.
  for (const q of [
    'I want to book a haircut tomorrow at 4 pm',
    'Booking karni hai kal 4 baje',
    'What are your opening hours?',
    'Is parking available?',
  ]) {
    assert.equal(openingOf(q, 'english'), null, q);
  }

  // Both components wire it into the collection opening, keep the
  // generic opening for normal bookings, and keep lead-capture OFF
  // out of the collection branch.
  const widget = readFileSync(new URL('../src/components/ChatWidget.tsx', import.meta.url), 'utf8');
  assert.match(widget, /availabilityReply.*isAvailabilityQuestion.*from '\.\.\/lib\/brain'/s);
  assert.match(widget, /const availOpening = isAvailabilityQuestion\(text\)/);
  assert.match(widget, /availabilityReply\(businessName, \{ lang, leadCapture: true, requestedTime: given\.appointment \}\)/);
  assert.match(widget, /\$\{availOpening\}\$\{already\}\$\{heardNote\}\$\{teamConfirm\} \$\{conversationalFieldPrompt\(allFields\[firstMissing\], lang\)\}/);
  assert.match(widget, /Zaroor, booking kar deta hoon\./);
  assert.match(widget, /Of course, let's get you booked\./);
  assert.match(widget, /if \(leadCapture && isLeadIntent\(text\)/);

  const call = readFileSync(new URL('../src/views/TestCall.tsx', import.meta.url), 'utf8');
  assert.match(call, /availabilityReply.*isAvailabilityQuestion.*from '\.\.\/lib\/brain'/s);
  assert.match(call, /const availOpening = isAvailabilityQuestion\(text\)/);
  assert.match(call, /availabilityReply\(client\.businessName, \{ lang, leadCapture: true, requestedTime: given\.appointment \}\)/);
  assert.match(call, /\$\{availOpening\}\$\{heardNote\}\$\{teamConfirm\} \$\{conversationalFieldPrompt\(fields\[firstMissing\], lang\)\}/);
  assert.match(call, /Zaroor, booking kar deta hoon\./);
  assert.match(call, /Of course, let's get you booked\./);
  assert.match(call, /if \(agent\.botLeadCapture === false\)/);
});
