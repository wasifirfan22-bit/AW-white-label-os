// Gap-hunt 2026-12-21 13:23 PKT — brain currency-as-written.
// A client business's own menu prices (Rs in Karachi, £ in the UK) were
// not recognised as prices at all, and the brain prompt told the agent
// "Prices are in US dollars" — a conversion/invention risk on exactly
// the prices Wasif's first clients will ask about. Platform billing
// stays USD; only the client's own facts keep their own currency.
// Run: node tests/gap-hunt-2026-12-21l.test.mjs
import assert from 'node:assert/strict';
import { buildBrainPrompt, extractBusinessFacts, trainingChecklist } from '../src/lib/brain.ts';
import { answerQuestion } from '../src/lib/chatbot.ts';
import { pickKnowledgeLines } from '../src/lib/websiteText.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }

const PK = ['Business: Karachi Salon', 'Haircut Rs 500', 'Beard trim 300/-', 'Open daily 10am to 10pm'].join('\n');
const UK = ['Business: London Salon', 'Haircut £25', 'Open Mon-Sat 9am to 9pm'].join('\n');

check('Rs and 300/- menu prices are price facts, not other/service', () => {
  const f = extractBusinessFacts(PK);
  assert.ok(f.prices.some((l) => l.includes('Rs 500')), JSON.stringify(f));
  assert.ok(f.prices.some((l) => l.includes('300/-')), JSON.stringify(f));
});

check('£ prices are price facts', () => {
  const f = extractBusinessFacts(UK);
  assert.ok(f.prices.some((l) => l.includes('£25')), JSON.stringify(f));
});

check('brain prompt never claims prices are US dollars', () => {
  for (const k of [PK, UK]) {
    const p = buildBrainPrompt({ businessName: 'Salon', knowledge: k, channel: 'chat' });
    assert.ok(!p.includes('Prices are in US dollars'), p.slice(0, 400));
    assert.ok(p.includes('Never convert currency'));
    assert.ok(p.includes('never assume a price is in dollars'));
  }
  const p = buildBrainPrompt({ businessName: 'Karachi Salon', knowledge: PK, channel: 'chat' });
  assert.ok(p.includes('Haircut Rs 500'), 'Rs fact survives into the prompt verbatim');
});

check('training checklist counts Rs prices (no false "add $ price" gap)', () => {
  const t = trainingChecklist({ knowledge: PK, firstMessage: 'Assalam-o-Alaikum!', transferPhone: '0300 0000000', bookingFieldCount: 3 });
  const priceCheck = t.checks.find((c) => c.label.includes('prices'));
  assert.ok(priceCheck && priceCheck.ok, JSON.stringify(t.checks));
  assert.ok(!priceCheck.label.includes('dollars'));
});

check('keyword fallback answers a Roman Urdu price question with the exact Rs line', () => {
  const a = answerQuestion('Haircut kitne ka hai?', PK, 'Karachi Salon');
  assert.equal(a, 'Haircut Rs 500');
});

check('website read ranks an Rs price line first, like a $ one', () => {
  const text = 'Welcome to our lovely salon in the heart of Karachi city today. '
    + 'Our haircut is Rs. 500 for every customer who visits us here. '
    + 'We are open every day from 10am until 10pm for your convenience.';
  const lines = pickKnowledgeLines(text, 'Karachi Salon', 2);
  assert.ok(lines[1].includes('Rs. 500'), lines.join(' | '));
});

check('dollar facts still work exactly as before', () => {
  const f = extractBusinessFacts('Haircut price is $25\nFacial 40 dollars');
  assert.equal(f.prices.length, 2, JSON.stringify(f));
});

console.log(`\n${passed} tests passed`);
