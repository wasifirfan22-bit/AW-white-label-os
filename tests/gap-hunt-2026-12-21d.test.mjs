// Gap-hunt wave 2026-12-21 (fourth run): embed appearance parity.
// The snippet carried only position+colour and widget.js made a fixed
// 360x520 panel, so Bot Builder size/icon/avatar never reached the
// client website and Large/Custom was clipped. Inside the iframe the
// chat also floated over the embed page heading.
// Run: node tests/gap-hunt-2026-12-21d.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const { buildEmbedSnippet, embedPanelSize, httpsImageUrl } = await import('../src/lib/embedSnippet.ts');

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

const baseWidget = {
  size: 'normal', icon: 'bubbles', avatarUrl: '', shade: '#111111',
  theme: 'Classic', customColor: '', position: 'right',
};
const snippetFor = (widget) => buildEmbedSnippet({
  base: 'https://hub.example/app/', agentId: 'agent-1',
  businessName: 'Bright Salon', widget, testLink: 'https://hub.example/#/test/agent-1',
});

check('snippet carries size, icon, position and theme colour', () => {
  const s = snippetFor({ ...baseWidget, size: 'large', icon: 'phone', theme: 'Ocean', position: 'left' });
  assert.ok(s.includes('data-size="large"'));
  assert.ok(s.includes('data-icon="phone"'));
  assert.ok(s.includes('data-position="left"'));
  assert.ok(s.includes('data-color="#0e7490"'));
  assert.ok(!s.includes('data-width'), 'width only for custom size');
});

check('custom size carries the clamped width', () => {
  assert.ok(snippetFor({ ...baseWidget, size: 'custom', customWidth: 999 }).includes('data-width="480"'));
  assert.ok(snippetFor({ ...baseWidget, size: 'custom', customWidth: 100 }).includes('data-width="280"'));
  assert.deepEqual(embedPanelSize({ ...baseWidget, size: 'custom', customWidth: 400 }), { width: 400, height: 540 });
  assert.deepEqual(embedPanelSize({ ...baseWidget, size: 'compact' }), { width: 320, height: 440 });
  assert.deepEqual(embedPanelSize({ ...baseWidget, size: 'large' }), { width: 460, height: 640 });
});

check('only https avatar/icon ride in the snippet, data URLs stay out', () => {
  const s = snippetFor({
    ...baseWidget, icon: 'upload',
    iconUrl: 'https://cdn.example/icon.png',
    avatarUrl: 'data:image/png;base64,AAAA',
  });
  assert.ok(s.includes('data-icon-url="https://cdn.example/icon.png"'));
  assert.ok(!s.includes('data-avatar'), 'data-URL avatar not inlined');
  assert.equal(httpsImageUrl('http://cdn.example/a.png'), '');
  assert.equal(httpsImageUrl('https://user:pass@cdn.example/a.png'), '');
  assert.equal(httpsImageUrl('javascript:alert(1)'), '');
  assert.equal(httpsImageUrl('https://cdn.example/a.png'), 'https://cdn.example/a.png');
});

check('business name is attribute-escaped in the snippet', () => {
  const s = buildEmbedSnippet({
    base: 'https://hub.example/', agentId: 'a', businessName: 'A "B" <C>',
    widget: baseWidget, testLink: 'https://hub.example/#/test/a',
  });
  assert.ok(s.includes('data-business="A &quot;B&quot; &lt;C&gt;"'));
});

// Run public/widget.js against a stub DOM and click the launcher.
function runLoader(attrs) {
  const listeners = {};
  const makeEl = () => ({
    style: {}, children: [], textContent: '', innerHTML: '',
    setAttribute() {}, appendChild(c) { this.children.push(c); return c; },
    addEventListener(ev, fn) { listeners[ev] = fn; },
    focus() {},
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
  const windowStub = { location: { origin: 'https://hub.example', href: 'https://client.example/' }, console, addEventListener() {}, removeEventListener() {}, setTimeout, clearTimeout };
  const code = read('public/widget.js');
  new Function('window', 'document', code)(windowStub, documentStub);
  const button = body.children[0];
  assert.ok(button, 'launcher button mounted');
  listeners.click(); // open panel
  const panel = body.children[1];
  assert.ok(panel, 'panel created on open');
  return { button, panel };
}

check('loader panel follows large size and launcher shows the icon', () => {
  const { button, panel } = runLoader({
    'data-agent': 'agent-1', 'data-business': 'Bright Salon',
    'data-size': 'large', 'data-icon': 'phone', 'data-color': '#0e7490',
  });
  assert.equal(panel.style.width, 'min(460px, calc(100vw - 24px))');
  assert.equal(panel.style.height, 'min(640px, calc(100dvh - 112px))');
  assert.equal(button.style.padding, '17px 26px');
  assert.ok(button.children[0].innerHTML.includes('<svg'), 'icon mark rendered');
  assert.equal(button.children[1].textContent, 'Close chat');
});

check('loader rejects junk size/width/avatar and falls back safely', () => {
  const { button, panel } = runLoader({
    'data-agent': 'agent-1', 'data-size': 'huge', 'data-width': '9999',
    'data-icon': 'upload', 'data-icon-url': 'javascript:alert(1)',
    'data-avatar': 'http://evil.example/a.png', 'data-color': 'red;}</style>',
  });
  assert.equal(panel.style.width, 'min(380px, calc(100vw - 24px))');
  assert.equal(button.style.background, '#111111');
  assert.ok(button.children[0].innerHTML.includes('<svg'), 'falls back to default icon, no img');
  assert.equal(button.children[0].children.length, 0);
});

check('loader custom width is clamped to 280-480', () => {
  const { panel } = runLoader({ 'data-agent': 'a', 'data-size': 'custom', 'data-width': '9999' });
  assert.equal(panel.style.width, 'min(480px, calc(100vw - 24px))');
});

check('embed iframe fills the panel, standalone link keeps its card', () => {
  const app = read('src/App.tsx');
  assert.ok(app.includes('window.self !== window.top'));
  assert.ok(app.includes('fill={inIframe}'));
  assert.ok(app.includes('className="embed-fill"'));
  const widget = read('src/components/ChatWidget.tsx');
  assert.ok(widget.includes("{!fill && <button type=\"button\" className=\"widget-close\""), 'one close control in iframe');
  const css = read('src/styles.css');
  assert.ok(css.includes('.widget-box.widget-fill'));
});

check('studio snippet uses the shared builder and warns to re-paste', () => {
  const studio = read('src/components/AgentStudio.tsx');
  assert.ok(studio.includes('buildEmbedSnippet({'));
  assert.ok(studio.includes('copy and paste the snippet again'));
  const dash = read('src/views/Dashboard.tsx');
  assert.ok(!dash.includes('Full embedded chat widget is Setup pending'), 'stale playbook copy removed');
});

console.log(`\n${passed} checks passed`);
