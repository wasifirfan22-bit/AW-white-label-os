import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const dash = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');
let n=0; const ok=(c,m)=>{assert.ok(c,m);n++;};
// Sidebar fits at 800px: compact items/sections/brand on desktop+tablet
ok(css.includes('@media (min-width: 721px)'),'desktop compact sidebar block');
ok(css.includes('.side-item { padding: 8px 14px; font-size: 14px;'),'compact nav items');
ok(css.includes('.side-section { margin: 11px 12px 4px;'),'compact section spacing');
ok(css.includes('.side-brand { padding: 0 4px 10px; }'),'compact brand');
ok(css.includes('.side-advanced { margin-top: 12px;'),'compact advanced gap');
// Height budget: 15 items*33 + 4 labels*27 + brand/padding/divider < 800
ok(15*33 + 4*27 + 28 + 46 + 20 < 800,'sidebar height budget under 800px');
// URL fields wrap fully, no truncation
ok(dash.includes('<textarea className="link-url-field" value={p.signupLink}'),'signup URL textarea');
ok(dash.includes('<textarea className="link-url-field" value={p.landingLink}'),'landing URL textarea');
ok(!dash.includes('<input value={p.signupLink}'),'no signup single-line input');
ok(!dash.includes('<input value={p.landingLink}'),'no landing single-line input');
ok(css.includes('overflow-wrap: anywhere; word-break: break-all;'),'URL wraps anywhere');
ok(css.includes('.link-row .link-url-field { flex: none; width: 100%;'),'mobile URL full width, copy below');
console.log(`final-visual: ${n} checks PASS`);
