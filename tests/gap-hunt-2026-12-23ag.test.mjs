// Gap-hunt 2026-12-23ag (batch B, website knowledge import).
// Probe-confirmed before the fix:
// - Giant page: only the first 12k chars were scanned, so prices/
//   timings below a long hero/reviews section never reached the
//   agent (direct HTML, reader text, and the 8k Gemini slice alike).
// - Image alt text was thrown away with the tags, even when it held
//   the only copy of a price ("Bridal package Rs 25,000").
// - A login wall was saved as knowledge ("Forgot your password?"
//   became a fact) instead of failing honestly to the paste fallback.
// - The same item at two prices was saved as two plain facts with no
//   flag, so the agent quoted whichever it happened to pick.
// Run: node --test tests/gap-hunt-2026-12-23ag.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  condenseWebsiteText, extractVisibleText, pickKnowledgeLines,
} from '../src/lib/websiteText.ts';
import {
  fetchWebsiteText, isLoginWallPage, LOGIN_WALL_REASON,
} from '../src/lib/websiteDemo.ts';

const filler = '<p>Welcome to our wonderful place with great ambience and friendly staff for everyone here today.</p>';

test('giant page: prices/timings below the first 12k are found, output capped', () => {
  const html = `<html><body>${filler.repeat(200)}`
    + '<p>Haircut Rs 800 for adults.</p><p>Open Monday to Saturday 9am to 9pm.</p>'
    + '<p>Haircut Rs 800 for adults.</p></body></html>';
  const text = extractVisibleText(html);
  assert.ok(text.length <= 12000, `capped: ${text.length}`);
  assert.ok(text.includes('Haircut Rs 800'), 'deep price kept');
  assert.ok(text.includes('9am to 9pm'), 'deep timing kept');
  // The duplicated deep price is appended once, not per occurrence.
  assert.equal(text.split('Haircut Rs 800 for adults.').length - 1, 1);
  const lines = pickKnowledgeLines(text, 'Glow');
  assert.ok(lines.some((l) => l.includes('Rs 800')), lines.join(' | '));
  // Plain-text (reader/paste) path condenses the same way.
  const plain = `${'Lovely words about our place and people. '.repeat(600)}Facial Rs 1500 for everyone.`;
  const condensed = condenseWebsiteText(plain, 8000);
  assert.ok(condensed.length <= 8000 && condensed.includes('Facial Rs 1500'));
  // Short text passes through untouched.
  assert.equal(condenseWebsiteText('Haircut Rs 800.'), 'Haircut Rs 800.');
});

test('alt text with a price/service contributes; junk alt does not', () => {
  const text = extractVisibleText(
    '<body><header><img alt="Glow Salon logo Rs 999"></header>'
    + '<p>Welcome to Glow Salon in Karachi for everyone today.</p>'
    + '<img src="a.jpg" alt="Bridal makeup package Rs 25000">'
    + "<img alt='Hair spa treatment for damaged and dry hair'>"
    + '<img alt="Glow logo"><img alt="banner"><img alt="IMG_2041.jpg">'
    + '<img alt="photo"><img alt="salon interior"></body>',
  );
  assert.ok(text.includes('Bridal makeup package Rs 25000'), text);
  assert.ok(text.includes('Hair spa treatment'), text);
  assert.ok(!text.includes('Rs 999'), 'header alt stripped with header');
  assert.ok(!/logo|banner|IMG_2041/.test(text), text);
  const lines = pickKnowledgeLines(text, 'Glow');
  assert.ok(lines.some((l) => l.includes('Rs 25000')), lines.join(' | '));
});

test('login wall detection: wall yes, homepage with login form no', () => {
  assert.equal(isLoginWallPage({
    text: 'Sign in - Glow Sign in to your account. Forgot your password?',
    html: '<input type="password">',
    finalUrl: 'https://glow.example/login',
  }), true);
  assert.equal(isLoginWallPage({
    text: 'Sign in to your account to continue. Enter your password below. Forgot your password?',
  }), true, 'reader text, no html');
  // Real homepage: login modal + its own prices/hours is not a wall.
  assert.equal(isLoginWallPage({
    text: 'Glow Salon. Haircut Rs 800. Open 9am to 9pm. Sign in to book faster.',
    html: '<input type="password">',
    finalUrl: 'https://glow.example/',
  }), false);
  // A service page under /auth/ is not a login redirect.
  assert.equal(isLoginWallPage({
    text: 'Our authorised services and treatments for everyone in Karachi today.',
    finalUrl: 'https://glow.example/auth/services',
  }), false);
});

test('login wall fails honestly end to end; paste fallback reason kept', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://r.jina.ai/')) {
      return new Response(
        'Title: Sign in\n\nURL Source: https://glow.example/\n\nMarkdown Content:\n'
        + 'Sign in to your account to continue to the dashboard. '
        + 'Enter your password below. Forgot your password? Reset it here.',
        { status: 200 },
      );
    }
    return new Response(
      '<html><head><title>Sign in - Glow</title></head><body>'
      + '<h1>Sign in to your account</h1>'
      + '<p>Enter your email and password to continue to your dashboard and manage bookings online today.</p>'
      + '<form><input type="password"></form>'
      + '<p>Forgot your password? Reset it here to regain access quickly.</p></body></html>',
      { status: 200, headers: { 'content-type': 'text/html' } },
    );
  };
  try {
    const result = await fetchWebsiteText('glow.example');
    assert.equal(result.ok, false, JSON.stringify(result));
    assert.equal(result.reason, LOGIN_WALL_REASON);
    assert.match(result.reason, /Paste the public website text/);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test('conflicting prices keep both lines plus a confirm flag', () => {
  const lines = pickKnowledgeLines(
    'Haircut Rs 800 for adults. Haircut Rs 1000 for adults. Facial Rs 1500 for everyone.',
    'Glow',
  );
  assert.ok(lines.some((l) => l.includes('Rs 800')), lines.join(' | '));
  assert.ok(lines.some((l) => l.includes('Rs 1000')), lines.join(' | '));
  const flag = lines.find((l) => l.startsWith('Price conflict on the website:'));
  assert.ok(flag && /confirm the current price/.test(flag), lines.join(' | '));
  // Different items / same price repeated: no false flag.
  const fine = pickKnowledgeLines(
    'Haircut Rs 800 for adults. Haircut Rs 500 for kids. Facial Rs 800 for everyone.',
    'Glow',
  );
  assert.ok(!fine.some((l) => l.startsWith('Price conflict')), fine.join(' | '));
});
