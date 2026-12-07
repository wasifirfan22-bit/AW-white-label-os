/* AW White Label Hub — client-site widget loader (Batch 9, no-404 fix).
 *
 * What this is: the embed snippet in Agent Studio → Connect points at this
 * file. Before Batch 9 it did not exist, so a pasted snippet 404'd on the
 * client's website. Now it exists and works: it adds a floating
 * "Chat with us" button that opens the agent's working demo page
 * (#/test/<agentId>) in a panel on the client's site.
 *
 * What it is NOT: the full embedded chat widget (in-page chat bubbles,
 * lead capture inside the panel) still arrives in Phase 2. Until then the
 * panel opens the real demo — the visitor can call the agent, ask
 * questions and leave booking details there. Nothing here fakes a chat
 * widget: the button label says "Chat with us", the panel is the demo.
 *
 * Usage (copied from Agent Studio → Connect):
 *   <script src="https://<platform-host>/widget.js"
 *           data-agent="<agent-id>" data-business="<business name>"
 *           async></script>
 */
(function () {
  'use strict';

  var scripts = document.getElementsByTagName('script');
  var current = scripts[scripts.length - 1];
  var agentId = current.getAttribute('data-agent') || '';
  var business = current.getAttribute('data-business') || 'this business';
  if (!agentId) {
    if (window.console && console.warn) console.warn('[AW widget] data-agent is missing — the chat button was not added.');
    return;
  }

  var origin = current.src ? current.src.replace(/\/widget\.js.*$/, '') : window.location.origin;
  var demoUrl = origin + '/#/test/' + encodeURIComponent(agentId);

  var NS = 'aw-widget-';
  var open = false;
  var panel = null;

  function style(el, css) {
    for (var k in css) el.style[k] = css[k];
  }

  var button = document.createElement('button');
  button.type = 'button';
  button.textContent = 'Chat with us';
  button.setAttribute('aria-label', 'Chat with ' + business);
  style(button, {
    position: 'fixed', right: '20px', bottom: '20px', zIndex: '2147483647',
    background: '#111111', color: '#ffffff', border: '1px solid #111111',
    borderRadius: '999px', padding: '12px 18px', fontSize: '15px',
    fontFamily: 'inherit', cursor: 'pointer',
    boxShadow: '0 4px 16px rgba(0,0,0,0.25)',
  });

  function closePanel() {
    if (panel && panel.parentNode) panel.parentNode.removeChild(panel);
    panel = null;
    open = false;
    button.textContent = 'Chat with us';
  }

  button.addEventListener('click', function () {
    if (open) { closePanel(); return; }
    open = true;
    button.textContent = 'Close chat';
    panel = document.createElement('div');
    panel.setAttribute('id', NS + 'panel');
    style(panel, {
      position: 'fixed', right: '20px', bottom: '76px', zIndex: '2147483647',
      width: '360px', maxWidth: 'calc(100vw - 40px)', height: '520px',
      maxHeight: 'calc(100vh - 110px)', background: '#ffffff',
      border: '1px solid #111111', borderRadius: '12px', overflow: 'hidden',
      boxShadow: '0 8px 32px rgba(0,0,0,0.30)',
    });
    var frame = document.createElement('iframe');
    frame.src = demoUrl;
    frame.title = 'Chat with ' + business;
    style(frame, { width: '100%', height: '100%', border: '0' });
    panel.appendChild(frame);
    document.body.appendChild(panel);
  });

  if (document.body) document.body.appendChild(button);
  else document.addEventListener('DOMContentLoaded', function () { document.body.appendChild(button); });
})();
