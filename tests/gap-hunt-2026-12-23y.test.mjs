// Gap-hunt 2026-12-23y (batch B): chatbot editability deep re-check.
// Confirmed gaps:
// 1. Bot Builder values from widget_settings jsonb / studio draft /
//    demo store were cast unchecked: non-string avatarUrl crashed
//    Appearance (avatarUrl.startsWith), non-string offline message
//    crashed offlineState, leadCapture "false" stayed truthy so
//    capture could not be turned off, customWidth Infinity passed.
// 2. A legacy saved wait time / answer style outside today's select
//    options showed as Instant/Friendly while Save kept the legacy
//    value — seller saw one setting, saved another.
// 3. Auto-Fill claimed "Template filled" when both fields already
//    had text (nothing changed) and used the saved business name,
//    not the edited one. Cancel stayed live during a modal Save
//    (cancel-during-save race). Avatar/icon FileReader had no
//    onerror and reverted concurrent edits via a stale closure.
// 4. Embed iframe (fill) Escape only worked with focus inside the
//    box; offline (input disabled, nothing focusable) it was dead.
//    widget.js retry hid the focused button, dropping focus.
// 5. Size/Position toggle buttons had no aria-pressed; Bot Builder
//    tabs had no arrow-key navigation; preview title clipped with
//    no ellipsis on long business names.
// Run: node --test tests/gap-hunt-2026-12-23y.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const guard = await import('../src/lib/agentStudioGuard.ts');
const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const studio = read('src/components/AgentStudio.tsx');
const chatWidget = read('src/components/ChatWidget.tsx');
const loader = read('public/widget.js');
const data = read('src/lib/data.ts');
const realData = read('src/lib/realData.ts');
const styles = read('src/styles.css');

// ---- behaviour: normalisation ----

test('corrupt widget normalises to a complete safe shape', () => {
  const w = guard.normalizeWidgetSettings({
    size: 'huge', icon: 'x', avatarUrl: 123, iconUrl: null,
    shade: '', theme: 'Nope', customColor: 7, customWidth: Infinity,
    position: 'middle',
    bot: { leadCapture: 'false', waitTime: 999, personality: { a: 1 }, offlineMessage: ['x'], goal: 'Book visits' },
  });
  assert.equal(w.size, 'normal');
  assert.equal(w.icon, 'bubbles');
  assert.equal(w.avatarUrl, '');
  assert.equal(w.iconUrl, '');
  assert.equal(w.shade, '#111111');
  assert.equal(w.theme, 'Classic');
  assert.equal(w.customColor, '');
  assert.equal(w.customWidth, 360);
  assert.equal(w.position, 'right');
  assert.equal(w.bot.leadCapture, false);
  assert.equal(w.bot.waitTime, undefined);
  assert.equal(w.bot.personality, undefined);
  assert.equal(w.bot.offlineMessage, undefined);
  assert.equal(w.bot.goal, 'Book visits');
  // The exact crash sites now receive strings.
  assert.equal(w.avatarUrl.startsWith('data:'), false);
});

test('valid saved widget passes through unchanged (round-trip)', () => {
  const saved = {
    size: 'custom', icon: 'upload', avatarUrl: 'https://x.example/a.png',
    shade: '#0e7490', theme: 'Ocean', customColor: '#123456',
    customWidth: 420, iconUrl: 'data:image/png;base64,AAAA', position: 'left',
    bot: {
      llmModel: 'gemini-3.5-flash-lite', personality: 'Warm', goal: 'Book',
      additionalInfo: 'Parking at rear', waitTime: '2 Seconds',
      answerStyle: 'Detailed', offlineMessage: 'Away', leadCapture: false,
    },
  };
  assert.deepEqual(guard.normalizeWidgetSettings(saved), saved);
  assert.deepEqual(guard.normalizeWidgetSettings(null).bot, undefined);
  assert.equal(guard.normalizeWidgetSettings('junk').size, 'normal');
  // Over-cap stored image never renders, so it is dropped at parse.
  const huge = guard.normalizeWidgetSettings({ avatarUrl: 'x'.repeat(2_000_001) });
  assert.equal(huge.avatarUrl, '');
});

