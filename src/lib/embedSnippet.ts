import { clampCustomWidth, escapeHtmlAttr, safeWidgetColor } from './chatbot.ts';
import { widgetThemeColor, type WidgetSettings } from './types.ts';

/**
 * Client-site embed appearance (gap-hunt 2026-12-21).
 *
 * The chat inside the iframe reads the saved widget settings from the
 * database, but the launcher button + panel live on the client's own
 * page (public/widget.js) and can only see what the pasted snippet
 * carries. Before this, the snippet carried only position + colour and
 * the panel was a fixed 360x520 — so the seller's Bot Builder size /
 * icon / avatar choices never reached the real client website, and a
 * Large or Custom widget was clipped inside the fixed panel.
 *
 * The snippet now also carries size (+ custom width), icon and, when
 * they are plain https URLs, the uploaded icon / avatar. Data-URL
 * uploads are deliberately NOT inlined: they can be megabytes and
 * would bloat every client page; those still show inside the chat
 * panel itself. widget.js validates every attribute again on the
 * client page (unknown size/icon, non-https image, junk width all
 * fall back safely), so a hand-edited snippet cannot break the site.
 */

export interface EmbedPanelSize {
  width: number;
  height: number;
}

/** Panel size per Bot Builder size — mirrored in public/widget.js. */
export function embedPanelSize(widget: WidgetSettings): EmbedPanelSize {
  switch (widget.size) {
    case 'compact':
      return { width: 320, height: 440 };
    case 'large':
      return { width: 460, height: 640 };
    case 'custom':
      return { width: clampCustomWidth(widget.customWidth), height: 540 };
    default:
      return { width: 380, height: 540 };
  }
}

/** Only a plain https image URL (no credentials) may ride in a snippet. */
export function httpsImageUrl(value: string | undefined): string {
  const url = (value ?? '').trim();
  if (!url || url.length > 2048) return '';
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

export function buildEmbedSnippet(args: {
  base: string;
  agentId: string;
  businessName: string;
  widget: WidgetSettings;
  testLink: string;
}): string {
  const { base, businessName, widget, testLink } = args;
  const agentId = String(args.agentId).trim();
  // Runtime junk in saved settings (hand-edited DB row) must not ride
  // into the snippet: size/icon fall back to safe known values, the
  // same values widget.js would fall back to on the client page.
  const size = (['compact', 'normal', 'large', 'custom'] as const).includes(widget.size)
    ? widget.size
    : 'normal';
  const icon = (['dots', 'stack', 'bubbles', 'phone', 'doodle', 'upload'] as const).includes(widget.icon)
    ? widget.icon
    : 'bubbles';
  // A base without its trailing slash would glue the host and file
  // together ("https://example.comwidget.js") and the loader would
  // 404 on the client page with no chat button at all. A non-http(s)
  // base (corrupt caller value) must never ride into the script src
  // the seller pastes onto a client site — fall back to a relative
  // loader path instead of emitting e.g. a javascript: src.
  const trimmedBase = String(base ?? '').trim();
  const httpBase = /^https?:\/\//i.test(trimmedBase) ? trimmedBase : '';
  const safeBase = !httpBase ? '' : httpBase.endsWith('/') ? httpBase : `${httpBase}/`;
  const attrs: [string, string][] = [
    ['src', `${safeBase}widget.js`],
    ['data-agent', agentId],
    // A newline/tab in the saved name would ride into the attribute
    // and surface in the loader's aria-label and fallback text. Cap
    // the length too: a multi-kilobyte saved name bloated every
    // client page the snippet was pasted into.
    ['data-business', String(businessName).replace(/\s+/g, ' ').trim().slice(0, 120)],
    ['data-position', widget.position === 'left' ? 'left' : 'right'],
    ['data-color', safeWidgetColor(widgetThemeColor(widget))],
    ['data-size', size],
  ];
  if (size === 'custom') {
    attrs.push(['data-width', String(clampCustomWidth(widget.customWidth))]);
  }
  attrs.push(['data-icon', icon]);
  const iconUrl = icon === 'upload' ? httpsImageUrl(widget.iconUrl) : '';
  if (iconUrl) attrs.push(['data-icon-url', iconUrl]);
  const avatarUrl = httpsImageUrl(widget.avatarUrl);
  if (avatarUrl) attrs.push(['data-avatar', avatarUrl]);
  const rendered = attrs.map(([k, v]) => `${k}="${escapeHtmlAttr(v)}"`).join(' ');
  // The test link sits inside an HTML comment: a "--" (or newline) in
  // it must never close the comment early and spill markup onto the
  // client page.
  const safeTestLink = String(testLink).replace(/[\r\n]+/g, ' ').replace(/--+/g, '-');
  return `<script ${rendered} async></script>\n<!-- Opens the chat panel for this agent on the client website. Test it first in the widget demo: ${safeTestLink} -->`;
}
