import { useEffect, useRef, useState } from 'react';
import {
  answerQuestionDetailed, answerSourceLabel, buildKnowledge, enabledFields,
  clampCustomWidth, fieldPlaceholder, fieldPrompt, isLeadIntent, leadCaptureEnabled,
  offlineState, validateField, validPrefilled, waitTimeMs,
} from '../lib/chatbot';
import { isRealMode } from '../lib/supabase';
import { ackFor, classifyIntent, conversationalFieldPrompt, detectLanguageStyle, extractGivenDetails, isInterruption } from '../lib/brain';
import { widgetThemeColor, type Agent, type ChatMessage, type KnowledgeSource, type WidgetIcon } from '../lib/types';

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

export default function ChatWidget({ agent, businessName, messages, sources, onMessages, onLead, accent, preview, demoMode }: Props) {
  const [open, setOpen] = useState(false);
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const busyRef = useRef(false);
  const mountedRef = useRef(true);
  const timersRef = useRef<Map<number, () => void>>(new Map());
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  const [leadOnly, setLeadOnly] = useState(false);
  const allFields = enabledFields(agent);
  const fields = leadOnly ? allFields.filter((f) => f.key === 'name' || f.key === 'phone') : allFields;
  const currentField = collecting ? fields[fieldIdx] : undefined;
  const w = agent.widget;
  // The client-facing widget uses the widget colour theme chosen in Bot
  // Builder → Appearance (Classic is black, matching the dashboard).
  const shade = widgetThemeColor(w);
  // Custom width 0 / blank / junk falls back to the 360px default.
  const boxWidth = w.size === 'custom' ? clampCustomWidth(w.customWidth) : undefined;
  const boxStyle: React.CSSProperties =
    w.size === 'custom'
      ? { width: boxWidth, maxWidth: 'calc(100vw - 32px)' }
      : {};
  const fabStyle: React.CSSProperties =
    w.size === 'custom'
      ? { background: shade, width: boxWidth, maxWidth: 'calc(100vw - 32px)', justifyContent: 'center' }
      : { background: shade };
  const posClass = w.position === 'left' ? ' pos-left' : '';

  // Honest bot state from the seller's own Bot Builder settings.
  const waitMs = waitTimeMs(agent);
  const leadCapture = leadCaptureEnabled(agent);
  const offline = offlineState(agent);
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

  useEffect(() => {
    if (open && messages.length === 0) {
      const first = offline.offline
        ? offline.message + (leadCapture
          ? ''
          : ` Please contact ${businessName} directly${agent.transferPhone ? ` on ${agent.transferPhone}` : ''}.`)
        : agent.firstMessage || agent.greeting;
      onMessages([{ role: 'agent', text: first, at: new Date().toISOString() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, typing, open, pendingLead]);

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
          onMessages([...base, { role: 'agent', text, at: new Date().toISOString() }]);
          setTyping(false);
        }
        resolve();
      }, delay);
      timersRef.current.set(id, resolve);
    });
  }

  function leadSavedText(): string {
    return isRealMode
      ? `All done! Your details have been sent to ${businessName}. The team will call you shortly to confirm.`
      : `All done! Your details have been sent to ${businessName}. The team will call you shortly to confirm. (Demo: the lead has been saved in the Leads list of the seller dashboard.)`;
  }

  function leadFailedText(): string {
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
      await agentReply(base, leadSavedText(), startedAt);
    } else {
      // Honest failure: do not claim the details were sent. Keep them for
      // a one-tap retry.
      setPendingLead(lead);
      await agentReply(base, leadFailedText(), startedAt);
    }
  }

  async function retryLead() {
    if (!pendingLead || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const saved = await saveLead(pendingLead);
      if (!mountedRef.current) return;
      if (saved) {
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
    if (!text || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    const startedAt = Date.now();
    try {
      setDraft('');
      const withUser: ChatMessage[] = [...messages, { role: 'user', text, at: new Date().toISOString() }];
      onMessages(withUser);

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

      // Side question mid-booking: answer it, then resume collection.
      if (collectingNow && currentField && isInterruption(text)) {
        const history = withUser.slice(0, -1).slice(-6).map((m) => ({ role: m.role, text: m.text }));
        const result = await answerQuestionDetailed(text, buildKnowledge(agent, sources), businessName, {
          agent, history, channel: 'chat', leadCapture, forceAnon: demoMode,
        });
        if (!mountedRef.current) return;
        setAnswerSource(answerSourceLabel(result.source));
        await agentReply(withUser, `${result.text} ${conversationalFieldPrompt(currentField, detectLanguageStyle(text))}`, startedAt);
        return;
      }

      // Data-collection flow: ask each enabled field in turn.
      if (collectingNow && currentField) {
        const err = validateField(currentField, text, { timezone: agent.timezone });
        if (err) {
          await agentReply(withUser, err, startedAt);
          return;
        }
        const data = { ...collected, [currentField.key]: text };
        setCollected(data);
        const next = fieldIdx + 1;
        if (next >= fields.length) {
          await finishCollection(withUser, data, startedAt);
        } else {
          setFieldIdx(next);
          await agentReply(withUser, conversationalFieldPrompt(fields[next], detectLanguageStyle(text), ackFor(text.trim(), detectLanguageStyle(text))), startedAt);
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
        const lang = detectLanguageStyle(text);
        const prefilled = validPrefilled(fields, given, { timezone: agent.timezone });
        const firstMissing = fields.findIndex((f) => !prefilled[f.key]);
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
        const heard = Object.values(prefilled).filter(Boolean).join(', ');
        await agentReply(
          withUser,
          lang === 'roman-urdu'
            ? `Zaroor, booking kar deta hoon.${heard ? ` ${heard} note kar liya.` : ''} ${conversationalFieldPrompt(fields[firstMissing], lang)}`
            : `Of course, let's get you booked.${heard ? ` I've noted ${heard}.` : ''} ${conversationalFieldPrompt(fields[firstMissing], lang)}`,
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
      });
      if (!mountedRef.current) return;
      setAnswerSource(answerSourceLabel(result.source));
      if (leadCapture && result.needsLead) {
        // Unknown or escalation: honest reply, then collect name + phone so
        // the business follows up instead of losing the visitor.
        setLeadOnly(true);
        setCollecting(true);
        setFieldIdx(0);
        setCollected({});
        setLeadNote(`Callback request from widget: "${text}"`);
        await agentReply(
          withUser,
          `${result.text} ${fieldPrompt(allFields.find((f) => f.key === 'name') ?? allFields[0])}`,
          startedAt,
        );
        return;
      }
      await agentReply(withUser, result.text, startedAt);
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setBusy(false);
    }
  }

  if (!open) {
    return (
      <button
        className={`widget-fab size-${w.size}${posClass}${preview ? ' widget-preview-mode' : ''}`}
        style={fabStyle}
        onClick={() => setOpen(true)}
        aria-label="Open chat"
        aria-expanded={false}
      >
        <WidgetIconMark icon={w.icon} iconUrl={w.iconUrl} /> Chat with us
      </button>
    );
  }

  const initials = agent.name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className={`widget-box size-${w.size}${posClass}${preview ? ' widget-preview-mode' : ''}`} style={boxStyle} role="dialog" aria-label={`${businessName} chat`}>
      <div className="widget-head" style={{ background: shade }}>
        <div className="widget-head-main">
          {safeWidgetImageUrl(w.avatarUrl) ? (
            <img src={safeWidgetImageUrl(w.avatarUrl)} alt="" referrerPolicy="no-referrer" className="widget-avatar" />
          ) : (
            <span className="widget-avatar fallback" aria-hidden="true">{initials}</span>
          )}
          <div>
            <strong>{agent.name}</strong>
            <div className="widget-sub">{headerSubline}</div>
          </div>
        </div>
        <button className="widget-close" onClick={() => setOpen(false)} aria-label="Close chat" aria-expanded={true}>✕</button>
      </div>
      <div className="widget-body" ref={scrollRef}>
        {preview && answerSource && <p className="muted small" style={{ padding: '4px 12px 0' }}>Preview only — last answer: {answerSource}</p>}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.text}</div>
        ))}
        {typing && <div className="bubble agent typing">Typing…</div>}
        {pendingLead && !typing && (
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
      <div className="widget-input">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          placeholder={currentField ? fieldPlaceholder(currentField) : 'Type your question…'}
          aria-label="Type your question"
          disabled={busy}
        />
        <button onClick={send} style={{ background: shade }} disabled={busy}>Send</button>
      </div>
    </div>
  );
}
