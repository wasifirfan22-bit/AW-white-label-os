// Interior design system (2026-12-13): reference-style seller interior —
// full-height dark sidebar, brand in sidebar, clean icons, roomy cards.
// Static checks only; functionality/routes/security untouched.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const dash = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');

let n = 0;
const ok = (cond, msg) => { assert.ok(cond, msg); n += 1; };

// Sidebar: brand block, icons, logout inside; no top black bar, no emoji chrome
ok(dash.includes('className="side-brand"'), 'brand lives in sidebar');
ok(dash.includes('NAV_ICONS') && dash.includes('function NavIcon'), 'clean line icons');
ok(dash.includes('side-logout') && dash.includes('onClick={p.onLogout}'), 'logout in sidebar bottom');
ok(!dash.includes('<header className="dash-head">'), 'top black bar removed from seller interior');
ok(!dash.includes('🔔') && !dash.includes('⚙ Settings'), 'no emoji in sidebar chrome');
for (const label of ['Dashboard', 'AI Agents', 'Phone Numbers', 'Clients', 'Landing Page', 'Calendar', 'Payments', 'Client Billing', 'Help Videos', 'Support', 'Settings', 'Notifications']) {
  ok(dash.includes(`label: '${label}'`) || dash.includes(`>${label}<`) || dash.includes(`<span>${label}</span>`), `nav label kept: ${label}`);
}

// Design system tokens + shell
ok(css.includes('Interior design system 2026-12-13'), 'design system block present');
ok(css.includes('height: 100dvh') && css.includes('flex: 0 0 252px'), 'full-height sidebar');
ok(css.includes('--shadow-card'), 'card shadow token');
ok(css.includes('.dash-main > * { max-width: 1180px'), 'centred content column');
ok(css.includes('border-radius: 20px'), 'roomy card radius');
ok(css.includes('.side-nav .side-item.active'), 'white-pill selection kept');
ok(css.includes('@media (max-width: 860px)'), 'mobile top-rail layout');
ok(css.includes('.table th { background: #f7f9fc'), 'table header styling');
ok(css.includes('box-shadow: 0 0 0 3px rgba(56,80,108,.18)'), 'input focus ring');

// No reference founder name, dollar-only untouched by this wave
ok(!/afaq/i.test(dash), 'no reference founder name in dashboard');
ok(!css.includes('PKR'), 'no PKR in styles');

console.log(`interior-design-2026-12-13: ${n} checks PASS`);
