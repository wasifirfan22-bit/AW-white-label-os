import assert from 'node:assert';
import { readFileSync } from 'node:fs';
const landing = readFileSync('src/views/Landing.tsx','utf8');
const ava = readFileSync('src/components/LandingDemoAgent.tsx','utf8');
// Landing simplified: hero + 3 cards only, no FAQ/capabilities scroll sections
assert(!landing.includes('aria-label="Capabilities"'));
assert(!landing.includes('aria-label="Frequently asked questions"'));
assert(!landing.includes('aria-label="How it works and use cases"'));
assert(landing.includes('Your brand. Your business.'));
assert(landing.includes('Start selling agents'));
assert(landing.includes('Seller community — waitlist'));
assert(landing.includes('href="#/faq"')); // FAQ page still linked
// Ava recognition: Urdu toggle, live interim, endpoint debounce, fast reply
assert(ava.includes("'ur-PK'") && ava.includes('ava-rec-lang'));
assert(ava.includes('rec.lang = recLangRef.current'));
assert(ava.includes('finalBufferRef') && ava.includes('}, 900);'));
assert(ava.includes('listening && interim'));
assert(!ava.includes('}, 600);'));
console.log('ava-landing-simplify ok');
