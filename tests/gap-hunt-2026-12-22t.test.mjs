// Gap-hunt 2026-12-22t (angle B): AI Home + global styles + index.html
// accessibility / ease-at-scale audit. Confirmed gaps fixed:
//  1. No global button/link :focus-visible style (only named classes) —
//     most controls relied on the UA outline, near-invisible on the
//     dark AI Home surfaces.
//  2. prefers-reduced-motion covered landing/orbs/call screen but not
//     the AI Home mic pulse (.ai-mic.listening) or typing dots.
//  3. Small-text contrast under AA 4.5:1 on dark: 11px CHATS label
//     white .42 (~4.0:1) and AI Home input placeholder white .42.
//  4. Long ask chats never scrolled: transcript has no inner scroll
//     (max-height:none) and nothing scrolled the page, so new replies
//     landed below the fold.
//  5. A throw from askSellerAssistant stranded asking=true forever
//     (send disabled, no reply) — now caught, offline answer shows.
//  6. Finder/build follow-up send buttons lacked disabled={asking}
//     (hero + ask forms had it); submitPrompt already guarded.
//  7. Screen-reader state missing: industry pill selected, active chat
//     in history, GuidedBuilder error, website-read note, finder copy
//     feedback were visual-only.
//  8. index.html had no <noscript> — JS-off visitors got a blank page.
// Audit passes locked in: AI Home inputs all aria-labelled, prompt +
// guided drafts autosaved, muted #6b7280 on white passes AA, ask
// bubbles pre-wrap, history list scrolls.
// Run: node --test tests/gap-hunt-2026-12-22t.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const ai = read('src/views/AIHome.tsx');
const css = read('src/styles.css');
const html = read('index.html');

test('global keyboard focus is visible, with a light colour on dark AI Home', () => {
  assert.match(css, /button:focus-visible, a:focus-visible, \[tabindex\]:focus-visible \{\s*outline: 2px solid #4f46e5;/);
  assert.match(css, /\.ai-home-side button:focus-visible, \.ai-home-main button:focus-visible/);
  assert.match(css, /outline-color: #a5b4fc;/);
});

test('reduced motion stops AI Home mic pulse and typing dots', () => {
  const block = css.slice(css.indexOf('Gap-hunt 2026-12-22t'));
  assert.match(block, /@media \(prefers-reduced-motion: reduce\) \{\s*\.ai-mic\.listening, \.ai-typing span \{ animation: none !important; \}/);
});

test('CHATS label and AI Home placeholder meet AA small-text contrast', () => {
  const block = css.slice(css.indexOf('Gap-hunt 2026-12-22t'));
  assert.match(block, /\.ai-home-today \{ color: rgba\(255,255,255,\.58\); \}/);
  assert.match(block, /\.ai-home-main \.ai-input-bar input::placeholder \{ color: rgba\(255,255,255,\.55\); \}/);
});

test('long ask chat scrolls the newest message into view', () => {
  assert.match(ai, /askEndRef\.current\?\.scrollIntoView\(\{ block: 'end' \}\)/);
  assert.match(ai, /<div ref=\{askEndRef\} aria-hidden="true" \/>/);
});

test('a throwing assistant call cannot strand asking=true', () => {
  assert.match(ai, /try \{\s*ai = await askSellerAssistant\(text, \{/);
  assert.match(ai, /\} catch \{ ai = null; \}/);
});

test('every AI Home send button is disabled while asking', () => {
  const sends = ai.match(/<button type="submit" className="ai-send"[^>]*>/g) ?? [];
  assert.equal(sends.length, 4);
  for (const s of sends) assert.match(s, /disabled=\{asking\}/, s);
});

test('selected/active/feedback states are exposed to screen readers', () => {
  assert.match(ai, /aria-pressed=\{industry === i\.name\}/);
  assert.match(ai, /aria-current=\{activeId === c\.id \? 'true' : undefined\}/);
  assert.ok((ai.match(/className="err" role="alert"/g) ?? []).length >= 1);
  assert.equal((ai.match(/className="muted small" role="status" style=\{\{ overflowWrap: 'anywhere' \}\}>\{webNote\}/g) ?? []).length, 1);
  assert.match(ai, /role=\{copiedIsError \? 'alert' : 'status'\}>\{copied\}/);
});

test('index.html explains itself when JavaScript is off', () => {
  assert.match(html, /<noscript>.*needs JavaScript enabled/s);
});

test('audit passes stay: labelled inputs, draft autosave, pre-wrap bubbles', () => {
  for (const label of ['Business name', 'Agent name', 'Ask a follow-up']) {
    assert.ok(ai.includes(`aria-label="${label}"`), label);
  }
  assert.match(ai, /aw-ai-home-prompt:/);
  assert.match(css, /\.ai-ask-transcript \.bubble \{[^}]*white-space: pre-wrap;/);
  assert.match(css, /\.ai-history \{[^}]*overflow-y: auto;/);
});
