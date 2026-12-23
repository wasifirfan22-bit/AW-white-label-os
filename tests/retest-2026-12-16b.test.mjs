// Retest 2026-12-16 (second round): AI Home OFFLINE twice with no busy
// message; portal Usage 6 min vs per-client sum 8; portal Calls
// "No calls yet" despite sample call records.
// Run: node tests/retest-2026-12-16b.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { computeUsage, formatMinutes } from '../src/lib/usage.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

// 1. Minutes: total = sum of per-client whole minutes (demo sample:
// salon 84+74s=3, clinic 61s=2, realty 132s=3 -> total 8, not 6).
check('usage total minutes equals per-client sum', () => {
  const state = {
    clients: [
      { id: 'salon', businessName: 'Salon' },
      { id: 'clinic', businessName: 'Clinic' },
      { id: 'realty', businessName: 'Realty' },
      { id: 'empty', businessName: 'Empty' },
    ],
    calls: [
      { clientId: 'salon', durationSec: 84 }, { clientId: 'salon', durationSec: 74 },
      { clientId: 'clinic', durationSec: 61 },
      { clientId: 'realty', durationSec: 132 },
    ],
    agents: [], leads: [],
  };
  const u = computeUsage(state);
  assert.deepEqual(u.perClient.map((c) => c.callMin), [3, 2, 3, 0]);
  assert.equal(u.totalCallMin, 8);
  assert.equal(u.totalCallMin, u.perClient.reduce((n, c) => n + c.callMin, 0));
  assert.equal(formatMinutes(u.totalCallMin * 60), '8 min');
  const dash = src('src/views/Dashboard.tsx');
  assert.ok(!dash.includes('formatMinutes(u.totalCallSec)'), 'dashboard must not ceiling aggregate seconds');
  assert.match(dash, /formatMinutes\(u\.totalCallMin \* 60\)/);
});

// 2. Portal Calls list reads the same rows as Usage (demo sample
// records included), never only the real-mode prop.
check('portal calls list uses usage rows incl. demo samples', () => {
  const portal = src('src/views/ClientPortal.tsx');
  assert.match(portal, /const usageCallRows: PortalCall\[\] = calls && calls\.length > 0/);
  assert.match(portal, /localCalls\.map/);
  assert.match(portal, /\{usageCallRows\.length > 0 \? \(/);
  assert.match(portal, /usageCallRows\.map\(\(c\) => \(/);
  assert.ok(!portal.includes('{calls && calls.length > 0 ? ('), 'list must not ignore local/demo rows');
});

// 3. Provider 429 is busy, never generic offline: proxy returns a
// real 429 after model fallback; client also un-flattens an older
// deployed proxy's 502-with-status-429 body.
check('gemini-proxy falls back across models and returns 429 busy', () => {
  const fn = src('supabase/functions/gemini-proxy/index.ts');
  assert.match(fn, /const modelOrder = \[model, \.\.\.ALLOWED_MODELS\.filter/);
  assert.match(fn, /result\.status === 404 \|\| result\.status === 429/);
  assert.match(fn, /code: 'provider_rate_limited', status: 429/);
  assert.match(fn, /'Retry-After': '30'/);
  assert.match(fn, /model: result\.model/);
});

check('client surfaces provider 429 and AI Home shows diagnostic', () => {
  const gemini = src('src/lib/gemini.ts');
  assert.match(gemini, /busy429 \? 429 : res\.status/, 'provider 429 surfaces as busy unless terminal code (22n)');
  const home = src('src/views/AIHome.tsx');
  assert.match(home, /AI error \$\{failure\.status\}/);
  assert.match(home, /server proxy not configured in this build/);
  assert.match(home, /failure\?\.status === 429/);
});

// 4. Supabase env read uses static references (AI Studio builds).
check('supabase env static references', () => {
  const sb = src('src/lib/supabase.ts');
  assert.match(sb, /import\.meta\.env\?\.VITE_SUPABASE_URL/);
  assert.match(sb, /import\.meta\.env\?\.VITE_SUPABASE_ANON_KEY/);
});

console.log(`retest-2026-12-16b: ${passed} checks pass`);
