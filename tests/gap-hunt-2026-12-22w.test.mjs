// Gap-hunt 2026-12-22w (batch A): chatbot editability deep re-audit.
// Confirmed gaps fixed:
//  1. Junk saved custom colour painted the in-app widget transparent
//     (white text) while widget.js fell back to #111111; a light
//     custom colour made white header/launcher text unreadable.
//  2. dots/stack icons exist in widget+embed but were not selectable
//     in Bot Builder; a saved dots/stack showed no selected button.
//  3. Avatar/uploaded icon could never be removed, the avatar file
//     input never reset (same file could not be re-picked), and there
//     was no https URL field — uploads are data URLs the embed
//     snippet deliberately does not carry to client websites.
//  4. Blank business name was silently ignored on save; a junk
//     website was stored and the live preview stayed disabled with
//     no reason. Bot fields had no length caps.
//  5. No unsaved-changes signal: draft autosave looked like saving.
//  6. Cleared bot name rendered a blank widget header in preview.
// Run: node --test tests/gap-hunt-2026-12-22w.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { safeWidgetColor, widgetTextOnColor } from '../src/lib/chatbot.ts';
import { buildEmbedSnippet } from '../src/lib/embedSnippet.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const studio = read('src/components/AgentStudio.tsx');
const widget = read('src/components/ChatWidget.tsx');

test('safeWidgetColor only passes plain hex, like widget.js', () => {
  assert.equal(safeWidgetColor('#0e7490'), '#0e7490');
  assert.equal(safeWidgetColor('#abc'), '#abc');
  assert.equal(safeWidgetColor('#11223344'), '#11223344');
  assert.equal(safeWidgetColor('red'), '#111111');
  assert.equal(safeWidgetColor('not-a-color'), '#111111');
  assert.equal(safeWidgetColor(''), '#111111');
  assert.equal(safeWidgetColor(undefined), '#111111');
  assert.equal(safeWidgetColor(' #fff '), '#fff');
});

test('widgetTextOnColor picks dark text on light colours', () => {
  assert.equal(widgetTextOnColor('#ffffff'), '#111111');
  assert.equal(widgetTextOnColor('#facc15'), '#111111');
  assert.equal(widgetTextOnColor('#fff'), '#111111');
  assert.equal(widgetTextOnColor('#111111'), '#ffffff');
  assert.equal(widgetTextOnColor('#6d28d9'), '#ffffff');
  assert.equal(widgetTextOnColor('junk'), '#ffffff');
});

test('embed snippet never carries a junk colour', () => {
  const s = buildEmbedSnippet({
    base: 'https://example.com/', agentId: 'a1', businessName: 'Biz',
    widget: { size: 'normal', icon: 'bubbles', avatarUrl: '', shade: 'junk', theme: 'Custom', customColor: 'not-a-color', position: 'right' },
    testLink: 'https://example.com/#/test/a1',
  });
  assert.ok(s.includes('data-color="#111111"'), s);
});

test('chat widget paints sanitised colour with readable text', () => {
  assert.match(widget, /const shade = safeWidgetColor\(widgetThemeColor\(w\)\);/);
  assert.match(widget, /const shadeText = widgetTextOnColor\(shade\);/);
  assert.match(widget, /fabStyle: React\.CSSProperties = \{ background: shade, color: shadeText \}/);
  assert.match(widget, /widget-head" style=\{\{ background: shade, color: shadeText \}\}/);
});

test('cleared bot name falls back instead of a blank header', () => {
  assert.match(widget, /const displayName = String\(agent\.name \?\? ''\)\.trim\(\) \|\| 'Your assistant';/);
  assert.match(widget, /<strong>\{displayName\}<\/strong>/);
});

test('all six widget icons are selectable in Bot Builder', () => {
  assert.match(studio, /\['doodle', 'bubbles', 'dots', 'stack', 'phone', 'upload'\] as WidgetIcon\[\]/);
  assert.match(studio, /ic === 'dots' \? 'Dots' : ic === 'stack' \? 'Stack'/);
});

test('avatar and uploaded icon can be removed and set by https URL', () => {
  assert.match(studio, /Remove avatar/);
  assert.match(studio, /Remove uploaded icon/);
  assert.match(studio, /aria-label="Avatar image URL"/);
  assert.match(studio, /aria-label="Icon image URL"/);
  assert.match(studio, /only an https URL can travel in the website embed snippet/);
  assert.match(studio, /!httpsImageUrl\(widget\.avatarUrl\)/);
  // Avatar file input resets so the same file can be re-picked.
  assert.match(studio, /onAvatarFile\(e\.target\.files\?\.\[0\]\); e\.target\.value = '';/);
});

test('blank business name and junk website are refused before save', () => {
  assert.match(studio, /function validateStudioEdits\(\): string \| null \{/);
  assert.match(studio, /Business Name is required/);
  assert.match(studio, /botWebsite\.trim\(\) && !savedWebsiteUrl\(botWebsite\)/);
  assert.match(studio, /const invalid = validateStudioEdits\(\);\s*\n\s*if \(invalid\) \{ setMsg\(invalid\); return false; \}/);
  assert.match(studio, /const problem = validateForPublish\(\) \|\| validateStudioEdits\(\);/);
});

test('bot builder fields are length-capped', () => {
  for (const cap of ['maxLength={STUDIO_CAPS.name}', 'maxLength={STUDIO_CAPS.botAdditionalInfo}', 'maxLength={STUDIO_CAPS.website}']) {
    assert.ok(studio.includes(cap), cap);
  }
  assert.match(studio, /value=\{botWebsite\} maxLength=\{STUDIO_CAPS\.website\} inputMode="url"/);
});

test('empty greeting/offline message explain the default', () => {
  assert.match(studio, /Greeting is empty — visitors will see the default/);
  assert.match(studio, /Offline message is empty — visitors will see the default away message/);
});

test('unsaved changes are visible beside Save and clear on save', () => {
  assert.match(studio, /const hasUnsavedChanges = currentSnapshot !== lastSavedSnapshot;/);
  assert.match(studio, /Unsaved changes — the live widget still uses the saved settings/);
  assert.equal((studio.match(/setLastSavedSnapshot\(currentSnapshot\);/g) || []).length, 2);
});
