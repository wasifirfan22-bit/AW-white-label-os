// Gap-hunt 2026-12-22h (Agent Studio tabs deep check): the publish
// gate counted a bare [voice] tag and the "Q: New question A: Answer"
// placeholder as knowledge; clearing a knowledge answer in the row
// editor turned the line into a plain fact; double-clicks duplicated
// knowledge sources/contacts and ran Save/Publish twice; KB file
// upload saved empty/binary/wrong-type files as knowledge and cut
// long files silently; an emptied source edit saved empty; transfer
// actions accepted junk phone numbers; SMS copy claimed test-call
// use that does not exist; the embed snippet carried UNSAVED
// appearance while promising saved settings, with no draft warning
// and copy feedback rendered off-screen at the page top; Reset
// preview chat left a blank panel; webhook scrub stack-overflowed
// on circular data and delivery counts could exceed attempted.
// Run: node tests/gap-hunt-2026-12-22h.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isRealKnowledgeItem, knowledgeForChannel, parseKnowledgeItems, publishIssue,
} from '../src/lib/knowledge.ts';
import { buildEmbedSnippet } from '../src/lib/embedSnippet.ts';
import { scrubWebhookData } from '../src/lib/webhooks.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const studio = src('src/components/AgentStudio.tsx');
const widget = src('src/components/ChatWidget.tsx');
const hooks = src('src/lib/webhooks.ts');

check('publish gate: tag-only / placeholder / empty knowledge does not publish', () => {
  for (const knowledge of ['[voice]', '[chat] ', 'Q: New question A: Answer', 'Q:  A:', 'Q: Hours? A:']) {
    assert.ok(publishIssue({ firstMessage: 'Hello', knowledge }), knowledge);
  }
  assert.equal(publishIssue({ firstMessage: 'Hello', knowledge: 'Open 9am-9pm' }), null);
  assert.equal(publishIssue({ firstMessage: 'Hello', knowledge: 'Q: Hours? A: 9am-9pm' }), null);
  // A source whose only content is the placeholder does not count either.
  assert.ok(publishIssue({
    firstMessage: 'Hello', knowledge: '',
    sources: [{ enabled: true, content: 'Q: New question A: Answer' }],
  }));
  assert.equal(publishIssue({
    firstMessage: 'Hello', knowledge: '',
    sources: [{ enabled: true, content: 'Haircut Rs 800' }],
  }), null);
});

check('knowledge row editing: clearing the answer keeps the Q/A shape', () => {
  const [item] = parseKnowledgeItems('Q: Opening hours? A:');
  assert.deepEqual(item, { question: 'Opening hours?', answer: '', channel: 'both' });
  assert.equal(isRealKnowledgeItem(item), false);
  // Empty/placeholder rows never reach the brain.
  const text = 'Q: New question A: Answer\nQ:  A:\n[voice]\nHaircut Rs 800';
  assert.equal(knowledgeForChannel(text, 'chat'), 'Haircut Rs 800');
  assert.equal(knowledgeForChannel(text, 'voice'), 'Haircut Rs 800');
});

check('embed snippet: junk size/icon fall back, comment cannot be broken out of', () => {
  const snippet = buildEmbedSnippet({
    base: 'https://example.com/',
    agentId: 'agent-1',
    businessName: 'A "quoted" <Salon>',
    widget: { size: 'huge', icon: 'evil', position: 'right', theme: 'Classic', shade: '#111111', avatarUrl: '' },
    testLink: 'https://example.com/#/test/x--><script>alert(1)</script>',
  });
  assert.ok(snippet.includes('data-size="normal"'));
  assert.ok(snippet.includes('data-icon="bubbles"'));
  assert.ok(snippet.includes('data-business="A &quot;quoted&quot; &lt;Salon&gt;"'));
  // Exactly one comment close, at the very end: the hostile link
  // stays inside the comment and never becomes live markup.
  assert.equal((snippet.match(/-->/g) || []).length, 1);
  assert.ok(snippet.trimEnd().endsWith('-->'));
});

