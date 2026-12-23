// Gap-hunt 2026-12-21 16:23 PKT — queue D+F+G.
// D: industry change silently overwrote edited goals/knowledge.
// F: prospect email/WhatsApp unvalidated; "Demo Sent" marked on click
//    before anything was actually sent.
// G: SVG avatar/icon accepted by the picker but never rendered by
//    safeWidgetImageUrl — silent fallback, seller thinks it applied.
// Run: node tests/gap-hunt-2026-12-21o.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { industryChangeUpdate, industryTemplate, suggestGoal } from '../src/lib/industries.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

check('unedited templates are replaced on industry change', () => {
  const old = industryTemplate('Salon & Beauty');
  const upd = industryChangeUpdate({ from: 'Salon & Beauty', to: 'Food & Beverage', voiceGoal: old.voiceGoal, chatbotGoal: old.chatbotGoal, knowledge: old.knowledge.join('\n') });
  const t = industryTemplate('Food & Beverage');
  assert.equal(upd.voiceGoal, t.voiceGoal);
  assert.equal(upd.chatbotGoal, t.chatbotGoal);
  assert.equal(upd.knowledge, t.knowledge.join('\n'));
  assert.deepEqual(upd.kept, []);
});

check('edited goals and knowledge survive industry change', () => {
  const upd = industryChangeUpdate({ from: 'Salon & Beauty', to: 'Food & Beverage', voiceGoal: 'My own voice goal: only bridal bookings.', chatbotGoal: 'My own chat goal.', knowledge: 'Haircut Rs 800' });
  assert.equal(upd.voiceGoal, 'My own voice goal: only bridal bookings.');
  assert.equal(upd.chatbotGoal, 'My own chat goal.');
  assert.equal(upd.knowledge, 'Haircut Rs 800');
  assert.deepEqual(upd.kept, ['voice goal', 'chatbot goal', 'knowledge']);
});

check('empty fields get the new template, edited sibling is kept', () => {
  const upd = industryChangeUpdate({ from: 'Other', to: 'Healthcare & Medical', voiceGoal: '', chatbotGoal: 'Edited chat goal' });
  assert.equal(upd.voiceGoal, industryTemplate('Healthcare & Medical').voiceGoal);
  assert.equal(upd.chatbotGoal, 'Edited chat goal');
  assert.deepEqual(upd.kept, ['chatbot goal']);
});

check('Let AI Suggest text counts as unedited template', () => {
  const suggested = suggestGoal('Salon & Beauty', 'Glow Studio', 'voice');
  const upd = industryChangeUpdate({ from: 'Salon & Beauty', to: 'Real Estate', businessName: 'Glow Studio', voiceGoal: suggested, chatbotGoal: '' });
  assert.equal(upd.voiceGoal, industryTemplate('Real Estate').voiceGoal);
  assert.deepEqual(upd.kept, []);
});

check('all three industry-change sites use the guard', () => {
  for (const f of ['src/components/AgentStudio.tsx', 'src/views/Dashboard.tsx', 'src/views/AIHome.tsx']) {
    assert.ok(src(f).includes('industryChangeUpdate({'), f);
  }
  const studio = src('src/components/AgentStudio.tsx');
  assert.ok(!studio.includes('setVoiceGoal(t.voiceGoal)'), 'studio must not overwrite goals directly');
});

check('prospect email and WhatsApp are validated before save', () => {
  const d = src('src/views/Dashboard.tsx');
  assert.ok(d.includes('if (!isValidEmail(email))'));
  assert.ok(d.includes('if (whatsapp.trim() && !isValidPhone(whatsapp))'));
  assert.ok(d.includes('Nothing was saved yet'));
});

check('Demo Sent is no longer marked just for opening mail/WhatsApp', () => {
  const d = src('src/views/Dashboard.tsx');
  assert.ok(!d.includes("onClick={() => p.onUpdateProspect(pr.id, { status: 'Demo Sent' })}"));
  assert.ok(d.includes('after you actually send it, set the status to "Demo Sent" yourself'));
  assert.ok(d.includes('Email looks invalid — demo cannot be emailed'));
});

check('SVG avatar/icon rejected up front, picker limited to renderable types', () => {
  const s = src('src/components/AgentStudio.tsx');
  assert.ok(s.includes('widgetImageFileOk'));
  assert.ok(s.includes('SVG and other formats do not show in the chat widget'));
  assert.ok(!s.includes('accept="image/*"'));
  assert.equal((s.match(/accept="image\/png,image\/jpeg,image\/gif,image\/webp"/g) ?? []).length, 2);
});

console.log(`\n${passed} checks passed`);
