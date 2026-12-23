// Gap-hunt 2026-12-24be (angle B, AI Home + guided builder ease-of-use).
// Probe/trace-confirmed before the fix:
// - GuidedBuilder had no field caps (Studio caps name 60 / business
//   80 / goal 2000): an oversized goal created an agent Studio then
//   refused to save edits on; junk names ("!!!", "123") created a
//   client + "Welcome to !!!" greeting with no downstream check.
// - Validation errors sat at the card bottom (offscreen on mobile),
//   never focused/marked the field, and stayed stale while typing.
// - Changing industry silently cleared captured website facts and
//   swapped/kept the goal with no word; "Let AI Suggest" is a local
//   template but never said so (FormBuilder already discloses it).
// - Restored guided drafts were uncapped (goal/name/paste/webLines)
//   and an unknown industry stranded the seller on a form for an
//   industry that does not exist.
// - Finder copy failure announced as success (role=status, ok
//   class); export claimed the file landed; long subject/URL words
//   overflowed the draft and knowledge list on mobile.
// - Prompt inputs uncapped (persisted-prompt quota, ask payload);
//   Enter during an in-flight answer swallowed the question silently.
// Run: node --test tests/gap-hunt-2026-12-24be.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { guidedDraftKey, loadGuidedDraft } from '../src/lib/drafts.ts';
import { STUDIO_CAPS } from '../src/lib/agentStudioGuard.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

function stubStorage() {
  const map = new Map();
  globalThis.localStorage = {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
  return map;
}

test('restored guided draft is capped to the Studio field caps', () => {
  const map = stubStorage();
  map.set(guidedDraftKey('s1'), JSON.stringify({
    step: 'form', industry: 'Salon & Beauty',
    businessName: 'B'.repeat(200), agentName: 'A'.repeat(200),
    website: `https://example.com/${'x'.repeat(3000)}`,
    goal: 'G'.repeat(5000), webLines: [], webSource: 'website',
    pasteText: 'P'.repeat(30000),
  }));
  const d = loadGuidedDraft('s1');
  assert.equal(d.businessName.length, STUDIO_CAPS.businessName);
  assert.equal(d.agentName.length, STUDIO_CAPS.name);
  assert.equal(d.website.length, STUDIO_CAPS.website);
  assert.equal(d.goal.length, STUDIO_CAPS.voiceGoal);
  assert.equal(d.pasteText.length, STUDIO_CAPS.kbContent);
});

test('within-cap restored values pass through byte-identical, Urdu intact', () => {
  const map = stubStorage();
  const draft = {
    step: 'form', industry: 'Salon & Beauty', businessName: 'احمد سیلون',
    agentName: 'سارة', website: 'https://salon.example.com',
    goal: 'Book appointments.', webLines: ['Open 9-9'], webSource: 'website',
    pasteText: 'some pasted text',
  };
  map.set(guidedDraftKey('s2'), JSON.stringify(draft));
  assert.deepEqual(loadGuidedDraft('s2'), draft);
});

test('unknown restored industry drops back to the industry step', () => {
  const map = stubStorage();
  map.set(guidedDraftKey('s3'), JSON.stringify({
    step: 'form', industry: 'Not A Real Industry', businessName: 'Bright',
    agentName: '', website: '', goal: '', webLines: [],
    webSource: 'website', pasteText: '',
  }));
  const d = loadGuidedDraft('s3');
  assert.equal(d.industry, '');
  assert.equal(d.step, 'industry');
  assert.equal(d.businessName, 'Bright'); // typed fields kept
});

test('corrupt webLines count/length capped, real facts kept', () => {
  const map = stubStorage();
  map.set(guidedDraftKey('s4'), JSON.stringify({
    step: 'form', industry: 'Salon & Beauty', businessName: 'Bright',
    agentName: '', website: '', goal: '',
    webLines: Array.from({ length: 500 }, (_, i) => `fact ${i} ${'y'.repeat(3000)}`),
    webSource: 'website', pasteText: '',
  }));
  const d = loadGuidedDraft('s4');
  assert.equal(d.webLines.length, 50);
  assert.ok(d.webLines.every((l) => l.length <= 2000));
});

test('guided builder: caps, junk-name rule, focus + aria on errors', () => {
  const src = read('src/views/AIHome.tsx');
  for (const cap of ['STUDIO_CAPS.businessName', 'STUDIO_CAPS.name',
    'STUDIO_CAPS.website', 'STUDIO_CAPS.voiceGoal', 'STUDIO_CAPS.kbContent']) {
    assert.ok(src.includes(`maxLength={${cap}}`), cap);
  }
  // Any-script letter rule for business + agent name (Urdu passes).
  assert.ok((src.match(/\\p\{L\}/gu) ?? []).length >= 3);
  assert.ok(src.includes("fieldError('business'"));
  assert.ok(src.includes("fieldError('agent'"));
  assert.ok(src.includes("fieldError('goal'"));
  assert.ok(src.includes("aria-describedby={errField === 'agent' ? 'guided-form-err' : undefined}"));
  assert.ok(src.includes("aria-describedby={webErr ? 'guided-web-err' : undefined}"));
  // Editing a field clears its stale error.
  assert.ok(src.includes("clearFieldError('business')"));
  assert.ok(src.includes("clearFieldError('agent')"));
  assert.ok(src.includes("clearFieldError('goal')"));
});

test('industry change and suggestion say what happened', () => {
  const src = read('src/views/AIHome.tsx');
  assert.ok(src.includes('Industry changed — the captured facts were cleared'));
  assert.ok(src.includes('Your edited goal was kept'));
  assert.ok(src.includes('Suggestion applied (local template — no AI call was made).'));
});

test('finder copy failure is an alert; export claim is honest; long words wrap', () => {
  const src = read('src/views/AIHome.tsx');
  assert.ok(src.includes("role={copiedIsError ? 'alert' : 'status'}"));
  assert.ok(src.includes('Export started — check your downloads for leads.csv.'));
  assert.ok(!src.includes('List exported as leads.csv.'));
  assert.ok(src.includes('<pre className="outreach-draft-body" style={{ overflowWrap: \'anywhere\' }}>'));
});

test('prompt inputs capped; Enter while answering explains itself', () => {
  const src = read('src/views/AIHome.tsx');
  assert.equal((src.match(/maxLength=\{4000\}/g) ?? []).length, 4);
  assert.ok(src.includes('Ava is still answering — wait for the reply'));
});
