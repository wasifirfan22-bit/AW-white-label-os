// Gap-hunt 2026-12-23ao (batch B: contacts CSV, domain verify,
// seller brand, industries, text helpers).
// Probe-confirmed before the fix:
// - CSV headers "phone_number,full_name" / Google Contacts
//   "First Name,Last Name,Phone 1 - Value" / "Phone No" imported
//   zero contacts (whole file skipped or mis-mapped).
// - Domain: reserved/junk TLDs (example.local, example.c0m) were
//   accepted and stayed Pending forever; the DNS host field for a
//   subdomain (agents.yourbusiness.com) said "_aw-verify", creating
//   the TXT record on the apex so verification could never pass;
//   a resolver reply with no DNS Status read as "record not found".
// - Brand: broken logo sources ("https://.", "/\evil.example/…",
//   "data:image/png;") passed and rendered broken instead of the
//   platform logo; a brand name cut at 80 chars could split an
//   emoji in half; an email stored as seller name showed publicly.
// - Industries: generated system prompt silently dropped knowledge
//   lines past 12, so a price on line 13 was never in the prompt.
// - Text: Ava lead capture armed on "I want to know your prices" /
//   "How do I get started?" / "rabta number kya hai", missed Urdu
//   script and "book karna hai"; TTS chunking split "Rs. 500" and
//   "9 a.m. to 9 p.m." into fragments and could split an emoji.
// Run: node --test tests/gap-hunt-2026-12-23ao.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseContactsCsv } from '../src/lib/contactsCsv.ts';
import {
  checkDomainTxt, domainDnsInstructions, normalizeDomain,
} from '../src/lib/domainVerify.ts';
import { normalizeSellerBrand, safeLogoUrl } from '../src/lib/sellerBrand.ts';
import { generateSystemPrompt } from '../src/lib/industries.ts';
import { chunkSpeechText, isAvaLeadIntent } from '../src/lib/text.ts';

test('csv: underscore / Google Contacts / local headers import', () => {
  assert.deepEqual(
    parseContactsCsv('phone_number,full_name,note\n03001234567,Ali Khan,vip').rows,
    [{ name: 'Ali Khan', phone: '03001234567', note: 'vip' }],
  );
  assert.deepEqual(
    parseContactsCsv('First Name,Last Name,Phone 1 - Value\nAli,Khan,03001234567').rows,
    [{ name: 'Ali Khan', phone: '03001234567', note: '' }],
  );
  assert.deepEqual(
    parseContactsCsv('Name,Phone No.\nAli,03001234567').rows,
    [{ name: 'Ali', phone: '03001234567', note: '' }],
  );
  assert.deepEqual(
    parseContactsCsv('Customer Name,Mobile No,Remarks\nBilal,03211234567,bridal').rows,
    [{ name: 'Bilal', phone: '03211234567', note: 'bridal' }],
  );
  // Bare data rows and the plain header still behave as before.
  assert.deepEqual(
    parseContactsCsv('Name,03001234567,hi\nAli,03211234567,yo').rows.length, 2,
  );
  assert.deepEqual(
    parseContactsCsv('name,phone,note\nAli,03001234567,hi').rows,
    [{ name: 'Ali', phone: '03001234567', note: 'hi' }],
  );
});

test('domain: reserved and junk TLDs rejected, real ones pass', () => {
  for (const bad of ['example.local', 'example.test', 'example.invalid',
    'example.internal', 'example.onion', 'example.c0m', 'example.123a']) {
    assert.equal(normalizeDomain(bad).ok, false, bad);
  }
  for (const good of ['example.com', 'agents.yourbusiness.com',
    'example.co.uk', 'xn--mnchen-3ya.de', 'example.xn--vermgensberatung-pwb']) {
    assert.equal(normalizeDomain(good).ok, true, good);
  }
});

test('domain: DNS host field is relative to the zone for subdomains', () => {
  assert.equal(domainDnsInstructions('example.com', 's1').hostField, '_aw-verify');
  const sub = domainDnsInstructions('agents.yourbusiness.com', 's1');
  assert.equal(sub.host, '_aw-verify.agents.yourbusiness.com');
  assert.equal(sub.hostField, '_aw-verify.agents');
  assert.ok(sub.steps.join(' ').includes('_aw-verify.agents.yourbusiness.com'));
  assert.equal(
    domainDnsInstructions('agents.example.co.uk', 's1').hostField, '_aw-verify.agents',
  );
  assert.equal(
    domainDnsInstructions('portal.shop.example.com.pk', 's1').hostField,
    '_aw-verify.portal.shop',
  );
});

