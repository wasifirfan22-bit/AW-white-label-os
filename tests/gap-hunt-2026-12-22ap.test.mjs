// Gap-hunt 2026-12-22ap (batch B): #/demo sample honesty + ease-of-use.
// Confirmed gaps fixed:
//  1. Demo CTA presented the seed fallback fee (Rs 69,900/year) as a
//     firm price until/unless owner settings loaded — every public
//     page labels the fallback "(indicative)", the demo did not.
//  2. Demo test links could be dead on arrival: per-field caps alone
//     exceed the decoder's snapshot cap (6,000 chars of Urdu knowledge,
//     or every Bot Builder field maxed), so the shared link opened as
//     "not found". The encoder now trims free text until it fits.
//  3. Reset demo left the guided tour open over the restored sample.
//  4. A test-call sample summary said "public demo dashboard" — the
//     demo is unlisted/internal, sellers buy direct.
//  5. buildDemoDashboardState dressed the sample in the real platform
//     brand (only the view overrode it); sample prospect claimed
//     "Demo Sent" with no demo agent/link; a sample booking said
//     "Tomorrow" against a frozen Dec 5 date (stale whenever opened).
// Run: node --test tests/gap-hunt-2026-12-22ap.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { demoPayLinkFor, demoTestLinkFor, decodeDemoPaySnapshot, decodeDemoTestSnapshot } from '../src/lib/demoLinks.ts';
import { effectiveYearlyFee, yearlyFeeIsFallback } from '../src/lib/config.ts';

globalThis.window = { location: { origin: 'https://example.com', pathname: '/' } };

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const demoView = read('src/views/DemoDashboard.tsx');
const demoLib = read('src/lib/demoDashboard.ts');

const client = { businessName: 'Glow Studio Salon (Sample)', type: 'salon', city: 'London' };
const baseAgent = {
  name: 'Glow Assistant', firstMessage: 'Hello!', industry: 'Salon & Beauty',
  agentType: 'both', timezone: 'Europe/London', language: 'English',
  voiceGoal: 'Book appointments', chatbotGoal: 'Book appointments',
  dataFields: [{ key: 'name', label: 'Name', enabled: true }],
  widget: { size: 'normal', icon: 'bubbles', shade: '#111111', theme: 'Classic', customColor: '', customWidth: 360, position: 'right' },
};
const snapshotOf = (link, kind) => link.split(`#/${kind}/`)[1];

// ---- 1. fallback fee labelled indicative on the demo CTA ----

test('fee fallback detection: seed/USD-era values are indicative, owner fee is not', () => {
  assert.equal(yearlyFeeIsFallback({ yearlyFeePkr: 0, foundingFeePkr: null }), true);
  assert.equal(yearlyFeeIsFallback({ yearlyFeePkr: 249, foundingFeePkr: null }), true);
  assert.equal(yearlyFeeIsFallback({ yearlyFeePkr: 85000, foundingFeePkr: null }), false);
  assert.equal(effectiveYearlyFee({ yearlyFeePkr: 0, foundingFeePkr: null }), 69900);
});

test('both demo CTAs label the fallback fee indicative', () => {
  assert.ok(demoView.includes('yearlyFeeIsFallback'));
  // Indicative until owner-saved settings prove otherwise (incl. load failure).
  assert.ok(demoView.includes('useState<boolean>(settings ? yearlyFeeIsFallback(settings) : true)'));
  assert.ok(demoView.includes('setFeeIndicative(yearlyFeeIsFallback(loaded))'));
  const ctas = demoView.split("{feeIndicative ? ' (indicative)' : ''}").length - 1;
  assert.equal(ctas, 2); // banner CTA + guided-tour final CTA
  // Long CTA may wrap instead of clipping on narrow screens.
  assert.equal(demoView.split("style={{ whiteSpace: 'normal' }}").length - 1, 2);
});

// ---- 2. demo test link always opens (snapshot fits the decoder cap) ----

test('Urdu knowledge at the cap still produces a link that decodes', () => {
  const knowledge = 'قیمت کیا ہے؟ '.repeat(500); // ~6,500 chars, multi-byte
  const link = demoTestLinkFor({ ...baseAgent, knowledge }, client);
  const snap = snapshotOf(link, 'demo-test');
  assert.ok(snap.length <= 12000, `snapshot ${snap.length} within decoder cap`);
  const decoded = decodeDemoTestSnapshot(snap);
  assert.ok(decoded, 'link decodes instead of reading not found');
  assert.ok(decoded.agent.knowledge.length > 1000, 'most knowledge survives the trim');
  assert.ok(knowledge.startsWith(decoded.agent.knowledge.slice(0, 50)));
});

