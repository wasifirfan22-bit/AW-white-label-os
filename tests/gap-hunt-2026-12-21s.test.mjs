// Gap-hunt wave 2026-12-21s: modal Escape/focus trap, dialer
// short-viewport clip, mobile touch targets / iOS input zoom /
// 100dvh + safe-area.
// Run: node tests/gap-hunt-2026-12-21s.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nextTrapIndex, FOCUSABLE_SELECTOR } from '../src/lib/useModalFocus.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const studio = read('src/components/AgentStudio.tsx');
const dialer = read('src/components/Dialer.tsx');
const hook = read('src/lib/useModalFocus.ts');
const css = read('src/styles.css');
const indexHtml = read('index.html');

check('trap index wraps both ways and handles escaped focus', () => {
  assert.equal(nextTrapIndex(3, 2, false), 0);
  assert.equal(nextTrapIndex(3, 0, true), 2);
  assert.equal(nextTrapIndex(3, 1, false), 2);
  assert.equal(nextTrapIndex(3, -1, false), 0);
  assert.equal(nextTrapIndex(3, -1, true), 2);
  assert.equal(nextTrapIndex(0, -1, false), -1);
  assert.match(FOCUSABLE_SELECTOR, /button:not\(\[disabled\]\)/);
});

check('hook: Escape, initial focus, trap, focus return to opener', () => {
  assert.match(hook, /e\.key === 'Escape'/);
  assert.match(hook, /escapeRef\.current\(\)/);
  assert.match(hook, /initial\.focus\(\{ preventScroll: true \}\)/);
  assert.match(hook, /document\.addEventListener\('keydown', onKeyDown, true\)/);
  assert.match(hook, /opener\.focus\(\{ preventScroll: true \}\)/);
});

check('all three Studio modals trap focus; Escape = Cancel snapshot restore', () => {
  assert.match(studio, /useModalFocus<HTMLDivElement>\(showDataModal, cancelDataModal\)/);
  assert.match(studio, /useModalFocus<HTMLDivElement>\(appModal, \(\) => setAppModal\(false\)\)/);
  assert.match(studio, /useModalFocus<HTMLDivElement>\(botOpen, cancelBotBuilder\)/);
  // Cancel buttons and Escape share the exact same handlers.
  assert.match(studio, /onClick=\{cancelDataModal\}>Cancel</);
  assert.match(studio, /onClick=\{cancelBotBuilder\}>Cancel</);
  assert.match(studio, /if \(dataSnapshot\) setFields\(dataSnapshot\)/);
  assert.match(studio, /setWidget\(botSnapshot\.widget as typeof widget\)/);
  for (const ref of ['dataModalRef', 'appModalRef', 'botModalRef']) {
    assert.match(studio, new RegExp(`ref=\\{${ref}\\} tabIndex=\\{-1\\}`));
  }
  assert.equal((studio.match(/aria-modal="true"/g) || []).length, 4);
  assert.match(studio, /useModalFocus<HTMLDivElement>\(showNumberModal/);
});

check('dialer is a real modal: aria-modal, Escape closes, focus trapped', () => {
  assert.match(dialer, /aria-modal="true"/);
  assert.match(dialer, /useModalFocus<HTMLDivElement>\(true, onClose\)/);
  assert.match(dialer, /ref=\{dialerRef\} tabIndex=\{-1\}/);
});

check('dialer cannot clip on a short viewport; modal top padding shrinks', () => {
  assert.match(css, /\.dialer-card \{ max-height: calc\(100dvh - 32px\); overflow-y: auto; \}/);
  assert.match(css, /@media \(max-height: 600px\) \{\s*\.modal-overlay \{ padding-top: 12px; \}/);
});

check('mobile inputs are 16px (no iOS focus zoom), desktop untouched', () => {
  const mobile = css.slice(css.lastIndexOf('@media (max-width: 720px)'));
  assert.match(mobile, /\.table select,\s*\.ai-input-bar input,\s*\.ai-home-main \.ai-input-bar input \{ font-size: 16px; \}/);
});

check('mobile touch targets reach 44px without touching desktop sidebar fit', () => {
  const mobile = css.slice(css.lastIndexOf('@media (max-width: 720px)'));
  assert.match(mobile, /\.btn, \.btn\.small, \.tab, \.chip, \.mode-tab, \.check-item \{ min-height: 44px; \}/);
  assert.match(mobile, /\.side-item \{ min-height: 44px; \}/);
  assert.match(mobile, /\.widget-close \{ width: 44px; height: 44px; \}/);
  // The 44px rules live only inside the <=720px block appended last.
  assert.ok(!css.slice(0, css.lastIndexOf('@media (max-width: 720px)')).includes('min-height: 44px'));
});

check('widget/checkout use dvh + safe-area; viewport-fit enables insets', () => {
  assert.match(css, /\.widget-box \{ height: min\(540px, calc\(100dvh - 40px\)\); bottom: calc\(14px \+ env\(safe-area-inset-bottom\)\)/);
  assert.match(css, /\.widget-box\.size-large \{ height: min\(640px, calc\(100dvh - 40px\)\); \}/);
  assert.match(css, /\.checkout-page \{ min-height: calc\(100dvh - 40px\); \}/);
  assert.match(indexHtml, /viewport-fit=cover/);
});

console.log(`\n${passed} checks passed`);
