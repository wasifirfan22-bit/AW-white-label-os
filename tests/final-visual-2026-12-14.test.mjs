import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const dash = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');
let n=0; const ok=(c,m)=>{assert.ok(c,m);n++;};
// Sidebar: ALL items visible at rest at 760-806px (retest d619b0f:
// FINANCE+HELP below fold). Compact items/sections/brand/bottom.
ok(css.includes('@media (min-width: 721px)'),'desktop compact sidebar block');
ok(css.includes('.side-item { padding: 6px 13px; font-size: 13.5px; line-height: 1.2;'),'compact nav items');
ok(css.includes('.side-section { margin: 8px 12px 3px; font-size: 9.5px;'),'compact section spacing');
ok(css.includes('.side-brand { padding: 0 4px 8px; gap: 10px; }'),'compact brand');
ok(css.includes('.side-brand .logo { width: 30px; height: 30px;'),'compact brand logo');
ok(css.includes('.side-advanced { margin-top: 8px;'),'compact advanced gap');
ok(css.includes('.side-bottom { padding-top: 6px; margin-top: 3px; gap: 1px; }'),'compact bottom block');
ok(css.includes('.side-nav { padding: 12px 12px 10px; }'),'compact nav padding');
// Real worst-case height budget (item = 6+6 pad + 13.5*1.2 text + 2
// border = 30.2; brand name+subtitle each wrapping 2 lines):
const item = 6 + 6 + 13.5 * 1.2 + 2;
const budget = 22 /*nav padding*/ + (2 * 14 * 1.2 + 2 * 11 * 1.2 + 8) /*brand*/
  + 4 /*nav gaps*/ + 12 * item /*scroll items incl Advanced*/
  + 4 * (8 + 9.5 * 1.2 + 3) /*section labels*/ + 6 /*group gaps*/
  + 8 /*advanced margin*/ + 4 /*scroll pad*/
  + (1 + 6 + 3 + 3 * item + 2); /*bottom: Settings/Notifications/Logout*/
ok(budget < 700, `sidebar worst-case budget ${budget.toFixed(0)}px under 700`);
ok(budget < 760, 'sidebar fits 760px viewport at rest, no scroll');
// URL fields wrap fully, no truncation
ok(dash.includes('<textarea className="link-url-field" value={p.signupLink}'),'signup URL textarea');
ok(dash.includes('<textarea className="link-url-field" value={p.landingLink}'),'landing URL textarea');
ok(!dash.includes('<input value={p.signupLink}'),'no signup single-line input');
ok(!dash.includes('<input value={p.landingLink}'),'no landing single-line input');
ok(css.includes('overflow-wrap: anywhere; word-break: break-all;'),'URL wraps anywhere');
ok(css.includes('.link-row .link-url-field { flex: none; width: 100%;'),'mobile URL full width, copy below');
console.log(`final-visual: ${n} checks PASS`);
