// Gap-hunt 2026-12-23e (batch A): offline message builder preview.
// Confirmed gap: the Chatbot Builder preview agent was forced
// status 'active' and the Bot Builder modal's static preview always
// showed the greeting, so the offline message edited in Bot Builder
// -> Chat Settings could never be seen as a visitor sees it while
// the agent is paused/offline. ChatWidget also let livePreview
// accept messages even when offline, and its live-edit refresh
// skipped the offline bubble entirely.
// Fix: shared Online/Offline preview toggle in both previews
// (preview-only, saved status untouched, demo test link forced
// active), offline preview behaves visitor-exact (away header,
// offline first bubble, disabled input), and unsaved offline
// message / lead-capture edits refresh the lone preview bubble.
// Run: node --test tests/gap-hunt-2026-12-23e.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const chatbot = await import('../src/lib/chatbot.ts');
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const studio = read('src/components/AgentStudio.tsx');
const widget = read('src/components/ChatWidget.tsx');

// ---- behaviour: the offline state the preview now drives ----

test('paused preview agent is offline with the unsaved message', () => {
  const state = chatbot.offlineState({ status: 'paused', botOfflineMessage: '  Eid holidays — back Monday.  ' });
  assert.equal(state.offline, true);
  assert.equal(state.message, 'Eid holidays — back Monday.');
});

test('cleared offline message falls back to the default away message', () => {
  const state = chatbot.offlineState({ status: 'paused', botOfflineMessage: '   ' });
  assert.equal(state.message, chatbot.DEFAULT_OFFLINE_MESSAGE);
});

test('online preview agent is not offline and keeps the greeting rule', () => {
  assert.equal(chatbot.offlineState({ status: 'active', botOfflineMessage: 'away' }).offline, false);
  assert.equal(chatbot.widgetGreeting({ firstMessage: '  ' }), chatbot.DEFAULT_GREETING);
});

test('visitor rule the preview must mirror: offline accepts no messages', () => {
  assert.equal(chatbot.chatAcceptsMessages({ status: 'paused' }), false);
  assert.equal(chatbot.chatAcceptsMessages({ status: 'active' }), true);
});

// ---- AgentStudio wiring ----

test('preview agent status follows the toggle, not forced active', () => {
  assert.ok(studio.includes("status: previewOffline ? 'paused' : 'active'"));
  assert.ok(studio.includes('active: !previewOffline'));
  assert.ok(!studio.includes('never "Away"'));
});

test('toggle is preview-only: save path and demo test link unaffected', () => {
  // buildAgent still defaults to the real saved status.
  assert.ok(studio.includes('function buildAgent(status: AgentStatus = a.status)'));
  // The shareable demo link can never carry the paused preview.
  assert.ok(studio.includes("demoTestLinkFor({ ...previewAgent, status: 'active', active: true }, p.client)"));
  // Toggling never calls a save/status handler.
  const setter = studio.slice(studio.indexOf('const setPreviewOfflineMode'));
  const body = setter.slice(0, setter.indexOf('};'));
  assert.ok(!body.includes('onSave') && !body.includes('onSetStatus') && !body.includes('buildAgent'));
});

test('switching mode clears the preview chat for a fresh first bubble', () => {
  const setter = studio.slice(studio.indexOf('const setPreviewOfflineMode'));
  const body = setter.slice(0, setter.indexOf('};'));
  assert.ok(body.includes('setPreviewMessages([])'));
  assert.ok(body.includes('setPreviewNote(\'\')'));
});

test('builder exposes one online preview toggle, preview-only', () => {
  assert.ok(studio.includes('Online preview'));
  assert.ok(studio.includes('setPreviewOfflineMode(!e.target.checked)'));
  assert.ok(!studio.includes('>Offline preview</button>'), 'no duplicate toggle buttons');
});

test('Bot Builder static preview shows the exact away bubble', () => {
  assert.ok(studio.includes('previewOffline ? offlinePreviewText : widgetGreeting({ firstMessage })'));
  // Same suffix rule as ChatWidget: direct-contact line only when
  // lead capture is off, with the transfer number when set.
  assert.ok(studio.includes("offlineState({ status: 'paused', botOfflineMessage }).message"));
  assert.ok(studio.includes('Please contact ${previewBusinessName} directly'));
  assert.ok(studio.includes('· Away'));
  assert.ok(studio.includes("'Away — chat is unavailable right now'"));
  assert.ok(studio.includes('visitors cannot chat or leave details while offline'));
});

test('Chat Settings points the seller at the offline preview', () => {
  assert.ok(studio.includes('Check it with the Offline preview toggle beside this form'));
});

// ---- ChatWidget wiring ----

test('offline wins over livePreview: preview cannot chat while away', () => {
  assert.ok(widget.includes(
    'const acceptsMessages = !offline.offline && chatAcceptsMessages(agent, { livePreview });',
  ));
  // Disabled input + away placeholder already key off acceptsMessages.
  assert.ok(widget.includes("placeholder={!acceptsMessages ? 'Away — chat is unavailable right now'"));
  assert.ok(widget.includes('disabled={!acceptsMessages}'));
});

test('first bubble is one shared rule for open + live-edit refresh', () => {
  assert.ok(widget.includes('const firstBubbleText = offline.offline'));
  assert.ok(widget.includes('onMessages([{ role: \'agent\', text: firstBubbleText,'));
  // Unsaved offline-message edits refresh the lone bubble too — the
  // old early return skipped offline entirely.
  assert.ok(!widget.includes('if (!livePreview || offline.offline) return;'));
  assert.ok(widget.includes('}, [livePreview, firstBubbleText]);'));
  // A test conversation is still never rewritten.
  assert.ok(widget.includes("messages.length === 1 && messages[0].role === 'agent'"));
});

test('away suffix respects lead capture exactly as before', () => {
  const bubble = widget.slice(widget.indexOf('const firstBubbleText'));
  const body = bubble.slice(0, bubble.indexOf('useEffect'));
  assert.ok(body.includes('offline.message + (leadCapture'));
  assert.ok(body.includes('Please contact ${businessName} directly'));
  assert.ok(body.includes('agent.transferPhone'));
});
