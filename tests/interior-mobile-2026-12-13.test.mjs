import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const ai = readFileSync(new URL('../src/views/AIHome.tsx', import.meta.url), 'utf8');
const studio = readFileSync(new URL('../src/components/AgentStudio.tsx', import.meta.url), 'utf8');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
// 1 mobile compact bar: flex-basis reset so 272px never becomes height
ok(/@media \(max-width: 720px\)[\s\S]*\.side-nav \{\s*\n\s*flex: none; flex-basis: auto;/.test(css), 'mobile side-nav flex-basis auto');
ok(css.includes('.side-brand-meta span { display: none; }'), 'mobile brand subtitle hidden');
// 2 AI Home drawer
ok(ai.includes('ai-hamburger') && ai.includes('nav-open'), 'AI Home hamburger drawer');
ok(css.includes('.ai-home-side.nav-open .ai-history'), 'drawer shows history when open');
// 3 tablet/preview breakpoint keeps slim sidebar
ok(css.includes('@media (min-width: 721px) and (max-width: 1024px)'), 'tablet breakpoint');
ok(css.includes('flex: 0 0 216px'), 'slim sidebar at preview widths');
// 4 nav fade + slim scrollbar
ok(css.includes('mask-image: none'), 'nav no fade mask (clipped look removed)');
ok(css.includes('.side-scroll::-webkit-scrollbar { width: 4px; }'), 'slim scrollbar');
// 5 signup URL readable
ok(/\.link-row input \{[^}]*font-size: 12\.5px/.test(css), 'URL field smaller font');
// 6 studio header one row + opens on Agent tab
ok(css.includes('flex-wrap: wrap; flex: 1 1 320px'), 'studio actions wrap inside card');
ok(studio.includes("const saved = dv<string>('studioTab', 'agent')") && studio.includes("? (saved as StudioTab) : 'agent'"), 'Edit Agent opens on Agent tab (or restored draft tab)');
// 7 equal-height agent cards
ok(css.includes('.agent-card { height: 100%;'), 'agent cards equal height');
ok(css.includes('.agent-card .row-actions { margin-top: auto;'), 'card actions pinned bottom');
console.log(`interior-mobile: ${n} checks PASS`);
