// Gap-hunt 2026-12-22q — voice / test-call lifecycle audit.
// Confirmed gaps fixed: close/unmount TTS-cancel callback reopening the
// mic past the screen; stale recognition callbacks clobbering a newer
// session; double final results handling a caller turn twice; brain
// throw stranding the call with mic shut; voice-off waiting out the TTS
// safety timer; queued overlapping utterances; tick-count duration
// drifting under background-tab throttling; empty call burning the
// once-only record flag (StrictMode ringing cleanup); non-English agents
// forced to en-US recognition/TTS; mic-unavailable dead end; dialer
// dropping the + country prefix and rejecting keyboard/paste entry.
// Run: node --test tests/gap-hunt-2026-12-22q.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { canDial, sanitizeDialNumber, speechLangFor } from '../src/lib/callGuard.ts';

const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const call = src('src/views/TestCall.tsx');
const dialer = src('src/components/Dialer.tsx');

// ---- pure helpers: speech language follows the agent, script wins ----

test('speechLangFor maps every Agent Studio language', () => {
  assert.equal(speechLangFor('English'), 'en-US');
  assert.equal(speechLangFor('Spanish'), 'es-ES');
  assert.equal(speechLangFor('French'), 'fr-FR');
  assert.equal(speechLangFor('German'), 'de-DE');
  assert.equal(speechLangFor('Arabic'), 'ar-SA');
  assert.equal(speechLangFor('Urdu'), 'ur-PK');
  assert.equal(speechLangFor('Hindi'), 'hi-IN');
  assert.equal(speechLangFor(undefined), 'en-US');
  assert.equal(speechLangFor('Klingon'), 'en-US');
});

test('speechLangFor: reply script overrides configured language', () => {
  // Urdu-specific letters -> Urdu voice even for an English agent.
  assert.equal(speechLangFor('English', 'آپ کا شکریہ، ٹھیک ہے'), 'ur-PK');
  // Plain Arabic script: Arabic agent -> ar, Urdu agent stays ur.
  assert.equal(speechLangFor('Arabic', 'شكرا لك'), 'ar-SA');
  assert.equal(speechLangFor('Urdu', 'شكرا لك'), 'ur-PK');
  // Devanagari -> Hindi voice.
  assert.equal(speechLangFor('English', 'धन्यवाद'), 'hi-IN');
  // Latin reply keeps the configured language.
  assert.equal(speechLangFor('Spanish', 'Gracias, hasta luego'), 'es-ES');
});

// ---- pure helpers: dialer number sanitising ----

test('sanitizeDialNumber keeps leading +, strips formatting, caps length', () => {
  assert.equal(sanitizeDialNumber('+92 300-1234567'), '+923001234567');
  assert.equal(sanitizeDialNumber('0300 1234567'), '03001234567');
  assert.equal(sanitizeDialNumber('—'), '');
  assert.equal(sanitizeDialNumber('+92+300'), '+92300');
  assert.equal(sanitizeDialNumber('12345678901234567890'), '123456789012345');
  assert.equal(sanitizeDialNumber('*#06#'), '*#06#');
  assert.equal(canDial('+923001234567'), true);
  assert.equal(canDial('123456'), false);
  assert.equal(canDial('*#06#'), false);
});

// ---- TestCall lifecycle wiring (static: no DOM in this harness) ----

test('close/unmount mark disposed before cancelling TTS; mic cannot reopen', () => {
  assert.match(call, /disposedRef\.current = true;\s*\n\s*finishCall\(\);/);
  assert.match(call, /disposedRef\.current = true;\s*\n\s*clearTimers\(\);/);
  assert.match(call, /if \(disposedRef\.current \|\| stageRef\.current !== 'live'\) return;/);
  assert.match(call, /if \(!disposedRef\.current\) onDone\?\.\(\);/);
});

test('recognition handlers are identity-guarded and detached on stop', () => {
  assert.equal((call.match(/recognitionRef\.current !== rec/g) || []).length, 3);
  assert.match(call, /rec\.onresult = null;\s*\n\s*rec\.onerror = null;\s*\n\s*rec\.onend = null;/);
  // A second final result from the same session is ignored.
  assert.match(call, /recognitionRef\.current !== rec \|\| gotFinal/);
});

test('speak supersedes queued utterance; voice-off flushes pending finish', () => {
  assert.match(call, /cancelSpeech\(false\);\s*\n\s*const gen = speakGenRef\.current;/);
  assert.match(call, /cancelSpeech\(true\);/);
  assert.match(call, /pendingSpeakFinishRef\.current = \(\) => finish\(true\);/);
});

test('brain throw recovers with apology instead of a stranded call', () => {
  assert.match(call, /await handleCallerInner\(text, gen\);/);
  assert.match(call, /Sorry, I could not process that\. Please say it again\./);
  // Stale answer after a newer caller turn is dropped.
  assert.equal((call.match(/gen !== callerGenRef\.current/g) || []).length, 2);
});

test('duration is wall-clock; empty call does not burn once-only flag', () => {
  assert.match(call, /startedAtRef\.current = Date\.now\(\);/);
  assert.doesNotMatch(call, /setSeconds\(\(s\) => s \+ 1\)/);
  const finish = call.slice(call.indexOf('function finishCall()'));
  assert.ok(finish.indexOf("some((t) => t.who === 'caller')") < finish.indexOf('doneRef.current = true;'));
});

test('recognition and TTS use speechLangFor, not hard-coded en-US/ur-PK', () => {
  assert.match(call, /u\.lang = speechLangFor\(agent\.language, text\);/);
  assert.match(call, /rec\.lang = speechLangFor\(agent\.language\);/);
  assert.doesNotMatch(call, /\/urdu\/i\.test\(agent\.language/);
});

test('mic-unavailable typed fallback exists and hard mic error is not auto-retried per turn', () => {
  assert.match(call, /micError \|\| !micAvailable/);
  assert.match(call, /Mic unavailable — type what the caller would say/);
  assert.equal((call.match(/stageRef\.current === 'live' && !micErrorRef\.current\) startListening/g) || []).length, 3);
});

// ---- Dialer wiring ----

test('dialer display is an editable tel input using the sanitiser', () => {
  assert.match(dialer, /<input[\s\S]*?className="dialer-display"/);
  assert.match(dialer, /inputMode="tel"/);
  assert.match(dialer, /sanitizeDialNumber\(e\.target\.value\)/);
  assert.match(dialer, /e\.key === 'Enter' && canCall/);
  assert.doesNotMatch(dialer, /digitsOf/);
});
