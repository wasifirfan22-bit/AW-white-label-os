// Gap-hunt 2026-12-23ab (batch A): modal initial focus.
// Confirmed gap: useModalFocus put initial focus on the overlay div
// itself for all four modals (Bot Builder, Data fields, Choose an
// app, Dialer). Typing in the Dialer / app search went nowhere until
// a click or Tab, and a screen reader landed on a bare overlay.
// A generic "first focusable" fix would be worse: Bot Builder's first
// button is Auto-Fill and the Dialer's is Close, so a stray Enter
// would fire them. Fix: marked primary control (Dialer number, app
// search) > heading tabIndex={-1} (Data fields, Bot Builder) > first
// focusable > overlay. Trap, Escape-via-Cancel and focus restore are
// unchanged; heading focus counts as outside the Tab stops, so Tab
// enters at the first control and Shift+Tab at the last.
// Also: the three studio modals duplicated their h2 text in
// aria-label; they now use aria-labelledby pointing at that heading
// (single source). The Dialer keeps aria-label — it names the
// business too and duplicates no heading.
// Run: node --test tests/gap-hunt-2026-12-23ab.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { pickInitialFocusIndex, nextTrapIndex } from '../src/lib/useModalFocus.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const hook = read('src/lib/useModalFocus.ts');
const studio = read('src/components/AgentStudio.tsx');
const dialer = read('src/components/Dialer.tsx');
const count = (src, needle) => src.split(needle).length - 1;

const cand = (over = {}) => ({
  marked: false, heading: false, focusable: false,
  visible: true, disabled: false, ...over,
});

test('initial focus priority: marked > heading > first focusable > overlay', () => {
  // Dialer shape: Close button, marked number input, keypad.
  assert.equal(pickInitialFocusIndex([
    cand({ focusable: true }),
    cand({ marked: true, focusable: true }),
    cand({ focusable: true }),
  ]), 1);
  // Bot Builder shape: heading, Auto-Fill, tabs — heading wins, so a
  // stray Enter cannot fire Auto-Fill.
  assert.equal(pickInitialFocusIndex([
    cand({ heading: true }),
    cand({ focusable: true }),
    cand({ focusable: true }),
  ]), 0);
  // Marked beats heading even when the heading comes first (app modal).
  assert.equal(pickInitialFocusIndex([
    cand({ heading: true }),
    cand({ marked: true, focusable: true }),
  ]), 1);
  // No marker/heading: first focusable; nothing usable: overlay (-1).
  assert.equal(pickInitialFocusIndex([cand(), cand({ focusable: true })]), 1);
  assert.equal(pickInitialFocusIndex([cand(), cand()]), -1);
  assert.equal(pickInitialFocusIndex([]), -1);
});

test('hidden or disabled candidates never receive initial focus', () => {
  assert.equal(pickInitialFocusIndex([
    cand({ marked: true, focusable: true, visible: false }),
    cand({ heading: true }),
  ]), 1);
  assert.equal(pickInitialFocusIndex([
    cand({ marked: true, focusable: true, disabled: true }),
    cand({ focusable: true }),
  ]), 1);
  assert.equal(pickInitialFocusIndex([
    cand({ heading: true, visible: false }),
    cand({ focusable: true }),
  ]), 1);
});

test('heading focus still traps: Tab enters first, Shift+Tab last', () => {
  // Heading is tabIndex -1, so it is not among the trap items and the
  // handler sees current === -1.
  assert.equal(nextTrapIndex(4, -1, false), 0);
  assert.equal(nextTrapIndex(4, -1, true), 3);
});

test('hook wiring: candidates, fallback, caret, trap/Escape/restore intact', () => {
  assert.ok(hook.includes("'[data-modal-initial-focus], h1[tabindex=\"-1\"], h2[tabindex=\"-1\"], ${FOCUSABLE_SELECTOR}'")
    || hook.includes('`[data-modal-initial-focus], h1[tabindex="-1"], h2[tabindex="-1"], ${FOCUSABLE_SELECTOR}`'));
  assert.ok(hook.includes("marked: el.hasAttribute('data-modal-initial-focus')"));
  // Overlay is only the last-resort fallback now.
  assert.ok(hook.includes('?? container;'));
  assert.ok(!hook.includes('container.focus({ preventScroll: true });'));
  assert.ok(hook.includes('initial.focus({ preventScroll: true });'));
  // Prefilled text fields take typing at the end, selection-safe types only.
  assert.ok(hook.includes("['', 'text', 'tel', 'search', 'url', 'password'].includes(initial.type)"));
  assert.ok(hook.includes('initial.setSelectionRange(end, end);'));
  // Unchanged contract: Escape via Cancel handler, capture-phase trap,
  // focus back to the opener.
  assert.ok(hook.includes("if (e.key === 'Escape')"));
  assert.ok(hook.includes('escapeRef.current();'));
  assert.ok(hook.includes("document.addEventListener('keydown', onKeyDown, true)"));
  assert.ok(hook.includes('if (opener && document.contains(opener)) opener.focus({ preventScroll: true });'));
});

test('studio modals: labelled by heading, heading focusable, no aria-label copy', () => {
  for (const [name, title] of [
    ['data', 'What to Collect During the Call'],
    ['app', 'Choose an app'],
    ['bot', 'Bot Builder'],
    ['number', 'Connect existing number'],
  ]) {
    assert.ok(studio.includes(
      `role="dialog" aria-modal="true" aria-labelledby={modalTitleId('${name}')}`), name);
    assert.ok(studio.includes(
      `<h2 id={modalTitleId('${name}')} tabIndex={-1}>${title}</h2>`), title);
    assert.ok(!studio.includes(`aria-label="${title}"`), `duplicate aria-label: ${title}`);
  }
  assert.equal(count(studio, 'useModalFocus<HTMLDivElement>('), 4);
  // Only the app search is a marked primary control in the studio;
  // Auto-Fill and the checkboxes are not marked.
  assert.equal(count(studio, 'data-modal-initial-focus'), 1);
  const search = studio.slice(studio.indexOf('aria-label="Search apps"'));
  assert.ok(search.startsWith('aria-label="Search apps"\n              data-modal-initial-focus'));
});

test('dialer: number field is the marked primary control, label kept', () => {
  assert.equal(count(dialer, 'data-modal-initial-focus'), 1);
  const number = dialer.slice(dialer.indexOf('aria-label="Number to call"'));
  assert.ok(number.startsWith('aria-label="Number to call"\n          data-modal-initial-focus'));
  // Close stays unmarked and the dialog label still names the business.
  assert.ok(dialer.includes('aria-label={`Dialer — ${businessName}`}'));
  assert.ok(dialer.includes('useModalFocus<HTMLDivElement>(true, onClose)'));
});
