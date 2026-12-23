// Gap-hunt 2026-12-24bd (batch A, telephony + WhatsApp price guard).
// Probe-confirmed before the fix: gemini-proxy guarded invented
// prices, but telephony-webhook and whatsapp-webhook returned the
// model text raw (`return text ? text.slice(...) : null`) with no
// guardUngroundedPriceReply / ungroundedPriceTokens /
// PRICE_MODIFIER_GROUPS anywhere in either file — the prompt said
// "never invent prices" and nothing checked, so an invented price,
// a kids/bridal/student variant at the base rate, or a ₹/₨/$
// conversion reached the caller/customer as-is.
// Fix: the gemini-proxy brain-guard section ported verbatim into
// both functions (self-contained Edge deploys), applied to the AI
// reply against the same knowledge string the model was given, and
// stored agent history turns redacted before the model sees them.
// Also: SMS retry idempotency — every ?action=sms request minted a
// fresh random debit key, so a client retry after a timeout debited
// again AND sent a second SMS. An optional client idempotency key
// (header or body) now makes the debit key deterministic
// (seller-scoped); wallet_debit's already_applied answer stops the
// retry with 409 before any second send.
// Run: node --test tests/gap-hunt-2026-12-24bd.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const telephony = read('../supabase/functions/telephony-webhook/index.ts');
const whatsapp = read('../supabase/functions/whatsapp-webhook/index.ts');
const proxy = read('../supabase/functions/gemini-proxy/index.ts');

function loadGuard(src, label) {
  const start = src.indexOf('// --- brain guard (pure helpers');
  const end = src.indexOf('// --- end brain guard ---');
  assert.ok(start !== -1 && end > start, `${label}: brain guard markers present`);
  return new Function(
    `${src.slice(start, end)}\nreturn { extractPriceTokens, ungroundedPriceTokens, redactUngroundedPrices, guardUngroundedPriceReply };`,
  )();
}
const channels = [
  ['telephony', telephony, loadGuard(telephony, 'telephony')],
  ['whatsapp', whatsapp, loadGuard(whatsapp, 'whatsapp')],
];

const K = [
  'Haircut Rs 800',
  'Kids haircut Rs 500',
  'Facial Rs 1500',
  'Open Mon-Sat 9am-9pm',
  'Parking is free',
].join('\n');

test('guard body is byte-identical to gemini-proxy (no drift)', () => {
  const body = (src, endMarker) => {
    const start = src.indexOf('const PRICE_TOKEN_RE');
    const end = src.indexOf(endMarker, start);
    assert.ok(start !== -1 && end > start, 'guard body bounds');
    return src.slice(start, end).trim();
  };
  const proxyBody = body(proxy, '// Facts budget');
  assert.equal(body(telephony, '// --- end brain guard ---'), proxyBody);
  assert.equal(body(whatsapp, '// --- end brain guard ---'), proxyBody);
});

