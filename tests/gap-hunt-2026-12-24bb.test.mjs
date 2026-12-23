// Gap-hunt 2026-12-24bb (Batch A, chatbot/agent editability field caps
// + save validation consistency).
// Probe-confirmed before the fix:
// - Agent-tab Chatbot Goal textarea had no maxLength while Bot
//   Builder capped the SAME synced state at 2000; voice goal, system
//   prompt, base knowledge, integration request, KB paste/text/edit,
//   action names, SMS message and custom-field label were uncapped
//   too (KB file route already capped content at 20,000). A 5000-char
//   system prompt crowded personality/additional-info out of the
//   brain's 1500-char builder block entirely (probe: markers absent).
// - Draft restore cast values unchecked: a numeric draft knowledge
//   crashed render (knowledge.split is not a function), a junk
//   voiceProvider crashed VOICES[voiceProvider].filter, and oversized
//   draft values bypassed every input maxLength.
// - Transfer phone check required only 7+ digits: a 100-digit string
//   and "0000000" saved and were read to visitors as the human number.
// - Custom field label: "!!!" and duplicates of existing fields were
//   added (asked twice in one booking); empty label silently did
//   nothing. NUL/control chars in name/greeting passed validation and
//   failed server-side (Postgres text cannot store NUL).
// Run: node --test tests/gap-hunt-2026-12-24bb.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import {
  STUDIO_CAPS,
  capStudioText,
  customFieldLabelIssue,
  studioFieldIssue,
  transferPhoneIssue,
} from '../src/lib/agentStudioGuard.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('one cap table: Agent tab and Bot Builder share the goal cap', () => {
  assert.equal(STUDIO_CAPS.chatbotGoal, 2000);
  assert.equal(STUDIO_CAPS.botPersonality, 2000);
  assert.equal(STUDIO_CAPS.botAdditionalInfo, 4000);
  assert.equal(STUDIO_CAPS.kbContent, 20000); // matches KB file route
  assert.equal(STUDIO_CAPS.knowledge, 20000);
  const studio = read('src/components/AgentStudio.tsx');
  // Goal boxes are off the seller view; cap table still guards state.
  assert.ok(!studio.includes('maxLength={STUDIO_CAPS.chatbotGoal}'));
  for (const cap of ['systemPrompt', 'knowledge', 'integrationRequest',
    'kbTitle', 'kbContent', 'kbUrl', 'actionName', 'transferPhone', 'smsMessage',
    'customLabel', 'name', 'businessName', 'website', 'firstMessage', 'offlineMessage']) {
    assert.ok(studio.includes(`maxLength={STUDIO_CAPS.${cap}}`), `missing maxLength for ${cap}`);
  }
});

test('capStudioText: valid values byte-identical, junk/oversized safe', () => {
  assert.equal(capStudioText('Haircut Rs 500 — واک اِن', 'fb', 2000), 'Haircut Rs 500 — واک اِن');
  assert.equal(capStudioText('x'.repeat(2000), 'fb', 2000).length, 2000);
  assert.equal(capStudioText('x'.repeat(5000), 'fb', 2000).length, 2000);
  assert.equal(capStudioText(123, 'fb', 2000), 'fb');
  assert.equal(capStudioText(null, 'fb', 2000), 'fb');
  assert.equal(capStudioText(undefined, '', 60), '');
  // Cut never leaves half a surrogate pair.
  const cut = capStudioText('a'.repeat(59) + '\u{1F600}tail', '', 60);
  assert.equal(cut, 'a'.repeat(59));
});

test('studioFieldIssue: oversized changed value refused, legacy unchanged round-trips', () => {
  const legacy = 'g'.repeat(3000);
  // Unchanged legacy over-cap value does not block unrelated saves.
  assert.equal(studioFieldIssue([
    { label: 'Chatbot Goal', value: legacy, cap: 2000, savedValue: legacy },
  ]), null);
  // Changed past the cap: refused with field + limit named.
  const issue = studioFieldIssue([
    { label: 'Chatbot Goal', value: `${legacy}!`, cap: 2000, savedValue: legacy },
  ]);
  assert.match(issue, /Chatbot Goal is too long \(3001 characters, limit 2000\)/);
  assert.match(issue, /Nothing was saved/);
  // Valid values pass untouched, including Urdu/newlines/tabs in multiline.
  assert.equal(studioFieldIssue([
    { label: 'Business Knowledge', value: 'قیمت: 500\n\tHaircut', cap: 20000 },
    { label: 'Bot / agent name', value: 'Sarah', cap: 60, singleLine: true },
  ]), null);
});

