import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
// Light sidebar: background light AND inactive labels dark (screen defect 2026-12-24)
const tail = css.slice(css.indexOf('Reference-simple pass'));
assert.ok(tail.includes('.side-nav, .ai-home-side { background: #f7f7f8; color: var(--ink); }'), 'light sidebar bg with dark base text');
assert.ok(/\.side-item \{[^}]*color: #3f3f46;/.test(tail), 'inactive side-item label dark on light bg');
assert.ok(tail.includes('.side-item:hover { background: #ececef; color: var(--ink); }'), 'hover readable');
assert.ok(tail.includes('background: #111 !important; color: #fff !important;'), 'active item white on black');
assert.ok(tail.includes('.side-brand-meta strong { color: var(--ink); }'), 'brand name dark');
assert.ok(tail.includes('.side-section { font-size: 10.5px; margin: 14px 4px 4px; color: var(--muted); }'), 'section label readable');
assert.ok(tail.includes('.ai-history-item { color: #3f3f46; }'), 'AI home history label dark');
assert.ok(!/\.side-item \{[^}]*color: rgba\(255,255,255/.test(tail), 'no white inactive label in light pass');
console.log('sidebar contrast ok');
