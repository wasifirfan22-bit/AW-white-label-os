// Overnight chatbot + embed batch tests: wait time, lead capture,
// offline honesty, intent word boundaries, embed snippet/loader.
// Run: node tests/overnight-chatbot.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  answerQuestion, clampCustomWidth, escapeHtmlAttr, isLeadIntent,
  leadCaptureEnabled, offlineState, savedWebsiteUrl, waitTimeMs,
} from '../src/lib/chatbot.ts';
import { buildBrainPrompt, classifyIntent, escalationReply, unknownReply } from '../src/lib/brain.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

check('waitTimeMs: Instant / unset / junk = 0', () => {
  assert.equal(waitTimeMs({ botWaitTime: 'Instant' }), 0);
  assert.equal(waitTimeMs({}), 0);
  assert.equal(waitTimeMs(null), 0);
  assert.equal(waitTimeMs({ botWaitTime: 'whenever' }), 0);
  assert.equal(waitTimeMs(''), 0);
});

check('waitTimeMs: 1/2/5 seconds from Bot Builder labels', () => {
  assert.equal(waitTimeMs({ botWaitTime: '1 Second' }), 1000);
  assert.equal(waitTimeMs({ botWaitTime: '2 Seconds' }), 2000);
  assert.equal(waitTimeMs({ botWaitTime: '5 Seconds' }), 5000);
  assert.equal(waitTimeMs('3s'), 3000);
  assert.equal(waitTimeMs('500ms'), 500);
});

check('waitTimeMs: clamped to 0..10000', () => {
  assert.equal(waitTimeMs({ botWaitTime: '60 Seconds' }), 10000);
  assert.equal(waitTimeMs(99999), 10000);
  assert.equal(waitTimeMs(-5), 0);
  assert.equal(waitTimeMs(Number.NaN), 0);
});

check('leadCaptureEnabled: on unless explicitly false', () => {
  assert.equal(leadCaptureEnabled({ botLeadCapture: true }), true);
  assert.equal(leadCaptureEnabled({}), true);
  assert.equal(leadCaptureEnabled(null), true);
  assert.equal(leadCaptureEnabled({ botLeadCapture: false }), false);
});

check('offlineState: offline whenever not active, no fake hours', () => {
  assert.equal(offlineState({ status: 'active' }).offline, false);
  assert.equal(offlineState({ status: 'paused' }).offline, true);
  assert.equal(offlineState({ status: 'draft' }).offline, true);
  // Same answer at any hour — no invented business-hours schedule.
  assert.equal(offlineState({ status: 'active' }, new Date('2026-12-12T03:00:00')).offline, false);
  assert.equal(offlineState({ status: 'paused' }, new Date('2026-12-12T12:00:00')).offline, true);
});

check('offlineState: seller offline message wins, honest default otherwise', () => {
  assert.equal(
    offlineState({ status: 'paused', botOfflineMessage: 'Closed on Sundays.' }).message,
    'Closed on Sundays.',
  );
  assert.ok(offlineState({ status: 'paused' }).message.length > 0);
  assert.ok(!offlineState({ status: 'paused' }).message.includes('leave a message'));
});

check('lead intent: real booking/order/contact-me action phrases fire', () => {
  assert.equal(isLeadIntent('I want to book an appointment'), true);
  assert.equal(isLeadIntent('booking please'), true);
  assert.equal(isLeadIntent('I would like to order'), true);
  assert.equal(isLeadIntent('please contact me'), true);
  assert.equal(isLeadIntent('book karna hai'), true);
  // Information question (2026-12-21u): brain answers first, no hijack
  // into name+phone collection.
  assert.equal(isLeadIntent('how do I contact you?'), false);
});

check('lead intent: substrings inside other words never fire', () => {
  assert.equal(isLeadIntent('I saw you on facebook'), false);
  assert.equal(isLeadIntent('are you near the border?'), false);
  assert.equal(isLeadIntent('do you accept contactless payment?'), false);
  assert.equal(isLeadIntent('what are your opening hours?'), false);
  assert.equal(classifyIntent('I saw you on facebook'), 'general');
  assert.equal(classifyIntent('near the border'), 'general');
});

check('lead capture OFF: keyword replies never ask for name/phone', () => {
  const booking = answerQuestion('I want to book', 'Haircut price is $25', 'Glow Salon', {
    leadCapture: false, transferPhone: '+44 20 7946 0958',
  });
  assert.ok(booking.includes('+44 20 7946 0958'), booking);
  assert.ok(!/share your name|phone number and/i.test(booking), booking);
  const unknown = unknownReply('Glow Salon', { leadCapture: false });
  assert.ok(unknown.includes('contact Glow Salon directly'), unknown);
  assert.ok(!unknown.includes('Leave your name'), unknown);
  const esc = escalationReply('Glow Salon', undefined, false);
  assert.ok(!esc.includes('leave your name'), esc);
});

check('lead capture ON: unknown/escalation still offer callback capture', () => {
  assert.ok(unknownReply('Glow Salon').includes('Leave your name and phone number'));
  assert.ok(escalationReply('Glow Salon').includes('leave your name and phone number'));
});

