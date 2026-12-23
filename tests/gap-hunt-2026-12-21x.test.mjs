// Gap-hunt 2026-12-21x batch A (seller flow): Settings junk payment
// details validation + WhatsApp status downgrade, prospect demo
// template invented facts, Calendar file-as-booking false success
// + cancelled-booking reopen.
// Run: node tests/gap-hunt-2026-12-21x.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  nextWhatsappStatus, settingsDetailsIssue, whatsappDowngradedByEdit,
} from '../src/lib/settingsGuard.ts';
import { INDUSTRIES, prospectDemoKnowledge } from '../src/lib/industries.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const dash = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');

// ---------- 1. Settings junk payment details ----------

check('empty details save fine (hidden on pay page)', () => {
  assert.equal(settingsDetailsIssue({}), null);
  assert.equal(settingsDetailsIssue({ payJazzcash: ' ', payBankName: '' }), null);
});

check('real details save fine', () => {
  assert.equal(settingsDetailsIssue({
    payJazzcash: '+92 321 9876543',
    payEasypaisa: '0345-9876543',
    payBankName: 'Meezan Bank',
    payAccountTitle: 'Abdul Wasif',
    payAccountNumber: 'PK10 MEZN 0001 0101 2345 6789', // checksum-valid IBAN (22ah)
    whatsappNumber: '+44 20 7123 4567',
    googleCalendarEmail: 'seller@gmail.com',
  }), null);
  // UK sort-code-only and plain account numbers stay allowed:
  assert.equal(settingsDetailsIssue({ payBankName: 'Barclays', payAccountNumber: '20-00-00' }), null);
  assert.equal(settingsDetailsIssue({ payAccountNumber: '40293847' }), null);
});

check('junk JazzCash/Easypaisa rejected', () => {
  for (const bad of ['test', '123', '0300', '+92 300 0000000', '03333333333', '0300-abcdefg', '12345678901']) {
    assert.match(settingsDetailsIssue({ payJazzcash: bad }) ?? '', /JazzCash/, bad);
    assert.match(settingsDetailsIssue({ payEasypaisa: bad }) ?? '', /Easypaisa/, bad);
  }
});

check('junk bank details rejected', () => {
  assert.match(settingsDetailsIssue({ payAccountNumber: 'test' }) ?? '', /account number/i);
  assert.match(settingsDetailsIssue({ payAccountNumber: '123' }) ?? '', /account number/i);
  assert.match(settingsDetailsIssue({ payAccountNumber: '00000000' }) ?? '', /placeholder/);
  assert.match(settingsDetailsIssue({ payAccountNumber: 'PK36!!@@1234' }) ?? '', /characters/);
  assert.match(settingsDetailsIssue({ payBankName: '123', payAccountNumber: '40293847' }) ?? '', /Bank name/);
  assert.match(settingsDetailsIssue({ payAccountTitle: '---', payAccountNumber: '40293847' }) ?? '', /Account title/);
});

check('bank name/title without account number rejected (looks ready, unpayable)', () => {
  assert.match(settingsDetailsIssue({ payBankName: 'Meezan Bank' }) ?? '', /account number/);
  assert.match(settingsDetailsIssue({ payAccountTitle: 'Abdul Wasif' }) ?? '', /account number/);
});

check('junk WhatsApp number / calendar email rejected', () => {
  assert.match(settingsDetailsIssue({ whatsappNumber: 'call me' }) ?? '', /WhatsApp/);
  assert.match(settingsDetailsIssue({ whatsappNumber: '12345' }) ?? '', /WhatsApp/);
  assert.match(settingsDetailsIssue({ googleCalendarEmail: 'not-an-email' }) ?? '', /Calendar email/);
});

// ---------- 1b. WhatsApp status never silently downgrades/promotes ----------

check('connected + same number stays connected on unrelated save', () => {
  assert.equal(nextWhatsappStatus('connected', '+92 300 1234567', '0300 1234567'), 'connected');
  assert.equal(nextWhatsappStatus('connected', '923001234567', '+92 300 1234567'), 'connected');
  assert.equal(whatsappDowngradedByEdit('connected', '+92 300 1234567', '+92 300 1234567'), false);
});

