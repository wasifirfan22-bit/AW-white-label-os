// Gap-hunt 2026-12-22 wave B (chatbot editability + brain):
// 1. Collection language is sticky — short field answers ("Ali", a
//    phone number) used to flip a Roman Urdu booking to English.
// 2. Booking start + lead saved/failed replies mirror Urdu script /
//    Roman Urdu (were English-only).
// 3. Empty greeting: widget opened with an empty bubble while the
//    Bot Builder preview showed a fallback — one shared helper now.
// 4. Collection placeholder mirrors Urdu script too.
// Run: node tests/gap-hunt-2026-12-22b.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import {
  conversationLanguage, fieldPlaceholder, widgetGreeting, DEFAULT_GREETING,
  applyCollectionAnswer,
} from '../src/lib/chatbot.ts';
import { detectLanguageStyle } from '../src/lib/brain.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const widget = readFileSync(join(root, 'src/components/ChatWidget.tsx'), 'utf8');
const studio = readFileSync(join(root, 'src/components/AgentStudio.tsx'), 'utf8');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }

check('per-message detection really does flip on short answers (the bug)', () => {
  assert.equal(detectLanguageStyle('mujhe booking chahiye'), 'roman-urdu');
  assert.equal(detectLanguageStyle('Ali'), 'english');
  assert.equal(detectLanguageStyle('03001234567'), 'english');
});

check('conversation language stays Roman Urdu through name + phone answers', () => {
  assert.equal(conversationLanguage(['mujhe booking chahiye', 'Ali']), 'roman-urdu');
  assert.equal(conversationLanguage(['mujhe booking chahiye', 'Ali', '03001234567']), 'roman-urdu');
  assert.equal(conversationLanguage(['مجھے بکنگ چاہیے', 'Ali', '03001234567']), 'urdu-script');
  assert.equal(conversationLanguage(['I want to book', 'Ali']), 'english');
  assert.equal(conversationLanguage([]), 'english');
  // Newest definite style wins if the visitor switches script.
  assert.equal(conversationLanguage(['mujhe booking chahiye', 'مجھے بکنگ چاہیے']), 'urdu-script');
});

check('collection re-ask mirrors sticky lang, not the short answer', () => {
  const fields = [
    { key: 'name', label: 'Name', enabled: true },
    { key: 'phone', label: 'Phone Number', enabled: true },
  ];
  const turn = applyCollectionAnswer(fields, { name: 'Ali' }, 1, '123', { lang: 'roman-urdu' });
  assert.equal(turn.kind, 'invalid');
  assert.match(turn.error, /dobara likh dein/);
});

check('widget wires sticky lang into collection, prompts and lead texts', () => {
  assert.ok(widget.includes('conversationLanguage(texts)'), 'sticky helper used');
  assert.ok(widget.includes('applyCollectionAnswer(fields, collected, fieldIdx, text, { timezone: agent.timezone, lang })'), 're-ask lang passed');
  assert.ok(!widget.includes('detectLanguageStyle(text)'), 'no per-message flip left in widget');
  assert.match(widget, /ضرور، بکنگ کر دیتا ہوں/, 'urdu-script booking start');
  assert.match(widget, /Ho gaya! Aap ki details/, 'roman-urdu lead saved');
  assert.match(widget, /ہو گیا! آپ کی تفصیلات/, 'urdu-script lead saved');
  assert.match(widget, /Maazrat — aap ki details/, 'roman-urdu lead failed');
  assert.ok(widget.includes('fieldPlaceholder(currentField, chatLanguage())'), 'placeholder lang');
});

check('empty greeting falls back once, shared by widget and builder preview', () => {
  assert.equal(widgetGreeting({ firstMessage: '', greeting: '' }), DEFAULT_GREETING);
  assert.equal(widgetGreeting({ firstMessage: '  ', greeting: 'Salaam!' }), 'Salaam!');
  assert.equal(widgetGreeting({ firstMessage: 'Hello!', greeting: 'Salaam!' }), 'Hello!');
  assert.equal(widgetGreeting(null), DEFAULT_GREETING);
  assert.ok(widget.includes('widgetGreeting(agent)'), 'widget uses helper');
  // 2026-12-22as: preview takes the unsaved greeting only — clearing it
  // previews the default, not the old saved greeting.
  assert.ok(studio.includes('widgetGreeting({ firstMessage })'), 'builder preview uses helper');
});

check('collection placeholder mirrors urdu-script and roman-urdu', () => {
  const name = { key: 'name', label: 'Name', enabled: true };
  assert.match(fieldPlaceholder(name, 'urdu-script'), /نام/);
  assert.match(fieldPlaceholder(name, 'roman-urdu'), /naam/);
  assert.equal(fieldPlaceholder(name), 'Enter your name…');
});

console.log(`\n${passed}/6 checks passed`);
