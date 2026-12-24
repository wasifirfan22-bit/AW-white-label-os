import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
// Mobile top bar is light: hamburger + Advanced pill must be dark/readable
const tail = css.slice(css.indexOf('Mobile top-bar contrast fix'));
assert.ok(tail.length > 0, 'mobile top-bar contrast override present');
assert.ok(/\.side-hamburger, \.ai-hamburger \{[^}]*color: var\(--ink\);/.test(tail), 'hamburger icon dark on light top bar');
assert.ok(/\.side-hamburger, \.ai-hamburger \{[^}]*background: #fff;/.test(tail), 'hamburger background light, not white-on-white');
assert.ok(/\.side-hamburger, \.ai-hamburger \{[^}]*border: 1px solid var\(--line-dark\);/.test(tail), 'hamburger border visible');
assert.ok(tail.includes('.ai-advanced-btn { background: #111; color: #fff; border-color: #111; }'), 'Advanced pill black with white text');
assert.ok(!/\.side-hamburger[^{]*\{[^}]*color: #fff/.test(tail), 'no white hamburger icon in override');
assert.ok(!/\.ai-hamburger[^{]*\{[^}]*color: #fff/.test(tail), 'no white AI hamburger icon in override');
console.log('mobile topbar contrast ok');
