import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { detectLanguageStyle, isInterruption, extractGivenDetails, conversationalFieldPrompt } from '../src/lib/brain.ts';
const src = readFileSync(new URL('../src/lib/brain.ts', import.meta.url), 'utf8');
const testCall = readFileSync(new URL('../src/views/TestCall.tsx', import.meta.url), 'utf8');
const widget = readFileSync(new URL('../src/components/ChatWidget.tsx', import.meta.url), 'utf8');

test('brain prompt teaches conversation, not script', () => {
  assert.match(src, /HOW TO TALK/);
  assert.match(src, /Mirror their language/);
  assert.match(src, /interrupt, change their mind, correct a detail/);
  assert.match(src, /never repeat the same sentence twice/);
  assert.match(src, /only ask for what is missing/);
});

test('helpers exist: language, interruption, prefill, natural prompts', () => {
  for (const fn of ['detectLanguageStyle','isInterruption','extractGivenDetails','conversationalFieldPrompt','ackFor'])
    assert.match(src, new RegExp(`export function ${fn}`));
  assert.match(src, /mera naam/);
  assert.match(src, /Aap ka naam bata dein/);
});

test('call + chat wire prefill and interruption-resume, no history duplicate', () => {
  for (const s of [testCall, widget]) {
    assert.match(s, /extractGivenDetails\(text\)/);
    // Gap-hunt 2026-12-21q: interruption/correction/abandon handling
    // moved into the shared applyCollectionAnswer helper (which uses
    // isInterruption internally) so chat + call behave identically.
    assert.match(s, /applyCollectionAnswer\(/);
    assert.match(s, /slice\(0, -1\)\.slice\(-6\)/);
    assert.match(s, /conversationalFieldPrompt/);
  }
  assert.doesNotMatch(testCall, /I'll take a few details to complete your booking/);
  assert.doesNotMatch(widget, /I just need a few details to complete your booking/);
});

test('voice language follows agent setting', () => {
  // Gap-hunt 2026-12-22q: language mapping moved to callGuard
  // (speechLangFor); TestCall must use it, ur-PK lives in the helper.
  assert.match(testCall, /speechLangFor\(agent\.language/);
});

test('scenario: roman urdu booking prefills name/time, mirrors language', () => {
  const msg = 'Mera naam Ahmed hai, kal 4 baje haircut book karna hai';
  assert.equal(detectLanguageStyle(msg), 'roman-urdu');
  const given = extractGivenDetails(msg);
  assert.equal(given.name, 'Ahmed');
  assert.ok(given.appointment);
  assert.match(conversationalFieldPrompt({key:'phone',label:'Phone'}, 'roman-urdu'), /phone number/);
});
test('scenario: side question mid-booking is interruption, value is not', () => {
  assert.equal(isInterruption('Wait, haircut price kitna hai?'), true);
  assert.equal(isInterruption('Ahmed'), false);
  assert.equal(isInterruption('+44 20 7946 0958'), false);
});
test('scenario: english details extracted once', () => {
  const given = extractGivenDetails('My name is Sara, book tomorrow at 4 pm, my number is +44 20 7946 0958');
  assert.equal(given.name, 'Sara');
  assert.ok(given.phone.includes('7946'));
  assert.ok(given.appointment.toLowerCase().includes('tomorrow'));
});
