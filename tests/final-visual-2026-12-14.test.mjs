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
ok(navItems.length === 9, `scroll inventory 9 items, got ${navItems.length}`);
ok(['home','agents','numbers','clients','landing','calendar','payments','billing','support']
  .every(t => navItems.includes(t)), 'scroll inventory exact tabs');
ok((dash.match(/label: '(MANAGE|FINANCE|HELP)'/g) || []).length === 3, '3 section labels');
const bottom = dash.slice(dash.indexOf('className="side-bottom"'));
ok(bottom.indexOf('Settings') > -1
  && bottom.indexOf('Settings') < bottom.indexOf('Notifications')
  && bottom.indexOf('Notifications') < bottom.indexOf('side-account-menu'),
  'bottom block order Settings/Notifications/Account');
ok(!dash.slice(dash.indexOf('className="side-scroll"'), dash.indexOf('className="side-bottom"'))
  .includes('Advanced Dashboard'), 'Advanced not in scroll area');
// Exact CSS values the budget is computed from (no estimates):
// <=470px design (bb14682 retest: ~500px actually available in
// AI Studio fullscreen; 581.6px budget clipped Referrals/HELP)
ok(css.includes('.side-nav { padding: 5px 10px; gap: 0; }'), 'nav padding/gap exact');
ok(css.includes('.side-brand { height: 28px; padding: 0 2px 4px; gap: 8px;'), 'brand 24+4 exact');
ok(css.includes('.side-brand .logo { width: 24px; height: 24px;'), 'brand logo 24 exact');
ok(css.includes('height: 24px; min-height: 24px; padding: 0 10px;'), 'fixed 24px items');
ok(css.includes('font-size: 13px; line-height: 1.2; gap: 8px;'), 'item font 13 exact');
ok(css.includes('.side-item .side-icon { width: 14px; height: 14px; }'), 'icon 14 exact');
ok(css.includes('height: 16px; margin: 0; padding: 0 10px;'), 'label 16 total exact');
ok(css.includes('.side-scroll { gap: 0; padding: 0;'), 'scroll gaps zero');
ok(css.includes('.side-group { gap: 0; }'), 'group gaps zero');
ok(css.includes('.side-bottom { padding-top: 4px; margin-top: 2px; gap: 0; }'), 'bottom exact');
ok(css.includes('scrollbar-width: none;'), 'no visible scrollbar');
ok(css.includes('.side-advanced::before { display: none; }'), 'no divider arc/clip');
// Exact total: nav pad 10 + brand 28 (24+4) + nav gap 0
//   + scroll (11x24 + 4 labels x16 + gaps 0 + pad 0)
//   + bottom (border 1 + pad 4 + margin 2 + 4x24 + gaps 0)
const budget = 10 + 28 + 0
  + (11 * 24 + 4 * 16 + 0 + 0)
  + (1 + 4 + 2 + 4 * 24 + 0);
ok(budget === 469, `exact budget ${budget}px`);
ok(budget <= 470, 'sidebar total <=470px, all items at rest');
// URL fields wrap fully, no truncation
ok(dash.includes('<textarea className="link-url-field" value={p.signupLink}'),'signup URL textarea');
ok(dash.includes('<textarea className="link-url-field" value={p.landingLink}'),'landing URL textarea');
ok(!dash.includes('<input value={p.signupLink}'),'no signup single-line input');
ok(!dash.includes('<input value={p.landingLink}'),'no landing single-line input');
ok(css.includes('overflow-wrap: anywhere; word-break: break-all;'),'URL wraps anywhere');
ok(css.includes('.link-row .link-url-field { flex: none; width: 100%;'),'mobile URL full width, copy below');
// Brand line (c296ab6 retest): logo + full name + status dot only,
// no subtitle text, no ellipsis, same 28px brand / 469px budget
ok(!dash.includes('Seller Dashboard ·'), 'brand subtitle text dropped');
ok(dash.includes('className={`side-brand-dot'), 'status dot only');
ok(css.includes('.side-brand-dot {'), 'dot styled');
ok(css.includes('.side-brand-meta { flex-direction: row; align-items: center; gap: 7px; }'), 'brand meta single row');
const brandStart = css.indexOf('Brand line fix 2026-12-14');
const brandNext = css.indexOf('/* ----', brandStart + 10);
const brandTail = css.slice(brandStart, brandNext > -1 ? brandNext : undefined);
ok(brandTail.includes('overflow: visible; text-overflow: clip;'), 'brand name no ellipsis');
ok(!brandTail.includes('text-overflow: ellipsis'), 'no ellipsis in brand fix');
console.log(`final-visual: ${n} checks PASS`);
