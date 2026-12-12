import { useEffect, useRef, useState } from 'react';
import { answerQuestionDetailed, answerSourceLabel, buildKnowledge, enabledFields, fieldPlaceholder, fieldPrompt, validateField } from '../lib/chatbot';
import { isRealMode } from '../lib/supabase';
import { widgetThemeColor, type Agent, type ChatMessage, type KnowledgeSource, type WidgetIcon } from '../lib/types';

interface Props {
  agent: Agent;
  businessName: string;
  messages: ChatMessage[];
  sources: KnowledgeSource[];
  onMessages: (msgs: ChatMessage[]) => void;
  onLead: (name: string, phone: string, note: string, collectedData: Record<string, string>) => void;
  accent: string;
  // Live-preview mode (Chatbot Builder): the widget is positioned inside
  // the preview frame instead of fixed to the browser corner.
  preview?: boolean;
}

const LEAD_INTENT = [
  'book', 'booking', 'appointment', 'reserve', 'reservation', 'order',
  'contact', 'rabta', 'call karein', 'call karen', 'number dein',
  'book karna', 'appointment chahiye',
];

export function WidgetIconMark({ icon, size = 18, iconUrl }: { icon: WidgetIcon; size?: number; iconUrl?: string }) {
  const s = { width: size, height: size, display: 'inline-block', verticalAlign: 'middle' } as const;
  if (icon === 'upload' && iconUrl) {
    return <img src={iconUrl} alt="" style={{ ...s, objectFit: 'cover', borderRadius: 4 }} aria-hidden="true" />;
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

export default function ChatWidget({ agent, businessName, messages, sources, onMessages, onLead, accent, preview }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [fieldIdx, setFieldIdx] = useState(0);
  const [collected, setCollected] = useState<Record<string, string>>({});
  // Batch 9: which brain answered last — shown ONLY in Builder preview,
  // never to the website visitor.
  const [answerSource, setAnswerSource] = useState<string | null>(null);
  const [leadNote, setLeadNote] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  const [leadOnly, setLeadOnly] = useState(false);
  const allFields = enabledFields(agent);
  const fields = leadOnly ? allFields.filter((f) => f.key === 'name' || f.key === 'phone') : allFields;
  const currentField = collecting ? fields[fieldIdx] : undefined;
  const w = agent.widget;
  // The client-facing widget uses the widget colour theme chosen in Bot
  // Builder → Appearance (Classic is black, matching the dashboard).
  const shade = widgetThemeColor(w);
  const boxWidth = w.size === 'custom' ? Math.min(480, Math.max(280, w.customWidth ?? 360)) : undefined;
  const boxStyle: React.CSSProperties =
    w.size === 'custom'
      ? { width: boxWidth, maxWidth: 'calc(100vw - 32px)' }
      : {};
  const fabStyle: React.CSSProperties =
    w.size === 'custom'
      ? { background: shade, width: boxWidth, maxWidth: 'calc(100vw - 32px)', justifyContent: 'center' }
      : { background: shade };
  const posClass = w.position === 'left' ? ' pos-left' : '';

  useEffect(() => {
    if (open && messages.length === 0) {
      onMessages([{ role: 'agent', text: agent.firstMessage || agent.greeting, at: new Date().toISOString() }]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, typing, open]);

  function agentReply(base: ChatMessage[], text: string) {
    setTyping(true);
    window.setTimeout(() => {
      onMessages([...base, { role: 'agent', text, at: new Date().toISOString() }]);
      setTyping(false);
    }, 650);
  }

  function finishCollection(base: ChatMessage[], data: Record<string, string>) {
    const name = data.name || 'Visitor';
    const phone = data.phone || '—';
    const summary = fields
      .filter((f) => data[f.key])
      .map((f) => `${f.label}: ${data[f.key]}`)
      .join(' · ');
    onLead(name, phone, `${leadNote}${summary ? ` | ${summary}` : ''}`, data);
    setLeadOnly(false);
    setCollecting(false);
    setFieldIdx(0);
    setCollected({});
    setLeadNote('');
    agentReply(
      base,
      isRealMode
        ? `All done! Your details have been sent to ${businessName}. The team will call you shortly to confirm.`
        : `All done! Your details have been sent to ${businessName}. The team will call you shortly to confirm. (Demo: the lead has been saved in the Leads list of the seller dashboard.)`,
    );
  }

  async function send() {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    const withUser: ChatMessage[] = [...messages, { role: 'user', text, at: new Date().toISOString() }];
    onMessages(withUser);

    // Data-collection flow: ask each enabled field in turn.
    if (collecting && currentField) {
      const err = validateField(currentField, text);
      if (err) {
        agentReply(withUser, err);
        return;
      }
      const data = { ...collected, [currentField.key]: text };
      setCollected(data);
      const next = fieldIdx + 1;
      if (next >= fields.length) {
        finishCollection(withUser, data);
      } else {
        setFieldIdx(next);
        agentReply(withUser, fieldPrompt(fields[next]));
      }
      return;
    }

    const lower = text.toLowerCase();
    if (LEAD_INTENT.some((w2) => lower.includes(w2))) {
      setLeadOnly(false);
      setCollecting(true);
      setFieldIdx(0);
      setCollected({});
      setLeadNote(`Lead from widget: "${text}"`);
      agentReply(withUser, `Certainly! I just need a few details to complete your booking. ${fieldPrompt(fields[0])}`);
      return;
    }

    // Batch 9: agent's own prompt + last turns go to Gemini with the
    // question; keyword matcher stays the fallback.
    const history = withUser.slice(-6).map((m) => ({ role: m.role, text: m.text }));
    const result = await answerQuestionDetailed(text, buildKnowledge(agent, sources), businessName, { agent, history, channel: 'chat' });
    setAnswerSource(answerSourceLabel(result.source));
    if (result.needsLead) {
      // Unknown or escalation: honest reply, then collect name + phone so
      // the business follows up instead of losing the visitor.
      setLeadOnly(true);
      setCollecting(true);
      setFieldIdx(0);
      setCollected({});
      setLeadNote(`Callback request from widget: "${text}"`);
      agentReply(withUser, `${result.text} ${fieldPrompt(allFields.find((f) => f.key === 'name') ?? allFields[0])}`);
      return;
    }
    agentReply(withUser, result.text);
  }

  if (!open) {
    return (
      <button
        className={`widget-fab size-${w.size}${posClass}${preview ? ' widget-preview-mode' : ''}`}
        style={fabStyle}
        onClick={() => setOpen(true)}
        aria-label="Open chat"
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
          {w.avatarUrl ? (
            <img src={w.avatarUrl} alt="" className="widget-avatar" />
          ) : (
            <span className="widget-avatar fallback" aria-hidden="true">{initials}</span>
          )}
          <div>
            <strong>{agent.name}</strong>
            <div className="widget-sub">{businessName} · Online - Replies instantly</div>
          </div>
        </div>
        <button className="widget-close" onClick={() => setOpen(false)} aria-label="Close chat">✕</button>
      </div>
      <div className="widget-body" ref={scrollRef}>
        {preview && answerSource && <p className="muted small" style={{ padding: '4px 12px 0' }}>Preview only — last answer: {answerSource}</p>}
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.text}</div>
        ))}
        {typing && <div className="bubble agent typing">Typing…</div>}
      </div>
      <div className="widget-input">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          placeholder={currentField ? fieldPlaceholder(currentField) : 'Type your question… e.g. haircut price?'}
          aria-label="Type your question"
        />
        <button onClick={send} style={{ background: shade }}>Send</button>
      </div>
    </div>
  );
}
