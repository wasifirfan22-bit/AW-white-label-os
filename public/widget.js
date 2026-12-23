/* AW White Label Hub — client-site widget loader.
 *
 * Usage (copied from Agent Studio → Connect):
 *   <script src="https://<platform-host>/widget.js"
 *           data-agent="<agent-id>" data-business="<business name>"
 *           data-position="right" data-color="#111111"
 *           data-size="normal" data-icon="bubbles" async></script>
 *
 * Appearance attributes (all optional, all re-validated here — a
 * hand-edited snippet falls back safely): data-size
 * compact|normal|large|custom (+ data-width px for custom),
 * data-icon dots|stack|bubbles|phone|doodle|upload, and https-only
 * data-icon-url / data-avatar images. They mirror the seller's Bot
 * Builder choices; older snippets without them keep the defaults.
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
  // A second snippet for a DIFFERENT agent is still ignored (one
  // button per page) — but say so in the console instead of silently
  // showing the first business's chat on the second one's page.
  if (window.__awWidgetLoaded) {
    var again = document.currentScript;
    var againAgent = again && again.getAttribute('data-agent');
    if (againAgent && window.__awWidgetAgent && againAgent !== window.__awWidgetAgent
      && window.console && console.warn) {
      console.warn('[AW widget] Only one chat button is supported per page; the snippet for agent '
        + againAgent + ' was ignored.');
    }
    return;
  }
  if (document.getElementById('aw-widget-button')) {
    // Either our button from an earlier snippet, or a host-page
    // element that happens to use our id — either way say why no
    // (second) button appears instead of failing silently.
    if (window.console && console.warn) {
      console.warn('[AW widget] An element with id "aw-widget-button" already exists; the chat button was not added again.');
    }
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
  // Remember WHICH agent loaded: the second-snippet warning above
  // compares against this, and it was never set — so a second
  // business's snippet was silently ignored with no warning at all.
  window.__awWidgetAgent = agentId;

  var position = (current.getAttribute('data-position') || 'right').toLowerCase() === 'left'
    ? 'left'
    : 'right';
  var colorAttr = (current.getAttribute('data-color') || '').trim();
  // Only a plain hex colour is honoured — anything else falls back.
  var color = /^#[0-9a-f]{3}([0-9a-f]{3}([0-9a-f]{2})?)?$/i.test(colorAttr) ? colorAttr : '#111111';
  // White label text on a light brand colour (white/yellow/pastel)
  // was unreadable — pick dark text by perceived luminance instead.
  function textOn(hex) {
    var h = hex.slice(1);
    if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
    var r = parseInt(h.slice(0, 2), 16);
    var g = parseInt(h.slice(2, 4), 16);
    var b = parseInt(h.slice(4, 6), 16);
    return (0.299 * r + 0.587 * g + 0.114 * b) > 160 ? '#111111' : '#ffffff';
  }
  var buttonText = textOn(color);

  // Bot Builder size: panel + launcher follow it (mirrors
  // src/lib/embedSnippet.ts embedPanelSize). Unknown size = normal.
  var sizeAttr = (current.getAttribute('data-size') || 'normal').toLowerCase();
  var panelWidth = 380;
  var panelHeight = 540;
  if (sizeAttr === 'compact') { panelWidth = 320; panelHeight = 440; }
  else if (sizeAttr === 'large') { panelWidth = 460; panelHeight = 640; }
  else if (sizeAttr === 'custom') {
    var widthAttr = parseInt(current.getAttribute('data-width') || '', 10);
    panelWidth = isFinite(widthAttr) && widthAttr > 0
      ? Math.min(480, Math.max(280, widthAttr))
      : 360;
  }

  // Only a plain https image (no credentials) is honoured.
  function httpsImage(attr) {
    var raw = (current.getAttribute(attr) || '').trim();
    if (!raw || raw.length > 2048) return '';
    try {
      var parsed = new URL(raw);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return '';
      return parsed.toString();
    } catch (e) {
      return '';
    }
  }
  var avatarUrl = httpsImage('data-avatar');
  var iconUrl = httpsImage('data-icon-url');

  // Launcher icon marks — static strings only, never snippet data.
  var ICONS = {
    dots: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2.4"/><circle cx="12" cy="12" r="2.4"/><circle cx="19" cy="12" r="2.4"/></svg>',
    stack: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><rect x="4" y="4" width="16" height="5" rx="1.5"/><rect x="4" y="11" width="16" height="5" rx="1.5"/><rect x="4" y="18" width="10" height="3" rx="1.5"/></svg>',
    phone: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.2.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z"/></svg>',
    doodle: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M12 3l1.8 4.6L18 9.4l-4.2 1.8L12 16l-1.8-4.8L6 9.4l4.2-1.8L12 3z"/><path d="M18.5 15.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1z"/></svg>',
    bubbles: '<svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z"/></svg>'
  };
  var iconAttr = (current.getAttribute('data-icon') || 'bubbles').toLowerCase();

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
  var panelFrame = null;
  var panelFallback = null;
  var readyTimer = null;
  var embedOrigin = '';
  try { embedOrigin = new URL(embedUrl).origin; } catch (e) { /* messages then never trusted */ }

  function style(el, css) {
    for (var k in css) el.style[k] = css[k];
  }

  var side = position === 'left' ? { left: '16px' } : { right: '16px' };

  var button = document.createElement('button');
  button.type = 'button';
  button.id = 'aw-widget-button';
  button.setAttribute('aria-label', 'Chat with ' + business);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-expanded', 'false');
  // aria-controls is set when the panel is first built — pointing it
  // at an element that does not exist yet is a dangling reference.
  // Avatar (https) wins, then an uploaded icon (https), then the
  // chosen icon mark. The label is a separate span so open/close
  // never wipes the mark.
  var mark = document.createElement('span');
  mark.setAttribute('aria-hidden', 'true');
  style(mark, { display: 'inline-flex', alignItems: 'center', flex: 'none' });
  var markImg = avatarUrl || (iconAttr === 'upload' ? iconUrl : '');
  if (markImg) {
    var img = document.createElement('img');
    // A dead avatar/icon URL (moved file, expired host) must not leave
    // a broken-image glyph on the client's site — fall back to the
    // chosen icon mark.
    img.addEventListener('error', function () {
      mark.innerHTML = ICONS[iconAttr] || ICONS.bubbles;
    });
    img.src = markImg;
    img.alt = '';
    img.setAttribute('referrerpolicy', 'no-referrer');
    style(img, {
      width: '22px', height: '22px', borderRadius: '50%',
      objectFit: 'cover', display: 'block',
    });
    mark.appendChild(img);
  } else {
    mark.innerHTML = ICONS[iconAttr] || ICONS.bubbles;
  }
  var label = document.createElement('span');
  label.textContent = 'Chat with us';
  style(label, { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' });
  button.appendChild(mark);
  button.appendChild(label);
  var buttonPad = sizeAttr === 'compact' ? '9px 14px'
    : sizeAttr === 'large' ? '17px 26px' : '12px 18px';
  var buttonFont = sizeAttr === 'compact' ? '13px'
    : sizeAttr === 'large' ? '17px' : '15px';
  style(button, {
    position: 'fixed', bottom: 'calc(16px + env(safe-area-inset-bottom, 0px))', zIndex: '2147483647',
    display: 'inline-flex', alignItems: 'center', gap: '8px',
    background: color, color: buttonText, border: '1px solid ' + color,
    borderRadius: '999px', padding: buttonPad, fontSize: buttonFont,
    fontFamily: 'inherit', fontWeight: '700', cursor: 'pointer',
    boxShadow: '0 4px 16px rgba(0,0,0,0.25)',
    maxWidth: 'calc(100vw - 32px)',
    // Host-page CSS must not stretch the launcher: pin the box model.
    boxSizing: 'border-box', lineHeight: '1.2', margin: '0',
    textTransform: 'none', letterSpacing: 'normal',
  });
  style(button, side);

  function buildPanel() {
    panel = document.createElement('div');
    panel.id = 'aw-widget-panel';
    button.setAttribute('aria-controls', 'aw-widget-panel');
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Chat with ' + business);
    var panelBottom = sizeAttr === 'compact' ? '60px'
      : sizeAttr === 'large' ? '88px' : '72px';
    style(panel, {
      position: 'fixed', bottom: 'calc(' + panelBottom + ' + env(safe-area-inset-bottom, 0px))', zIndex: '2147483647',
      // Mobile: never wider/taller than the viewport (fallbacks first,
      // min()/dvh upgrade below where the browser supports them).
      width: panelWidth + 'px', maxWidth: 'calc(100vw - 24px)',
      height: panelHeight + 'px', maxHeight: 'calc(100vh - 112px)',
      background: '#ffffff', border: '1px solid #111111',
      borderRadius: '12px', overflow: 'hidden',
      boxShadow: '0 8px 32px rgba(0,0,0,0.30)',
    });
    panel.style.width = 'min(' + panelWidth + 'px, calc(100vw - 24px))';
    panel.style.height = 'min(' + panelHeight + 'px, calc(100dvh - 112px))';
    style(panel, position === 'left' ? { left: '12px' } : { right: '12px' });
    var frame = document.createElement('iframe');
    frame.src = embedUrl;
    frame.title = 'Chat with ' + business;
    frame.setAttribute('loading', 'lazy');
    style(frame, { width: '100%', height: '100%', border: '0', display: 'block' });
    panelFrame = frame;
    panel.appendChild(frame);
    // Blocked/slow iframe fallback: if the embed app never signals
    // ready (X-Frame-Options/CSP block, dead host, very slow network)
    // the visitor got a blank white panel forever. After a grace
    // period show an honest message + retry; a late ready signal
    // hides it again.
    panelFallback = document.createElement('div');
    panelFallback.setAttribute('role', 'alert');
    style(panelFallback, {
      position: 'absolute', inset: '0', display: 'none',
      background: '#ffffff', color: '#111111', padding: '24px',
      fontFamily: 'inherit', fontSize: '15px', lineHeight: '1.5',
      boxSizing: 'border-box', textAlign: 'center',
    });
    var fallbackText = document.createElement('p');
    fallbackText.textContent = 'The chat could not load just now. Please contact '
      + business + ' directly, or try again.';
    var retry = document.createElement('button');
    retry.type = 'button';
    retry.textContent = 'Try again';
    style(retry, {
      background: color, color: buttonText, border: '1px solid ' + color,
      borderRadius: '999px', padding: '10px 20px', fontSize: '15px',
      fontFamily: 'inherit', fontWeight: '700', cursor: 'pointer',
      boxSizing: 'border-box', lineHeight: '1.2', margin: '8px 0 0',
    });
    retry.addEventListener('click', function () {
      panelFallback.style.display = 'none';
      frame.src = embedUrl;
      armReadyTimer();
      // The clicked button just hid itself — keep keyboard focus in
      // the panel instead of dropping it to the host page body.
      if (frame.focus) frame.focus();
    });
    panelFallback.appendChild(fallbackText);
    panelFallback.appendChild(retry);
    panel.appendChild(panelFallback);
    document.body.appendChild(panel);
    armReadyTimer();
  }

  function armReadyTimer() {
    if (readyTimer) window.clearTimeout(readyTimer);
    readyTimer = window.setTimeout(function () {
      readyTimer = null;
      if (panelFallback) panelFallback.style.display = 'block';
    }, 10000);
  }

  // The chat inside the iframe talks back with two data-free signals:
  // ready (hide the fallback) and close (Escape pressed inside the
  // iframe never reaches this page's keydown listener). Only trust
  // them from our own frame at the embed origin.
  window.addEventListener('message', function (event) {
    if (!panelFrame || event.source !== panelFrame.contentWindow) return;
    if (!embedOrigin || event.origin !== embedOrigin) return;
    var type = event.data && event.data.type;
    if (type === 'aw-widget-ready') {
      if (readyTimer) { window.clearTimeout(readyTimer); readyTimer = null; }
      if (panelFallback) panelFallback.style.display = 'none';
    } else if (type === 'aw-widget-close' && open) {
      setOpen(false);
      button.focus();
    }
  });

  function setOpen(next) {
    open = next;
    button.setAttribute('aria-expanded', open ? 'true' : 'false');
    // aria-label overrides the visible label for screen readers, so it
    // must follow the toggle — it used to keep announcing "Chat with
    // <business>" while the button visibly said "Close chat".
    button.setAttribute('aria-label', open ? 'Close chat with ' + business : 'Chat with ' + business);
    label.textContent = open ? 'Close chat' : 'Chat with us';
    if (open) {
      // Lazy: the iframe (and its network load) exists only after the
      // visitor first opens the chat; after that it is kept, hidden,
      // so the conversation survives close/reopen.
      if (!panel) buildPanel();
      panel.style.display = 'block';
      if (panelFrame && panelFrame.focus) panelFrame.focus();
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
