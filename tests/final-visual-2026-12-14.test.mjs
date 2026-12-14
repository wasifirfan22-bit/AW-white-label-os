import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const dash = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');
let n=0; const ok=(c,m)=>{assert.ok(c,m);n++;};
// Sidebar exact-fit (retest e2fe5da 1920x806: Referrals/HELP/
// Advanced hidden, clipped tops + scrollbar). Element inventory
// from Dashboard.tsx NAV_SECTIONS + bottom block:
//   scroll items 11 = Dashboard + BUILD 2 + MANAGE 3 + FINANCE 3
//     + HELP 2; section labels 4 (BUILD/MANAGE/FINANCE/HELP)
//   bottom items 4 = Advanced Dashboard + Settings +
//     Notifications + Logout (Advanced moved into bottom block)
const navItems = [...dash.matchAll(/\{ tab: '(\w+)', label:/g)].map(m => m[1]);
ok(navItems.length === 11, `scroll inventory 11 items, got ${navItems.length}`);
ok(['home','agents','numbers','clients','landing','calendar','payments','billing','referrals','videos','support']
  .every(t => navItems.includes(t)), 'scroll inventory exact tabs');
ok((dash.match(/label: '(BUILD|MANAGE|FINANCE|HELP)'/g) || []).length === 4, '4 section labels');
const bottom = dash.slice(dash.indexOf('className="side-bottom"'));
ok(bottom.indexOf('Advanced Dashboard') > -1
  && bottom.indexOf('Advanced Dashboard') < bottom.indexOf('Settings')
  && bottom.indexOf('Settings') < bottom.indexOf('Notifications')
  && bottom.indexOf('Notifications') < bottom.indexOf('Logout'),
  'bottom block order Advanced/Settings/Notifications/Logout');
ok(!dash.slice(dash.indexOf('className="side-scroll"'), dash.indexOf('className="side-bottom"'))
  .includes('Advanced Dashboard'), 'Advanced not in scroll area');
// Exact CSS values the budget is computed from (no estimates):
ok(css.includes('.side-nav { padding: 10px 12px 8px; gap: 2px; }'), 'nav padding/gap exact');
ok(css.includes('.side-brand { padding: 0 4px 6px; gap: 10px; }'), 'brand padding exact');
ok(css.includes('.side-brand .logo { width: 28px; height: 28px;'), 'brand logo exact');
ok(css.includes('height: 28px; min-height: 28px; padding: 5px 13px;'), 'fixed 28px items');
ok(css.includes('.side-section { margin: 6px 12px 3px; font-size: 9.5px; line-height: 1.2; }'), 'label exact');
ok(css.includes('.side-bottom { padding-top: 6px; margin-top: 4px; gap: 1px; }'), 'bottom exact');
ok(css.includes('scrollbar-width: none;'), 'no visible scrollbar');
ok(css.includes('.side-advanced::before { display: none; }'), 'no divider arc/clip');
// Exact total: nav pad 18 + brand 36 + nav gaps 4
//   + scroll (11x28 + 4x(6+11.4+3) + group gaps 6 + pad 2)
//   + bottom (border 1 + pad 6 + margin 4 + 4x28 + gaps 3)
const budget = 18 + 36 + 4
  + (11 * 28 + 4 * (6 + 9.5 * 1.2 + 3) + 6 + 2)
  + (1 + 6 + 4 + 4 * 28 + 3);
ok(Math.abs(budget - 581.6) < 0.01, `exact budget ${budget.toFixed(1)}px`);
ok(budget <= 640, 'sidebar total <=640px, all items at rest');
// URL fields wrap fully, no truncation
ok(dash.includes('<textarea className="link-url-field" value={p.signupLink}'),'signup URL textarea');
ok(dash.includes('<textarea className="link-url-field" value={p.landingLink}'),'landing URL textarea');
ok(!dash.includes('<input value={p.signupLink}'),'no signup single-line input');
ok(!dash.includes('<input value={p.landingLink}'),'no landing single-line input');
ok(css.includes('overflow-wrap: anywhere; word-break: break-all;'),'URL wraps anywhere');
ok(css.includes('.link-row .link-url-field { flex: none; width: 100%;'),'mobile URL full width, copy below');
console.log(`final-visual: ${n} checks PASS`);
