// Gap-hunt 2026-12-22s — dialled-number pass-through (Dialer -> Dashboard
// -> App -> TestCall) + call-start flow audit.
// Confirmed gaps fixed: the number typed in the Dialer was dropped at
// onStartCall ( () => void ) and never reached the test-call screen; no
// retry after End call (Back + re-dial, edited number lost and silently
// reverted to the client's stored phone); short number left Call
// disabled with no explanation; a dialled outbound test call was
// labelled "Incoming test call"; double-click/held Enter could fire
// onStartCall twice. The dialled number is display-only simulation
// context — never stored as a call record's caller.
// Run: node --test tests/gap-hunt-2026-12-22s.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dialledNumberLabel } from '../src/lib/callGuard.ts';

const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const dialer = src('src/components/Dialer.tsx');
const dash = src('src/views/Dashboard.tsx');
const app = src('src/App.tsx');
const call = src('src/views/TestCall.tsx');

// ---- pure helper: only a real dialable number is ever shown ----

test('dialledNumberLabel sanitises and hides missing/short values', () => {
  assert.equal(dialledNumberLabel('+92 300-1234567'), '+923001234567');
  assert.equal(dialledNumberLabel('03001234567'), '03001234567');
  assert.equal(dialledNumberLabel(undefined), '');
  assert.equal(dialledNumberLabel(''), '');
  assert.equal(dialledNumberLabel('—'), '');
  assert.equal(dialledNumberLabel('123456'), ''); // too short to dial
  assert.equal(dialledNumberLabel('*#06#'), ''); // service code, not a number
});

// ---- Dialer hands the number over, exactly once, only when dialable ----

test('dialer onStartCall carries the dialled number', () => {
  assert.match(dialer, /onStartCall: \(number: string\) => void;/);
  assert.match(dialer, /onStartCall\(number\);/);
  assert.doesNotMatch(dialer, /onStartCall: \(\) => void;/);
});

test('dialer start is guarded: dialable only, once per open', () => {
  assert.match(dialer, /if \(!canCall \|\| startedRef\.current\) return;\s*\n\s*startedRef\.current = true;/);
  // Both entry points go through the guard (Enter keeps the 22q shape).
  assert.match(dialer, /e\.key === 'Enter' && canCall\) startCall\(\);/);
  assert.match(dialer, /disabled=\{!canCall\}\s*\n\s*onClick=\{startCall\}/);
});

test('short number explains why Call is disabled', () => {
  assert.match(dialer, /\{number && !canCall && \(/);
  assert.match(dialer, /Enter at least 7 digits to start the test call\./);
});

// ---- Dashboard forwards it and prefills the last dialled number ----

test('dashboard forwards dialled number with client and agent', () => {
  assert.match(dash, /onOpenCall: \(clientId: string, agentId\?: string, dialledNumber\?: string\)/);
  assert.match(dash, /onStartCall=\{\(number\) => \{ const t = dialerTarget; setDialerTarget\(null\); eff\.onOpenCall\(dialerClient\.id, t\?\.agentId, number\); \}\}/);
});

test('reopening the dialer keeps the last dialled number per client', () => {
  assert.match(dash, /lastDialledByClient\?: Record<string, string>;/);
  assert.match(dash, /defaultNumber=\{p\.lastDialledByClient\?\.\[dialerClient\.id\] \|\| dialerClient\.phone\}/);
  // Held in App (dashboard unmounts during the call), session-only.
  assert.match(app, /const lastDialledRef = useRef<Record<string, string>>\(\{\}\);/);
  assert.match(app, /if \(dialledNumber\) lastDialledRef\.current\[clientId\] = dialledNumber;/);
  assert.match(app, /lastDialledByClient=\{lastDialledRef\.current\}/);
});

// ---- App carries it in screen state (never the URL) to TestCall ----

test('app passes dialled number through screen state to TestCall', () => {
  assert.match(app, /\| \{ kind: 'call'; clientId: string; agentId\?: string; dialledNumber\?: string \}/);
  assert.match(app, /openOverlay\(\{ kind: 'call', clientId, agentId, dialledNumber \}\)/);
  assert.match(app, /dialledNumber=\{screen\.dialledNumber\}/);
  // A different number for the same agent remounts: no state leak.
  assert.match(app, /key=\{`\$\{agent\.id\}:\$\{screen\.dialledNumber \?\? ''\}`\}/);
  // Plain Test call buttons still open without a number.
  assert.match(dash, /p\.onOpenCall\(a\.clientId, a\.id\)/);
});

test('dialled number is never stored as the call record caller', () => {
  // callDone still records the collected caller phone, labelled test call.
  assert.match(app, /caller: `\$\{phone\} \(Test call\)`,/);
  assert.doesNotMatch(app, /caller:.*dialledNumber/);
  assert.doesNotMatch(call, /onCallDone\?\.\(\{[^}]*dialledNumber/);
});

// ---- TestCall shows it honestly and can retry without re-dialling ----

test('test call shows dialled number as simulation only', () => {
  assert.match(call, /dialledNumber\?: string;/);
  assert.match(call, /const shownNumber = dialledNumberLabel\(dialledNumber\);/);
  assert.match(call, /Dialled number: \{shownNumber\} — simulation only, no real phone call was placed to this number\./);
  // Simulation banner stays; dialled direction is not "incoming".
  assert.match(call, /This is a simulation — real phone calls will work once telephony provider keys are connected \(Setup pending\)\./);
  assert.match(call, /shownNumber \? `Test call to \$\{shownNumber\} \(simulation\)…` : 'Incoming test call…'/);
  assert.match(call, /shownNumber \? 'Start test call' : 'Answer call'/);
});

test('call again resets the ended call fully (no state leak)', () => {
  assert.match(call, /\{stage === 'ended' && \(\s*\n\s*<button className="btn primary big" onClick=\{callAgain\}>Call again<\/button>/);
  const again = call.slice(call.indexOf('function callAgain()'), call.indexOf('function close()'));
  assert.match(again, /if \(stageRef\.current !== 'ended'\) return;/);
  assert.match(again, /doneRef\.current = false;/); // next call records again
  assert.match(again, /turnsRef\.current = \[\];/);
  assert.match(again, /collectedRef\.current = \{\};/);
  assert.match(again, /sessionIdentityRef\.current = \{\};/);
  assert.match(again, /startedAtRef\.current = null;/);
  assert.match(again, /setStageBoth\('ringing'\);/);
});
