/* AW White Label Hub — client-site widget loader.
 *
 * Usage (copied from Agent Studio → Connect):
 *   <script src="https://<platform-host>/widget.js"
 *           data-agent="<agent-id>" data-business="<business name>"
 *           data-position="right" data-color="#111111" async></script>
 *
 * What it does: adds one floating "Chat with us" button. The chat panel
 * (an iframe) is created lazily on first open and points at the platform
 * app's embed route: <script-base>/#/embed/<agentId>, where <script-base>
 * is wherever this file was served from — subpath included, so a platform
 * hosted under /app/ loads /app/#/embed/<agentId>, not the domain root.
 *
 * Honest note: this loader only opens that embed route. The #/embed route
 * itself lives in the platform app build; if a deployment does not include
 * it yet, the panel shows whatever that deployment serves at that route.
 * Nothing here fakes a chat.
 */
(function () {
  'use strict';

  // Singleton: pasting the snippet twice must not add two buttons.
  if (window.__awWidgetLoaded) return;
  if (document.getElementById('aw-widget-button')) {
    window.__awWidgetLoaded = true;
    return;
  }

  // The script tag that loaded us. document.currentScript is exact; the
  // fallback (async/deferred edge cases, some tag managers) finds the
  // last script tag carrying data-agent.
  var current = document.currentScript || null;
  if (!current || !current.getAttribute('data-agent')) {
    var tagged = document.querySelectorAll('script[data-agent]');
    current = tagged.length ? tagged[tagged.length - 1] : current;
  }
  if (!current) return;

  var agentId = current.getAttribute('data-agent') || '';
  var business = current.getAttribute('data-business') || 'this business';
  if (!agentId) {
    if (window.console && console.warn) {
      console.warn('[AW widget] data-agent is missing — the chat button was not added.');
    }
    return;
  }
  window.__awWidgetLoaded = true;

  var position = (current.getAttribute('data-position') || 'right').toLowerCase() === 'left'
    ? 'left'
    : 'right';
  var colorAttr = (current.getAttribute('data-color') || '').trim();
  // Only a plain hex colour is honoured — anything else falls back.
  var color = /^#[0-9a-f]{3}([0-9a-f]{3}([0-9a-f]{2})?)?$/i.test(colorAttr) ? colorAttr : '#111111';

  // Base = the directory this script was served from (subpath preserved).
  var base = window.location.origin + '/';
  try {
    var scriptUrl = new URL(current.src, window.location.href);
    base = scriptUrl.origin + scriptUrl.pathname.replace(/[^/]*$/, '');
  } catch (e) {
    /* keep the origin-root fallback */
  }
  var embedUrl = base + '#/embed/' + encodeURIComponent(agentId);

  var open = false;
  var panel = null;

  function style(el, css) {
    for (var k in css) el.style[k] = css[k];
  }

  var side = position === 'left' ? { left: '16px' } : { right: '16px' };

  var button = document.createElement('button');
  button.type = 'button';
  button.id = 'aw-widget-button';
  button.textContent = 'Chat with us';
  button.setAttribute('aria-label', 'Chat with ' + business);
  button.setAttribute('aria-expanded', 'false');
  button.setAttribute('aria-controls', 'aw-widget-panel');
  style(button, {
    position: 'fixed', bottom: '16px', zIndex: '2147483647',
    background: color, color: '#ffffff', border: '1px solid ' + color,
    borderRadius: '999px', padding: '12px 18px', fontSize: '15px',
    fontFamily: 'inherit', cursor: 'pointer',
    boxShadow: '0 4px 16px rgba(0,0,0,0.25)',
    maxWidth: 'calc(100vw - 32px)',
  });
  style(button, side);

  function buildPanel() {
    panel = document.createElement('div');
    panel.id = 'aw-widget-panel';
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Chat with ' + business);
    style(panel, {
      position: 'fixed', bottom: '72px', zIndex: '2147483647',
      // Mobile: never wider/taller than the viewport (fallbacks first,
      // min()/dvh upgrade below where the browser supports them).
      width: '360px', maxWidth: 'calc(100vw - 24px)',
      height: '520px', maxHeight: 'calc(100vh - 96px)',
      background: '#ffffff', border: '1px solid #111111',
      borderRadius: '12px', overflow: 'hidden',
      boxShadow: '0 8px 32px rgba(0,0,0,0.30)',
    });
    panel.style.width = 'min(360px, calc(100vw - 24px))';
    panel.style.height = 'min(520px, calc(100dvh - 96px))';
    style(panel, position === 'left' ? { left: '12px' } : { right: '12px' });
    var frame = document.createElement('iframe');
    frame.src = embedUrl;
    frame.title = 'Chat with ' + business;
    frame.setAttribute('loading', 'lazy');
    style(frame, { width: '100%', height: '100%', border: '0', display: 'block' });
    panel.appendChild(frame);
    document.body.appendChild(panel);
  }

  function setOpen(next) {
    open = next;
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
    button.textContent = open ? 'Close chat' : 'Chat with us';
    if (open) {
      // Lazy: the iframe (and its network load) exists only after the
      // visitor first opens the chat; after that it is kept, hidden,
      // so the conversation survives close/reopen.
      if (!panel) buildPanel();
      panel.style.display = 'block';
    } else if (panel) {
      panel.style.display = 'none';
    }
  }

  button.addEventListener('click', function () { setOpen(!open); });

  document.addEventListener('keydown', function (event) {
    if (open && (event.key === 'Escape' || event.key === 'Esc')) {
      setOpen(false);
      button.focus();
    }
  });

  function mount() {
    if (!document.getElementById('aw-widget-button')) {
      document.body.appendChild(button);
    }
  }
  if (document.body) mount();
  else document.addEventListener('DOMContentLoaded', mount);
})();
