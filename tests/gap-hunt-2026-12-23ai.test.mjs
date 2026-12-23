// Gap-hunt 2026-12-23ai (batch B: AIHome + SellerLanding seller ease).
// Probe-confirmed before the fix:
// - Finder deduped emails BEFORE niche/city filtering, so a
//   non-matching prospect sharing an email hid the matching one
//   (0 results); substring matching sent drafts to wrong businesses
//   ("art" -> Smart Cuts, "spa" -> Spalding Dental, city "London"
//   -> Londonderry); result emails kept surrounding spaces (broken
//   mailto); Copy all/Export claimed success on an empty list.
// - GuidedBuilder stayed editable while creating and after done:
//   edits during the save vanished on draft-clear, and tapping an
//   industry pill after Create reopened the filled form one step
//   from a duplicate agent. Same-industry pill kicked form -> back.
// - Draft restore: one non-string field dropped the WHOLE guided/
//   form draft; blank webLines inflated the facts count; an empty
//   own-scope draft blocked claiming the legacy draft forever; an
//   unknown form industry rendered as Retail but saved as junk.
// - Chat history restore kept duplicate ids and unbounded messages.
// - SellerLanding sandbox answered from the raw industry template,
//   presenting invented timings/policies (salon 11-9, retail
//   delivery/returns) as the visitor's own; Enter in its fields was
//   a dead key (no form); restored values were uncapped.
// - FormBuilder: no double-submit ref guard, a throw stranded
//   Creating... forever, Let AI Suggest silently overwrote edited
//   goals, errors rendered as green success text.
// - chatPersist stored whitespace-only "messages" and an empty
//   client_id record; a non-string created_at could throw sorting.
// Run: node --test tests/gap-hunt-2026-12-23ai.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => store.get(k) ?? null,
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
};
const drafts = await import('../src/lib/drafts.ts');
const chatPersist = await import('../src/lib/chatPersist.ts');
const industries = await import('../src/lib/industries.ts');
const aiHome = readFileSync(new URL('../src/views/AIHome.tsx', import.meta.url), 'utf8');
const landing = readFileSync(new URL('../src/views/SellerLanding.tsx', import.meta.url), 'utf8');
const dashboard = readFileSync(new URL('../src/views/Dashboard.tsx', import.meta.url), 'utf8');

// findProspects lives in AIHome.tsx (JSX): extract + type-strip it.
function loadFinder() {
  const seg = aiHome.slice(aiHome.indexOf('function stem'), aiHome.indexOf('interface FinderBlockProps'));
  const code = seg
    .replace(/export function/g, 'function')
    .replace(/: (FinderResult\[\]|string\[\]|Prospect\[\]|string|number|boolean)/g, '')
    .replace(/<string>/g, '');
  return new Function(`${code}; return findProspects;`)();
}
const findProspects = loadFinder();
const P = (businessName, email, industry, city) => ({ businessName, email, industry, city });

test('finder: shared email does not hide the matching prospect', () => {
  const out = findProspects([
    P('Tasty Bakery', 'a@x.com', 'Food & Beverage', 'London'),
    P('Glow Salon', 'a@x.com', 'Salon & Beauty', 'London'),
  ], 'salons', 10, 'London');
  assert.deepEqual(out.map((r) => r.businessName), ['Glow Salon']);
  // True duplicates of a listed email still collapse to one row.
  const dup = findProspects([
    P('Glow Salon', 'a@x.com', 'Salon & Beauty'),
    P('Glow Salon Two', 'A@x.com', 'Salon & Beauty'),
  ], 'salons', 10);
  assert.equal(dup.length, 1);
});