check('webhook scrub: circular / deep data degrades, secrets still stripped', () => {
  const circular = { name: 'Ali', apiKey: 'secret' };
  circular.self = circular;
  const scrubbed = scrubWebhookData(circular);
  assert.equal(scrubbed.name, 'Ali');
  assert.equal(scrubbed.apiKey, undefined);
  assert.equal(scrubbed.self, null);
  let deep = { leaf: 1 };
  for (let i = 0; i < 40; i += 1) deep = { next: deep };
  assert.doesNotThrow(() => scrubWebhookData(deep));
  // Shared (non-circular) references survive in both places.
  const shared = { phone: '0300' };
  const dag = scrubWebhookData({ a: shared, b: shared });
  assert.equal(dag.a.phone, '0300');
  assert.equal(dag.b.phone, '0300');
  // Delivery counts are clamped to sane values.
  assert.ok(hooks.includes('Math.min(attempted, Math.max(0, Math.floor(summary.delivered)))'));
});

check('studio: double-submit guards on knowledge, contacts, save/publish', () => {
  assert.ok(studio.includes('if (kbSavingRef.current) return false;'));
  assert.ok(studio.includes('disabled={kbSaving}'));
  // 22ag: busy ref replaced by module-level in-flight registry claim.
  assert.ok(studio.includes("if (!tryBeginContactWrite(forAgentId, 'import'"));
  assert.ok(studio.includes('disabled={contactBusy}'));
  assert.ok(studio.includes('if (savingRef.current)'));
  assert.ok(studio.includes('disabled={savingStudio}'));
  // URL read stays busy through the save, not just the fetch.
  const readFn = studio.slice(studio.indexOf('async function readKbUrl'));
  assert.ok(readFn.indexOf('setReadingUrl(false)') > readFn.indexOf('addSourceConfirmed'));
});

check('studio: KB file validation and empty-source edit rejection', () => {
  assert.ok(studio.includes('is not a .txt or .md file — nothing was added'));
  assert.ok(studio.includes('is empty — nothing was added'));
  assert.ok(studio.includes('only the first 20,000 characters were kept'));
  assert.ok(studio.includes('reader.onerror'));
  assert.ok(studio.includes('Content is empty — an empty source teaches the agent nothing'));
  // Add-item inserts an empty row, never placeholder knowledge.
  assert.ok(studio.includes("'Q:  A:'"));
  assert.ok(!studio.includes('Q: New question A: Answer'));
});

check('studio: transfer phone validation, duplicates, honest SMS copy', () => {
  assert.ok(studio.includes('transferPhoneIssue'));
  assert.ok(src('src/lib/agentStudioGuard.ts').includes('That does not look like a phone number'));
  assert.ok(studio.includes('already a transfer action — not added again'));
  assert.ok(studio.includes('already saved — not added again'));
  assert.ok(!studio.includes('used in test calls'));
  assert.ok(studio.includes('Click Save Studio Settings to keep changes.'), 'honest save note kept');
  assert.ok(studio.includes('Click Save Studio Settings below to save this with the agent'));
});

check('studio: snippet uses saved settings, drift + draft warnings, in-place copy feedback', () => {
  assert.ok(studio.includes('widget: a.widget'));
  assert.ok(studio.includes('snippetUnsavedDrift'));
  assert.ok(studio.includes('this snippet uses the saved settings'));
  assert.ok(studio.includes('will show as away until you Publish it'));
  // Copied feedback also renders inside the Connect card.
  const connect = studio.slice(studio.indexOf("studioTab === 'connect'"));
  assert.ok(connect.includes('{copied && <p className="ok" role="status">{copied}</p>}'));
});

check('chat widget: reset while open re-greets; IME Enter does not send', () => {
  assert.ok(widget.includes('}, [open, messages.length]);'));
  assert.ok(widget.includes('!e.nativeEvent.isComposing'));
});

check('contacts import: read failure is reported, not silent', () => {
  assert.ok(studio.includes('could not be read — no contacts were imported'));
  assert.ok(studio.includes('Importing contacts…'));
});

console.log(`\n${passed} checks passed`);