test('every Bot Builder field maxed still produces a link that decodes', () => {
  const maxed = {
    ...baseAgent,
    name: 'A'.repeat(80), firstMessage: 'g'.repeat(300),
    knowledge: 'x'.repeat(6000), industry: 'i'.repeat(60),
    timezone: 't'.repeat(60), language: 'l'.repeat(40),
    voiceGoal: 'v'.repeat(400), chatbotGoal: 'c'.repeat(400),
    dataFields: Array.from({ length: 12 }, () => ({ key: 'k'.repeat(40), label: 'L'.repeat(60), enabled: true })),
    botWaitTime: 'w'.repeat(20), botOfflineMessage: 'o'.repeat(200),
    botGoal: 'g'.repeat(400), botPersonality: 'p'.repeat(400),
    botAdditionalInfo: 'a'.repeat(1000), botAnswerStyle: 's'.repeat(120),
  };
  const link = demoTestLinkFor(maxed, { businessName: 'B'.repeat(120), type: 'salon', city: 'C'.repeat(80) });
  const snap = snapshotOf(link, 'demo-test');
  assert.ok(snap.length <= 12000);
  assert.ok(decodeDemoTestSnapshot(snap));
});

test('ordinary knowledge is carried in full, untrimmed', () => {
  const knowledge = 'Q: Haircut price? A: $25.';
  const decoded = decodeDemoTestSnapshot(snapshotOf(demoTestLinkFor({ ...baseAgent, knowledge }, client), 'demo-test'));
  assert.equal(decoded.agent.knowledge, knowledge);
  assert.equal(decoded.client.businessName, client.businessName);
});

test('demo pay link keeps every non-active status honest', () => {
  for (const status of ['active', 'claimed', 'paid', 'cancelled', 'refunded', 'disputed']) {
    const link = demoPayLinkFor(
      { label: 'December monthly (Sample)', amountPkr: 599, currency: 'USD', method: 'Bank', status },
      client.businessName,
    );
    const decoded = decodeDemoPaySnapshot(snapshotOf(link, 'demo-pay'));
    assert.equal(decoded.status, status);
    assert.equal(decoded.amount, 599);
  }
});

// ---- 3/4. reset + internal-demo copy ----

test('Reset demo also closes the guided tour', () => {
  const reset = demoView.slice(demoView.indexOf('function reset()'), demoView.indexOf('const banner'));
  assert.ok(reset.includes('setTourStep(null)'));
  assert.ok(reset.includes('setSub(null)'));
  assert.ok(reset.includes('lastDialledRef.current = {}'));
});

test('sample copy never calls the internal demo public', () => {
  assert.ok(!demoView.includes('public demo dashboard'));
  assert.ok(demoView.includes('Demo test call from the sample demo dashboard.'));
});

// ---- 5. sample state honesty / internal consistency ----

test('sample state carries the sample brand, not the platform brand', () => {
  assert.ok(demoLib.includes("s.brand = { name: DEMO_SELLER_NAME"));
  assert.ok(!demoLib.includes("s.brand = { name: 'AW White Label Hub'"));
});

test('sample prospect does not claim a demo was sent without a demo agent', () => {
  assert.ok(!demoLib.includes("status: 'Demo Sent'"));
  assert.ok(demoLib.includes("id: 'demo-prospect-2'"));
});

test('sample booking/lead use a weekday, not a stale relative day', () => {
  // 2026-12-23a: weekday is computed ahead of the open day, not frozen.
  assert.ok(demoLib.includes('appointment: `${sampleWeekdayAhead(1)} at 4 PM`'));
  assert.ok(!demoLib.includes("appointment: 'Tomorrow at 4 PM'"));
  assert.ok(demoLib.includes('appointment: `${sampleWeekdayAhead(1)} at 4 PM` }'));
});

test('sample wallet ledger sums to the sample balance, step by step', () => {
  const amounts = [...demoLib.matchAll(/amountCents: (-?\d+), balanceAfterCents: (\d+)/g)]
    .map((m) => [Number(m[1]), Number(m[2])]);
  assert.ok(amounts.length >= 4);
  let running = 0;
  for (const [amount, balanceAfter] of amounts) {
    running += amount;
    assert.equal(running, balanceAfter);
  }
  const balance = Number(demoLib.match(/DEMO_WALLET_BALANCE_CENTS = (\d+)/)[1]);
  assert.equal(running, balance);
});
