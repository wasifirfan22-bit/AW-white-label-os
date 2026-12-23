// Gap-hunt 2026-12-21 15:23 PKT — Bot Builder edits must reach the brain.
// Audit queue A+B: (A) personality/goal/additional-info/answer-style saved
// in Bot Builder never reached the server-bound prompt on the live widget
// (only system_prompt + leadCapture did), and the builder preview bound
// to the SAVED agent row, so unsaved edits were ignored in preview AI
// answers (draft/paused agents got no AI answer at all). (B) Bot Builder
// Business Name saved to clients.business_name but get_public_agent never
// returned it, so the public widget header guessed from the greeting.
// Run: node tests/gap-hunt-2026-12-21n.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { boundAgentIdFor } from '../src/lib/chatbot.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const UUID = '123e4567-e89b-12d3-a456-426614174000';

check('visitor widget binds the saved real agent server-side', () => {
  assert.equal(boundAgentIdFor({ id: UUID }, {}), UUID);
  assert.equal(boundAgentIdFor({ id: UUID }, { channel: 'chat' }), UUID);
});

check('builder preview with unsaved edits does NOT bind the saved row', () => {
  assert.equal(boundAgentIdFor({ id: UUID }, { unsavedPreview: true }), undefined);
});

check('demo/local agents never bind (no DB row)', () => {
  assert.equal(boundAgentIdFor({ id: 'demo-agent-1' }, {}), undefined);
  assert.equal(boundAgentIdFor(undefined, {}), undefined);
  assert.equal(boundAgentIdFor({ id: '' }, { unsavedPreview: true }), undefined);
});

check('ChatWidget passes unsavedPreview only from builder livePreview', () => {
  const w = src('src/components/ChatWidget.tsx');
  assert.equal((w.match(/unsavedPreview: Boolean\(livePreview\)/g) ?? []).length, 2);
  assert.ok(!w.includes('unsavedPreview: Boolean(preview)'),
    'preview flag is also the public embed — it must never unbind');
});

check('server bound prompt uses Bot Builder fields, capped and deduped', () => {
  const fn = src('supabase/functions/gemini-proxy/index.ts');
  assert.ok(fn.includes('voice_goal,chatbot_goal,personality_default,language,timezone'),
    'agent select carries goal/personality/language/timezone columns');
  for (const needle of [
    'bot.personality', 'bot.goal', 'bot.additionalInfo', 'bot.answerStyle',
    'Primary objective:', 'Chatbot personality:', 'Answer style:',
    'Additional business information:',
    'never a source of prices beyond what is written here',
    'the BUSINESS FACTS above win on any conflict',
    'seenGoals', 'botText(bot.personality, 500)', 'botText(bot.additionalInfo, 1000)',
  ]) assert.ok(fn.includes(needle), `gemini-proxy missing: ${needle}`);
  // Channel goal: voice uses voice_goal, chat uses chatbot_goal.
  assert.ok(fn.includes("chan === 'voice' ? agent.voice_goal : agent.chatbot_goal"));
  // Facts-only rule still first, builder settings still inside it.
  assert.ok(fn.indexOf('BUSINESS FACTS:')
    < fn.indexOf('AGENT SETTINGS FROM ITS BUILDER'));
});

check('delta24 returns business_name only on the live path, nothing else new', () => {
  const sql = src('supabase/delta24_public_business_name.sql');
  // Gap-hunt 2026-12-22r: business_name capped at 200 chars in bundle.
  assert.ok(sql.includes("'business_name', nullif(left(btrim(coalesce(v_business_name, '')), 200), '')"));
  assert.ok(sql.includes('from public.clients c where c.id = v_agent.client_id'));
  // Paused bundle unchanged: no business name leak.
  assert.ok(sql.includes("return jsonb_build_object('paused', true, 'seller_id', v_agent.seller_id);"));
  assert.ok(sql.indexOf("jsonb_build_object('paused', true") < sql.indexOf('v_business_name\n    from public.clients')
    || sql.indexOf('seller_is_live') < sql.indexOf('select c.business_name'));
  // No new private fields.
  for (const banned of ['contact_email', 'contact_phone', 'system_prompt', "'extras'"])
    assert.ok(!sql.includes(`'${banned.replace(/'/g, '')}', v_agent`) || banned === "'extras'", banned);
  // Gap-hunt 2026-12-22r: extras strip now behind jsonb object-guard.
  assert.ok(sql.includes("when jsonb_typeof(v_agent.widget_settings) = 'object'"));
  assert.ok(sql.includes("then v_agent.widget_settings - 'extras'"));
  assert.ok(sql.includes('grant execute on function public.get_public_agent(uuid) to anon, authenticated;'));
});

check('schema.sql ends with delta25 verbatim, delta24 mirrored (fresh installs match)', () => {
  const schema = src('supabase/schema.sql');
  assert.ok(schema.includes(src('supabase/delta24_public_business_name.sql').trimEnd()));
  assert.ok(schema.endsWith(src('supabase/delta25_public_offline_message.sql')));
});

check('public loader prefers RPC business_name, greeting fallback kept', () => {
  const rd = src('src/lib/realData.ts');
  assert.ok(rd.includes('export function resolvePublicBusinessName('));
  assert.ok(rd.includes('businessName: resolvePublicBusinessName(bundle.business_name, row)'));
  assert.ok(rd.includes('business_name?: string;'));
  assert.ok(rd.includes('return deriveBusinessName(row as AgentRow);'),
    'pre-delta24 databases still get the greeting-derived name');
});

console.log(`\n${passed}/${passed} checks PASS`);
