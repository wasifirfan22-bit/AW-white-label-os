import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const landing = readFileSync(new URL('../src/views/Landing.tsx', import.meta.url), 'utf8');
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
// No public demo CTA (Wasif 2026-12-16: seller direct buy)
ok(!landing.includes('View live demo dashboard'), 'demo CTA removed');
ok(landing.includes('Talk to Ava'), 'talk CTA present');
// Mobile block is last word on hero layout
const block = css.slice(css.indexOf('Mobile landing hero CTA fix'));
ok(block.length > 0, 'mobile hero CTA block present');
ok(block.includes('@media (max-width: 720px)'), 'mobile breakpoint');
ok(block.includes('.cine-main { grid-template-columns: minmax(0, 1fr); }'), 'hero grid column can shrink');
ok(block.includes('.cine-main > * { min-width: 0; max-width: 100%; }'), 'hero children no overflow');
ok(block.includes('.cine-agent { width: 100%; max-width: 100%; min-width: 0; }'), 'agent column full width');
ok(block.includes('align-items: stretch; text-align: center;'), 'agent id stretches');
ok(block.includes('.cine-talk-btn {'), 'talk btn rule');
ok(block.includes('display: block; width: 100%; max-width: 100%;'), 'CTAs stack full-width');
ok(block.includes('white-space: normal;'), 'CTA text wraps, never clips');
ok(block.includes('.cine-orb-state { align-self: center; max-width: 100%; }'), 'orb state contained');
console.log(`mobile-hero-cta: ${n} checks PASS`);
