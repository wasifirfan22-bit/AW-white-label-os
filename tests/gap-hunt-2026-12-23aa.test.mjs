// Gap-hunt 2026-12-23aa (batch B): AgentStudio / Bot Builder tab
// accessibility + modal Escape re-check.
// Confirmed gaps:
// 1. Neither tablist paired tabs with panels: no tab ids, no
//    aria-controls, no role="tabpanel" / aria-labelledby anywhere,
//    and no roving tabIndex (every tab was a Tab stop).
// 2. Studio tabs had no Arrow/Home/End keyboard navigation at all
//    (Bot Builder tabs already did — now both share one handler).
// 3. Escape bypassed the disabled-during-save Bot Builder Cancel:
//    it restored the snapshot and closed the modal under a running
//    save, so local fields reverted while the server kept the edit.
// Verified already-correct (asserted so they stay): all three modals
// carry role="dialog" + aria-modal + aria-labelledby, and useModalFocus
// moves focus in, traps Tab, routes Escape through Cancel, and
// returns focus to the opener.
// Run: node --test tests/gap-hunt-2026-12-23aa.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const studio = read('src/components/AgentStudio.tsx');
const modalFocus = read('src/lib/useModalFocus.ts');
const count = (src, needle) => src.split(needle).length - 1;

const STUDIO_TABS = ['agent', 'sms', 'integrations', 'knowledge', 'chatbot',
  'conversations', 'leads', 'contacts', 'analysis', 'connect'];
const BOT_TABS = ['setup', 'goals', 'settings', 'appearance'];

test('both tablists share the WAI keyboard handler (arrows wrap, Home/End)', () => {
  assert.equal(count(studio, 'onKeyDown={onTabListKeyDown}'), 2);
  assert.ok(studio.includes("['ArrowRight', 'ArrowLeft', 'Home', 'End']"));
  assert.ok(studio.includes("const next = e.key === 'Home' ? 0"));
  assert.ok(studio.includes(': e.key === \'End\' ? tabs.length - 1'));
  // Automatic activation, same as click.
  assert.ok(studio.includes('tabs[next].focus();'));
  assert.ok(studio.includes('tabs[next].click();'));
  // The old Bot-only inline handler is gone (one implementation).
  assert.equal(count(studio, "querySelectorAll<HTMLButtonElement>('[role=\"tab\"]')"), 1);
});

test('tabs: stable ids, selected-only aria-controls, roving tabIndex', () => {
  assert.ok(studio.includes("const tabIdBase = useId().replace(/:/g, '');"));
  assert.ok(studio.includes('id={studioTabId(t.tab)}'));
  assert.ok(studio.includes('id={botTabId(tab)}'));
  // Only the selected panel is rendered, so only the selected tab
  // carries aria-controls (no dangling IDREF).
  assert.ok(studio.includes('aria-controls={studioTab === t.tab ? studioPanelId(t.tab) : undefined}'));
  assert.ok(studio.includes('aria-controls={botTab === tab ? botPanelId(tab) : undefined}'));
  assert.ok(studio.includes('tabIndex={studioTab === t.tab ? 0 : -1}'));
  assert.ok(studio.includes('tabIndex={botTab === tab ? 0 : -1}'));
  assert.equal(count(studio, 'aria-selected={studioTab === t.tab}'), 1);
  assert.equal(count(studio, 'aria-selected={botTab === tab}'), 1);
});

test('every studio tab has a labelled tabpanel', () => {
  for (const tab of STUDIO_TABS) {
    assert.ok(
      studio.includes(`role="tabpanel" id={studioPanelId('${tab}')} aria-labelledby={studioTabId('${tab}')} tabIndex={0}`),
      `missing studio tabpanel for ${tab}`,
    );
  }
});

test('every Bot Builder tab has a labelled tabpanel', () => {
  for (const tab of BOT_TABS) {
    assert.ok(
      studio.includes(`role="tabpanel" id={botPanelId('${tab}')} aria-labelledby={botTabId('${tab}')} tabIndex={0}`),
      `missing bot tabpanel for ${tab}`,
    );
  }
  // 10 studio + 4 bot panels, no more, no fewer.
  assert.equal(count(studio, 'role="tabpanel"'), 14);
});

test('Escape cannot cancel Bot Builder under a running save', () => {
  const cancel = studio.slice(studio.indexOf('const cancelBotBuilder'));
  assert.ok(cancel.startsWith(
    "const cancelBotBuilder = () => {\n    if (savingRef.current) { setMsg('Save is already in progress — one moment.'); return; }",
  ));
  // savingRef is declared once, before the cancel handlers that use it.
  assert.equal(count(studio, 'const savingRef = useRef(false);'), 1);
  assert.ok(studio.indexOf('const savingRef = useRef(false);')
    < studio.indexOf('const cancelBotBuilder'));
  // Cancel button stays disabled during save (previous wave).
  assert.ok(studio.includes('<button className="btn ghost" disabled={savingStudio} onClick={cancelBotBuilder}>Cancel</button>'));
});

test('modal semantics + focus contract stay intact', () => {
  for (const name of ['data', 'app', 'bot', 'number']) {
    assert.ok(studio.includes(`role="dialog" aria-modal="true" aria-labelledby={modalTitleId('${name}')}`), name);
  }
  assert.equal(count(studio, 'useModalFocus<HTMLDivElement>('), 4);
  // Focus in, trap, Escape via Cancel handler, focus back to opener.
  assert.ok(modalFocus.includes('initial.focus({ preventScroll: true });'));
  assert.ok(modalFocus.includes("if (e.key === 'Escape')"));
  assert.ok(modalFocus.includes('escapeRef.current();'));
  assert.ok(modalFocus.includes('if (opener && document.contains(opener)) opener.focus({ preventScroll: true });'));
});
