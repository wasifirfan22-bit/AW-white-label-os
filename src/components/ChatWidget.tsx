import { useEffect, useId, useRef, useState } from 'react';
import {
  answerQuestionDetailed, answerSourceLabel, applyCollectionAnswer, buildKnowledge, enabledFields,
  chatAcceptsMessages, clampCustomWidth, conversationLanguage, fieldPlaceholder, fieldPrompt, isLeadIntent,
  leadCaptureEnabled, offlineState, safeWidgetColor, validPrefilled, waitTimeMs, widgetGreeting, widgetTextOnColor,
} from '../lib/chatbot';
import { isRealMode } from '../lib/supabase';
import { abandonReply, ackFor, alreadyCapturedReply, availabilityReply, classifyIntent, conversationalFieldPrompt, extractGivenDetails, isAvailabilityQuestion, type LanguageStyle } from '../lib/brain';
import { DEFAULT_WIDGET, widgetThemeColor, type Agent, type ChatMessage, type KnowledgeSource, type WidgetIcon } from '../lib/types';

interface Props {
  agent: Agent;
  businessName: string;
  messages: ChatMessage[];
  sources: KnowledgeSource[];
  onMessages: (msgs: ChatMessage[]) => void;
  /**
   * Save a captured lead. Backward compatible: existing void callbacks
   * keep working (undefined = saved). Return/resolve `false` — or throw —
   * when the lead was NOT saved, and the widget tells the visitor honestly
   * and offers a retry instead of claiming the details were sent.
   */
  onLead: (
    name: string,
    phone: string,
    note: string,
    collectedData: Record<string, string>,
  ) => void | boolean | Promise<boolean | void>;
  accent: string;
  // Inline positioning only: the widget sits inside its parent frame
  // instead of fixed to the browser corner. Used by BOTH the Chatbot
  // Builder preview and the real public embed page — so this flag
  // must never decide persistence. Whether a transcript/lead is saved
  // is decided by the parent's onMessages/onLead handlers: the
  // builder preview keeps everything in local state (nothing saved),
  // the embed page and seller widget demo persist (DELTA #16).
  preview?: boolean;
  /** Demo sandbox: anon rate-limited AI path, ignore any session. */
  demoMode?: boolean;
  /**
   * Start with the chat panel open. The public embed passes this:
   * the visitor already clicked "Chat with us" on the client site,
   * so a second click inside the iframe is a dead step
   * (gap-hunt 2026-12-21).
   */
  defaultOpen?: boolean;
  /**
   * Chatbot Builder live preview only: when the seller edits the
   * greeting, refresh the preview's first bubble so the edit is
   * visible at once. Never set on public/visitor widgets.
   */
  livePreview?: boolean;
  /**
   * Fill the parent frame (the client-site iframe panel): the chat
   * box takes the whole panel instead of floating fixed inside it
   * over the embed page heading, and there is no in-chat close
   * button — the loader's "Close chat" button on the client page is
   * the one control. Never set outside the embed iframe.
   */
  fill?: boolean;
}

/**
 * Seller-supplied avatar/icon rendered as <img src> on public pages.
 * Only safe image sources pass: https/http URLs without embedded
 * credentials, root-relative paths, and data:image (png/jpg/gif/
 * webp — no SVG, no data:text/html, no javascript:, no
 * protocol-relative //host). Anything else falls back to initials /
 * the default icon. Pure — unit-tested via source checks.
 */
