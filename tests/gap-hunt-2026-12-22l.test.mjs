// Gap-hunt 2026-12-22l (batch B): chat widget visitor experience +
// accessibility/mobile. Confirmed gaps: no Escape close (and Escape
// inside the embed iframe never reached the loader), focus dropped to
// <body> on open/close and after every send (input disabled while a
// reply was pending, so the next message could not even be typed), no
// aria-live for replies/typing, static input aria-label during field
// collection with no tel/email keyboard or autocomplete, auto-scroll
// yanked visitors reading history, multi-line replies collapsed,
// typing stuck if the parent handler threw, a throwing brain left
// silent dead air, loader never remembered which agent loaded (the
// second-snippet warning was dead code), loader aria-label never
// followed the Close toggle, a blocked/slow embed iframe was a blank
// panel forever, snippet base without trailing slash glued host+file,
// demo page said bottom-right even for a left-docked widget.
// Run: node --test tests/gap-hunt-2026-12-22l.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { buildEmbedSnippet } from '../src/lib/embedSnippet.ts';

const read = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');
const widget = read('src/components/ChatWidget.tsx');
const loader = read('public/widget.js');
const demo = read('src/views/WidgetDemo.tsx');
const css = read('src/styles.css');

// ---------- loader behaviour (stub DOM) ----------
function runLoader(attrs, win = {}) {
  const listeners = {};
  const winListeners = {};
  const timers = [];
  const makeEl = () => ({
    style: {}, children: [], attrs: {}, textContent: '', innerHTML: '',
    contentWindow: {},
    setAttribute(k, v) { this.attrs[k] = v; },
    appendChild(c) { this.children.push(c); return c; },
    addEventListener(ev, fn) { (listeners[ev] ??= []).push(fn); },
    focus() { this.focused = true; },
  });
  const body = makeEl();
  const script = {
    src: 'https://hub.example/app/widget.js',
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
  };
  const documentStub = {
    currentScript: script, body,
    getElementById: () => null,
    querySelectorAll: () => [],
    createElement: () => makeEl(),
    addEventListener() {},
  };
  const windowStub = Object.assign({
    location: { origin: 'https://hub.example', href: 'https://client.example/' },
    console,
    addEventListener: (e, f) => { winListeners[e] = f; },
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimeout() {},
  }, win);
  new Function('window', 'document', loader)(windowStub, documentStub);
  return { windowStub, body, listeners, winListeners, timers };
}

test('loader remembers the agent and warns on a second different snippet', () => {
  const a = runLoader({ 'data-agent': 'agent-1', 'data-business': 'Salon' });
  assert.equal(a.windowStub.__awWidgetAgent, 'agent-1');
  let warned = '';
  const origWarn = console.warn;
  console.warn = (m) => { warned = m; };
  try {
    runLoader({ 'data-agent': 'agent-2' }, a.windowStub);
  } finally {
    console.warn = origWarn;
  }
  assert.match(warned, /Only one chat button is supported per page/);
  assert.match(warned, /agent-2/);
});

test('loader aria-label follows the open/close toggle', () => {
  const a = runLoader({ 'data-agent': 'agent-1', 'data-business': 'Salon' });
  const button = a.body.children[0];
  assert.equal(button.attrs['aria-label'], 'Chat with Salon');
  assert.equal(button.attrs['aria-haspopup'], 'dialog');
  a.listeners.click[0]();
  assert.equal(button.children[1].textContent, 'Close chat');
  assert.equal(button.attrs['aria-label'], 'Close chat with Salon');
  assert.equal(button.attrs['aria-expanded'], 'true');
});

test('blocked/slow iframe gets an honest fallback; ready hides it', () => {
  const a = runLoader({ 'data-agent': 'agent-1', 'data-business': 'Salon' });
  a.listeners.click[0]();
  const panel = a.body.children[1];
  const frame = panel.children[0];
  const fallback = panel.children[1];
  assert.equal(fallback.style.display, 'none');
  assert.equal(a.timers[0].ms, 10000);
  a.timers[0].f(); // grace period elapsed, no ready signal
  assert.equal(fallback.style.display, 'block');
  assert.match(fallback.children[0].textContent, /could not load/);
  assert.match(fallback.children[0].textContent, /contact Salon directly/);
  // A ready signal from another origin must not hide it.
  a.winListeners.message({ source: frame.contentWindow, origin: 'https://evil.example', data: { type: 'aw-widget-ready' } });
  assert.equal(fallback.style.display, 'block');
  // The real embed origin does.
  a.winListeners.message({ source: frame.contentWindow, origin: 'https://hub.example', data: { type: 'aw-widget-ready' } });
  assert.equal(fallback.style.display, 'none');
});

test('Escape inside the iframe closes via message and refocuses the launcher', () => {
  const a = runLoader({ 'data-agent': 'agent-1', 'data-business': 'Salon' });
  const button = a.body.children[0];
  a.listeners.click[0]();
  const panel = a.body.children[1];
  const frame = panel.children[0];
  a.winListeners.message({ source: frame.contentWindow, origin: 'https://hub.example', data: { type: 'aw-widget-close' } });
  assert.equal(panel.style.display, 'none');
  assert.equal(button.attrs['aria-expanded'], 'false');
  assert.equal(button.focused, true);
});