for (const [label, src, g] of channels) {
  const guard = (reply, q = 'What is the price?', facts = K) =>
    g.guardUngroundedPriceReply(reply, facts, 'Glow Salon', q, true, '');

  test(`${label}: grounded prices pass untouched`, () => {
    for (const reply of [
      'Haircut is Rs 800.',
      'Kids haircut is Rs 500.',
      'Facial is Rs 1,500.',
      'Haircut is eight hundred rupees.',
      'Haircut Rs 800 hai.',
      'Parking is free.',
      'We are open Mon-Sat 9am-9pm.',
    ]) {
      const r = guard(reply);
      assert.equal(r.guarded, false, reply);
      assert.equal(r.text, reply);
    }
  });

  test(`${label}: invented prices are replaced, every currency shape`, () => {
    for (const reply of [
      'Haircut is Rs 999.',
      'Haircut is ₹999.',
      'Haircut is ₨999.',
      'Haircut is $800.', // grounded amount, wrong currency
      'Haircut is 999 rupees.',
      'Haircut 999 hai.',
      'Haircut is only 999.',
      'The price is nine hundred rupees.',
      'Haircut is free.',
      'Haircut is 20% off today.',
      'Facial is Rs 800.', // another service's price
    ]) {
      const r = guard(reply);
      assert.equal(r.guarded, true, reply);
      assert.ok(!/999|800|free|20%/.test(r.text), `${reply} -> ${r.text}`);
      assert.match(r.text, /confirmed price/);
    }
  });

  test(`${label}: variant claims need a variant fact line`, () => {
    for (const reply of [
      'Kids haircut is Rs 800.', // base rate presented as kids rate
      'Bridal facial is Rs 1500.',
      'Student haircut is Rs 800.',
      'Haircut is Rs 800 for students.',
    ]) {
      assert.equal(guard(reply).guarded, true, reply);
    }
    // The variant fact that exists does ground its own price.
    assert.equal(guard('Kids haircut is Rs 500.').guarded, false);
  });

  test(`${label}: booking/lead flow replies are not broken`, () => {
    for (const reply of [
      'What name should I book under?',
      'What day and time suits you?',
      'Please share your phone number so the team can call you back.',
      'The team will confirm whether 4pm is free.',
    ]) {
      const r = guard(reply);
      assert.equal(r.guarded, false, reply);
      assert.equal(r.text, reply);
    }
    // False completed-action / invented availability (same guard).
    assert.equal(guard('Your booking is confirmed.').guarded, true);
    assert.equal(guard('Yes, tomorrow 4pm is available.').guarded, true);
  });

  test(`${label}: fallback mirrors the customer language`, () => {
    const ru = guard('Haircut Rs 999 hai.', 'haircut kitna hai?');
    assert.equal(ru.guarded, true);
    assert.match(ru.text, /confirm price mere paas abhi nahi hai/);
    assert.ok(!ru.text.includes('999'));
  });

  test(`${label}: stored agent history is redacted before the model`, () => {
    assert.equal(
      g.redactUngroundedPrices('Haircut is Rs 999 and facial Rs 1500.', K),
      'Haircut is [unconfirmed price removed] and facial Rs 1500.',
    );
    assert.ok(
      src.includes("t.role === 'model' ? redactUngroundedPrices(t.text, knowledge) : t.text"),
      'history wiring',
    );
  });

  test(`${label}: askGemini guards the reply, no raw return left`, () => {
    assert.ok(
      src.includes('guardUngroundedPriceReply(text, knowledge, businessName, question, true, \'\')'),
      'reply guard wiring',
    );
    assert.ok(!/return text \? text\.slice/.test(src), 'raw model text return removed');
  });
}

test('telephony: spoken cap applies after the guard', () => {
  assert.ok(telephony.includes('return guarded.text.slice(0, MAX_SPOKEN_CHARS);'));
  assert.ok(whatsapp.includes('return guarded.text.slice(0, 1500);'));
});

test('SMS: client idempotency key stops double debit + double send', () => {
  assert.ok(telephony.includes("req.headers.get('Idempotency-Key')"));
  assert.ok(telephony.includes('body.idempotency_key'));
  assert.ok(telephony.includes('sms_charge:${sellerId}:${rawIdempotencyKey}'),
    'deterministic, seller-scoped debit key');
  assert.ok(telephony.includes("debitStatus === 'already_applied'"));
  assert.ok(telephony.includes("code: 'duplicate_request'"));
  // The duplicate stop must come before the Twilio send.
  const dupAt = telephony.indexOf("code: 'duplicate_request'");
  const sendAt = telephony.indexOf('api.twilio.com');
  assert.ok(dupAt !== -1 && sendAt !== -1 && dupAt < sendAt, '409 before provider send');
  // Refund stays keyed off the same debit key (idempotent refund).
  assert.ok(telephony.includes('p_idempotency_key: `refund:${debitKey}`'));
  // No key supplied = previous behaviour (fresh random key).
  assert.ok(telephony.includes('sms_charge:${crypto.randomUUID()}'));
});

test('Setup-pending honesty unchanged on both channels', () => {
  assert.ok(telephony.includes("notConfigured('Telephony (TWILIO_AUTH_TOKEN)')"));
  assert.ok(telephony.includes('SMS pricing is not configured yet (Setup pending)'));
  assert.ok(whatsapp.includes("notConfigured('WhatsApp signature verification (WHATSAPP_APP_SECRET)')"));
  assert.ok(whatsapp.includes('reply_configured: replyConfigured'));
});