check('lead capture OFF: brain prompt forbids capture, routes direct', () => {
  const p = buildBrainPrompt({
    businessName: 'Glow Salon', knowledge: 'Haircut price is $25', channel: 'chat',
    leadCapture: false, transferPhone: '+44 20 7946 0958',
  });
  assert.ok(p.includes('Lead capture is OFF'), p);
  assert.ok(p.includes('never ask for a name or phone number'), p);
  assert.ok(!p.includes('collect these details one at a time'), p);
  assert.ok(p.includes('+44 20 7946 0958'), p);
});

check('escapeHtmlAttr: quotes, angle brackets and ampersand escaped', () => {
  assert.equal(
    escapeHtmlAttr('A "quoted" <b> & \'biz\''),
    'A &quot;quoted&quot; &lt;b&gt; &amp; &#39;biz&#39;',
  );
  assert.equal(escapeHtmlAttr('Glow Salon'), 'Glow Salon');
});

check('clampCustomWidth: 0/blank = 360 default, clamped 280..480', () => {
  assert.equal(clampCustomWidth(0), 360);
  assert.equal(clampCustomWidth(undefined), 360);
  assert.equal(clampCustomWidth(Number.NaN), 360);
  assert.equal(clampCustomWidth(100), 280);
  assert.equal(clampCustomWidth(999), 480);
  assert.equal(clampCustomWidth(400), 400);
});

check('savedWebsiteUrl: real URL only, never a guessed domain', () => {
  assert.equal(savedWebsiteUrl(''), '');
  assert.equal(savedWebsiteUrl(undefined), '');
  assert.equal(savedWebsiteUrl('not a url'), '');
  assert.equal(savedWebsiteUrl('glowsalon'), '');
  assert.equal(savedWebsiteUrl('glowsalon.com'), 'https://glowsalon.com/');
  assert.equal(savedWebsiteUrl('https://glowsalon.com/book'), 'https://glowsalon.com/book');
});

check('source: previewAgent carries every unsaved bot/agent field', () => {
  const studio = src('src/components/AgentStudio.tsx');
  const block = studio.slice(studio.indexOf('const previewAgent'), studio.indexOf('const previewSiteUrl'));
  for (const field of [
    'botWaitTime', 'botOfflineMessage', 'botLeadCapture', 'botGoal',
    'botPersonality', 'botAdditionalInfo', 'botAnswerStyle', 'botLlmModel',
    'dataFields: fields', 'systemPrompt', 'voiceGoal', 'chatbotGoal',
    'language', 'timezone', 'transferPhone',
  ]) {
    assert.ok(block.includes(field), `previewAgent missing ${field}`);
  }
  assert.ok(studio.includes('businessName={previewBusinessName}'), 'preview business name from botBusinessName');
  assert.ok(studio.includes("dvt('botGoal', a.botGoal || a.chatbotGoal"), 'botGoal initialiser fixed');
});

check('source: embed snippet escapes attributes, iframe is sandboxed', () => {
  const studio = src('src/components/AgentStudio.tsx');
  // Snippet building moved to src/lib/embedSnippet.ts (2026-12-21
  // gap-hunt): attributes still escaped there, studio calls the builder.
  assert.ok(studio.includes('buildEmbedSnippet({'));
  const snippetLib = src('src/lib/embedSnippet.ts');
  assert.ok(snippetLib.includes("['data-agent', agentId]"));
  assert.ok(snippetLib.includes('escapeHtmlAttr(v)'));
  assert.ok(studio.includes('sandbox="allow-scripts'), 'preview iframe sandbox');
  assert.ok(!studio.includes("}.com`"), 'no guessed .com domain');
  assert.ok(studio.includes('savedWebsiteUrl(p.client?.website || a.website)'));
  assert.ok(studio.includes('onIconFile'), 'icon upload handler');
  assert.ok(/onIconFile[\s\S]{0,200}400 \* 1024/.test(studio), 'icon 400KB limit');
});

check('source: ChatWidget has no hardcoded 650ms, serialises, honest states', () => {
  const widget = src('src/components/ChatWidget.tsx');
  assert.ok(!widget.includes('650'), 'hardcoded 650ms delay gone');
  assert.ok(widget.includes('waitTimeMs(agent)'));
  assert.ok(widget.includes('Math.max(0, waitMs - (Date.now() - startedAt))'));
  assert.ok(widget.includes('busyRef'), 'serialised sends');
  assert.ok(widget.includes('timersRef'), 'timers cleared on unmount');
  assert.ok(widget.includes('Away'), 'offline header subline');
  assert.ok(widget.includes('isLeadIntent(text)'));
  assert.ok(widget.includes('Retry sending details'), 'honest lead-failure retry');
  assert.ok(widget.includes('result !== false'), 'onLead false = failure');
});

check('source: widget.js loader — currentScript, singleton, embed route', () => {
  const loader = src('public/widget.js');
  assert.ok(loader.includes('document.currentScript'));
  assert.ok(loader.includes('script[data-agent]'), 'fallback script search');
  assert.ok(loader.includes('__awWidgetLoaded'), 'singleton guard');
  assert.ok(loader.includes("'#/embed/'"), 'points at embed route');
  assert.ok(!loader.includes('#/test/'), 'no longer opens the demo page');
  assert.ok(loader.includes('aria-expanded'));
  assert.ok(loader.includes('Escape'), 'Esc closes');
  assert.ok(loader.includes('data-position') && loader.includes('data-color'));
  assert.ok(loader.includes('calc(100vw'), 'mobile panel width');
});

console.log(`\n${passed} tests passed`);
