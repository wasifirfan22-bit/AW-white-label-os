import { useEffect, useRef, useState } from 'react';
import { answerQuestion } from '../lib/chatbot';
import type { Agent, ChatMessage } from '../lib/types';

interface Props {
  agent: Agent;
  businessName: string;
  messages: ChatMessage[];
  onMessages: (msgs: ChatMessage[]) => void;
  onLead: (name: string, phone: string, note: string) => void;
  accent: string;
}

type LeadStage = 'idle' | 'askName' | 'askPhone';

const LEAD_INTENT = [
  'book', 'booking', 'appointment', 'reserve', 'reservation', 'order',
  'contact', 'rabta', 'call karein', 'call karen', 'number dein',
  'book karna', 'appointment chahiye',
];

export default function ChatWidget({ agent, businessName, messages, onMessages, onLead, accent }: Props) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const [leadStage, setLeadStage] = useState<LeadStage>('idle');
  const [leadName, setLeadName] = useState('');
  const [leadNote, setLeadNote] = useState('');
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open && messages.length === 0) {
      onMessages([{ role: 'agent', text: agent.greeting, at: new Date().toISOString() }]);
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

  function send() {
    const text = draft.trim();
    if (!text) return;
    setDraft('');
    const withUser: ChatMessage[] = [...messages, { role: 'user', text, at: new Date().toISOString() }];
    onMessages(withUser);

    // Lead capture flow: naam -> phone -> lead save.
    if (leadStage === 'askName') {
      setLeadName(text);
      setLeadStage('askPhone');
      agentReply(withUser, `Shukriya ${text}! Ab apna phone number bata dein taake ${businessName} ki team aapko confirm kar sake.`);
      return;
    }
    if (leadStage === 'askPhone') {
      const digits = text.replace(/\D/g, '');
      if (digits.length < 7) {
        agentReply(withUser, 'Ye number theek nahi lag raha. Apna mobile number dobara likhein, masalan 0300-1234567.');
        return;
      }
      onLead(leadName, text, leadNote);
      setLeadStage('idle');
      setLeadName('');
      setLeadNote('');
      agentReply(withUser, `Ho gaya! Aapki maloomat ${businessName} ko bhej di gayi hain. Team jald aapko call karke confirm karegi. (Demo: lead seller dashboard ki Leads list mein save ho gayi hai.)`);
      return;
    }

    const lower = text.toLowerCase();
    if (LEAD_INTENT.some((w) => lower.includes(w))) {
      setLeadStage('askName');
      setLeadNote(`Widget se lead: "${text}"`);
      agentReply(withUser, `Zaroor! Booking ke liye pehle apna naam bata dein.`);
      return;
    }

    agentReply(withUser, answerQuestion(text, agent.knowledge, businessName));
  }

  if (!open) {
    return (
      <button
        className="widget-fab"
       
        onClick={() => setOpen(true)}
        aria-label="Chat kholein"
      >
        Chat karein
      </button>
    );
  }

  return (
    <div className="widget-box" role="dialog" aria-label={`${businessName} chat`}>
      <div className="widget-head">
        <div>
          <strong>{agent.name}</strong>
          <div className="widget-sub">{businessName} · Demo widget</div>
        </div>
        <button className="widget-close" onClick={() => setOpen(false)} aria-label="Chat band karein">✕</button>
      </div>
      <div className="widget-body" ref={scrollRef}>
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.text}</div>
        ))}
        {typing && <div className="bubble agent typing">likh raha hai…</div>}
      </div>
      <div className="widget-input">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          placeholder={leadStage === 'askName' ? 'Apna naam likhein…' : leadStage === 'askPhone' ? 'Apna phone number likhein…' : 'Sawal likhein… masalan: haircut price?'}
          aria-label="Apna sawal likhein"
        />
        <button onClick={send}>Bhejein</button>
      </div>
    </div>
  );
}
