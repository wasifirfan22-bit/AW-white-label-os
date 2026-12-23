// Gap-hunt 2026-12-23i (batch A, brain quality): probe-confirmed gaps
// in brain.ts / chatbot.ts / bookings.ts —
// 1. Negated corrections saved the OLD value: "mera naam Ali nahi
//    Ahmed hai" -> name "Ali nahi Ahmed"; "my number is not 0321…,
//    it is 0300…" -> the negated phone; "tomorrow nahi, Friday 4 pm"
//    -> appointment "tomorrow nahi"; "table for 4 nahi, 6 guests"
//    -> partySize 4. The corrected value now wins.
// 2. Natural cancel/change phrasings fell to general ("I want to
//    cancel", "cancel please", "change it", "postpone please") and
//    Roman Urdu "booking khatam kar do" even STARTED a new booking.
//    Policy questions stay information questions.
// 3. Bare-amount price claims ("Haircut is 999", "only 999 for a
//    haircut", "haircut 999 hai"), "20% cheaper" and
//    "complimentary / no charge" passed the price guard; the
//    grounded "Haircut price is 800" was false-guarded (ANY vs PKR
//    association key mismatch).
// 4. False completed-action variants ("All booked!", "I've booked
//    you in", "Appointment set…", "Cancelled your booking.",
//    "Confirmation sent.", "Booking ho gayi hai") reached visitors.
// 5. Emergency wordings missed: swallowed a coin, face/throat is
//    swelling, struggling to breathe, khoon nikal raha, behosh hai.
// 6. Small talk (bye / Allah hafiz / how are you / ok thanks /
//    hi there) got the honest-unknown + leave-your-number reply.
// 7. Multi-question "haircut price and opening hours?" answered
//    only the price; "do you offer haircut and facial?" only one.
// 8. "booking karni hai" / "appointment leni hai" detected English.
// 9. Urdu-script appointment "کل شام 4 بجے" (validateField's own
//    example) never parsed, so the field could never be satisfied.
// Run: node --test tests/gap-hunt-2026-12-23i.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  claimsCompletedAction, classifyIntent, detectLanguageStyle,
  extractGivenDetails, guardUngroundedPriceReply, isEmergencyPhrase,
  ungroundedPriceTokens,
} from '../src/lib/brain.ts';
import { answerQuestion, isBookingIntent, validateField } from '../src/lib/chatbot.ts';
import { parseAppointmentDateTime } from '../src/lib/bookings.ts';

const K = [
  'Haircut Rs 800',
  'Facial Rs 1500',
  'Open Mon-Sat 9am-9pm',
  'Located at 12 Main Road Karachi',
  'Call us on 0300 1234567',
  'Parking is free',
].join('\n');

test('negated corrections: corrected value wins, old value never saved', () => {
  assert.equal(extractGivenDetails('mera naam Ali nahi Ahmed hai').name, 'Ahmed');
  assert.equal(extractGivenDetails('naam Ali nahi, Ahmed hai').name, 'Ahmed');
  assert.equal(extractGivenDetails('my name is not Ali, it is Ahmed').name, 'Ahmed');
  assert.equal(extractGivenDetails('mera naam Ali hai').name, 'Ali');
  assert.equal(
    extractGivenDetails('my number is not 03211234567, it is 03001234567').phone,
    '03001234567',
  );
  assert.equal(extractGivenDetails('tomorrow nahi, Friday 4 pm').appointment, 'Friday 4 pm');
  assert.equal(extractGivenDetails('not tomorrow, Friday at 4 pm').appointment, 'Friday at 4 pm');
  assert.equal(extractGivenDetails('kal nahi, parson shaam 4 baje').appointment, 'parson shaam 4 baje');
  assert.equal(extractGivenDetails('table for 4 nahi, 6 guests honge').partySize, '6');
  assert.equal(extractGivenDetails('table for 4 tomorrow at 8 pm').partySize, '4');
  assert.equal(
    extractGivenDetails('email ali@example.com nahi, ahmed@example.com hai').email,
    'ahmed@example.com',
  );
});

test('cancel/change phrasings route to change, never start a booking', () => {
  for (const s of [
    'I want to cancel', 'cancel', 'cancel please', 'I need to change it',
    'change it', 'postpone please', 'move it',
    'meri booking khatam kar do', 'appointment khatam karo', 'booking band kar do',
  ]) {
    assert.equal(classifyIntent(s), 'change', s);
    assert.equal(isBookingIntent(s), false, s);
  }
  // Policy questions are information questions, not change demands.
  assert.notEqual(classifyIntent('What is your cancellation policy?'), 'change');
  assert.notEqual(classifyIntent('Can I cancel free of charge?'), 'change');
  assert.match(answerQuestion('I want to cancel', K, 'Glow Salon'), /note that change/);
});

