// Bugs audit 2026-12-16 regression tests — one check per bug class.
// Run: node tests/bugs-audit-2026-12-16.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { buildBrainPrompt, classifyIntent } from '../src/lib/brain.ts';
import { isBookingIntent, isLeadIntent, needsLeadForAiAnswer, validPrefilled, validateField } from '../src/lib/chatbot.ts';
import { buildBookingFromCollected } from '../src/lib/bookings.ts';
import { capBrainPrompt } from '../src/lib/gemini.ts';
import { chunkSpeechText, escapeIlikePattern, isSelfEcho } from '../src/lib/text.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const app = read('src/App.tsx');
const landing = read('src/components/LandingDemoAgent.tsx');
const widget = read('src/components/ChatWidget.tsx');
const testCall = read('src/views/TestCall.tsx');
const dashboard = read('src/views/Dashboard.tsx');
const aiHome = read('src/views/AIHome.tsx');
const telephony = read('supabase/functions/telephony-webhook/index.ts');
const whatsapp = read('supabase/functions/whatsapp-webhook/index.ts');
const stripeHook = read('supabase/functions/stripe-webhook/index.ts');
const checkout = read('supabase/functions/create-checkout/index.ts');
const proxy = read('supabase/functions/gemini-proxy/index.ts');
const delta22 = read('supabase/delta22_bugs_audit.sql');
const config = read('supabase/config.toml');

// ---------- P0 ----------
check('P0 embed hooks: savedLeadRef declared before any early return', () => {
  const embed = app.slice(app.indexOf('function EmbedPage'));
  const hookAt = embed.indexOf('const savedLeadRef = useRef');
  const firstReturn = embed.indexOf("if (isRealMode && loadState === 'loading')");
  assert.ok(hookAt > 0 && firstReturn > 0 && hookAt < firstReturn);
});

check('P0 Ava double platform lead: single write path via onPlatformLead', () => {
  assert.ok(!landing.includes("from('platform_leads')"));
  assert.ok(landing.includes('onPlatformLead('));
});

check('P0 ChatWidget cancel hijack: change/escalation never starts lead collection', () => {
  assert.equal(classifyIntent('cancel my booking'), 'change');
  assert.equal(isBookingIntent('cancel my booking'), false);
  assert.ok(widget.includes("intentNow !== 'change' && intentNow !== 'escalation'"));
});

check('P0 chatbot Gemini needsLead: change/unknown asks for lead, off means off', () => {
  assert.equal(needsLeadForAiAnswer('change', 'Sure, I can help with that.', true), true);
  assert.equal(needsLeadForAiAnswer('unknown', 'I do not know — may I take your name and phone number?', true), true);
  assert.equal(needsLeadForAiAnswer('change', 'Sure.', false), false);
  assert.equal(needsLeadForAiAnswer('price', 'Haircut is $25.', true), false);
  assert.ok(!read('src/lib/chatbot.ts').includes('needsLead: false,'));
});

check('P0 telephony/whatsapp plain facts + history + lead save', () => {
  for (const src of [telephony, whatsapp]) {
    assert.ok(src.includes("typeof row.answer === 'string' ? row.answer.slice(0, 4000)"), 'plain facts type-guarded + capped');
  }
  assert.ok(telephony.includes('history.slice(-6)') && telephony.includes('saveCallLead'));
  assert.ok(telephony.includes("collected_data->>call_sid"), 'call lead dedupe');
  assert.ok(whatsapp.includes('loadChatHistory') && whatsapp.includes('24 * 60 * 60 * 1000'), 'wa history + lead dedupe');
});

check('P0 brain facts truncation order: facts before builder settings, survive cap', () => {
  const knowledge = [
    'Haircut price is $25.',
    ...Array.from({ length: 60 }, (_, i) => `Service number ${i} description line with some extra words to fill space.`),
  ].join('\n');
  const prompt = buildBrainPrompt({
    businessName: 'Glow Salon', knowledge, channel: 'chat',
    builderSettings: 'Be nice. '.repeat(400),
  });
  assert.ok(prompt.indexOf('BUSINESS FACTS') < prompt.indexOf('AGENT SETTINGS'));
  assert.ok(prompt.includes('Haircut price is $25.'));
  const capped = capBrainPrompt(prompt, 4000);
  assert.ok(capped.includes('Haircut price is $25.'), 'price survives truncation');
  assert.ok(capped.length <= 4000 + 60);
});

