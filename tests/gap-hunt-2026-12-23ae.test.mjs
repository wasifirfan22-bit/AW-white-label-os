// Gap-hunt 2026-12-23ae (batch B, embed/widget loader + website
// knowledge import). Probe-confirmed before the fix:
// - pickKnowledgeLines dropped short price lines ("Haircut Rs 800"),
//   letter-light timing lines ("Mon-Sat: 9:00 AM - 9:00 PM"), and any
//   fact starting with a junk word ("Home delivery available…",
//   "Menu prices include…", "Contact us on WhatsApp 0300…" — the
//   phone number was lost). "coffee" ranked as a fee, "classic" as a
//   class. The same fact with/without its full stop took two slots,
//   and an empty business name seeded a junk "Business: " line that
//   was saved into the Knowledge Base source.
// - extractVisibleText left &pound;/&rsquo;/&mdash;/hex entities raw
//   in knowledge lines and turned &#8377; (rupee sign) into a space.
// - The text-reader fallback saved its own header ("URL Source: …")
//   and markdown link/image syntax as knowledge facts.
// - Gemini fact cleaning ate leading digits: "9am-9pm open daily"
//   became "am-9pm open daily", "24/7 support" became "/7 support".
// - A newline inside a saved knowledge answer split the item on
//   re-parse and the continuation line lost its [voice] tag, leaking
//   into chat knowledge. Duplicate facts reached the brain twice.
// - widget.js: a dead avatar/icon URL left a broken-image glyph on
//   the client site; aria-controls dangled before first open; the
//   launcher ignored the phone safe-area inset.
// Run: node --test tests/gap-hunt-2026-12-23ae.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { extractVisibleText, pickKnowledgeLines } from '../src/lib/websiteText.ts';
import { cleanGeminiLines, cleanReaderText, fetchWebsiteText, normaliseUrl } from '../src/lib/websiteDemo.ts';
import { buildEmbedSnippet } from '../src/lib/embedSnippet.ts';
import {
  formatKnowledgeItem, itemsForChannel, knowledgeForChannel, publishIssue,
} from '../src/lib/knowledge.ts';

const loader = readFileSync(new URL('../public/widget.js', import.meta.url), 'utf8');

test('short price and letter-light timing lines survive extraction', () => {
  const lines = pickKnowledgeLines(
    'Haircut Rs 800. Facial Rs 1500. Mon-Sat: 9:00 AM - 9:00 PM. '
    + 'We are a lovely salon in Karachi offering great services to everyone.',
    'Glow',
  );
  assert.ok(lines.includes('Haircut Rs 800.'), lines.join(' | '));
  assert.ok(lines.includes('Facial Rs 1500.'), lines.join(' | '));
  assert.ok(lines.some((l) => l.includes('9:00 AM')), lines.join(' | '));
  // Pure numbers with no service word are still not facts.
  assert.ok(!pickKnowledgeLines('Rs 800. 9:00 AM.', 'Glow').some((l) => l === 'Rs 800.'));
});

test('facts starting with home/menu/contact are not junk-dropped', () => {
  const lines = pickKnowledgeLines(
    'Home delivery available in all Karachi areas daily. '
    + 'Contact us on WhatsApp 0300 1234567 for booking. '
    + 'Menu prices include haircut and facial for everyone. '
    + 'We offer haircut facial and beard services daily.',
    'Glow',
  );
  assert.ok(lines.some((l) => l.startsWith('Home delivery')), lines.join(' | '));
  assert.ok(lines.some((l) => l.includes('0300 1234567')), lines.join(' | '));
  assert.ok(lines.some((l) => l.startsWith('Menu prices')), lines.join(' | '));
  // Bare nav labels and digit-free boilerplate are still junk.
  const junk = pickKnowledgeLines(
    'Home. Menu. Contact us for more information about us today please. '
    + 'Subscribe to our newsletter for weekly salon offers and news.',
    'Glow',
  );
  assert.deepEqual(junk, ['Business: Glow']);
});

test('coffee is not a fee and classic is not a class in ranking', () => {
  const lines = pickKnowledgeLines(
    'Our coffee corner is loved by every single visitor here today. '
    + 'Classic cuts are our speciality for gentlemen of all ages. '
    + 'We are open Monday to Saturday for walk in customers daily.',
    'Glow',
    1,
  );
  assert.ok(lines[1].includes('open Monday'), lines.join(' | '));
});

test('duplicate fact with/without full stop takes one slot; empty name seeds nothing', () => {
  const lines = pickKnowledgeLines(
    'Haircut costs Rs 800 for adults today. Haircut costs Rs 800 for adults today',
    '',
  );
  assert.deepEqual(lines, ['Haircut costs Rs 800 for adults today.']);
  assert.equal(pickKnowledgeLines('Some long enough sentence about our salon services here.', 'Glow')[0],
    'Business: Glow');
});

test('entities decode to real characters, single pass', () => {
  const text = extractVisibleText(
    '<p>Haircut &pound;25 &rsquo;til late &mdash; open &#8377;500 &#x20B9;600 &amp;quot;best&amp;quot;</p>',
  );
  assert.ok(text.includes('Haircut £25'), text);
  assert.ok(text.includes('’til late — open ₹500 ₹600'), text);
  assert.ok(text.includes('&quot;best&quot;'), text);
  // The decoded £ price now ranks as a price line.
  const lines = pickKnowledgeLines(
    extractVisibleText('<p>Haircut &pound;25</p><p>Welcome to our lovely salon in the heart of London today.</p>'),
    'Glow',
    1,
  );
  assert.ok(lines[1].includes('£25'), lines.join(' | '));
});

