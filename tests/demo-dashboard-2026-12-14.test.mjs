import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const app = read('src/App.tsx');
const demo = read('src/views/DemoDashboard.tsx');
const lib = read('src/lib/demoDashboard.ts');
const dash = read('src/views/Dashboard.tsx');
const billing = read('src/components/PhoneBilling.tsx');
const landing = read('src/views/Landing.tsx');

// Shareable route, no signup, wired before the seller auth gate.
assert.match(app, /lower === '#\/demo'\) return \{ kind: 'demo' \}/);
assert.match(app, /screen\.kind === 'demo'[\s\S]*?<DemoDashboard onGetStarted=\{goCheckout\}/);
assert.ok(app.indexOf("screen.kind === 'demo'") < app.indexOf('Seller-only screens'), 'demo renders before auth gate');
assert.ok(!landing.includes('#/demo'), 'no public demo entry (Wasif 2026-12-16: seller direct buy)');

// Banner + CTA + reset, honest Setup pending.
assert.match(demo, /Live demo — sample data/);
assert.match(demo, /Get Started — \$\{fee\.toLocaleString\(\)\}\/year/); // gapwave: fee from settings, never hard-coded $249
assert.ok(!demo.includes('$249'), 'demo fee not hard-coded');
assert.match(demo, /Reset demo/);
assert.match(demo, /Setup pending/);
assert.match(demo, /dataMode="demo"\s+demoMode/);

// Sample data: agents/clients/calls/leads/bookings/payments/wallet, labelled.
for (const key of ['clients', 'agents', 'calls', 'leads', 'bookings', 'payments', 'paymentLinks', 'phoneSetups', 'prospects']) {
  assert.ok(lib.includes(`s.${key}`), `sample ${key}`);
}
assert.match(lib, /\(Sample\)/);
assert.match(lib, /DEMO_WALLET_BALANCE_CENTS = 4250/);
assert.match(lib, /DEMO_WALLET_LEDGER/);
// No owner/platform records leak into the sandbox.
assert.match(lib, /s\.sellers = \[\]/);
assert.match(lib, /s\.paymentRequests = \[\]/);
assert.match(lib, /s\.platformLeads = \[\]/);

// Sandbox: gapwave demo reads ONLY live platform settings for the fee;
// sample data itself never touches Supabase/data layer or auth.
assert.match(demo, /import \{ loadPlatformSettings \} from '\.\.\/lib\/realData';/);
assert.match(demo, /import \{ isRealMode \} from '\.\.\/lib\/supabase';/);
assert.doesNotMatch(demo, /from '\.\.\/lib\/(data|auth)'/);
assert.equal((demo.match(/loadPlatformSettings\(\)/g) || []).length, 1, 'settings read once, for fee only');
assert.doesNotMatch(lib, /supabase|fetch\(/);
// Dashboard demo guards: no announcements, no seller-key server calls/input.
assert.match(dash, /if \(p\.demoMode\) return;/);
assert.match(dash, /!isSupabaseConfigured \|\| p\.demoMode/);
assert.match(dash, /isSupabaseConfigured && !p\.demoMode/);
assert.match(dash, /demoSample=\{!!p\.demoMode\}/);
// Wallet sample only in demo, buy stays Setup pending.
assert.match(billing, /demoSample \? DEMO_WALLET_BALANCE_CENTS : 0/);
assert.match(billing, /Buy number — Setup pending/);
assert.match(billing, /sample balance above is not real money/);

console.log('demo-dashboard-2026-12-14: all checks pass');
