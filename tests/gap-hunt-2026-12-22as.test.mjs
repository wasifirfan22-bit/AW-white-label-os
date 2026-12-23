// Gap-hunt 2026-12-22as: chatbot editability deep re-audit.
// Confirmed gaps (probe/trace, no live claim):
// 1. Bot Builder modal preview greeting fell back to the OLD saved
//    greeting when the seller cleared the greeting field, while
//    buildAgent saves greeting = firstMessage (''), so visitors get
//    the default — preview diverged from the published widget and
//    from the Chat Settings note under the field.
// 2. ChatWidget launcher always showed the icon mark, while the
//    client-site loader (public/widget.js) and the Bot Builder
//    preview show the avatar when one is set — seller's avatar
//    choice never appeared on the in-app launcher/preview fab.
// 3. Studio draft autosave was debounce-only (300ms, cleanup cleared
//    the timer): editing then immediately clicking Back / closing
//    the tab lost the last edits, despite draft-restore promising
//    navigation/reload safety. Latest draft now flushes on unmount
//    and pagehide, without resurrecting a just-saved draft or
//    keeping a just-cancelled Bot Builder edit.
// Run: node --test tests/gap-hunt-2026-12-22as.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { DEFAULT_GREETING, widgetGreeting } from '../src/lib/chatbot.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const studio = read('src/components/AgentStudio.tsx');
const widget = read('src/components/ChatWidget.tsx');
const loader = read('public/widget.js');
const styles = read('src/styles.css');

test('cleared greeting previews the default visitors will see', () => {
  // What buildAgent persists for a cleared greeting, and what the
  // widget then shows:
  assert.ok(studio.includes('greeting: firstMessage'), 'save persists greeting = firstMessage');
  assert.equal(widgetGreeting({ firstMessage: '', greeting: '' }), DEFAULT_GREETING);
  // The modal preview must not resurrect the old saved greeting:
  assert.ok(studio.includes('widgetGreeting({ firstMessage })'), 'modal preview uses unsaved greeting only');
  assert.ok(!studio.includes('greeting: a.greeting'), 'no saved-greeting fallback in preview');
  // A typed greeting still previews verbatim:
  assert.equal(widgetGreeting({ firstMessage: 'Salaam! Kaise madad karun?' }), 'Salaam! Kaise madad karun?');
});

test('launcher shows the avatar like the client-site loader', () => {
  // Loader rule being mirrored: avatar wins, then uploaded icon, then mark.
  assert.ok(loader.includes("var markImg = avatarUrl || (iconAttr === 'upload' ? iconUrl : '');"), 'loader avatar-first rule');
  assert.ok(widget.includes('className="widget-fab-avatar"'), 'fab renders avatar image');
  assert.ok(widget.includes('safeWidgetImageUrl(w.avatarUrl)'), 'fab avatar goes through the safe-image gate');
  assert.ok(widget.includes('<WidgetIconMark icon={w.icon} iconUrl={w.iconUrl} />'), 'icon mark remains the no-avatar fallback');
  assert.ok(styles.includes('.widget-fab-avatar'), 'fab avatar styled');
});

test('studio draft flushes on leave, not only after the debounce', () => {
  assert.ok(studio.includes('studioDraftRef.current = draft;'), 'latest draft kept in a ref');
  assert.ok(studio.includes("window.addEventListener('pagehide', flush);"), 'pagehide flush');
  assert.ok(studio.includes('hasUnsavedRef.current = hasUnsavedChanges;'), 'unsaved state mirrored for the flush');
  // Guard: flush only with unsaved changes or an existing draft, so a
  // just-saved studio does not resurrect its cleared draft and a
  // just-cancelled edit overwrites its autosaved draft.
  assert.ok(
    studio.includes('if (studioDraftRef.current && (hasUnsavedRef.current || loadStudioDraft(a.id)))'),
    'flush guard',
  );
  assert.ok(studio.includes('clearStudioDraft(a.id);'), 'save still clears the draft');
});
