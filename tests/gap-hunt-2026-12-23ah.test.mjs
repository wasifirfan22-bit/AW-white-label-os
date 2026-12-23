// Gap-hunt 2026-12-23ah (batch A, client-facing: ClientPortal /
// ClientSignup / TestLinkPage + clientShare/demoLinks/publicFlowGuard).
// Probe-confirmed before the fix:
// - Signup phone "+92 0300 1234567" stored the undialable
//   +9203001234567 (same +44 07123…, +971 050…); waDigits only knew
//   6 trunk-0 countries, so +966 055…/+91 098…/+49 0151… WhatsApp
//   links were dead. NANP junk (+1 0555…, 9-digit subscriber) also
//   registered as a contact number.
// - ClientSignup progress/success text rendered in the red
//   role="alert" error style, and "sign in instead" copy had no
//   sign-in route anywhere on the page (done state: only Back home).
// - Demo snapshot whitespace-only business/agent names rendered
//   "Meet   " / "Welcome to    ."; duplicate booking-field keys made
//   the brain ask twice; invite text greeted "Hello   ,".
// - Portal booking tag showed the raw lowercase stored status, and
//   switching preview clients carried the previous client's unsent
//   support draft (saved under the new client's id).
// - Test-call appointment with no name/phone claimed "the business
//   will confirm shortly" though it had no way to contact anyone.
// Run: node --test tests/gap-hunt-2026-12-23ah.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import {
  isValidSignupPhone, normalizeSignupPhone,
} from '../src/lib/publicFlowGuard.ts';
import { demoInviteText, portalInviteText, waDigits } from '../src/lib/clientShare.ts';
import { decodeDemoPaySnapshot, decodeDemoTestSnapshot } from '../src/lib/demoLinks.ts';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

test('signup phone: trunk 0 after country code drops, stored number dialable', () => {
  assert.equal(normalizeSignupPhone('+92 0300 1234567', '+92'), '+923001234567');
  assert.equal(normalizeSignupPhone('0092 0300 1234567', '+92'), '+923001234567');
  assert.equal(normalizeSignupPhone('+44 07123 456789', '+44'), '+447123456789');
  assert.equal(normalizeSignupPhone('0044 07123 456789', '+44'), '+447123456789');
  assert.equal(normalizeSignupPhone('+971 050 123 4567', '+971'), '+971501234567');
  assert.equal(normalizeSignupPhone('+966 055 123 4567', '+966'), '+966551234567');
  assert.equal(normalizeSignupPhone('+91 098765 43210', '+91'), '+919876543210');
  assert.equal(normalizeSignupPhone('0300 1234567', '+92'), '+923001234567');
  assert.equal(isValidSignupPhone('+92 0300 1234567', '+92'), true);
  // Italy keeps its 0; no-trunk countries untouched.
  assert.equal(normalizeSignupPhone('+39 06 12345678', '+39'), '+390612345678');
  assert.equal(normalizeSignupPhone('+974 5512 3456', '+974'), '+97455123456');
  assert.equal(normalizeSignupPhone('+65 8123 4567', '+65'), '+6581234567');
});

test('signup phone: NANP junk rejected, real +1 numbers still pass', () => {
  assert.equal(isValidSignupPhone('+1 0555 123 4567', '+1'), false);
  assert.equal(isValidSignupPhone('+1 1555 123 4567', '+1'), false);
  assert.equal(isValidSignupPhone('+1 555 123 456', '+1'), false);
  assert.equal(isValidSignupPhone('+1 416 555 1234', '+1'), true);
  assert.equal(isValidSignupPhone('416 555 1234', '+1'), true);
  assert.equal(isValidSignupPhone('1 416 555 1234', '+1'), true);
});

