import { useEffect, useRef, useState } from 'react';
import { answerQuestion, buildKnowledge, enabledFields, fieldPlaceholder, fieldPrompt, validateField } from '../lib/chatbot';
import { isRealMode } from '../lib/supabase';
import type { Agent, ChatMessage, KnowledgeSource, WidgetIcon } from '../lib/types';

interface Props {
  agent: Agent;
  businessName: string;
  messages: ChatMessage[];
  sources: KnowledgeSource[];
  onMessages: (msgs: ChatMessage[]) => void;
  onLead: (name: string, phone: string, note: string, collectedData: Record<string, string>) => void;
  accent: string;
}

const LEAD_INTENT = [
  'book', 'booking', 'appointment', 'reserve', 'reservation', 'order',
  'contact', 'rabta', 'call karein', 'call karen', 'number dein',
  'book karna', 'appointment chahiye',
];

export function WidgetIconMark({ icon, size = 18 }: { icon: WidgetIcon; size?: number }) {
  const s = { width: size, height: size, display: 'inline-block', verticalAlign: 'middle' } as const;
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

export default function ChatWidget({ agent, businessName, messages, sources, onMessages, onLead, accent }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const [collecting, setCollecting] = useState(false);
  const [fieldIdx, setFieldIdx] = useState(0);
  const [collected, setCollected] = useState<Record<string, string>>({});
  const [leadNote, setLeadNote] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  const fields = enabledFields(agent);
  const currentField = collecting ? fields[fieldIdx] : undefined;
  const w = agent.widget;
  const shade = w.shade || accent;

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

  function send() {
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
      setCollecting(true);
      setFieldIdx(0);
      setCollected({});
      setLeadNote(`Lead from widget: "${text}"`);
      agentReply(withUser, `Certainly! I just need a few details to complete your booking. ${fieldPrompt(fields[0])}`);
      return;
    }

    agentReply(withUser, answerQuestion(text, buildKnowledge(agent, sources), businessName));
  }

  if (!open) {
    return (
      <button
        className={`widget-fab size-${w.size}`}
        style={{ background: shade }}
        onClick={() => setOpen(true)}
        aria-label="Open chat"
      >
        <WidgetIconMark icon={w.icon} /> Chat with us
      </button>
    );
  }

  const initials = agent.name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase();

  return (
    <div className={`widget-box size-${w.size}`} role="dialog" aria-label={`${businessName} chat`}>
      <div className="widget-head" style={{ background: shade }}>
        <div className="widget-head-main">
          {w.avatarUrl ? (
            <img src={w.avatarUrl} alt="" className="widget-avatar" />
          ) : (
            <span className="widget-avatar fallback" aria-hidden="true">{initials}</span>
          )}
          <div>
            <strong>{agent.name}</strong>
            <div className="widget-sub">{businessName} · Demo widget</div>
          </div>
        </div>
        <button className="widget-close" onClick={() => setOpen(false)} aria-label="Close chat">✕</button>
      </div>
      <div className="widget-body" ref={scrollRef}>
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