test('reader header and markdown syntax never become knowledge', () => {
  const cleaned = cleanReaderText(
    'Title: Glow Salon\n\nURL Source: https://glowsalon.example/\n\nMarkdown Content:\n'
    + 'Welcome to Glow Salon, the best salon in Karachi for haircuts.\n'
    + '[Book now](https://glowsalon.example/book)\n'
    + '![salon photo](https://glowsalon.example/img.jpg)\n'
    + '## Our **Services**\nHaircut costs Rs 800 for adults and kids alike.',
  );
  assert.ok(!cleaned.includes('URL Source'), cleaned);
  assert.ok(!cleaned.includes('!['), cleaned);
  assert.ok(cleaned.includes('Book now'), cleaned);
  assert.ok(cleaned.includes('Our Services'), cleaned);
  const lines = pickKnowledgeLines(cleaned, '');
  assert.ok(!lines.some((l) => l.includes('glowsalon.example')), lines.join(' | '));
});

test('gemini line cleaning keeps leading digits of facts', () => {
  assert.deepEqual(
    cleanGeminiLines('9am-9pm open daily\n24/7 support available\n1. Haircut Rs 800\n- Facial Rs 1500\n2) Beard trim Rs 300'),
    ['9am-9pm open daily', '24/7 support available', 'Haircut Rs 800', 'Facial Rs 1500', 'Beard trim Rs 300'],
  );
});

test('multiline answer cannot leak across channels; duplicates collapse', () => {
  const item = { question: '', answer: 'Secret voice line one\nSecond line of secret', channel: 'voice' };
  assert.equal(knowledgeForChannel(formatKnowledgeItem(item), 'chat'), '');
  assert.equal(knowledgeForChannel(formatKnowledgeItem(item), 'voice'),
    'Secret voice line one Second line of secret');
  assert.equal(
    knowledgeForChannel('Haircut Rs 800\nhaircut rs 800\nFacial Rs 1500', 'chat'),
    'Haircut Rs 800\nFacial Rs 1500',
  );
  assert.equal(itemsForChannel(null, 'chat'), '');
  assert.equal(publishIssue({ firstMessage: undefined, knowledge: undefined }),
    'Add a greeting (first message) before publishing.');
});

test('embed snippet escaping and whitespace stay safe', () => {
  const snippet = buildEmbedSnippet({
    base: 'https://x.example',
    agentId: ' a"b ',
    businessName: 'Glow "Best"\n<Salon> & Co',
    widget: { size: 'normal', icon: 'bubbles', position: 'right' },
    testLink: 'https://x.example/#/demo--x',
  });
  assert.ok(snippet.includes('src="https://x.example/widget.js"'), snippet);
  assert.ok(snippet.includes('data-agent="a&quot;b"'), snippet);
  assert.ok(snippet.includes('data-business="Glow &quot;Best&quot; &lt;Salon&gt; &amp; Co"'), snippet);
  assert.ok(!snippet.includes('--x -->'), snippet);
});

test('private/local URL forms stay blocked', () => {
  for (const u of ['0x7f.0.0.1', '2130706433', '0177.0.0.1', '[::ffff:127.0.0.1]', 'sub.localhost']) {
    assert.throws(() => normaliseUrl(u), /private or local/, u);
  }
  assert.equal(normaliseUrl('glowsalon.example'), 'https://glowsalon.example/');
});

test('widget loader: broken image fallback, aria-controls timing, safe-area', () => {
  assert.ok(loader.includes("img.addEventListener('error'"), 'img error fallback');
  assert.ok(loader.includes('mark.innerHTML = ICONS[iconAttr] || ICONS.bubbles;'));
  // aria-controls only once the panel exists (inside buildPanel).
  const buildPanelAt = loader.indexOf('function buildPanel()');
  assert.ok(loader.indexOf("setAttribute('aria-controls'") > buildPanelAt);
  assert.ok(loader.includes('env(safe-area-inset-bottom, 0px)'));
  // Singleton + honest fallback behaviour unchanged.
  assert.ok(loader.includes('window.__awWidgetLoaded'));
  assert.ok(loader.includes('already exists; the chat button was not added again'));
  assert.ok(loader.includes('The chat could not load just now.'));
});

test('PDF link fails direct honestly and reader text is cleaned end to end', async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    if (String(url).startsWith('https://r.jina.ai/')) {
      return new Response(
        'Title: Glow Salon\n\nURL Source: https://glowsalon.example/menu.pdf\n\nMarkdown Content:\n'
        + 'Welcome to Glow Salon, the best salon in Karachi for haircuts and facials.\n'
        + 'Haircut costs Rs 800 for adults and kids alike every day.',
        { status: 200 },
      );
    }
    return new Response('%PDF-1.4 binarygarbage'.repeat(20), {
      status: 200,
      headers: { 'content-type': 'application/pdf' },
    });
  };
  try {
    const result = await fetchWebsiteText('glowsalon.example/menu.pdf');
    assert.equal(result.ok, true, JSON.stringify(result));
    assert.ok(!result.lines.some((l) => l.includes('URL Source')), result.lines.join(' | '));
    assert.ok(!result.lines.some((l) => l === 'Business:'), result.lines.join(' | '));
    assert.ok(result.lines.some((l) => l.includes('Rs 800')), result.lines.join(' | '));
  } finally {
    globalThis.fetch = realFetch;
  }
});
