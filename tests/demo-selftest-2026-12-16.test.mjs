// Demo self-test fails (2026-12-16): AI Home offline in demo, chatbot
// echoed its goal/system prompt, demo test/pay links did not resolve,
// portal metrics disagreed, timezone defaulted to America/New_York and
// an Other business saw salon copy.
// Run: node tests/demo-selftest-2026-12-16.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { answerQuestion } from '../src/lib/chatbot.ts';
import { extractBusinessFacts, isInstructionLikeLine, looksLikePromptLeak } from '../src/lib/brain.ts';
import { defaultTimezone } from '../src/lib/config.ts';

globalThis.window = { location: { origin: 'https://example.com', pathname: '/app' } };
const { demoTestLinkFor, decodeDemoTestSnapshot, demoPayLinkFor, decodeDemoPaySnapshot } =
  await import('../src/lib/demoLinks.ts');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// 1. Offline fallback never echoes goal / system prompt.
check('keyword fallback does not echo the goal as an answer', () => {
  const knowledge = [
    'Q: What does Bright Services do? A: Answer calls politely, share basic business information, book appointments or take orders, and collect name and phone for follow-up.',
    'Q: What are your timings? A: We are open 9am to 5pm.',
  ].join('\n');
  const reply = answerQuestion('what services do you offer, what do you do?', knowledge, 'Bright Services');
  assert.ok(!reply.includes('Answer calls politely'), reply);
  assert.ok(!reply.includes('collect name and phone for follow-up'), reply);
});

check('system-prompt lines are not knowledge facts', () => {
  const prompt = [
    'You are Sam for Bright Services (Other).',
    'Voice goal: Answer calls politely and collect name and phone.',
    'Chatbot goal: Answer common questions and collect name and phone.',
    'Answer only from the business facts below.',
    'Business facts:',
    'Q: Price? A: Service starts at $50.',
  ].join('\n');
  const facts = extractBusinessFacts(prompt);
  const all = [...facts.prices, ...facts.timings, ...facts.contact, ...facts.services, ...facts.other].join('\n');
  assert.ok(!all.includes('Voice goal'), all);
  assert.ok(!all.includes('You are Sam'), all);
  assert.ok(all.includes('$50'), all);
  assert.equal(isInstructionLikeLine('System prompt: be helpful'), true);
  assert.equal(isInstructionLikeLine('Q: Price? A: $50'), false);
  assert.equal(looksLikePromptLeak('System prompt: secret'), true);
  assert.equal(looksLikePromptLeak('We open at 9am.'), false);
});

check('guided creation keeps the goal out of knowledge', () => {
  const dash = src('src/views/Dashboard.tsx');
  assert.ok(!dash.includes('`Q: What does ${input.businessName} do? A: ${input.goal}`'));
});