test('lead capture: only explicit off turns it off', () => {
  assert.equal(guard.botLeadCaptureField(false), false);
  assert.equal(guard.botLeadCaptureField('false'), false);
  assert.equal(guard.botLeadCaptureField(0), false);
  assert.equal(guard.botLeadCaptureField(true), true);
  assert.equal(guard.botLeadCaptureField(undefined), true);
  assert.equal(guard.botLeadCaptureField('junk'), true);
  assert.equal(guard.botTextField(42, 'fallback'), 'fallback');
  assert.equal(guard.botTextField('kept', 'fallback'), 'kept');
  assert.equal(guard.parseBotSettings(undefined), undefined);
  assert.equal(guard.parseBotSettings({ leadCapture: true }).leadCapture, true);
});

test('legacy saved select value stays visible and selectable', () => {
  const opts = guard.selectOptionsWithSaved(['Instant', '1 Second'], '3 Seconds');
  assert.deepEqual(opts[2], { value: '3 Seconds', label: '3 Seconds (saved)' });
  assert.equal(guard.selectOptionsWithSaved(['Instant'], 'Instant').length, 1);
  assert.equal(guard.selectOptionsWithSaved(['Instant'], '').length, 1);
});

// ---- wiring ----

test('both real-mode mappers sanitise through the shared normaliser', () => {
  for (const src of [data, realData]) {
    assert.ok(src.includes('return normalizeWidgetSettings(raw);'));
    assert.ok(!src.includes('o.bot as WidgetSettings') && !src.includes('w.bot as WidgetSettings'));
  }
});

test('studio initial bot/widget state is normalised', () => {
  assert.ok(studio.includes("normalizeWidgetSettings(dv('widget', a.widget))"));
  assert.ok(studio.includes("botLeadCaptureField(dv('botLeadCapture'"));
  assert.ok(studio.includes("dvt('botOfflineMessage'"));
  assert.ok(studio.includes('selectOptionsWithSaved(WAIT_TIMES, botWaitTime)'));
  assert.ok(studio.includes('selectOptionsWithSaved(ANSWER_STYLES, botAnswerStyle)'));
});

test('auto-fill is honest, uses edited business name; save race closed', () => {
  assert.ok(studio.includes('Add the business website above to autofill from it.'));
  assert.ok(studio.includes("suggestGoal(industry, previewBusinessName, 'chat')"));
  assert.ok(studio.includes('<button className="btn ghost" disabled={savingStudio} onClick={cancelBotBuilder}>Cancel</button>'));
  assert.ok(studio.includes("{savingStudio ? 'Saving…' : 'Save'}"));
});

test('avatar/icon upload: read errors surface, no stale-closure revert', () => {
  assert.ok(studio.includes('That avatar file could not be read'));
  assert.ok(studio.includes('That icon file could not be read'));
  assert.ok(studio.includes('setWidget((w) => ({ ...w, avatarUrl: String(reader.result) }))'));
  assert.ok(studio.includes('setWidget((w) => ({ ...w, iconUrl: String(reader.result) }))'));
});

test('builder a11y: pressed state, tab arrow keys, preview ellipsis', () => {
  assert.ok(studio.includes('aria-pressed={widget.size === s}'));
  assert.ok(studio.includes("aria-pressed={widget.position !== 'left'}"));
  assert.ok(studio.includes("['ArrowRight', 'ArrowLeft', 'Home', 'End']"));
  assert.ok(styles.includes('.bot-preview-chat-title strong, .bot-preview-chat-title small { overflow: hidden; white-space: nowrap; text-overflow: ellipsis; }'));
});

test('embed Escape works offline; loader retry keeps focus in panel', () => {
  assert.ok(chatWidget.includes("window.addEventListener('keydown', onKey)"));
  assert.ok(chatWidget.includes('if (!fill) return;'));
  assert.ok(chatWidget.includes('agent.widget ?? DEFAULT_WIDGET'));
  assert.ok(loader.includes('if (frame.focus) frame.focus();'));
});
