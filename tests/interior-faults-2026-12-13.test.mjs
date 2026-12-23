// Interior faults 2026-12-13 (screen-verified list): source checks.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const dash = readFileSync(join(root, 'src/views/Dashboard.tsx'), 'utf8');
const home = readFileSync(join(root, 'src/views/AIHome.tsx'), 'utf8');
const studio = readFileSync(join(root, 'src/components/AgentStudio.tsx'), 'utf8');
const billing = readFileSync(join(root, 'src/components/PhoneBilling.tsx'), 'utf8');
const css = readFileSync(join(root, 'src/styles.css'), 'utf8');
let passed = 0;
const check = (n, fn) => { fn(); passed += 1; console.log(`ok - ${n}`); };

check('sidebar: fixed brand, scrolling nav, pinned bottom, hamburger', () => {
  assert.ok(dash.includes('className="side-scroll"'));
  assert.ok(dash.includes('side-hamburger'));
  assert.ok(css.includes('.side-scroll {'));
  assert.ok(css.includes('.side-bottom { flex: none;'));
  assert.ok(css.includes('.side-nav.nav-open .side-scroll'));
});
check('brand text not truncated', () => {
  assert.ok(css.includes('.side-brand-meta strong, .side-brand-meta span'));
  assert.ok(css.includes('text-overflow: clip'));
});
check('section switch scrolls to top', () => {
  assert.ok((dash.match(/window\.scrollTo\(\{ top: 0/g) ?? []).length >= 2);
});
check('big page headings Clients/Phone Numbers/Payments/AI Agents', () => {
  for (const h of ['<h1>Clients</h1>', '<h1>Phone Numbers</h1>', '<h1>Payments</h1>', '<h1>AI Agents</h1>', '<h1>Advanced Dashboard</h1>']) {
    assert.ok(dash.includes(h), h);
  }
});
check('signup URL shown once (input only)', () => {
  assert.ok(!dash.includes("wordBreak: 'break-all' }}>{p.signupLink}"));
  assert.ok(!dash.includes("wordBreak: 'break-all' }}>{p.landingLink}"));
  assert.ok(dash.includes('aria-label="Client signup link"'));
});
check('warning not link-like, buy button primary', () => {
  assert.ok(css.includes('.err { color: #b91c1c; font-weight: 600; text-decoration: none; }'));
  assert.ok(billing.includes('btn primary buy-number-btn'));
});
check('studio tabs wrap, no greeting block, agents pill stays', () => {
  assert.ok(css.includes('.tabs { flex-wrap: wrap; overflow-x: visible;'));
  assert.ok(!studio.includes('studio-top-centre'));
  assert.ok(dash.includes("const isActive = studioAgent ? item.tab === 'agents' : tab === item.tab;"));
});
check('agents panel + badge alignment', () => {
  assert.ok(dash.includes('className="agents-panel"'));
  assert.ok(dash.includes('className="agent-name-row"'));
});
check('settings email full width, advanced one line', () => {
  assert.ok(dash.includes('<label className="span-2">Your email'));
  assert.ok(css.includes('.side-item > span { white-space: nowrap; }'));
  assert.ok(css.includes('.side-advanced { border-top: none;'));
});
check('AI Home flush, logout, usage readable', () => {
  assert.ok(css.includes('.dash-layout.ai-home-full .dash-main { padding: 0; }'));
  assert.ok(home.includes('className="ai-logout"'));
  assert.ok(dash.includes('onLogout={p.onLogout}'));
  assert.ok(!home.includes('className="ai-usage"'), 'usage line off first screen');
});
console.log(`interior-faults: ${passed} checks passed`);