test('waDigits: trunk-0 slip fixed for every sold-into country', () => {
  assert.equal(waDigits('+966 055 123 4567'), '966551234567');
  assert.equal(waDigits('+91 098765 43210'), '919876543210');
  assert.equal(waDigits('+49 0151 12345678'), '4915112345678');
  assert.equal(waDigits('+33 06 12 34 56 78'), '33612345678');
  assert.equal(waDigits('+880 01712 345678'), '8801712345678');
  assert.equal(waDigits('+234 0803 123 4567'), '2348031234567');
  assert.equal(waDigits('+39 06 12345678'), '390612345678'); // Italy keeps 0
  assert.equal(waDigits('+44 07123 456789'), '447123456789'); // previous set intact
  assert.equal(waDigits('07123 456789'), ''); // bare local still not guessed
});

test('invite text: whitespace-only legacy fields never greet blanks', () => {
  const text = portalInviteText(
    { contactName: '  ', businessName: 'Glow Salon', contactEmail: '  ' }, 'https://x.test/#/portal',
  );
  assert.ok(text.startsWith('Hello Glow Salon,'), text);
  assert.ok(text.includes('Create your account with your email'), text);
  assert.ok(portalInviteText({ contactName: '', businessName: '', contactEmail: '' }, 'L')
    .startsWith('Hello there,'));
  assert.ok(demoInviteText('  ', 'L').includes('demo AI agent for your business'));
  assert.ok(demoInviteText(' Glow ', 'L').includes('demo AI agent for Glow.'));
});

test('demo snapshot: whitespace names rejected, duplicate fields deduped', () => {
  assert.equal(decodeDemoTestSnapshot(enc({
    v: 1, kind: 'demo-test', business: '   ', agent: { name: 'Ava' },
  })), null);
  assert.equal(decodeDemoTestSnapshot(enc({
    v: 1, kind: 'demo-test', business: 'Glow', agent: { name: '  ' },
  })), null);
  const snap = decodeDemoTestSnapshot(enc({
    v: 1, kind: 'demo-test', business: ' Glow ', agent: {
      name: ' Ava ',
      fields: [
        { key: 'phone', label: 'Phone', enabled: true },
        { key: 'phone', label: 'Phone again', enabled: true },
        { key: ' name ', label: ' Name ', enabled: true },
      ],
    },
  }));
  assert.equal(snap.client.businessName, 'Glow');
  assert.equal(snap.agent.name, 'Ava');
  assert.deepEqual(snap.agent.dataFields.map((f) => f.key), ['phone', 'name']);
  assert.equal(decodeDemoPaySnapshot(enc({
    v: 1, kind: 'demo-pay', business: '  ', label: 'Fee', amount: 10, status: 'active',
  })), null);
  assert.equal(decodeDemoPaySnapshot(enc({
    v: 1, kind: 'demo-pay', business: 'Glow', label: ' ', amount: 10, status: 'active',
  })).label, 'Sample payment');
});

test('ClientSignup: progress text is a notice, sign-in route exists', () => {
  const src = read('../src/views/ClientSignup.tsx');
  assert.match(src, /setNotice\('Your login was created\./);
  assert.match(src, /setNotice\('A new confirmation link has been sent\./);
  assert.ok(!src.includes("setError('Your login was created."));
  assert.ok(!src.includes("setError('A new confirmation link"));
  assert.match(src, /\{notice && <p className="ok" role="status">\{notice\}<\/p>\}/);
  assert.match(src, /Already have an account\? Sign in/);
  assert.match(src, /window\.location\.hash = '#\/login'/);
});

test('ClientPortal: booking status words + draft reset on client switch', () => {
  const src = read('../src/views/ClientPortal.tsx');
  assert.match(src, /function bookingStatusLabel/);
  assert.match(src, /bookingStatusLabel\(b\.status\)/);
  assert.ok(!src.includes('<span className="tag">{b.status}</span>'));
  // Save effect guarded so the old draft never lands under the new id.
  assert.match(src, /supportClientRef\.current === client\.id/);
  assert.match(src, /setSupportDraft\(loadTabDraft<\{ text: string \}>\('portal-support', client\.id\)/);
});

test('TestLinkPage: appointment without contact details is honest', () => {
  const src = read('../src/views/TestLinkPage.tsx');
  assert.match(src, /appointment && !hasLeadDetails/);
  assert.match(src, /no contact details were collected, so the business cannot confirm it/);
});
