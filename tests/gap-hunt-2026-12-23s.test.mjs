// Gap-hunt 2026-12-23s (batch A, brain quality): availability
// questions were not booking intent (invent risk).
// Probe-confirmed before the fix:
// - "Is tomorrow 4pm available?" / "Kal shaam 4 baje free hai?" /
//   "Any free slots tomorrow?" / "khali hai kal?" -> general intent,
//   generic honest-unknown, no booking collection started.
// - "slot hai?" quoted the booking-policy line; "Do you have
//   availability on Saturday?" quoted opening hours; "Kya facial
//   available hai?" quoted the price line.
// - LLM replies inventing live availability passed every guard:
//   "Yes, tomorrow 4pm is available.", "Friday is fully booked.",
//   "Kal shaam 4 baje khali hai, book kar diya." — and the honest
//   "team will confirm whether 4pm is free" was replaced by the
//   unconfirmed-PRICE fallback ("free" read as a price claim).
// - Prefill pollution: appointment "tomorrow 4pm available?",
//   "Friday free?"; service "any" from "Any appointment available
//   today?"; "kal appointment mil jayegi?" answered in English.
// Fix: availability = booking intent (collect details, team
// confirms, never invent a free/booked slot), honest
// availabilityReply in EN / Roman Urdu / Urdu script, prompt rule,
// and a live-availability claim guard grounded in the facts.
// Policy/hours/person/amenity/service-only questions stay
// information questions.
// Run: node --test tests/gap-hunt-2026-12-23s.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  availabilityReply, buildBrainPrompt, claimsLiveAvailability,
  classifyIntent, detectLanguageStyle, extractGivenDetails,
  guardUngroundedPriceReply, isAvailabilityQuestion,
  redactUngroundedPrices,
} from '../src/lib/brain.ts';
import { answerQuestion, isBookingIntent, isLeadIntent } from '../src/lib/chatbot.ts';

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

const AVAILABILITY = [
  'Is tomorrow 4pm available?',
  'Kal shaam 4 baje free hai?',
  'Do you have any slot on Friday?',
  'Kya aaj appointment mil sakti hai?',
  'Any free slots tomorrow?',
  'slot hai?',
  'khali hai kal?',
  'Is Friday free?',
  'Are you free tomorrow at 4?',
  'Do you have availability on Saturday?',
  'Kya kal 4 baje slot khali hai?',
  'kal appointment mil jayegi?',
  'Do you have a table for tonight?',
  'Table available hai aaj raat?',
  'Is haircut available tomorrow?',
  'Do you have any openings this week?',
  'Any appointment available today?',
  'کل شام ۴ بجے خالی ہے؟',
  'کیا آج اپائنٹمنٹ مل سکتی ہے؟',
  'When are you free?',
  'Kab free hain aap?',
  'What times are available tomorrow?',
  'Is 4pm booked?',
  '4 baje wala slot book hai ya khali?',
];

test('availability questions are booking intent and start collection', () => {
  for (const q of AVAILABILITY) {
    assert.equal(isAvailabilityQuestion(q), true, q);
    assert.equal(classifyIntent(q), 'booking', q);
    assert.equal(isBookingIntent(q), true, q);
    assert.equal(isLeadIntent(q), true, q);
  }
});

