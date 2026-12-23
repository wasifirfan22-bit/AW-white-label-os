// Gap-hunt 2026-12-23an (batch A): settingsGuard / phoneSetup /
// phoneBilling / embedSnippet. Probe-confirmed before the fix:
// - Settings accepted the example JazzCash/Easypaisa number
//   (0300 1234567, +92 form, straight runs) that the withdrawal
//   form already rejects (sellerWallet, 2026-12-23am), plus symbol
//   junk like "0300#9876543" that reached the pay page as shown.
// - WhatsApp example +92 300 1234567 and fictional +1 xxx 555 01xx
//   saved as a real channel; Urdu bank name/title was rejected.
// - Bank placeholder numbers (123456 / 1111111111 / 1234567890)
//   and a short checksum-valid PK IBAN saved happily.
// - Brand "!!!"/zero-width saved and reached clients blank-looking.
// - Phone setup accepted the fictional example +44 20 7946 0958,
//   +1 555 01xx, +11111111111, +1234567890, +92 300 1234567; a
//   runtime-junk kind skipped every check and saved; SIP usernames
//   carried control characters.
// - Call charge priced fractional cents, negative rate credited
//   the wallet, NaN rate produced a NaN charge; lookupRate matched
//   a corrupt active:"false" row and missed a ' +44 ' row;
//   ownedNumberStatusLabel('', 'active') claimed "Active".
// - Embed snippet carried a multi-kilobyte business name and a
//   non-http(s) base straight into the script src.
// Run: node --test tests/gap-hunt-2026-12-23an.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const sg = await import('../src/lib/settingsGuard.ts');
const ps = await import('../src/lib/phoneSetup.ts');
const pb = await import('../src/lib/phoneBilling.ts');
const es = await import('../src/lib/embedSnippet.ts');

// ---- settingsGuard: wallet example placeholder (known queue item) ----

test('example JazzCash/Easypaisa numbers are rejected in every format', () => {
  for (const n of ['0300 1234567', '03001234567', '+92 300 1234567', '0092 300 1234567',
    '03123456789', '0321 7654321', '03987654321']) {
    assert.match(sg.settingsDetailsIssue({ payJazzcash: n }) ?? '', /example placeholder/, n);
    assert.match(sg.settingsDetailsIssue({ payEasypaisa: n }) ?? '', /example placeholder/, n);
  }
});

test('real wallet numbers still save; symbol junk does not', () => {
  assert.equal(sg.settingsDetailsIssue({ payJazzcash: '0321 9876543' }), null);
  assert.equal(sg.settingsDetailsIssue({ payJazzcash: '+92 321 9876543' }), null);
  assert.match(sg.settingsDetailsIssue({ payJazzcash: '0300#9876543' }) ?? '', /digits only/);
  assert.match(sg.settingsDetailsIssue({ payJazzcash: '0300/9876543' }) ?? '', /digits only/);
});

test('WhatsApp example/fictional numbers rejected, real ones save', () => {
  assert.match(sg.settingsDetailsIssue({ whatsappNumber: '+92 300 1234567' }) ?? '', /example placeholder/);
  assert.match(sg.settingsDetailsIssue({ whatsappNumber: '+1 415 555 0123' }) ?? '', /example placeholder/);
  assert.equal(sg.settingsDetailsIssue({ whatsappNumber: '+92 321 9876543' }), null);
  assert.equal(sg.settingsDetailsIssue({ whatsappNumber: '+44 7911 123456' }), null);
});

test('Urdu bank name/title save; placeholder account numbers do not', () => {
  assert.equal(sg.settingsDetailsIssue({
    payBankName: 'میزان بینک', payAccountTitle: 'احمد خان', payAccountNumber: '02140123456789',
  }), null);
  for (const n of ['123456', '1111111111', '1234567890', '9876543210']) {
    assert.match(sg.settingsDetailsIssue({ payAccountNumber: n }) ?? '', /placeholder/, n);
  }
  assert.equal(sg.settingsDetailsIssue({ payAccountNumber: 'PK56MEZN0001234567890123' }), null);
});

test('short PK IBAN rejected even with a passing checksum', () => {
  // PK87MEZN12345678 passes mod-97 but is 16 chars, not 24.
  assert.match(sg.settingsDetailsIssue({ payAccountNumber: 'PK87MEZN12345678' }) ?? '', /24 characters/);
});

test('symbol-only brand rejected, real brands save', () => {
  assert.match(sg.brandNameIssue('!!!') ?? '', /looks wrong/);
  assert.match(sg.brandNameIssue('​​​') ?? '', /looks wrong/);
  assert.equal(sg.brandNameIssue('AW Tech Solutions'), null);
  assert.equal(sg.brandNameIssue('احمد سیلون'), null);
});

// ---- phoneSetup ----