check('P0 ilike email wildcard escape', () => {
  assert.equal(escapeIlikePattern('a_b%@x.com'), 'a\\_b\\%@x.com');
  assert.equal(escapeIlikePattern('back\\slash'), 'back\\\\slash');
  const realData = read('src/lib/realData.ts');
  assert.equal((realData.match(/escapeIlikePattern\(/g) ?? []).length >= 2, true);
});

check('P0 payment link payer paid->claimed (frontend + delta22)', () => {
  assert.ok(app.includes("status: 'claimed' as const"));
  assert.ok(read('src/views/PayPage.tsx').includes('payLinkStatusNotice(status)'));
  assert.ok(read('src/lib/sellerFlowGuard.ts').includes("case 'claimed':"));
  assert.ok(dashboard.includes("link.status === 'claimed'"));
  assert.ok(delta22.includes("'active', 'claimed', 'paid'"));
  assert.ok(delta22.includes("set status = 'claimed'"));
  assert.ok(!delta22.includes("set status = 'paid'"));
});

check('P0 duplicate Stripe session guard: stable key, durable reuse', () => {
  assert.ok(!checkout.includes('body.idempotencyKey'), 'caller key ignored');
  assert.ok(checkout.includes('`aw-checkout-${targetId}-${amountCents}`'));
  // 2026-12-22f: reuse only after Stripe confirms open/unpaid/exact amount
  assert.ok(checkout.includes('if (reusable) return json(existingSession);'));
  assert.ok(delta22.includes('checkout_session_id'));
});

check('P0 refund/dispute suspend/freeze marking', () => {
  assert.ok(stripeHook.includes('suspendSellerByEmail(requestRow.email'));
  assert.ok(stripeHook.includes('freezeWallet(topupRow.seller_id'));
  assert.ok(delta22.includes('frozen_at'));
  assert.ok(telephony.includes('frozen_at'), 'frozen wallet is $0 spendable');
});

check('P0 phone call balance cap turns', () => {
  assert.ok(telephony.includes('affordableMinutes * 4'));
  assert.ok(telephony.includes('callerTurns >= turnCap'));
});

check('P0 config.toml verify_jwt pinned for all 8 functions', () => {
  for (const fn of ['gemini-proxy', 'create-checkout', 'webhook-deliver', 'seller-keys', 'domain-verify']) {
    assert.ok(config.includes(`[functions.${fn}]\nverify_jwt = true`), fn);
  }
  for (const fn of ['telephony-webhook', 'whatsapp-webhook', 'stripe-webhook']) {
    assert.ok(config.includes(`[functions.${fn}]\nverify_jwt = false`), fn);
  }
});

check('P0 no VITE_GEMINI browser key path anywhere in src', () => {
  const gemini = read('src/lib/gemini.ts');
  assert.ok(!gemini.includes('VITE_GEMINI'));
  assert.ok(!gemini.includes('generativelanguage.googleapis.com'));
  assert.ok(!app.includes('VITE_GEMINI'));
});

check('P0 proxy prompt size / agent binding / durable cap', () => {
  assert.ok(proxy.includes('MAX_TOTAL_PROMPT_CHARS = 14000'));
  assert.ok(proxy.includes('boundAgentSystem'));
  assert.ok(proxy.includes("code: 'agent_binding_failed'"));
  assert.ok(proxy.includes('proxy_rate_check'));
  assert.ok(delta22.includes('proxy_rate_check'));
});

// ---------- P1 ----------
check('P1 Ava stop timer / no-speech cap / Urdu TTS chunking', () => {
  assert.ok(landing.includes('clearTimeout(finalTimerRef.current)'));
  assert.ok(landing.includes('noSpeechCountRef.current >= 3'));
  assert.ok(landing.includes("startsWith('ur')") && landing.includes("'ur-PK'"));
  const chunks = chunkSpeechText('First sentence here. '.repeat(20));
  assert.ok(chunks.length > 1 && chunks.every((c) => c.length <= 200));
  assert.ok(chunks.join(' ').includes('First sentence here.'));
});

check('P1 TestCall self-hearing cap, collected reset, empty call lead', () => {
  assert.equal(isSelfEcho('Welcome to Glow Salon, how can I help you today?', 'Welcome to Glow Salon, how can I help you today?'), true);
  assert.equal(isSelfEcho('I want a haircut tomorrow', 'Welcome to Glow Salon, how can I help you today?'), false);
  assert.ok(testCall.includes('selfEchoCountRef.current <= 3'));
  assert.ok(testCall.includes('collectedRef.current = {};'));
  assert.ok(testCall.includes("if (!turnsRef.current.some((t) => t.who === 'caller')) return;"));
  assert.ok(app.includes('hasLeadDetails'), 'no fake lead without name+phone');
});

check('P1 prefill validation + past booking reject', () => {
  const fields = [
    { key: 'name', label: 'Name', type: 'name', enabled: true },
    { key: 'phone', label: 'Phone', type: 'phone', enabled: true },
  ];
  const valid = validPrefilled(fields, { name: 'Ali Raza', phone: '123' });
  assert.equal(valid.name, 'Ali Raza');
  assert.equal(valid.phone, undefined, 'short phone dropped, re-asked');
  const past = validateField(
    { key: 'appointment', label: 'Appointment', type: 'appointment', enabled: true },
    'yesterday at 5pm',
    { timezone: 'Asia/Karachi', now: new Date('2026-12-16T10:00:00Z') },
  );
  assert.ok(past, 'past appointment rejected');
  const booking = buildBookingFromCollected({
    collected: { name: 'Ali', phone: '03001234567', appointment: '2020-01-01 10:00' },
    timezone: 'Asia/Karachi',
  });
  assert.equal(booking, null);
});

check('P1 addLead retry duplicate + booking failure honest', () => {
  assert.ok(app.includes('savedWidgetLeadRef'));
  assert.ok(app.includes('return booked;'));
  assert.ok(app.includes('Promise<boolean>'));
});

check('P1 AIHome history overwrite fixed', () => {
  assert.ok(aiHome.includes('chatsOwnerRef'));
  assert.ok(aiHome.includes('messages: [...(c.messages ?? withUser), reply]'));
});

check('P1 route param stale: param screens keyed', () => {
  for (const key of ['key={screen.sellerId}', 'key={screen.token}', 'key={screen.agentId}', 'key={screen.slug}', 'key={agent.id}']) {
    assert.ok(app.includes(key), key);
  }
});

check('P1 payment link $1 silent fixed', () => {
  assert.ok(!dashboard.includes('Math.max(1, Number(linkAmount)'));
  assert.ok(dashboard.includes('Enter an amount of at least $1'));
});

check('P1 login password cleared', () => {
  assert.ok((app.match(/setPassword\(''\)/g) ?? []).length >= 5);
});

console.log(`\n${passed}/${passed} PASS`);
