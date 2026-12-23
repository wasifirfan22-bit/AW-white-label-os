// Gap-hunt 2026-12-22u — demo dialled-number plumbing (Dialer ->
// Dashboard -> DemoDashboard -> TestCall), mirroring the real flow
// fixed in 22s. Confirmed gaps fixed: demo onOpenCall took only
// clientId, so the number typed in the Dialer (and the exact agent
// picked) was dropped and the test-call sub-screen showed a generic
// incoming call from the client's first agent; no last-dialled memory,
// so reopening the Dialer silently reverted to the stored phone. The
// dialled number is display-only simulation context — never stored as
// a call record's caller, never in the URL or storage.
// Run: node --test tests/gap-hunt-2026-12-22u.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const demo = src('src/views/DemoDashboard.tsx');
const dialer = src('src/components/Dialer.tsx');
const call = src('src/views/TestCall.tsx');

// ---- DemoDashboard receives agent + number, like App does ----

test('demo onOpenCall carries agentId and dialledNumber into sub state', () => {
  assert.match(demo, /useState<\{ kind: 'widget' \| 'call' \| 'portal'; clientId: string; agentId\?: string; dialledNumber\?: string \} \| null>/);
  assert.match(demo, /onOpenCall=\{\(clientId, agentId, dialledNumber\) => \{ if \(dialledNumber\) lastDialledRef\.current\[clientId\] = dialledNumber; setSub\(\{ kind: 'call', clientId, agentId, dialledNumber \}\); \}\}/);
  assert.doesNotMatch(demo, /onOpenCall=\{\(clientId\) =>/);
});

test('demo test call is the exact agent picked, not the first for the client', () => {
  assert.match(demo, /state\.agents\.find\(\(a\) => a\.id === sub\.agentId && a\.clientId === sub\.clientId\)\s*\n\s*\?\? state\.agents\.find\(\(a\) => a\.clientId === sub\.clientId\)/);
  // Same plumbing for the widget sub-screen (agent menu passes agentId).
  assert.match(demo, /onOpenWidget=\{\(clientId, agentId\) => setSub\(\{ kind: 'widget', clientId, agentId \}\)\}/);
});

// ---- TestCall shows it honestly; Call again / ringing come with it ----

test('demo passes dialledNumber to TestCall, remounting on a new number', () => {
  assert.match(demo, /<TestCall\s*\n\s*key=\{`\$\{agent\.id\}:\$\{sub\.dialledNumber \?\? ''\}`\}/);
  assert.match(demo, /demoMode\s*\n\s*dialledNumber=\{sub\.dialledNumber\}/);
  // Honest simulation label + outbound ringing copy + Call again are
  // TestCall's own (22s) — they now actually trigger in demo too.
  assert.match(call, /Dialled number: \{shownNumber\} — simulation only, no real phone call was placed to this number\./);
  assert.match(call, /shownNumber \? `Test call to \$\{shownNumber\} \(simulation\)…` : 'Incoming test call…'/);
  assert.match(call, />Call again<\/button>/);
});

// ---- Last-dialled memory: session-only, per client, reset clears ----

test('reopening the demo dialer keeps the last dialled number per client', () => {
  assert.match(demo, /const lastDialledRef = useRef<Record<string, string>>\(\{\}\);/);
  assert.match(demo, /lastDialledByClient=\{lastDialledRef\.current\}/);
  // Reset demo forgets dialled numbers with the rest of the sample data.
  const reset = demo.slice(demo.indexOf('function reset()'), demo.indexOf('const banner'));
  assert.match(reset, /lastDialledRef\.current = \{\};/);
});

test('dialled number is never stored, persisted, or put in the URL', () => {
  // Demo call record keeps its sample caller label, never the number.
  assert.match(demo, /caller: 'Demo test call \(Sample\)'/);
  assert.doesNotMatch(demo, /caller:.*dialledNumber/);
  assert.doesNotMatch(demo, /(localStorage|sessionStorage)[^\n]*dialled/i);
  assert.doesNotMatch(demo, /location\.(hash|href|search)[^\n]*dialled/i);
});

// ---- Guards from the real flow stay intact in demo ----

test('dialer double-start guard is preserved (shared component)', () => {
  assert.match(dialer, /if \(!canCall \|\| startedRef\.current\) return;\s*\n\s*startedRef\.current = true;/);
  assert.match(dialer, /onStartCall\(number\);/);
});

test('demo honesty labels stay: Setup pending, sample data', () => {
  assert.match(demo, /Real phone numbers, WhatsApp and card payments are Setup pending\./);
  assert.match(call, /This is a simulation — real phone calls will work once telephony provider keys are connected \(Setup pending\)\./);
});
