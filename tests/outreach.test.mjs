// Pure-function tests for the AI Home outreach email draft.
// Run: node tests/outreach.test.mjs
import assert from 'node:assert/strict';
import { buildOutreachDraft, outreachDraftText } from '../src/lib/outreach.ts';

let passed = 0;
function check(name, fn) {
  fn();
  passed += 1;
  console.log(`ok - ${name}`);
}

const full = buildOutreachDraft({
  businessName: 'Glow Salon',
  industry: 'Salon',
  city: 'London',
  sellerName: 'Wasif',
  brandName: 'AW Tech Solutions',
  landingLink: 'https://example.com/#/join/seller-1',
});

check('business name in subject and body', () => {
  assert.ok(full.subject.includes('Glow Salon'));
  assert.ok(full.body.includes('Glow Salon'));
});

check('brand, seller and landing link filled in', () => {
  assert.ok(full.body.includes('AW Tech Solutions'));
  assert.ok(full.body.includes('Wasif'));
  assert.ok(full.body.includes('https://example.com/#/join/seller-1'));
});

check('city and industry used', () => {
  assert.ok(full.body.includes('London'));
  assert.ok(full.body.toLowerCase().includes('salon businesses'));
});

check('no placeholders left behind', () => {
  const text = outreachDraftText(full);
  assert.ok(!/\{[a-zA-Z]+\}|\[[^\]]+\]|<[^>]+>|TODO|XXX/.test(text), text);
});

check('copy text starts with subject line', () => {
  assert.ok(outreachDraftText(full).startsWith(`Subject: ${full.subject}\n\n`));
});

const noCity = buildOutreachDraft({
  businessName: 'City Dental',
  industry: 'Dental Clinic',
  sellerName: 'Wasif',
  brandName: 'AW Tech Solutions',
  landingLink: 'https://example.com/#/join/seller-1',
});

check('missing city gives clean text, no dangling "in "', () => {
  assert.ok(!/\bin\s*\./.test(noCity.body), noCity.body);
  assert.ok(!noCity.body.includes('undefined'));
  assert.ok(noCity.body.includes('City Dental'));
});

const bare = buildOutreachDraft({ businessName: 'Solo Gym' });

check('missing brand/seller/link still clean, no placeholders', () => {
  const text = outreachDraftText(bare);
  assert.ok(!/undefined|null|\{[a-zA-Z]+\}|\[[^\]]+\]/.test(text), text);
  assert.ok(bare.body.includes('Solo Gym'));
  assert.ok(bare.body.includes('Reply to this email'));
});

const blank = buildOutreachDraft({ businessName: '   ' });

check('blank business name falls back cleanly', () => {
  assert.ok(blank.body.includes('your business'));
  assert.ok(!blank.subject.includes('  '));
});

check('price in dollars when set', () => {
  const d = buildOutreachDraft({ businessName: 'Glow Salon', city: 'Dubai', priceUsd: 499 });
  assert.ok(d.body.includes('$499/month'));
  assert.ok(!d.body.includes('Rs.'));
});

console.log(`\n${passed} tests passed`);