test('finder: whole-word niche and city, trimmed email', () => {
  assert.deepEqual(findProspects([P('Smart Cuts', 's@x.com', 'Salon & Beauty')], 'art', 10), []);
  assert.deepEqual(findProspects([P('Spalding Dental', 'd@x.com', 'Healthcare & Medical')], 'spa', 10), []);
  assert.deepEqual(
    findProspects([P('Londonderry Salon', 'l@x.com', 'Salon & Beauty', 'Derry')], 'salons', 10, 'London'), []);
  // Real matches still work: plural niche, multiword city in name,
  // hyphenated niche, padded stored email.
  const out = findProspects([
    P('Glow Salons', '  g@x.com ', 'Salon & Beauty', 'London'),
    P('New York Dental', 'n@x.com', 'Healthcare & Medical', ''),
    P('ShopKart', 'k@x.com', 'Retail & E-commerce', ''),
  ], 'salons', 10, 'London');
  assert.deepEqual(out, [{ businessName: 'Glow Salons', email: 'g@x.com', industry: 'Salon & Beauty' }]);
  assert.equal(findProspects([P('New York Dental', 'n@x.com', 'Healthcare & Medical', '')],
    'dental clinics', 10, 'New York').length, 1);
  assert.equal(findProspects([P('ShopKart', 'k@x.com', 'Retail & E-commerce', '')],
    'e-commerce', 10).length, 1);
  // Corrupt prospect rows never crash the finder.
  assert.deepEqual(findProspects([null, { businessName: 7 }, P('Glow Salon', 'g@x.com', 'Salon & Beauty')],
    'salons', 10).length, 1);
});