test('price guard: bare amounts, % cheaper, complimentary; grounded bare passes', () => {
  for (const s of [
    'Haircut is 999.', 'Haircut: 999 only.', 'Only 999 for a haircut today!',
    'Facial 800 hai.', 'Haircut is 20% cheaper today.',
    'Facial is complimentary today.', 'No charge for facial today.',
    'Facial price is 800.',
  ]) {
    assert.ok(ungroundedPriceTokens(s, K).length >= 1, s);
    assert.equal(guardUngroundedPriceReply(s, K, { businessName: 'Glow' }).guarded, true, s);
  }
  for (const s of [
    'Haircut price is 800.', 'Haircut is just 800.', 'Haircut 800 hai.',
    'Total is 800.', 'Parking is complimentary.',
    // Non-price numbers stay non-claims.
    'Address is 120 Main Road.', 'Party size is 4 guests.',
    'We are open till 9 pm.', 'Call us on 0300 1234567.',
    'We are 100 metres away.',
  ]) {
    assert.equal(ungroundedPriceTokens(s, K).length, 0, s);
  }
});

test('false completed-action variants are guarded, honest wording passes', () => {
  for (const s of [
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
  ]) {
    assert.equal(claimsCompletedAction(s), true, s);
  }
  for (const s of [
    'The team will confirm shortly.',
    'Your booking is not confirmed yet.',
    'Haircut is Rs 800, would you like to book?',
  ]) {
    assert.equal(claimsCompletedAction(s), false, s);
  }
});

test('emergency wordings route to urgent help, service questions do not', () => {
  for (const s of [
    'my child swallowed a coin', 'my face is swelling', 'my throat is swelling',
    'I am struggling to breathe', 'difficulty in breathing',
    'vomiting with high fever', 'khoon nikal raha hai', 'wo behosh hai',
    'saans ruk gaya hai',
  ]) {
    assert.equal(isEmergencyPhrase(s), true, s);
    assert.match(answerQuestion(s, K, 'Glow Salon'), /emergency number/, s);
  }
  assert.equal(isEmergencyPhrase('Do you treat face swelling?'), false);
  assert.equal(isEmergencyPhrase('Do you offer emergency appointments?'), false);
});

test('small talk gets a receptionist reply, never a lead ask', () => {
  for (const s of ['bye', 'goodbye', 'good night', 'how are you', 'ok thanks', 'great thanks', 'hi there', 'hello there', 'thank you very much']) {
    const a = answerQuestion(s, K, 'Glow Salon');
    assert.ok(!a.includes("don't have that information"), `${s}: ${a}`);
    assert.ok(!a.includes('Leave your name'), `${s}: ${a}`);
  }
  assert.match(answerQuestion('Allah hafiz', K, 'Glow Salon'), /Allah hafiz/);
  assert.match(answerQuestion('theek hai shukriya', K, 'Glow Salon'), /Khush amdeed/);
  assert.match(answerQuestion('salam bhai', K, 'Glow Salon'), /Walaikum assalam/);
});

test('multi-question: every part answered from its own fact line', () => {
  const a = answerQuestion('haircut price and opening hours?', K, 'Glow Salon');
  assert.match(a, /Haircut Rs 800/);
  assert.match(a, /Open Mon-Sat/);
  const b = answerQuestion('where are you located and haircut price?', K, 'Glow Salon');
  assert.match(b, /Haircut Rs 800/);
  assert.match(b, /Main Road/);
  const c = answerQuestion('haircut price, facial price and hours?', K, 'Glow Salon');
  assert.match(c, /Haircut Rs 800/);
  assert.match(c, /Facial Rs 1500/);
  assert.match(c, /Open Mon-Sat/);
  const d = answerQuestion('Do you offer haircut and facial?', K, 'Glow Salon');
  assert.match(d, /Haircut Rs 800/);
  assert.match(d, /Facial Rs 1500/);
  // Unknown service in the mix still never gets a borrowed price.
  const e = answerQuestion('manicure price and opening hours?', K, 'Glow Salon');
  assert.ok(!e.includes('Rs 800'), e);
});

test('language mirror: karni/leni/dena hai is Roman Urdu', () => {
  assert.equal(detectLanguageStyle('booking karni hai'), 'roman-urdu');
  assert.equal(detectLanguageStyle('appointment leni hai'), 'roman-urdu');
  assert.equal(detectLanguageStyle('order dena hai'), 'roman-urdu');
  assert.equal(detectLanguageStyle('Allah hafiz'), 'roman-urdu');
  assert.equal(detectLanguageStyle('I want to book an appointment'), 'english');
});

test('urdu-script appointment parses and validates', () => {
  const now = new Date('2026-12-23T05:00:00Z'); // Wed 10:00 PKT
  const parsed = parseAppointmentDateTime('کل شام 4 بجے', { timezone: 'Asia/Karachi', now });
  assert.equal(parsed?.appointmentAt, '2026-12-24T11:00:00.000Z');
  assert.equal(parsed?.timezone, 'Asia/Karachi');
  // Urdu digits + weekday name.
  assert.ok(parseAppointmentDateTime('جمعہ شام ۴ بجے', { timezone: 'Asia/Karachi', now }));
  // The appointment field accepts what its own example shows.
  assert.equal(
    validateField({ key: 'appointment', label: 'Appointment', enabled: true },
      'کل شام 4 بجے', { timezone: 'Asia/Karachi', now }),
    null,
  );
  // Prefill extraction sees the Urdu-script day/time too.
  assert.equal(extractGivenDetails('کل شام 4 بجے').appointment, 'کل شام 4 بجے');
  // Ambiguous Urdu-script time (no day part) still rejects, never guesses.
  assert.equal(parseAppointmentDateTime('کل 4 بجے', { timezone: 'Asia/Karachi', now }), null);
});
