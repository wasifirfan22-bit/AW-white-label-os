// Gap-hunt wave 2026-12-21 (fifth run): Bot Builder modal covered the
// chatbot live preview, so greeting/theme/size/icon/position edits were
// invisible until Save + close. The modal now carries its own live
// mini-preview driven by the same unsaved state.
// Run: node tests/gap-hunt-2026-12-21e.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const studio = read('src/components/AgentStudio.tsx');
const css = read('src/styles.css');
const botSection = studio.slice(studio.indexOf("aria-labelledby={modalTitleId('bot')}"));

check('bot builder modal has a live preview beside the form', () => {
  assert.ok(botSection.includes('bot-builder-modal'));
  assert.ok(botSection.includes('bot-builder-layout'));
  assert.ok(botSection.includes('bot-builder-form'));
  assert.ok(botSection.includes('aria-label="Live preview of unsaved Bot Builder changes"'));
  assert.ok(botSection.includes('Unsaved changes show here at once'));
});

check('preview is driven by unsaved state, not the saved agent', () => {
  assert.ok(botSection.includes('widgetGreeting({ firstMessage'), 'greeting edit shows live');
  assert.ok(botSection.includes('widgetThemeColor(widget)'), 'theme colour shows live');
  assert.ok(botSection.includes("widget.position === 'left' ? 'pos-left' : 'pos-right'"), 'position shows live');
  assert.ok(botSection.includes('clampCustomWidth(widget.customWidth)'), 'custom width shows live, clamped');
  assert.ok(botSection.includes('botLeadCapture &&'), 'lead-capture toggle reflected');
  assert.ok(!botSection.includes('previewAgent'), 'preview must not read the saved/preview agent snapshot');
});

check('preview reuses the real widget icon and safe avatar handling', () => {
  assert.ok(studio.includes("import ChatWidget, { WidgetIconMark, safeWidgetImageUrl } from './ChatWidget';"));
  assert.ok(botSection.includes('<WidgetIconMark icon={widget.icon} iconUrl={widget.iconUrl}'));
  assert.ok(botSection.includes('safeWidgetImageUrl(widget.avatarUrl)'));
});

check('cancel/save behaviour unchanged around the preview', () => {
  // Cancel handler extracted to cancelBotBuilder (shared with Escape).
  assert.ok(studio.includes("setMsg('Bot Builder changes cancelled.');"));
  assert.ok(botSection.includes('onClick={cancelBotBuilder}>Cancel</button>'));
  assert.ok(botSection.includes('const saved = await save();'));
  assert.ok(botSection.includes('if (saved) { setBotSnapshot(null); setBotOpen(false); }'));
});

check('layout: split on desktop, stacked on narrow screens, no fixed overflow', () => {
  assert.ok(css.includes('.modal-card.bot-builder-modal { width: min(980px, 100%); }'));
  assert.ok(css.includes('grid-template-columns: minmax(0, 1fr) 340px'));
  assert.ok(css.includes('@media (max-width: 860px)'));
  assert.ok(css.includes('.bot-preview-chat { position: absolute;'));
  assert.ok(css.includes('max-width: calc(100% - 20px)'), 'large/custom chat cannot overflow the mock site');
});

console.log(`\n${passed} checks passed`);
