// Gap-hunt 2026-12-23au (batch B): small components/views. Every bug
// below was trace-confirmed before the fix:
// - Pricing: SiteFooter never received signedIn/onDashboard (header
//   did), so a signed-in seller saw "Seller Login" in the footer.
// - useModalFocus: Escape cancelling an IME composition also closed
//   the modal through its Cancel handler, discarding Bot Builder edits.
// - TutorialVideo: clicking Watch disabled then unmounted the button,
//   dropping keyboard focus to <body> instead of the player.
// - SellerBrandMark / SellerLanding: a long unbroken brand name had
//   no overflowWrap and clipped on mobile (other surfaces already
//   use overflowWrap:'anywhere').
// - SellerLanding DemoBuilder: junk business names ("!!!", "123")
//   built a demo and rode into the copied summary (client signup and
//   checkout already require a letter).
// - CurrencySelect: greyed-out USD select with no reason read as
//   broken; no hint for sighted or screen-reader sellers.
// - WidgetDemo: demo page never said where the widget greeting /
//   colours / position are edited (Chatbot Builder -> Bot Builder).
// These are .tsx views (not node-importable), so fixes are pinned by
// source checks, same convention as earlier waves.
// Run: node --test tests/gap-hunt-2026-12-23au.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('Pricing footer gets signedIn/onDashboard like the header', () => {
  const s = read('src/views/Pricing.tsx');
  assert.match(s, /<SiteFooter onSignIn=\{onSignIn\} supportEmail=\{supportEmail\} signedIn=\{signedIn\} onDashboard=\{onDashboard\} \/>/);
});

test('modal Escape ignores IME composition cancel', () => {
  const s = read('src/lib/useModalFocus.ts');
  const guard = s.indexOf('e.isComposing');
  const escape = s.indexOf("e.key === 'Escape'");
  assert.ok(guard !== -1 && escape !== -1 && guard < escape);
  assert.match(s, /e\.keyCode === 229/);
});

test('tutorial player takes focus when the play button unmounts', () => {
  const s = read('src/components/TutorialVideo.tsx');
  assert.match(s, /controls autoPlay autoFocus playsInline/);
});

test('brand name wraps anywhere instead of clipping on mobile', () => {
  const mark = read('src/components/SellerBrandMark.tsx');
  assert.match(mark, /<h1 style=\{\{ margin: 0, maxWidth: '100%', overflowWrap: 'anywhere' \}\}>/);
  assert.match(mark, /fontSize: 17, maxWidth: '100%', overflowWrap: 'anywhere'/);
  const landing = read('src/views/SellerLanding.tsx');
  assert.match(landing, /<h1 style=\{\{ overflowWrap: 'anywhere' \}\}>\{copy\.heading\}<\/h1>/);
  assert.match(landing, /<h2 style=\{\{ overflowWrap: 'anywhere' \}\}>Ready to get started with/);
});

test('sandbox demo builder rejects junk business names', () => {
  const s = read('src/views/SellerLanding.tsx');
  assert.match(s, /if \(!name \|\| !\/\\p\{L\}\/u\.test\(name\)\) \{ setError\('Please enter your business name\.'\); return; \}/);
  // The rule itself: letters in any script pass, junk does not.
  assert.equal(/\p{L}/u.test('!!!'), false);
  assert.equal(/\p{L}/u.test('123'), false);
  assert.equal(/\p{L}/u.test('City Dental'), true);
  assert.equal(/\p{L}/u.test('کراچی سیلون'), true);
});

test('locked USD select explains itself, hint id unique per instance', () => {
  const s = read('src/components/CurrencySelect.tsx');
  assert.match(s, /useId\(\)/);
  assert.match(s, /aria-describedby=\{hintId\}/);
  assert.match(s, /Billing is in USD — no currency choice needed\./);
});

test('widget demo says where greeting/colours/position are edited', () => {
  const s = read('src/views/WidgetDemo.tsx');
  assert.match(s, /To change the greeting, colours or corner position, edit it in the\s+Chatbot Builder \(Bot Builder\) and reopen this demo\./);
});

test('no reference founder name in touched files', () => {
  for (const p of [
    'src/components/CurrencySelect.tsx', 'src/components/TutorialVideo.tsx',
    'src/components/SellerBrandMark.tsx', 'src/components/SiteChrome.tsx',
    'src/views/WidgetDemo.tsx', 'src/views/Pricing.tsx',
    'src/views/SellerLanding.tsx', 'src/views/ClientSignup.tsx',
    'src/lib/useModalFocus.ts',
  ]) {
    assert.doesNotMatch(read(p), /Afaq|AI Can Handle/i, p);
  }
});