test('loader pins its box model against host-page CSS', () => {
  const a = runLoader({ 'data-agent': 'agent-1' });
  const button = a.body.children[0];
  assert.equal(button.style.boxSizing, 'border-box');
  assert.equal(button.style.lineHeight, '1.2');
  assert.equal(button.style.margin, '0');
});

// ---------- ChatWidget keyboard / focus / aria ----------
test('widget: Escape closes, embed asks the loader to close', () => {
  assert.match(widget, /if \(e\.key === 'Escape'\) \{ e\.stopPropagation\(\); closeChat\(\); \}/);
  assert.match(widget, /postMessage\(\{ type: 'aw-widget-close' \}, '\*'\)/);
  assert.match(widget, /postMessage\(\{ type: 'aw-widget-ready' \}, '\*'\)/);
});

test('widget: focus moves to input on open, back to launcher on close', () => {
  assert.match(widget, /inputRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
  assert.match(widget, /fabRef\.current\?\.focus\(\{ preventScroll: true \}\)/);
  // Dropped focus is restored after a reply, never stolen.
  assert.match(widget, /document\.activeElement === document\.body/);
  // Launcher names the dialog it controls; label starts with visible text.
  assert.match(widget, /aria-haspopup="dialog"/);
  assert.match(widget, /aria-controls=\{boxId\}/);
  assert.match(widget, /aria-label=\{`Chat with us — \$\{businessName\}`\}/);
  // Buttons never submit a surrounding form.
  assert.equal((widget.match(/type="button"/g) || []).length >= 3, true);
});

test('widget: input stays enabled while a reply is pending', () => {
  // The input itself: only the Away state disables it. (The Send
  // button keeps disabled={busy || !acceptsMessages}.)
  assert.match(widget, /disabled=\{!acceptsMessages\}\n\s*\/>/);
  assert.match(widget, /disabled=\{busy \|\| !acceptsMessages\}>Send<\/button>/);
  assert.match(widget, /maxLength=\{2000\}/);
  assert.match(widget, /enterKeyHint="send"/);
});

test('widget: replies and typing are announced to screen readers', () => {
  assert.match(widget, /className="widget-sr-only" aria-live="polite" aria-atomic="true"/);
  assert.match(widget, /is typing…/);
  assert.match(widget, /bubble agent typing" aria-hidden="true"/);
});

test('widget: field collection gets the right keyboard and label', () => {
  assert.match(widget, /type: 'tel', autoComplete: 'tel', inputMode: 'tel'/);
  assert.match(widget, /type: 'email', autoComplete: 'email', inputMode: 'email'/);
  assert.match(widget, /autoComplete: 'name'/);
  assert.match(widget, /currentField \? currentField\.label : 'Type your question'/);
});

test('widget: reading history is not yanked to the bottom', () => {
  assert.match(widget, /stickToBottomRef/);
  assert.match(widget, /scrollHeight - el\.scrollTop - el\.clientHeight < 80/);
  assert.match(widget, /prefers-reduced-motion: reduce/);
});

test('widget: typing clears and a throwing brain answers honestly', () => {
  assert.match(widget, /A throwing parent handler must not leave/);
  assert.match(widget, /Sorry, something went wrong and I could not reply\. Please try again\./);
  assert.match(widget, /agentReply\(sentBase, sorry, startedAt\)/);
});

// ---------- snippet / demo / styles ----------
test('snippet: base without trailing slash still loads widget.js', () => {
  const widgetSettings = {
    size: 'normal', icon: 'bubbles', position: 'right',
    theme: 'Classic', shade: '#111111', avatarUrl: '',
  };
  const noSlash = buildEmbedSnippet({
    base: 'https://example.com', agentId: 'a1',
    businessName: 'Salon', widget: widgetSettings, testLink: 'https://example.com/#/test/a1',
  });
  assert.ok(noSlash.includes('src="https://example.com/widget.js"'), noSlash);
  const slash = buildEmbedSnippet({
    base: 'https://example.com/app/', agentId: 'a1',
    businessName: 'Salon', widget: widgetSettings, testLink: 'https://example.com/#/test/a1',
  });
  assert.ok(slash.includes('src="https://example.com/app/widget.js"'), slash);
});

test('demo page names the corner the widget is actually docked in', () => {
  assert.match(demo, /bottom-\{agent\.widget\.position === 'left' \? 'left' : 'right'\} corner/);
  assert.doesNotMatch(demo, /bottom-right corner is the same widget/);
});

test('styles: widget bubbles keep line breaks, controls show focus, 16px input', () => {
  assert.match(css, /\.widget-body \.bubble \{ white-space: pre-wrap; \}/);
  assert.match(css, /\.widget-head, \.widget-input \{ flex: none; \}/);
  assert.match(css, /\.widget-body \{ min-height: 0; overscroll-behavior: contain; \}/);
  assert.match(css, /\.widget-fab \{ max-width: calc\(100vw - 36px\); \}/);
  assert.match(css, /\.widget-input input \{ font-size: 16px; \}/);
  assert.match(css, /\.widget-close:focus-visible/);
  assert.match(css, /\.widget-sr-only \{/);
  assert.match(css, /@media \(max-height: 420px\)/);
});