export function safeWidgetImageUrl(value: unknown): string {
  if (typeof value !== 'string') return '';
  const url = value.trim();
  if (!url || url.length > 2_000_000) return '';
  if (/^data:image\/(png|jpe?g|gif|webp);/i.test(url)) return url;
  if (/^\/(?!\/)[^\s"'<>]*$/.test(url)) return url;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return '';
    if (parsed.username || parsed.password) return '';
    return parsed.toString();
  } catch {
    return '';
  }
}

interface PendingLead {
  name: string;
  phone: string;
  note: string;
  data: Record<string, string>;
}

export function WidgetIconMark({ icon, size = 18, iconUrl }: { icon: WidgetIcon; size?: number; iconUrl?: string }) {
  const s = { width: size, height: size, display: 'inline-block', verticalAlign: 'middle' } as const;
  const safeIconUrl = icon === 'upload' ? safeWidgetImageUrl(iconUrl) : '';
  if (safeIconUrl) {
    return <img src={safeIconUrl} alt="" referrerPolicy="no-referrer" style={{ ...s, objectFit: 'cover', borderRadius: 4 }} aria-hidden="true" />;
  }
  if (icon === 'doodle') {
    return (
      <svg style={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
        <path d="M12 3l1.8 4.6L18 9.4l-4.2 1.8L12 16l-1.8-4.8L6 9.4l4.2-1.8L12 3z" />
        <path d="M18.5 15.5l.9 2.1 2.1.9-2.1.9-.9 2.1-.9-2.1-2.1-.9 2.1-.9.9-2.1z" />
      </svg>
    );
  }
  if (icon === 'dots') {
    return (
      <svg style={s} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <circle cx="5" cy="12" r="2.4" /><circle cx="12" cy="12" r="2.4" /><circle cx="19" cy="12" r="2.4" />
      </svg>
    );
  }
  if (icon === 'stack') {
    return (
      <svg style={s} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <rect x="4" y="4" width="16" height="5" rx="1.5" /><rect x="4" y="11" width="16" height="5" rx="1.5" /><rect x="4" y="18" width="10" height="3" rx="1.5" />
      </svg>
    );
  }
  if (icon === 'phone') {
    return (
      <svg style={s} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
        <path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1C10.6 21 3 13.4 3 4c0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.2.2 2.5.6 3.6.1.3 0 .7-.2 1l-2.3 2.2z" />
      </svg>
    );
  }
  return (
    <svg style={s} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M20 2H4a2 2 0 0 0-2 2v18l4-4h14a2 2 0 0 0 2-2V4a2 2 0 0 0-2-2z" />
    </svg>
  );
}

export default function ChatWidget({ agent, businessName, messages, sources, onMessages, onLead, accent, preview, demoMode, defaultOpen, livePreview, fill }: Props) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  // Sends are serialised: while a reply (or a lead save) is in flight the
  // input is disabled, so two quick messages can never race and drop one.
  const [busy, setBusy] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [fieldIdx, setFieldIdx] = useState(0);
  const [collected, setCollected] = useState<Record<string, string>>({});
  // Batch 9: which brain answered last — shown ONLY in Builder preview,
  // never to the website visitor.
  const [answerSource, setAnswerSource] = useState<string | null>(null);
  const [leadNote, setLeadNote] = useState('');
  // A lead whose save honestly failed — kept so the visitor can retry
  // without re-typing every field.
  const [pendingLead, setPendingLead] = useState<PendingLead | null>(null);
  // Name + phone already captured successfully in this chat session:
  // a second booking reuses them (new booking fields still collected)
  // and a second unknown/escalation never re-collects or duplicates
  // the lead.
  const [sessionIdentity, setSessionIdentity] = useState<Record<string, string>>({});
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const fabRef = useRef<HTMLButtonElement>(null);
  // Auto-scroll only while the visitor is already near the bottom (or
  // just sent a message): a reply landing while they scroll up to
  // re-read history must not yank the panel back down.
  const stickToBottomRef = useRef(true);
  const prevOpenRef = useRef(Boolean(defaultOpen));
  const wasBusyRef = useRef(false);
  const boxId = useId();
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const timersRef = useRef<Map<number, () => void>>(new Map());
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const [leadOnly, setLeadOnly] = useState(false);
  const allFields = enabledFields(agent);
  const fields = leadOnly ? allFields.filter((f) => f.key === 'name' || f.key === 'phone') : allFields;
  const currentField = collecting ? fields[fieldIdx] : undefined;
  // Corrupt/legacy agent rows may carry no widget object at all.
  const w = agent.widget ?? DEFAULT_WIDGET;
  // The client-facing widget uses the widget colour theme chosen in Bot
  // Builder → Appearance (Classic is black, matching the dashboard).
  const shade = safeWidgetColor(widgetThemeColor(w));
  const shadeText = widgetTextOnColor(shade);
  // Custom width 0 / blank / junk falls back to the 360px default.
  const boxWidth = w.size === 'custom' ? clampCustomWidth(w.customWidth) : undefined;
  // Preview (Builder frame / embed page): cap the custom width by the
  // container, not the viewport — inside the Builder preview frame a
  // viewport-based cap let the box clip off the frame's left edge on
  // mobile. The real embed widget (no preview) is unchanged.
  const boxStyle: React.CSSProperties =
    w.size === 'custom'
      ? { width: boxWidth, maxWidth: preview ? 'calc(100% - 28px)' : 'calc(100vw - 32px)' }
      : {};
  // Custom size sets the chat BOX width only — the closed pill stays
  // pill-sized instead of stretching 280-480px across the page.
  const fabStyle: React.CSSProperties = { background: shade, color: shadeText };
  const posClass = w.position === 'left' ? ' pos-left' : '';

  // Honest bot state from the seller's own Bot Builder settings.
  const waitMs = waitTimeMs(agent);
  const leadCapture = leadCaptureEnabled(agent);
  const offline = offlineState(agent);
  // Draft/paused agent: Away means away — no chat, booking or lead
  // capture behind the label. The seller's Builder live preview may
  // test-chat only while its preview agent is online; when the
  // seller switches that preview to Offline (gap-hunt 2026-12-23e)
  // the widget must behave exactly as it does for a real visitor —
  // offline message shown, input disabled — or the preview lies.
  const acceptsMessages = !offline.offline && chatAcceptsMessages(agent, { livePreview });
  const headerSubline = offline.offline
    ? `${businessName} · Away`
    : waitMs > 0
      ? `${businessName} · Online`
      : `${businessName} · Online - Replies instantly`;

  // Clear every pending reply timer on unmount — no setState (and no
  // onMessages) after the widget is gone.
  useEffect(() => {
    mountedRef.current = true;
    const timers = timersRef.current;
    return () => {
      mountedRef.current = false;
      for (const [id, resolve] of timers) {
        window.clearTimeout(id);
        resolve();
      }
      timers.clear();
    };
  }, []);

  // The exact first bubble a fresh visitor gets: greeting online,
  // offline message (plus a direct-contact line only when lead
  // capture is off) while away.
  const firstBubbleText = offline.offline
    ? offline.message + (leadCapture
      ? ''
      : ` Please contact ${businessName} directly${agent.transferPhone ? ` on ${agent.transferPhone}` : ''}.`)
    : widgetGreeting(agent);

  useEffect(() => {
    if (open && messages.length === 0) {
      onMessages([{ role: 'agent', text: firstBubbleText, at: new Date().toISOString() }]);
    }
    // messages.length: clearing the transcript while the panel is open
    // (Builder "Reset preview chat") must bring the greeting back at
    // once, not leave a blank panel until close/reopen.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, messages.length]);

  // Builder preview: greeting AND offline-message edits show
  // immediately (including clearing either back to its default, and
  // lead-capture / transfer-number edits changing the away suffix).
  // Only the lone first agent bubble is refreshed — once the seller
  // test-chats, their conversation is never rewritten.
  useEffect(() => {
    if (!livePreview) return;
    if (messages.length === 1 && messages[0].role === 'agent' && messages[0].text !== firstBubbleText) {
      onMessages([{ ...messages[0], text: firstBubbleText }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [livePreview, firstBubbleText]);

  // Builder preview reset / Online-Offline switch: the parent clears
  // the transcript, but this widget's collection state survived — a
  // seller who reset mid-booking got the greeting back, yet their
  // next test message was still swallowed as the pending field
  // answer (and a stale Retry button / captured identity lingered).
  // A transcript shrinking to empty/greeting-only in live preview is
  // a fresh visitor: clear every piece of per-chat state with it.
  const prevMsgCountRef = useRef(messages.length);
  useEffect(() => {
    const prev = prevMsgCountRef.current;
    prevMsgCountRef.current = messages.length;
    if (!livePreview) return;
    if (messages.length < prev && messages.length <= 1) {
      setCollecting(false);
      setLeadOnly(false);
      setFieldIdx(0);
      setCollected({});
      setLeadNote('');
      setPendingLead(null);
      setSessionIdentity({});
      setAnswerSource(null);
    }
  }, [livePreview, messages.length]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el || !open) return;
    const last = messages[messages.length - 1];
    if (!stickToBottomRef.current && last?.role !== 'user') return;
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollTo({ top: el.scrollHeight, behavior: reduced ? 'auto' : 'smooth' });
  }, [messages, typing, open, pendingLead]);

  // Keyboard flow: opening the panel moves focus into the input (the
  // launcher unmounts, so focus would otherwise drop to <body> and a
  // keyboard visitor tabs from the top of the page); closing returns
  // focus to the launcher. The embed iframe (fill) focuses on mount —
  // the visitor already clicked "Chat with us" on the client site.
  // A defaultOpen direct link does NOT steal focus on page load.
  useEffect(() => {
    const wasOpen = prevOpenRef.current;
    prevOpenRef.current = open;
    if (open && !wasOpen) {
      stickToBottomRef.current = true;
      if (acceptsMessages) inputRef.current?.focus({ preventScroll: true });
    } else if (!open && wasOpen) {
      fabRef.current?.focus({ preventScroll: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (fill && acceptsMessages) inputRef.current?.focus({ preventScroll: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Sending disables the Send/Retry button while it holds focus, which
  // drops focus to <body>; when the reply lands, put focus back in the
  // input — but only if focus was actually dropped, never stealing it
  // from wherever the visitor (or seller in the Builder) moved to.
  useEffect(() => {
    if (busy) { wasBusyRef.current = true; return; }
    if (!wasBusyRef.current) return;
    wasBusyRef.current = false;
    if (open && acceptsMessages && document.activeElement === document.body) {
      inputRef.current?.focus({ preventScroll: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy]);

  // Embed handshake: tell the loader on the client page that the chat
  // really loaded, so a blocked/slow iframe gets an honest fallback
  // instead of a blank panel. No data rides in the message; the
  // loader verifies source + origin before trusting it.
  useEffect(() => {
    if (!fill) return;
    try { window.parent.postMessage({ type: 'aw-widget-ready' }, '*'); } catch { /* loader fallback covers it */ }
  }, [fill]);

  // Embed iframe (fill): Escape must close even when focus is not
  // inside the chat box — offline, the input is disabled and there
  // is no focusable element in the frame, so the box-level handler
  // never fired and the loader's own Escape listener never sees
  // keys typed inside the iframe. Window-level, fill only.
  useEffect(() => {
    if (!fill) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeChat();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fill]);

  function closeChat() {
    if (fill) {
      // No in-chat close button in the iframe: ask the loader (which
      // owns the one Close control) to close the panel.
      try { window.parent.postMessage({ type: 'aw-widget-close' }, '*'); } catch { /* nothing else can close it */ }
      return;
    }
    setOpen(false);
  }

  /**
   * Show the typing bubble, then the reply, honouring the seller's wait
   * time: total delay from `startedAt` is waitMs, so time already spent
   * waiting for the brain is not waited twice.
   */
  function agentReply(base: ChatMessage[], text: string, startedAt = Date.now()): Promise<void> {
    if (!mountedRef.current) return Promise.resolve();
    setTyping(true);
    const delay = Math.max(0, waitMs - (Date.now() - startedAt));
    return new Promise<void>((resolve) => {
      const id = window.setTimeout(() => {
        timersRef.current.delete(id);
        if (mountedRef.current) {
          try {
            // Preview reset while this reply was in flight: the parent
            // transcript is back to empty/greeting-only, so appending
            // to the pre-reset base would resurrect the cleared chat.
            const resetUnderReply = livePreview
              && messagesRef.current.length <= 1
              && base.length > messagesRef.current.length;
            if (!resetUnderReply) {
              onMessages([...base, { role: 'agent', text, at: new Date().toISOString() }]);
            }
          } finally {
            // A throwing parent handler must not leave "Typing…" stuck.
            setTyping(false);
          }
        }
        resolve();
      }, delay);
      timersRef.current.set(id, resolve);
    });
  }

  // Sticky conversation language: short field answers ("Ali", a phone
  // number) detect as English, so per-message detection flipped a
  // Roman Urdu booking to English halfway through (gap-hunt 2026-12-22b).
  function chatLanguage(extraText?: string): LanguageStyle {
    const texts = messagesRef.current.filter((m) => m.role === 'user').map((m) => m.text);
    if (extraText) texts.push(extraText);
    return conversationLanguage(texts);
  }

  function leadSavedText(lang: LanguageStyle = chatLanguage()): string {
    // Sample/preview snapshot: nothing was saved anywhere, so never
    // claim the details were sent (gap-hunt 2026-12-22aj).
    if (demoMode || preview) {
      if (lang === 'roman-urdu') return 'Ho gaya! Ye sample demo hai, is liye details kahin save ya bheji nahi gayin — asal website par ye seedha business ko jayengi.';
      if (lang === 'urdu-script') return 'ہو گیا! یہ نمونہ ڈیمو ہے، اس لیے تفصیلات کہیں محفوظ یا بھیجی نہیں گئیں — اصل ویب سائٹ پر یہ براہ راست کاروبار کو جائیں گی۔';
      return 'All done! This is a sample demo, so your details were not saved or sent anywhere — on the real website they would go straight to the business.';
    }
    const demo = isRealMode ? '' : ' (Demo: the lead has been saved in the Leads list of the seller dashboard.)';
    if (lang === 'roman-urdu') return `Ho gaya! Aap ki details ${businessName} ko bhej di hain. Team jald call karke confirm karegi.${demo}`;
    if (lang === 'urdu-script') return `ہو گیا! آپ کی تفصیلات ${businessName} کو بھیج دی ہیں۔ ٹیم جلد کال کر کے تصدیق کرے گی۔${demo}`;
    return `All done! Your details have been sent to ${businessName}. The team will call you shortly to confirm.${demo}`;
  }

  function leadFailedText(lang: LanguageStyle = chatLanguage()): string {
    if (lang === 'roman-urdu') return `Maazrat — aap ki details abhi ${businessName} ko nahi bheji ja sakin, kuch save nahi hua. Neeche "Retry sending details" dabaa kar dobara koshish karein${agent.transferPhone ? `, ya ${businessName} se seedha ${agent.transferPhone} par rabta karein` : ''}.`;
    if (lang === 'urdu-script') return `معذرت — آپ کی تفصیلات ابھی ${businessName} کو نہیں بھیجی جا سکیں، کچھ محفوظ نہیں ہوا۔ نیچے "Retry sending details" دبا کر دوبارہ کوشش کریں${agent.transferPhone ? `، یا ${businessName} سے براہ راست ${agent.transferPhone} پر رابطہ کریں` : ''}۔`;
    return `Sorry — I could not send your details to ${businessName} just now, so nothing has been saved yet. Please tap "Retry sending details" below to try again${agent.transferPhone ? `, or contact ${businessName} directly on ${agent.transferPhone}` : ''}.`;
  }

  /** Returns true only when the lead really saved (or a legacy void callback ran). */
  async function saveLead(lead: PendingLead): Promise<boolean> {
    try {
      const result = await onLead(lead.name, lead.phone, lead.note, lead.data);
      return result !== false;
    } catch {
      return false;
    }
  }

  async function finishCollection(base: ChatMessage[], data: Record<string, string>, startedAt: number) {
    const name = data.name || 'Visitor';
    const phone = data.phone || '—';
    const summary = fields
      .filter((f) => data[f.key])
      .map((f) => `${f.label}: ${data[f.key]}`)
      .join(' · ');
    const lead: PendingLead = {
      name,
      phone,
      note: `${leadNote}${summary ? ` | ${summary}` : ''}`,
      data,
    };
    const saved = await saveLead(lead);
    if (!mountedRef.current) return;
    setLeadOnly(false);
    setCollecting(false);
    setFieldIdx(0);
    setCollected({});
    setLeadNote('');
    if (saved) {
      setPendingLead(null);
      if (data.name && data.phone) setSessionIdentity({ name: data.name, phone: data.phone });
      await agentReply(base, leadSavedText(), startedAt);
    } else {
      // Honest failure: do not claim the details were sent. Keep them for
      // a one-tap retry.
      setPendingLead(lead);
      await agentReply(base, leadFailedText(), startedAt);
    }
  }

  async function retryLead() {
    if (!pendingLead || busyRef.current || !acceptsMessages) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const saved = await saveLead(pendingLead);
      if (!mountedRef.current) return;
      if (saved) {
        if (pendingLead.data.name && pendingLead.data.phone) {
          setSessionIdentity({ name: pendingLead.data.name, phone: pendingLead.data.phone });
        }
        setPendingLead(null);
        await agentReply(messagesRef.current, leadSavedText());
      } else {
        await agentReply(messagesRef.current, leadFailedText());
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  async function send() {
    const text = draft.trim();
    if (!text || busyRef.current || !acceptsMessages) return;
    busyRef.current = true;
    setBusy(true);
    const startedAt = Date.now();
    stickToBottomRef.current = true;
    let sentBase: ChatMessage[] = messages;
    try {
      setDraft('');
      const withUser: ChatMessage[] = [...messages, { role: 'user', text, at: new Date().toISOString() }];
      sentBase = withUser;
      onMessages(withUser);
      const lang = chatLanguage(text);

      // Lead capture was switched off mid-collection (live preview): stop
      // collecting at once and answer normally instead.
      const collectingNow = collecting && leadCapture;
      if (collecting && !leadCapture) {
        setCollecting(false);
        setLeadOnly(false);
        setFieldIdx(0);
        setCollected({});
        setLeadNote('');
      }

      // Collection turn (shared logic with the test call): abandon
      // phrases exit politely with nothing saved, corrections and
      // multi-field answers merge and resume at the next missing
      // field, a real side question is answered first, a pause
      // stores nothing.
      if (collectingNow && currentField) {
        const turn = applyCollectionAnswer(fields, collected, fieldIdx, text, { timezone: agent.timezone, lang });
        if (turn.kind === 'abandon') {
          setCollecting(false);
          setLeadOnly(false);
          setFieldIdx(0);
          setCollected({});
          setLeadNote('');
          await agentReply(withUser, abandonReply(lang), startedAt);
          return;
        }
        if (turn.kind === 'question') {
          const history = withUser.slice(0, -1).slice(-6).map((m) => ({ role: m.role, text: m.text }));
          const result = await answerQuestionDetailed(text, buildKnowledge(agent, sources), businessName, {
            agent, history, channel: 'chat', leadCapture, forceAnon: demoMode,
            unsavedPreview: Boolean(livePreview),
          });
          if (!mountedRef.current) return;
          setAnswerSource(answerSourceLabel(result.source));
          setCollected(turn.data);
          if (turn.nextIndex === -1 && turn.applied.length) {
            await agentReply(withUser, result.text, startedAt);
            await finishCollection(
              [...withUser, { role: 'agent', text: result.text, at: new Date().toISOString() }],
              turn.data,
              startedAt,
            );
          } else {
            const resumeIdx = turn.nextIndex >= 0 ? turn.nextIndex : fieldIdx;
            setFieldIdx(resumeIdx);
            await agentReply(withUser, `${result.text} ${conversationalFieldPrompt(fields[resumeIdx], lang)}`, startedAt);
          }
          return;
        }
        if (turn.kind === 'invalid') {
          await agentReply(withUser, turn.error ?? 'Please enter it again.', startedAt);
          return;
        }
        if (turn.kind === 'pause') {
          const pauseText = lang === 'roman-urdu'
            ? 'Koi baat nahi, aaram se bata dein.'
            : lang === 'urdu-script'
              ? 'کوئی بات نہیں، آرام سے بتا دیں۔'
              : 'No problem, take your time.';
          await agentReply(withUser, `${pauseText} ${conversationalFieldPrompt(currentField, lang)}`, startedAt);
          return;
        }
        // merged / single: ask only the next field still missing.
        setCollected(turn.data);
        if (turn.nextIndex === -1) {
          await finishCollection(withUser, turn.data, startedAt);
        } else {
          setFieldIdx(turn.nextIndex);
          const heard = turn.applied.map((k) => turn.data[k]).filter(Boolean).join(', ');
          await agentReply(withUser, conversationalFieldPrompt(fields[turn.nextIndex], lang, ackFor(heard, lang)), startedAt);
        }
        return;
      }

      // Booking / order / contact intent starts collection ONLY when lead
      // capture is on. When it is off, the brain answers with facts and a
      // direct-contact route — no name/phone is asked for, no callback or
      // captured booking is promised. Whole-word matching, so "facebook"
      // and "border" never trigger this.
      // Cancel/change/escalation first: "cancel my booking" contains a
      // lead word but is NOT a new booking — it must reach the brain
      // (change reply + name/phone for the team), never start a fresh
      // booking collection that hijacks the request.
      const intentNow = classifyIntent(text);
      if (leadCapture && isLeadIntent(text) && intentNow !== 'change' && intentNow !== 'escalation') {
        const given = extractGivenDetails(text);
        // Second booking in this session: name/phone already captured
        // are reused, never re-asked; new booking fields (service,
        // time…) are still collected. Details in this message win.
        const reused = validPrefilled(allFields, sessionIdentity, { timezone: agent.timezone });
        const prefilled = { ...reused, ...validPrefilled(allFields, given, { timezone: agent.timezone }) };
        const firstMissing = allFields.findIndex((f) => !prefilled[f.key]);
        setLeadOnly(false);
        setLeadNote(`Lead from widget: "${text}"`);
        if (firstMissing === -1) {
          setCollected(prefilled);
          await finishCollection(withUser, prefilled, startedAt);
          return;
        }
        setCollecting(true);
        setFieldIdx(firstMissing);
        setCollected(prefilled);
        const heard = Object.values(validPrefilled(allFields, given, { timezone: agent.timezone })).filter(Boolean).join(', ');
        const already = reused.name && reused.phone
          ? (lang === 'roman-urdu' ? ' Aap ka naam aur number pehle se mere paas hai.'
            : lang === 'urdu-script' ? ' آپ کا نام اور نمبر پہلے سے میرے پاس ہے۔'
            : ' I already have your name and number.')
          : '';
        // Availability question (gap-hunt 2026-12-23u): collection
        // starts here, but the opening must not imply the asked
        // slot is free — honest availability wording first
        // (availabilityReply's first sentence, acknowledging the
        // requested time), then already/heard, team-confirm and
        // the field prompt. Normal booking opening unchanged;
        // lead capture OFF never reaches this branch.
        const availOpening = isAvailabilityQuestion(text)
          ? availabilityReply(businessName, { lang, leadCapture: true, requestedTime: given.appointment })
            .split(/ (?=Share your name|Apna naam|اپنا نام)/)[0]
          : null;
        const heardNote = heard
          ? (lang === 'roman-urdu' ? ` ${heard} note kar liya.`
            : lang === 'urdu-script' ? ` ${heard} نوٹ کر لیا۔`
            : ` I've noted ${heard}.`)
          : '';
        const teamConfirm = lang === 'roman-urdu' ? ' Team confirm karke bata degi.'
          : lang === 'urdu-script' ? ' ٹیم تصدیق کر کے بتائے گی۔'
          : ' The team will confirm it.';
        await agentReply(
          withUser,
          availOpening
            ? `${availOpening}${already}${heardNote}${teamConfirm} ${conversationalFieldPrompt(allFields[firstMissing], lang)}`
            : lang === 'roman-urdu'
              ? `Zaroor, booking kar deta hoon.${already}${heard ? ` ${heard} note kar liya.` : ''} ${conversationalFieldPrompt(allFields[firstMissing], lang)}`
              : lang === 'urdu-script'
                ? `ضرور، بکنگ کر دیتا ہوں۔${already}${heard ? ` ${heard} نوٹ کر لیا۔` : ''} ${conversationalFieldPrompt(allFields[firstMissing], lang)}`
                : `Of course, let's get you booked.${already}${heard ? ` I've noted ${heard}.` : ''} ${conversationalFieldPrompt(allFields[firstMissing], lang)}`,
          startedAt,
        );
        return;
      }

      // Batch 9: agent's own prompt + last turns go to Gemini with the
      // question; keyword matcher stays the fallback. The lead-capture
      // flag travels with the question so neither brain asks for a
      // name/phone when the seller turned capture off.
      const history = withUser.slice(0, -1).slice(-6).map((m) => ({ role: m.role, text: m.text }));
      const result = await answerQuestionDetailed(text, buildKnowledge(agent, sources), businessName, {
        agent,
        history,
        channel: 'chat',
        leadCapture,
        forceAnon: demoMode,
        unsavedPreview: Boolean(livePreview),
      });
      if (!mountedRef.current) return;
      setAnswerSource(answerSourceLabel(result.source));
      if (leadCapture && result.needsLead && sessionIdentity.name && sessionIdentity.phone) {
        // Name + phone already captured this session: answer honestly
        // without re-collecting or creating a duplicate lead.
        await agentReply(withUser, alreadyCapturedReply(result.text, lang), startedAt);
        return;
      }
      if (leadCapture && result.needsLead) {
        // Unknown or escalation: honest reply, then collect name + phone so
        // the business follows up instead of losing the visitor. Details
        // already in the message are prefilled, never re-asked.
        const leadFields = allFields.filter((f) => f.key === 'name' || f.key === 'phone');
        const givenLead = validPrefilled(leadFields, extractGivenDetails(text), { timezone: agent.timezone });
        setLeadNote(`Callback request from widget: "${text}"`);
        if (leadFields.every((f) => givenLead[f.key])) {
          setLeadOnly(true);
          setCollected(givenLead);
          await finishCollection(withUser, givenLead, startedAt);
          return;
        }
        const firstMissing = leadFields.findIndex((f) => !givenLead[f.key]);
        setLeadOnly(true);
        setCollecting(true);
        setFieldIdx(firstMissing);
        setCollected(givenLead);
        await agentReply(
          withUser,
          `${result.text} ${fieldPrompt(leadFields[firstMissing] ?? leadFields[0], lang)}`,
          startedAt,
        );
        return;
      }
      await agentReply(withUser, result.text, startedAt);
    } catch {
      // The brain/save path threw: the visitor's message is in the
      // transcript but no reply was coming and the rejection was
      // unhandled. Answer honestly instead of silent dead air.
      if (mountedRef.current) {
        setTyping(false);
        const lang = chatLanguage();
        const sorry = lang === 'roman-urdu'
          ? 'Maazrat, kuch masla ho gaya aur jawab nahi bhej saka. Barah-e-karam dobara koshish karein.'
          : lang === 'urdu-script'
            ? 'معذرت، کچھ مسئلہ ہو گیا اور جواب نہیں بھیج سکا۔ براہ کرم دوبارہ کوشش کریں۔'
            : 'Sorry, something went wrong and I could not reply. Please try again.';
        await agentReply(sentBase, sorry, startedAt).catch(() => undefined);
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        type="button"
        ref={fabRef}
        className={`widget-fab size-${w.size}${posClass}${preview ? ' widget-preview-mode' : ''}${fill ? ' widget-fill' : ''}`}
        style={fabStyle}
        onClick={() => setOpen(true)}
        aria-label={`Chat with us — ${businessName}`}
        aria-haspopup="dialog"
        aria-controls={boxId}
        aria-expanded={false}
      >
        {/* Avatar wins on the launcher, exactly like the client-site
            loader (public/widget.js) and the Bot Builder preview —
            the in-app launcher used to show the icon mark instead,
            so the preview diverged from the published widget
            (gap-hunt 2026-12-22as). */}
        {safeWidgetImageUrl(w.avatarUrl) ? (
          <img src={safeWidgetImageUrl(w.avatarUrl)} alt="" referrerPolicy="no-referrer" className="widget-fab-avatar" aria-hidden="true" />
        ) : (
          <WidgetIconMark icon={w.icon} iconUrl={w.iconUrl} />
        )} Chat with us
      </button>
    );
  }

  const displayName = String(agent.name ?? '').trim() || 'Your assistant';
  const initials = displayName.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();
  // Screen-reader announcements: replies and typing were visual-only.
  const lastAgentText = [...messages].reverse().find((m) => m.role === 'agent')?.text ?? '';
  const fieldInputProps: React.InputHTMLAttributes<HTMLInputElement> = currentField?.key === 'phone'
    ? { type: 'tel', autoComplete: 'tel', inputMode: 'tel' }
    : currentField?.key === 'email'
      ? { type: 'email', autoComplete: 'email', inputMode: 'email' }
      : currentField?.key === 'name'
        ? { type: 'text', autoComplete: 'name' }
        : currentField?.key === 'address'
          ? { type: 'text', autoComplete: 'street-address' }
          : { type: 'text' };

  return (
    <div
      id={boxId}
      className={`widget-box size-${w.size}${posClass}${preview ? ' widget-preview-mode' : ''}${fill ? ' widget-fill' : ''}`}
      style={fill ? undefined : boxStyle}
      role="dialog"
      aria-label={`${businessName} chat`}
      onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); closeChat(); } }}
    >
      <div className="widget-head" style={{ background: shade, color: shadeText }}>
        <div className="widget-head-main">
          {safeWidgetImageUrl(w.avatarUrl) ? (
            <img src={safeWidgetImageUrl(w.avatarUrl)} alt="" referrerPolicy="no-referrer" className="widget-avatar" />
          ) : (
            <span className="widget-avatar fallback" aria-hidden="true">{initials}</span>
          )}
          <div>
            <strong>{displayName}</strong>
            <div className="widget-sub">{headerSubline}</div>
          </div>
        </div>
        {!fill && <button type="button" className="widget-close" onClick={closeChat} aria-label="Close chat" aria-expanded={true}>✕</button>}
      </div>
      <div
        className="widget-body"
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80;
        }}
      >
        {preview && answerSource && <p className="muted small" style={{ padding: '4px 12px 0' }}>Preview only — last answer: {answerSource}</p>}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.text}</div>
        ))}
        {typing && <div className="bubble agent typing" aria-hidden="true">Typing…</div>}
        {pendingLead && acceptsMessages && !typing && (
          <button
            type="button"
            className="btn small"
            style={{ margin: '4px 12px 8px' }}
            onClick={retryLead}
            disabled={busy}
          >
            Retry sending details
          </button>
        )}
      </div>
      <div className="widget-sr-only" aria-live="polite" aria-atomic="true">
        {typing ? `${displayName} is typing…` : lastAgentText}
      </div>
      <div className="widget-input">
        <input
          ref={inputRef}
          {...fieldInputProps}
          value={draft}
          maxLength={2000}
          enterKeyHint="send"
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(); }}
          placeholder={!acceptsMessages ? 'Away — chat is unavailable right now' : currentField ? fieldPlaceholder(currentField, chatLanguage()) : 'Type your question…'}
          aria-label={!acceptsMessages ? 'Chat unavailable — away' : currentField ? currentField.label : 'Type your question'}
          // Not disabled while a reply is pending: disabling the focused
          // input dropped focus to <body> after every message, and the
          // visitor could not type the next one. send() is already
          // serialised by busyRef; Enter during a reply keeps the draft.
          disabled={!acceptsMessages}
        />
        <button type="button" onClick={send} style={{ background: shade, color: shadeText }} disabled={busy || !acceptsMessages}>Send</button>
      </div>
    </div>
  );
}