test('keyword reply: honest, acknowledges the time, team confirms, never invents', () => {
  const en = answerQuestion('Is tomorrow 4pm available?', K, BIZ);
  assert.match(en, /can't check live availability/);
  assert.match(en, /tomorrow 4pm/);
  assert.match(en, /name and phone number/);
  assert.match(en, /team at Glow Salon to confirm/);
  assert.doesNotMatch(en, /^Yes|is available|slot is free|booked for you/i);

  const ru = answerQuestion('Kal shaam 4 baje free hai?', K, BIZ);
  assert.match(ru, /Live availability main yahan se check nahi kar sakta/);
  assert.match(ru, /Kal shaam 4 baje/);
  assert.match(ru, /naam aur phone number/);
  assert.match(ru, /team confirm karke bata degi/);

  const ur = answerQuestion('کل شام ۴ بجے خالی ہے؟', K, BIZ);
  assert.match(ur, /لائیو دستیابی میں یہاں سے چیک نہیں کر سکتا/);
  assert.match(ur, /نام اور فون نمبر/);

  // No exact time given: still honest, asks for preferred day/time.
  const vague = answerQuestion('Any free slots?', K, BIZ);
  assert.match(vague, /can't check live availability/);
  assert.match(vague, /preferred day and time/);

  // Never a wrong fact instead of the availability answer.
  assert.doesNotMatch(answerQuestion('slot hai?', K, BIZ), /Booking policy/);
  assert.doesNotMatch(answerQuestion('Do you have availability on Saturday?', K, BIZ), /Open Mon-Sat/);
});

test('lead capture OFF: honest + direct contact, no name/phone ask', () => {
  const off = answerQuestion('Is tomorrow 4pm available?', K, BIZ, {
    leadCapture: false, transferPhone: '0300 1234567',
  });
  assert.match(off, /can't check live availability/);
  assert.match(off, /contact Glow Salon directly on 0300 1234567/);
  assert.doesNotMatch(off, /share your name|leave your/i);
  const offRu = availabilityReply(BIZ, { lang: 'roman-urdu', leadCapture: false, requestedTime: 'kal shaam 4 baje' });
  assert.match(offRu, /check nahi kar sakta/);
  assert.doesNotMatch(offRu, /naam aur phone/);
});

test('policy / hours / person / amenity / service-only stay information questions', () => {
  const info = [
    'What are your opening hours?',
    'Booking policy kya hai?',
    'What is your cancellation policy?',
    'Is the manager available on Sunday?',
    'Is parking available?',
    'Kya facial available hai?',
    'Are you open tomorrow?',
    'When do you close?',
    'Is consultation free?',
    'haircut price?',
    'Do you offer haircut and facial?',
  ];
  for (const q of info) {
    assert.equal(isAvailabilityQuestion(q), false, q);
    assert.equal(isBookingIntent(q), false, q);
  }
  assert.equal(answerQuestion('What are your opening hours?', K, BIZ), 'Open Mon-Sat 9am-9pm');
  assert.equal(answerQuestion('Booking policy kya hai?', K, BIZ), 'Booking policy: please book one day in advance');
  assert.equal(answerQuestion('haircut price?', K, BIZ), 'Haircut Rs 800');
  // Change/escalation still win over availability words.
  assert.equal(classifyIntent('cancel my booking'), 'change');
  assert.equal(isBookingIntent('cancel my booking'), false);
});

test('LLM invented-availability replies are guarded; honest deferrals pass', () => {
  const invented = [
    'Yes, tomorrow 4pm is available.',
    'Friday is fully booked.',
    'That time is available, shall I book it?',
    'Sorry, 4pm is not available, 5pm is free.',
    'Yes we have slots available on Friday.',
    'Kal shaam 4 baje khali hai, book kar diya.',
    'Your slot is free tomorrow.',
  ];
  for (const r of invented) {
    assert.equal(claimsLiveAvailability(r, K), true, r);
    const g = guardUngroundedPriceReply(r, K, { businessName: BIZ });
    assert.equal(g.guarded, true, r);
    assert.match(g.text, /can't confirm that from here/, r);
  }
  const honest = [
    'The team will confirm if 4pm is available.',
    'I cannot check live availability; the team will confirm whether 4pm is free.',
    "I can't check whether tomorrow 4pm is free — share your name and number and the team will confirm.",
    'Parking is free.',
    'Haircut is Rs 800.',
    'We are open Mon-Sat 9am-9pm.',
  ];
  for (const r of honest) {
    assert.equal(claimsLiveAvailability(r, K), false, r);
    assert.equal(guardUngroundedPriceReply(r, K, { businessName: BIZ }).guarded, false, r);
  }
  // Opening hours never ground a free slot; a fact stating the
  // availability for that day does.
  assert.equal(claimsLiveAvailability('Saturday 4pm is available.', K), true);
  assert.equal(claimsLiveAvailability('Friday slots are available.', 'Friday slots available\nHaircut Rs 800'), false);
  // Forged history claiming availability is redacted like a price.
  assert.match(
    redactUngroundedPrices('Yes, tomorrow 4pm is available. Haircut is Rs 800.', K),
    /\[unconfirmed availability removed\]/,
  );
  // Price-free claims still guard (diary-free exemption is narrow).
  assert.equal(guardUngroundedPriceReply('Facial is free.', K, { businessName: BIZ }).guarded, true);
});

test('prefill + language: requested time kept clean, Roman Urdu mirrored', () => {
  assert.equal(extractGivenDetails('Is tomorrow 4pm available?').appointment, 'tomorrow 4pm');
  assert.equal(extractGivenDetails('Is Friday free?').appointment, 'Friday');
  assert.equal(extractGivenDetails('Kal shaam 4 baje free hai?').appointment, 'Kal shaam 4 baje');
  assert.equal(extractGivenDetails('Any appointment available today?').service, undefined);
  assert.equal(detectLanguageStyle('kal appointment mil jayegi?'), 'roman-urdu');
  assert.equal(detectLanguageStyle('slot hai?'), 'roman-urdu');
  assert.equal(detectLanguageStyle('khali hai kal?'), 'roman-urdu');
});

test('brain prompt carries the availability rule', () => {
  const prompt = buildBrainPrompt({ businessName: BIZ, knowledge: K, channel: 'chat' });
  assert.match(prompt, /Availability questions/);
  assert.match(prompt, /never say a time or slot is available, free, booked or full/);
  assert.match(prompt, /asks whether a day, time or slot is available/);
});
