// Gap-hunt 2026-12-24az (angle A, chatbot editability deep audit).
// Probe-confirmed before the fix:
// - savedWebsiteUrl (Bot Builder website validation + live-site
//   preview) accepted credentialed URLs (password saved on the client
//   row and iframed/linked) and junk hosts that parse but can never
//   resolve (example..com, _bad_.com, salon.c, port 0), so Save
//   passed and the live-site preview stayed dead with no reason.
// - Bot Builder saved the website verbatim: validation accepts
//   "www.salon.com" but the scheme-less typing landed on the client
//   row, where other surfaces read it as a relative link.
// - "Reset preview chat" / Online-Offline switch cleared the preview
//   transcript in the parent, but ChatWidget kept its booking
//   collection state: the seller's next test message was swallowed
//   as the pending field answer under a fresh greeting, a stale
//   Retry button lingered, and a reply already in flight could
//   resurrect the cleared transcript.
// Run: node --test tests/gap-hunt-2026-12-24az.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { savedWebsiteUrl } from '../src/lib/chatbot.ts';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('savedWebsiteUrl refuses credentials and unresolvable junk hosts', () => {
  assert.equal(savedWebsiteUrl('https://user:secret@salon.com'), '');
  assert.equal(savedWebsiteUrl('https://example..com'), '');
  assert.equal(savedWebsiteUrl('https://_bad_.com'), '');
  assert.equal(savedWebsiteUrl('https://salon.c'), '');
  assert.equal(savedWebsiteUrl('https://salon.com:0'), '');
  assert.equal(savedWebsiteUrl('https://-salon.com'), '');
  // Real sites still pass, normalised the same way as before.
  assert.equal(savedWebsiteUrl('glowsalon.com'), 'https://glowsalon.com/');
  assert.equal(savedWebsiteUrl('https://glowsalon.com/book'), 'https://glowsalon.com/book');
  assert.equal(savedWebsiteUrl('www.salon.com/path?x=1'), 'https://www.salon.com/path?x=1');
  assert.equal(savedWebsiteUrl('http://salon.com'), 'http://salon.com/');
  // Trailing-dot FQDN normalises instead of being rejected.
  assert.equal(savedWebsiteUrl('https://salon.com.'), 'https://salon.com/');
  // Localhost / IPv4 previews keep working.
  assert.equal(savedWebsiteUrl('http://localhost:5173'), 'http://localhost:5173/');
  assert.equal(savedWebsiteUrl('https://127.0.0.1/admin'), 'https://127.0.0.1/admin');
  assert.equal(savedWebsiteUrl(''), '');
  assert.equal(savedWebsiteUrl(undefined), '');
  assert.equal(savedWebsiteUrl('glowsalon'), '');
});

test('Bot Builder stores the normalised website, not the raw typing', () => {
  const studio = read('src/components/AgentStudio.tsx');
  assert.match(studio, /const normalisedWebsite = website \? savedWebsiteUrl\(website\) : '';/);
  assert.match(studio, /patch\.website = normalisedWebsite \|\| undefined;/);
  assert.ok(!studio.includes('patch.website = website || undefined;'));
});

test('preview reset clears widget collection state, not just the transcript', () => {
  const widget = read('src/components/ChatWidget.tsx');
  // Shrink-to-greeting in live preview = fresh visitor.
  assert.match(widget, /if \(messages\.length < prev && messages\.length <= 1\) \{/);
  for (const clear of [
    'setCollecting(false);', 'setLeadOnly(false);', 'setFieldIdx(0);',
    'setCollected({});', 'setLeadNote(\'\');', 'setPendingLead(null);',
    'setSessionIdentity({});', 'setAnswerSource(null);',
  ]) {
    assert.ok(widget.includes(clear), clear);
  }
  // A reply in flight across the reset must not resurrect the chat.
  assert.match(widget, /const resetUnderReply = livePreview/);
  assert.match(widget, /if \(!resetUnderReply\) \{/);
});