test('studioFieldIssue: NUL and single-line control chars refused', () => {
  assert.match(
    studioFieldIssue([{ label: 'Bot / agent name', value: 'Sar\u0000ah', cap: 60, singleLine: true }]),
    /hidden character/,
  );
  assert.match(
    studioFieldIssue([{ label: 'First Message / greeting', value: 'Hi\u0007there', cap: 300, singleLine: true }]),
    /hidden character/,
  );
  // NUL is refused even in multiline fields (cannot be stored).
  assert.match(
    studioFieldIssue([{ label: 'Business Knowledge', value: 'fact\u0000line', cap: 20000 }]),
    /hidden character/,
  );
  assert.match(
    studioFieldIssue([{ label: 'Voice Goal', value: 42, cap: 2000 }]),
    /could not be read/,
  );
});

test('transferPhoneIssue: placeholder/oversized refused, real numbers pass', () => {
  assert.match(transferPhoneIssue(''), /required/);
  assert.match(transferPhoneIssue('0000000'), /placeholder/);
  assert.match(transferPhoneIssue(`+${'1'.repeat(100)}`), /too long/);
  assert.match(transferPhoneIssue('12345'), /too short/);
  assert.match(transferPhoneIssue('call-me-1234567'), /does not look/);
  assert.equal(transferPhoneIssue('+44 20 7946 0958'), null);
  assert.equal(transferPhoneIssue('+92 300 1234567'), null);
  assert.equal(transferPhoneIssue('(020) 7946-0958'), null);
});

test('customFieldLabelIssue: junk/duplicate refused, real labels pass', () => {
  assert.match(customFieldLabelIssue('', ['Name']), /Type a field name/);
  assert.match(customFieldLabelIssue('!!!', ['Name']), /no letters or numbers/);
  assert.match(customFieldLabelIssue(' name ', ['Name', 'Phone']), /already a field/);
  assert.equal(customFieldLabelIssue('Preferred stylist', ['Name', 'Phone']), null);
  assert.equal(customFieldLabelIssue('پسندیدہ وقت', ['Name']), null);
});

test('studio wiring: draft restore guarded, save/KB/action gates present', () => {
  const studio = read('src/components/AgentStudio.tsx');
  // Draft text type-checked + capped; saved values verbatim.
  assert.match(studio, /const dvt = \(key: string, fallback: string, cap: number\)/);
  assert.match(studio, /dvt\('knowledge', a\.knowledge, STUDIO_CAPS\.knowledge\)/);
  assert.match(studio, /dvt\('chatbotGoal', a\.chatbotGoal, STUDIO_CAPS\.chatbotGoal\)/);
  // Junk voiceProvider / agentType / responsiveness cannot crash render.
  assert.match(studio, /dv\('voiceProvider', a\.voiceProvider\) === 'ElevenLabs'/);
  assert.match(studio, /v === 'voice' \|\| v === 'chat' \|\| v === 'both'/);
  // Save validation covers goals/prompt/knowledge/actions/fields.
  assert.match(studio, /const fieldIssue = studioFieldIssue\(\[/);
  assert.match(studio, /label: 'System Prompt', value: systemPrompt/);
  assert.match(studio, /label: 'SMS message', value: x\.message/);
  // KB add + edit gates; transfer + custom-field gates.
  assert.match(studio, /const kbIssue = studioFieldIssue\(\[/);
  assert.match(studio, /const editIssue = studioFieldIssue\(\[/);
  assert.match(studio, /const phoneIssue = transferPhoneIssue\(phone\);/);
  assert.match(studio, /const labelIssue = customFieldLabelIssue\(label, fields\.map/);
  // Old weak transfer check is gone.
  assert.ok(!studio.includes("phone.replace(/\\D/g, '').length < 7"));
});