check('connected + changed/cleared number is honest, never silent', () => {
  assert.equal(nextWhatsappStatus('connected', '+92 300 1234567', '+92 345 7654321'), 'pending');
  assert.equal(nextWhatsappStatus('connected', '+92 300 1234567', ''), 'not_connected');
  assert.equal(whatsappDowngradedByEdit('connected', '+92 300 1234567', '+92 345 7654321'), true);
});

check('no self-promotion: new number is pending, empty is not_connected', () => {
  assert.equal(nextWhatsappStatus('not_connected', '', '+92 300 1234567'), 'pending');
  assert.equal(nextWhatsappStatus('pending', '+92 300 1234567', '+92 300 1234567'), 'pending');
  assert.equal(nextWhatsappStatus(undefined, undefined, ''), 'not_connected');
});

check('Dashboard Settings save validates + uses status guard', () => {
  assert.ok(dash.includes('settingsDetailsIssue({ payJazzcash'));
  assert.ok(dash.includes('nextWhatsappStatus(p.state.brand.whatsappStatus'));
  assert.ok(!dash.includes("whatsappStatus: waNumber.trim() ? 'pending' : 'not_connected'"));
  assert.ok(dash.includes('back to Pending — not connected yet'));
});

// ---------- 2. Prospect demo template invented facts ----------

check('every industry prospect demo is sample-labelled, no invented specifics', () => {
  for (const ind of INDUSTRIES) {
    const k = prospectDemoKnowledge(ind.name, 'Glow Studio');
    assert.match(k, /sample demo for Glow Studio/i, ind.name);
    assert.match(k, /never invented/, ind.name);
    // No template answer with a concrete number survives as a fact:
    for (const line of k.split('\n').slice(1)) {
      const answer = line.split(' A: ')[1] ?? '';
      assert.ok(!/\d/.test(answer), `${ind.name}: ${line}`);
    }
  }
});

check('known invented facts are gone, process answers stay', () => {
  const salon = prospectDemoKnowledge('Salon & Beauty', 'Glow Studio');
  assert.ok(!salon.includes('11 am to 9 pm'));
  assert.match(salon, /sample demo answer/);
  assert.match(salon, /share your name, phone number, service/);
  const retail = prospectDemoKnowledge('Retail & E-commerce', 'Shop');
  assert.ok(!retail.includes('Cash on delivery'));
  assert.ok(!retail.includes('returned within 7 days'));
  const gym = prospectDemoKnowledge('Fitness & Wellness', 'FitHub');
  assert.ok(!gym.includes('first tour is free'));
  assert.ok(!gym.includes('6 am to 11 pm'));
  const finance = prospectDemoKnowledge('Finance & Banking', 'FinCo');
  assert.ok(!finance.includes('CNIC'));
});

check('Dashboard prospect demo uses sample knowledge, not raw template', () => {
  assert.ok(dash.includes('knowledge: prospectDemoKnowledge(prospect.industry, prospect.businessName)'));
});

// ---------- 3. Calendar file-as-booking + cancel reopen ----------

check('file-as-booking awaits save, honest error, double-click guarded', () => {
  assert.ok(dash.includes('const ok = await p.onAddBooking?.({'));
  assert.ok(dash.includes('Request could NOT be filed as a booking'));
  assert.ok(dash.includes('disabled={!!filingId || !!bookingBusyId}'));
  // The old unconditional success right after a fire-and-forget call is gone:
  assert.ok(!/p\.onAddBooking\?\.\(\{[\s\S]{0,600}?\}\);\s*setMsg\('Request filed/.test(dash));
});

check('cancelled booking has Reopen undo via existing status model', () => {
  assert.ok(dash.includes("p.onUpdateBookingStatus?.(b.id, 'booked')"));
  assert.ok(dash.includes('>Reopen</button>'));
  assert.ok(dash.includes('Booking could not be reopened'));
  assert.ok(dash.includes('Use Reopen on it to undo'));
});

console.log(`\n${passed} checks passed`);