test('placeholder international numbers cannot save as a setup request', () => {
  for (const [n, dial] of [['+44 20 7946 0958', '+44'], ['+1 415 555 0123', '+1'],
    ['+11111111111', undefined], ['+1234567890', undefined], ['+92 300 1234567', '+92']]) {
    const r = ps.validateInternationalNumber(n, dial);
    assert.equal(r.ok, false, n);
    assert.match(r.error, /example placeholder/, n);
  }
  assert.equal(ps.validateInternationalNumber('+44 20 7123 4567', '+44').ok, true);
  assert.equal(ps.validateInternationalNumber('+92 321 9876543', '+92').ok, true);
});

test('runtime-junk setup kind is rejected, not saved unchecked', () => {
  const r = ps.validatePhoneSetup({ kind: 'bogus', agentId: 'a1', country: 'Pakistan' });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /Choose how this number/);
});

test('SIP username rejects control characters and markup brackets', () => {
  const base = {
    kind: 'sip', agentId: 'a1', country: 'Pakistan', dialCode: '+92',
    existingNumber: '+92 321 9876543', sipHost: 'sip.example.com',
  };
  assert.equal(ps.validatePhoneSetup({ ...base, sipUsername: 'user\u0001name' }).ok, false);
  assert.equal(ps.validatePhoneSetup({ ...base, sipUsername: '<script>' }).ok, false);
  assert.equal(ps.validatePhoneSetup({ ...base, sipUsername: 'trunk.user-1@example' }).ok, true);
});

// ---- phoneBilling ----

const rate = (perMinuteCents) => ({
  countryCode: '*', direction: 'inbound', perMinuteCents, numberRentCents: 500, active: true,
});

test('call charge is integer cents and never negative or NaN', () => {
  const frac = pb.computeCallCharge(61, rate(2.5), null);
  assert.equal(frac.rateCents, 3);
  assert.equal(frac.costCents, 6);
  assert.equal(pb.computeCallCharge(61, rate(-5), null).costCents, 0);
  assert.equal(pb.computeCallCharge(61, rate(NaN), null).costCents, 0);
  assert.equal(pb.clientRateCents(2.5, null), 3);
  assert.equal(pb.clientRateCents(-5, null), 0);
  assert.equal(pb.clientRentCents(499.5, null), 500);
  assert.equal(pb.computeCallCharge(61, rate(3), null).costCents, 6);
});

test('lookupRate ignores corrupt active flag and trims country code', () => {
  const disabled = [{ countryCode: '+44', direction: 'inbound', perMinuteCents: 9, numberRentCents: 500, active: 'false' }];
  assert.equal(pb.lookupRate(disabled, '+44', 'inbound'), null);
  const spaced = [
    { countryCode: ' +44 ', direction: 'inbound', perMinuteCents: 9, numberRentCents: 500, active: true },
    { countryCode: '*', direction: 'inbound', perMinuteCents: 3, numberRentCents: 500, active: true },
  ];
  assert.equal(pb.lookupRate(spaced, '+442071234567', 'inbound')?.perMinuteCents, 9);
});

test('owned number label never claims Active on half a record', () => {
  assert.equal(pb.ownedNumberStatusLabel('', 'active'), 'Setup pending');
  assert.equal(pb.ownedNumberStatusLabel('active', ''), 'Setup pending');
  assert.equal(pb.ownedNumberStatusLabel('active', 'active'), 'Active');
  assert.equal(pb.ownedNumberStatusLabel('released', ''), 'Released');
});

// ---- embedSnippet ----

const widget = { size: 'normal', icon: 'bubbles', position: 'right', theme: 'Ocean' };

test('embed snippet caps business name and refuses non-http base', () => {
  const long = es.buildEmbedSnippet({
    base: 'https://hub.example.com/', agentId: 'a1',
    businessName: 'X'.repeat(5000), widget, testLink: 'https://hub.example.com/#/test/a1',
  });
  assert.ok(long.length < 600, `snippet length ${long.length}`);
  const junk = es.buildEmbedSnippet({
    base: 'javascript:alert(1)//', agentId: 'a1', businessName: 'Salon',
    widget, testLink: 'https://hub.example.com/#/test/a1',
  });
  assert.ok(!junk.includes('javascript:'), junk);
  assert.ok(junk.includes('src="widget.js"'), junk);
  const good = es.buildEmbedSnippet({
    base: 'https://hub.example.com', agentId: 'a1', businessName: 'Bob "The" <Salon> & Sons',
    widget, testLink: 'https://hub.example.com/#/test/a1',
  });
  assert.ok(good.includes('src="https://hub.example.com/widget.js"'), good);
  assert.ok(good.includes('data-business="Bob &quot;The&quot; &lt;Salon&gt; &amp; Sons"'), good);
});