test('finder: no Copy/Export success claim on an empty list', () => {
  assert.match(aiHome, /\{p\.results\.length > 0 && \(\s*<div className="row-actions">\s*<button className="btn small" onClick=\{copyAll\}>Copy all<\/button>/);
});

test('guided builder locks while creating/done; pill cannot reopen a finished build', () => {
  assert.match(aiHome, /const formLocked = creating \|\| step === 'done';/);
  assert.match(aiHome, /if \(step === 'done' \|\| creatingRef\.current\) return;/);
  assert.match(aiHome, /if \(v === industry && step !== 'industry'\) return;/);
  assert.match(aiHome, /setStep\(step === 'form' \? 'form' : 'business'\);/);
  // Every guided field/button honours the lock.
  const guided = aiHome.slice(aiHome.indexOf('export function GuidedBuilder'), aiHome.indexOf('// ---- AI lead finder ----'));
  assert.ok((guided.match(/disabled=\{formLocked/g) ?? []).length >= 10,
    `formLocked wirings: ${(guided.match(/disabled=\{formLocked/g) ?? []).length}`);
});

test('chat history restore dedupes ids and caps transcripts', () => {
  assert.match(aiHome, /const seenIds = new Set<string>\(\);/);
  assert.match(aiHome, /if \(seenIds\.has\(r\.id\)\) continue;/);
  assert.match(aiHome, /\.slice\(-100\)/);
  assert.match(aiHome, /text: m\.text\.slice\(0, 8000\)/);
});

test('draft restore: one corrupt field no longer drops the whole draft', () => {
  store.set(drafts.guidedDraftKey('g1'), JSON.stringify({
    step: 'form', industry: 'Salon & Beauty', businessName: 123, agentName: 'Sarah',
    website: '', goal: 'Book', webLines: ['', '  ', 'Haircut Rs 800', 'Haircut Rs 800'],
    webSource: 'website', pasteText: '',
  }));
  const g = drafts.loadGuidedDraft('g1');
  assert.equal(g.agentName, 'Sarah');
  assert.equal(g.businessName, '');
  assert.equal(g.step, 'business', 'step downgrades, fields kept');
  assert.deepEqual(g.webLines, ['Haircut Rs 800'], 'blank/duplicate facts dropped');
  store.set(drafts.formDraftKey('f1'), JSON.stringify({
    clientId: 'c1', name: 42, industry: 'Martian Mining', agentType: 'both',
    voiceGoal: 'v', chatbotGoal: 'c', firstMessage: 'hi', knowledge: 'k',
  }));
  const f = drafts.loadFormDraft('f1');
  assert.equal(f.name, '');
  assert.equal(f.voiceGoal, 'v', 'rest of the form survives');
  assert.equal(f.industry, 'Other', 'unknown industry never renders/saves as another');
  store.set(drafts.formDraftKey('f2'), JSON.stringify({
    clientId: 'c1', name: 'Rose', industry: 'Salon & Beauty', agentType: 'chat',
    voiceGoal: '', chatbotGoal: '', firstMessage: '', knowledge: '',
  }));
  assert.equal(drafts.loadFormDraft('f2').industry, 'Salon & Beauty');
});

test('empty own-scope draft does not block the legacy claim', () => {
  store.set(drafts.guidedDraftKey('own'), JSON.stringify({
    step: 'industry', industry: '', businessName: '', agentName: '',
    website: '', goal: '', webLines: [], webSource: 'website', pasteText: '',
  }));
  drafts.saveGuidedDraft('legacy', {
    step: 'business', industry: 'Salon & Beauty', businessName: 'Glow', agentName: '',
    website: '', goal: '', webLines: [], webSource: 'website', pasteText: '',
  });
  const claimed = drafts.loadGuidedDraftWithLegacy('own', 'legacy');
  assert.equal(claimed.businessName, 'Glow');
  assert.equal(drafts.loadGuidedDraft('legacy'), null, 'legacy claimed once');
  // A real own draft still wins and leaves the legacy one alone.
  drafts.saveGuidedDraft('legacy2', {
    step: 'business', industry: 'Salon & Beauty', businessName: 'Legacy', agentName: '',
    website: '', goal: '', webLines: [], webSource: 'website', pasteText: '',
  });
  const own = drafts.loadGuidedDraftWithLegacy('own', 'legacy2');
  assert.equal(own.businessName, 'Glow');
  assert.equal(drafts.loadGuidedDraft('legacy2').businessName, 'Legacy');
});

test('seller landing demo: sample-labelled knowledge, Enter builds, capped restore', () => {
  assert.match(landing, /prospectDemoKnowledge\(industry, name\)/);
  assert.doesNotMatch(landing, /industryTemplate\(industry\)/);
  // The sample knowledge itself never asserts invented timings.
  const sample = industries.prospectDemoKnowledge('Salon & Beauty', 'Glow');
  assert.ok(!sample.includes('11 am to 9 pm'), sample);
  assert.match(sample, /sample demo/i);
  assert.match(landing, /<form style=\{\{ display: 'grid', gap: 10 \}\} onSubmit=\{\(e\) => \{ e\.preventDefault\(\); build\(\); \}\}>/);
  assert.match(landing, /<button type="submit" className="btn primary"[^>]*>\s*Build my demo/);
  assert.match(landing, /savedCaps/);
  assert.match(landing, /text: m\.text\.slice\(0, 2000\)/);
});

test('form builder: ref guard, throw recovery, suggest confirm, honest error style', () => {
  const form = dashboard.slice(dashboard.indexOf('function FormBuilder'), dashboard.indexOf('function NumbersTab'));
  assert.match(form, /const creatingRef = useRef\(false\);/);
  assert.match(form, /if \(creatingRef\.current\) return;/);
  assert.match(form, /A throw\/rejection used to strand creating=true/);
  assert.match(form, /Replace your edited goal text with the suggestion\?/);
  assert.match(form, /className=\{msgIsError \? 'err' : 'ok'\} role=\{msgIsError \? 'alert' : 'status'\}/);
  assert.ok((form.match(/disabled=\{creating/g) ?? []).length >= 9,
    `creating wirings: ${(form.match(/disabled=\{creating/g) ?? []).length}`);
});

test('chatPersist: whitespace is not a message; corrupt rows never throw', () => {
  assert.deepEqual(
    chatPersist.sanitizeChatMessages([
      { role: 'agent', text: 'Hello', at: '' },
      { role: 'user', text: '   ', at: '' },
    ]).map((m) => m.text),
    ['Hello'],
  );
  assert.equal(chatPersist.shouldPersistChat([{ role: 'user', text: '   ', at: '' }]), false);
  assert.equal(chatPersist.shouldPersistChat([{ role: 'user', text: 'hi', at: '' }]), true);
  const rec = chatPersist.chatRowsToRecord([
    { client_id: 'c1', messages: [{ role: 'user', text: 'second', at: '' }], created_at: '2026-01-02' },
    { client_id: 'c1', messages: [{ role: 'user', text: 'first', at: '' }], created_at: 123 },
    { client_id: '', messages: [{ role: 'user', text: 'ghost', at: '' }], created_at: '2026-01-01' },
  ]);
  assert.deepEqual(Object.keys(rec), ['c1']);
  assert.deepEqual(rec.c1.map((m) => m.text), ['first', 'second']);
});
