import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyIntent, detectLanguageStyle, extractGivenDetails, buildBrainPrompt, changeReply, escalationReply, unknownReply, conversationalFieldPrompt } from '../src/lib/brain.ts';
import { answerQuestion } from '../src/lib/chatbot.ts';

const salon = 'Haircut $15\nFacial $30\nOpen Mon-Sat 9am-9pm\nLocated on Main Street';
const clinic = 'Consultation $40\nOpen daily 8am-10pm';
const rest = 'Family platter $45\nOpen daily 12pm-11pm';

test('salon roman urdu price+timing multi-question intent/lang', () => {
  const q = 'Haircut ka price kitna hai aur aap kab band hote hain?';
  assert.equal(detectLanguageStyle(q), 'roman-urdu');
  assert.ok(['price','timing'].includes(classifyIntent(q)));
  const p = buildBrainPrompt({businessName:'Glow',knowledge:salon,channel:'voice'});
  assert.match(p, /answer each part/); assert.match(p, /\$15/);
});
test('clinic urdu script price/timing/change', () => {
  assert.equal(classifyIntent('قیمت کتنی ہے؟'), 'price');
  assert.equal(classifyIntent('اوقات کیا ہیں؟'), 'timing');
  assert.equal(detectLanguageStyle('اپائنٹمنٹ منسوخ کرنی ہے'), 'urdu-script');
  assert.equal(classifyIntent('اپائنٹمنٹ منسوخ کرنی ہے'), 'change');
  assert.match(conversationalFieldPrompt({key:'phone',label:'Phone'},'urdu-script'), /فون/);
});
test('change/cancel never claimed done, roman urdu', () => {
  assert.equal(classifyIntent('Meri booking cancel karna hai'), 'change');
  assert.equal(classifyIntent('Please reschedule my appointment'), 'change');
  const r = answerQuestion('Meri booking cancel karna hai', salon, 'Glow');
  assert.match(r, /Zaroor/); assert.match(r, /confirm nahi/);
  assert.match(changeReply('Glow','english'), /will not claim/);
});
test('complaint mirrors language, escalation', () => {
  assert.equal(classifyIntent('Bohat ganda experience tha, shikayat hai'), 'escalation');
  assert.match(escalationReply('Glow',undefined,true,'roman-urdu'), /Maafi/);
  assert.match(answerQuestion('manager se baat karni hai', salon, 'Glow'), /Maafi|team/);
});
test('unknown honest + mirrored, no invented price', () => {
  const r = answerQuestion('Kya aap home service dete hain, price batao?', salon, 'Glow');
  assert.match(r, /maloomat|information/); assert.doesNotMatch(r, /\$\d/);
  assert.match(unknownReply('Glow',{lang:'urdu-script'}), /معلومات/);
});
test('restaurant party size + details prefill', () => {
  const g = extractGivenDetails('My name is Sara, table for 4 tomorrow at 8 pm, phone +44 20 7946 0958');
  assert.equal(g.partySize, '4'); assert.equal(g.name, 'Sara');
  assert.ok(!g.appointment.includes('7946'));
});
test('off-topic, vague, allergy, emergency guidance in prompt', () => {
  const p = buildBrainPrompt({businessName:'Care',knowledge:clinic,channel:'chat'});
  assert.match(p, /unrelated to this business/);
  assert.match(p, /vague/); assert.match(p, /Allergies/); assert.match(p, /emergency/);
  assert.match(p, /specific problem back/);
});
test('english clinic/restaurant facts grounded', () => {
  assert.match(answerQuestion('How much is a consultation?', clinic, 'Care'), /\$40/);
  assert.match(answerQuestion('What time do you close?', rest, 'Food'), /11pm/);
});