// 2. Demo AI path is anon (rate-limited platform key), never session-bound.
check('demo AI forces anon proxy path', () => {
  const gemini = src('src/lib/gemini.ts');
  assert.match(gemini, /forceAnon/);
  assert.match(gemini, /if \(!opts\.forceAnon\) try \{/);
  assert.match(src('src/views/Dashboard.tsx'), /demoMode=\{p\.demoMode\}/);
  assert.match(src('src/views/AIHome.tsx'), /forceAnon: p\.demoMode/);
  assert.match(src('src/components/ChatWidget.tsx'), /forceAnon: demoMode/);
  assert.match(src('src/views/TestCall.tsx'), /forceAnon: demoMode/);
  // Transient rate-limit/provider failures retry once, then honest busy copy.
  assert.match(gemini, /transient proxy failure/);
  assert.match(src('src/views/AIHome.tsx'), /rate limit/);
});

// 3. Demo test/pay links resolve from the link snapshot itself.
const agent = {
  id: 'uid-123', clientId: 'c1', name: 'Sam', greeting: 'Hello from Bright!',
  firstMessage: 'Hello from Bright!', knowledge: 'Q: Price? A: $50.',
  industry: 'Other', agentType: 'both', timezone: 'Asia/Karachi', language: 'English',
  voiceGoal: 'Answer calls politely and collect name and phone for follow-up.',
  chatbotGoal: 'Answer common questions and collect name and phone.',
  systemPrompt: 'SECRET SYSTEM PROMPT', llmKey: 'SECRET', voiceKey: 'SECRET',
  transferPhone: '+44 20 7946 0000', dataFields: [{ key: 'name', label: 'Name', enabled: true }],
  botLeadCapture: true,
};
const client = { id: 'c1', businessName: 'Bright Services', type: 'other', city: 'Karachi', contactEmail: 'owner@example.com', phone: '+92 300 0000000' };

check('demo test link round-trips without secrets', () => {
  const link = demoTestLinkFor(agent, client);
  assert.ok(link.startsWith('https://example.com/app#/demo-test/'), link);
  assert.ok(!link.includes('SECRET'));
  const snap = decodeDemoTestSnapshot(link.split('#/demo-test/')[1]);
  assert.equal(snap.client.businessName, 'Bright Services');
  assert.equal(snap.agent.name, 'Sam');
  assert.equal(snap.agent.knowledge, 'Q: Price? A: $50.');
  assert.equal(snap.agent.systemPrompt, '');
  assert.equal(snap.agent.llmKey, '');
  assert.equal(snap.agent.demo, true);
  assert.equal(snap.agent.status, 'active');
  assert.equal(decodeDemoTestSnapshot('not-a-snapshot!!'), null);
  assert.equal(decodeDemoTestSnapshot(''), null);
});

check('demo $1 pay link round-trips as honest sample', () => {
  const link = demoPayLinkFor(
    { id: 'l1', token: 'sample-x', clientId: 'c1', label: 'Test payment', amountPkr: 1, method: 'Bank', status: 'active', demo: true },
    'Bright Services',
  );
  assert.ok(link.includes('#/demo-pay/'), link);
  const snap = decodeDemoPaySnapshot(link.split('#/demo-pay/')[1]);
  assert.deepEqual(snap, { businessName: 'Bright Services', label: 'Test payment', amount: 1, method: 'Bank', status: 'active' });
  assert.equal(decodeDemoPaySnapshot('junk'), null);
  const pay = src('src/views/PayPage.tsx');
  assert.match(pay, /SAMPLE PAYMENT LINK — DEMO ONLY/);
  assert.match(pay, /No real payment can be taken/);
});

check('app routes demo snapshot links before the auth gate', () => {
  const app = src('src/App.tsx');
  assert.match(app, /demo-pay\|demo-test/);
  assert.match(app, /screen\.kind === 'demoTest'/);
  assert.match(app, /screen\.kind === 'demoPay'/);
  assert.ok(app.indexOf("screen.kind === 'demoTest'") < app.indexOf('Seller-only screens'));
  // Real links unchanged.
  assert.match(src('src/components/AgentStudio.tsx'), /#\/test\/\$\{agentId\}/);
  assert.match(src('src/components/AgentStudio.tsx'), /#\/pay\/\$\{token\}/);
});

// 4. Portal/demo metrics tell one story; demo booking lands in bookings.
check('demo counters match sample records', () => {
  const lib = src('src/lib/demoDashboard.ts');
  assert.match(lib, /'demo-agent-salon': \[2, 1\]/);
  assert.match(lib, /'demo-agent-clinic': \[1, 1\]/);
  assert.ok(!lib.includes('[214, 167]'));
  assert.match(lib, /'demo-clinic': \[/);
  assert.match(lib, /'demo-realty': \[/);
  const portal = src('src/views/ClientPortal.tsx');
  assert.match(portal, /Total chats: \{usageChats\} · Total calls: \{usageCalls\} · Bookings: \{activeBookings\.length\}/); // gapwave: cancelled excluded
  const demo = src('src/views/DemoDashboard.tsx');
  assert.match(demo, /buildBookingFromCollected/);
  assert.match(demo, /chatsCount: a\.chatsCount \+ diff/);
});

// 5. Timezone default + no salon copy for Other.
check('new agent timezone follows the browser, not New York', () => {
  const tz = defaultTimezone();
  assert.ok(typeof tz === 'string' && tz.length > 0);
  assert.ok(!src('src/views/Dashboard.tsx').includes("timezone: 'America/New_York'"));
  assert.match(src('src/views/Dashboard.tsx'), /timezone: defaultTimezone\(\)/);
});

check('Other business defaults are not salon-flavoured', () => {
  assert.ok(!src('src/components/ChatWidget.tsx').includes('haircut price'));
  assert.match(src('src/views/Dashboard.tsx'), /useState<BusinessType>\(savedClient\?\.type \?\? 'other'\)/); // 2026-12-21 tab-draft restore, still 'other' default
  assert.match(src('src/views/ClientSignup.tsx'), /includes\(savedDraft\?\.type as BusinessType\)/); // 22v: draft industry whitelist, invalid -> 'other'
  assert.ok(!src('src/lib/chatbot.ts').includes('Haircut + Facial'));
  // Seed salon agent/prospect carry the salon industry, not fitness.
  const store = src('src/lib/store.ts');
  assert.match(store, /industry: 'Salon & Beauty',\n\s+greeting: 'Hello! Welcome to Glow Studio Salon/);
});

console.log(`demo-selftest-2026-12-16: ${passed} checks pass`);
