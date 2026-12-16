import assert from 'node:assert';
import fs from 'node:fs';
const read=(p)=>fs.readFileSync(new URL('../'+p,import.meta.url),'utf8');
const landing=read('src/views/Landing.tsx');
assert(!landing.includes('cine-panel'),'no side panel on landing');
assert(!landing.includes('openPanelTalk'),'Talk to Ava must not open panel');
assert(landing.includes('heroVoice'),'Ava answers on hero screen');
assert(!landing.includes('#/demo'),'no public demo entry on landing');
assert(!landing.includes('View live demo'),'demo button removed');
for(const f of ['src/components/SiteChrome.tsx','src/views/Marketing.tsx','src/App.tsx'])
  assert(!read(f).includes('href="#/demo"'),f+' public demo link removed');
// front page simplified: hero + 3 cards only, no FAQ/capabilities sections
assert(!/Capabilities|How it works|Frequently asked/.test(landing),'front sections gone');
assert((landing.match(/cine-card/g)||[]).length>=3,'three cards present');
// seller-to-client demo feature kept
assert(read('src/lib/demoLinks.ts').includes('demo-test'),'seller client demo links kept');
console.log('ava-hero-no-demo: PASS');