test('domain: resolver reply without DNS Status is an error, not not_found', async () => {
  const fetchFn = async () => ({ ok: true, json: async () => ({}) });
  const res = await checkDomainTxt('example.com', 's1', { fetchFn });
  assert.equal(res.state, 'error');
  const nx = await checkDomainTxt('example.com', 's1', {
    fetchFn: async () => ({ ok: true, json: async () => ({ Status: 3 }) }),
  });
  assert.equal(nx.state, 'not_found');
});

test('brand: broken logo sources fall back, real ones pass', () => {
  for (const bad of ['https://.', 'https://a', 'https://?x=1', 'https://#x',
    '/\\evil.example/x.png', 'data:image/png;',
    'https://user:pass@cdn.example.com/l.png']) {
    assert.equal(safeLogoUrl(bad), '', bad);
  }
  for (const good of ['https://cdn.example.com/l.png', '/uploads/logo.png',
    'data:image/png;base64,iVBORw0KGgo=', 'data:image/svg+xml;utf8,<svg/>']) {
    assert.equal(safeLogoUrl(good), good, good);
  }
});

test('brand: name truncation never splits an emoji; email name not shown', () => {
  const b = normalizeSellerBrand({ brand_name: `${'A'.repeat(79)}😀xyz` });
  assert.ok(!/[\ud800-\udbff]$/.test(b.name), JSON.stringify(b.name));
  assert.ok(b.name.endsWith('😀'));
  const email = normalizeSellerBrand({ brand_name: '', seller_name: 'wasif@example.com' });
  assert.equal(email.sellerName, '');
  assert.ok(!email.name.includes('@'));
  assert.equal(email.liveSeller, true);
});

test('industries: system prompt keeps facts and says what was left out', () => {
  const knowledge = Array.from(
    { length: 15 }, (_, n) => `Fact ${n + 1}: price Rs ${100 + n}`,
  ).join('\n');
  const prompt = generateSystemPrompt({
    businessName: 'B', agentName: 'A', industry: 'Other',
    voiceGoal: 'g', chatbotGoal: 'g', knowledge,
  });
  assert.ok(prompt.includes('Fact 15'), prompt);
  const big = generateSystemPrompt({
    businessName: 'B', agentName: 'A', industry: 'Other', voiceGoal: 'g',
    chatbotGoal: 'g',
    knowledge: Array.from({ length: 45 }, (_, n) => `Fact ${n + 1}`).join('\n'),
  });
  assert.ok(big.includes('Fact 40'));
  assert.match(big, /5 more Knowledge Base lines did not fit/);
});

test('text: Ava answers information questions, captures real requests', () => {
  for (const q of ['I want to know your prices', 'I would like to know the fee',
    'How do I get started?', 'rabta number kya hai',
    'What is a demo agent?', 'How does booking work?']) {
    assert.equal(isAvaLeadIntent(q), false, q);
  }
  for (const q of ['I want a demo', 'I want to book', 'demo chahiye',
    'book karna hai', 'mujh se rabta karein', 'مجھے ڈیمو چاہیے',
    'بکنگ کرنی ہے', 'seller banna hai', 'call me']) {
    assert.equal(isAvaLeadIntent(q), true, q);
  }
});

test('text: TTS chunks keep abbreviations/decimals and emoji whole', () => {
  assert.deepEqual(
    chunkSpeechText('The fee is Rs. 500 only. Timings are 9 a.m. to 9 p.m. daily.'),
    ['The fee is Rs. 500 only.', 'Timings are 9 a.m. to 9 p.m. daily.'],
  );
  const chunks = chunkSpeechText(`${'x'.repeat(179)}😀${'y'.repeat(50)}`);
  for (const c of chunks) assert.ok(!/[\ud800-\udbff]$/.test(c), JSON.stringify(c));
  assert.ok(chunks.join(' ').includes('😀'));
  assert.ok(chunkSpeechText('Hello world.', 0).length >= 1);
});
