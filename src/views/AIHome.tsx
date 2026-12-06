import { useState } from 'react';
import type { AgentType } from '../lib/types';
import { INDUSTRIES, industryTemplate, suggestGoal } from '../lib/industries';

export interface GuidedAgentInput {
  businessName: string;
  industry: string;
  agentType: AgentType;
  voiceGoal: string;
  chatbotGoal: string;
  services: string;
  hours: string;
  firstMessage: string;
}

export function typeLabel(t: AgentType): string {
  return t === 'both' ? 'Voice + Chatbot' : t === 'voice' ? 'Voice Only' : 'Chatbot Only';
}

const GUIDED_QUESTIONS = [
  'Which industry is the business in? Choose one — the goals and knowledge will be prepared for it.',
  'What is the business name?',
  'What type of agent would you like to build?',
  'Set the agent goal. You can edit it, or use Let AI Suggest.',
  'Add the services and prices — one per line. For example: Haircut — Rs. 800',
  'What are the business hours? For example: Open daily from 11 AM to 9 PM.',
  'Set the first message your agent will use to greet customers.',
];

interface GuidedProps {
  onCreate: (input: GuidedAgentInput) => string;
  onCreated: (agentId: string) => void;
  initialAgentType?: AgentType;
}

export function GuidedBuilder(p: GuidedProps) {
  const [step, setStep] = useState(0);
  const [industry, setIndustry] = useState('');
  const [businessName, setBusinessName] = useState('');
  const [agentType, setAgentType] = useState<AgentType>(p.initialAgentType ?? 'both');
  const [voiceGoal, setVoiceGoal] = useState('');
  const [chatbotGoal, setChatbotGoal] = useState('');
  const [services, setServices] = useState('');
  const [hours, setHours] = useState('');
  const [firstMessage, setFirstMessage] = useState('');
  const [done, setDone] = useState(false);
  const [err, setErr] = useState('');

  function pickIndustry(v: string) {
    setIndustry(v);
    const t = industryTemplate(v);
    setVoiceGoal(t.voiceGoal);
    setChatbotGoal(t.chatbotGoal);
  }

  function next() {
    setErr('');
    if (step === 0 && !industry) { setErr('Please choose an industry.'); return; }
    if (step === 1 && !businessName.trim()) { setErr('Business name is required.'); return; }
    if (step === 3) {
      if ((agentType === 'voice' || agentType === 'both') && !voiceGoal.trim()) { setErr('Please add a voice goal, or use Let AI Suggest.'); return; }
      if ((agentType === 'chat' || agentType === 'both') && !chatbotGoal.trim()) { setErr('Please add a chatbot goal, or use Let AI Suggest.'); return; }
    }
    if (step === 4 && !services.trim()) { setErr('Please enter at least one service.'); return; }
    if (step === 5 && !hours.trim()) { setErr('Business hours are required.'); return; }
    if (step === 5) {
      setFirstMessage(`Hello! Welcome to ${businessName.trim()}. I can help you with bookings and questions.`);
    }
    setStep((s) => s + 1);
  }

  function finish() {
    const id = p.onCreate({
      businessName: businessName.trim(),
      industry,
      agentType,
      voiceGoal: voiceGoal.trim(),
      chatbotGoal: chatbotGoal.trim(),
      services,
      hours: hours.trim(),
      firstMessage: firstMessage.trim(),
    });
    setDone(true);
    p.onCreated(id);
  }

  if (done) {
    return (
      <div className="card wide guided">
        <div className="bubble agent">Done! The draft agent for <strong>{businessName}</strong> has been created. Studio is opening — publish it and get the test link from there.</div>
        <button className="btn" onClick={() => { setStep(0); setDone(false); setIndustry(''); setBusinessName(''); setVoiceGoal(''); setChatbotGoal(''); setServices(''); setHours(''); setFirstMessage(''); }}>Create Another Agent</button>
      </div>
    );
  }

  const answers: string[] = [
    industry,
    businessName,
    typeLabel(agentType),
    agentType === 'chat' ? chatbotGoal : voiceGoal,
    services,
    hours,
    firstMessage,
  ];

  return (
    <div className="card wide guided">
      <h2>Guided Builder — Create an Agent via Chat</h2>
      <div className="transcript">
        {GUIDED_QUESTIONS.slice(0, step + 1).map((q, i) => (
          <div key={i}>
            <div className="bubble agent">{q}</div>
            {i < step && <div className="bubble user">{answers[i]}</div>}
          </div>
        ))}
        {step === 7 && (
          <div className="bubble agent">
            Everything is ready! An agent will be created for <strong>{businessName}</strong> ({industry}, {typeLabel(agentType)}).
            Click "Create Agent" below.
          </div>
        )}
      </div>

      {step === 0 && (
        <>
          <div className="cta-row" role="group" aria-label="Industry">
            {INDUSTRIES.map((i) => (
              <button key={i.name} type="button" className={`btn small ${industry === i.name ? 'primary' : ''}`} onClick={() => pickIndustry(i.name)}>
                {i.name}
              </button>
            ))}
          </div>
          {industry && <p className="muted small">Voice Goal for this industry: {industryTemplate(industry).voiceGoal}</p>}
          <button className="btn primary" onClick={next} disabled={!industry}>Next</button>
        </>
      )}
      {step === 1 && (
        <div className="widget-input inline">
          <input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. Rose Salon" aria-label="Business name" />
          <button onClick={next}>Next</button>
        </div>
      )}
      {step === 2 && (
        <div className="cta-row">
          {([['voice', 'Call Agent'], ['chat', 'Chatbot'], ['both', 'Both']] as [AgentType, string][]).map(([v, label]) => (
            <button key={v} className={`btn small ${agentType === v ? 'primary' : ''}`} onClick={() => setAgentType(v)}>{label}</button>
          ))}
          <button className="btn small" onClick={next}>Next</button>
        </div>
      )}
      {step === 3 && (
        <>
          {(agentType === 'voice' || agentType === 'both') && (
            <label className="block">Voice Goal
              <textarea rows={3} value={voiceGoal} onChange={(e) => setVoiceGoal(e.target.value)} aria-label="Voice Goal" />
            </label>
          )}
          {(agentType === 'chat' || agentType === 'both') && (
            <label className="block">Chatbot Goal
              <textarea rows={3} value={chatbotGoal} onChange={(e) => setChatbotGoal(e.target.value)} aria-label="Chatbot Goal" />
            </label>
          )}
          <div className="cta-row">
            <button
              className="btn small"
              onClick={() => {
                setVoiceGoal(suggestGoal(industry, businessName.trim(), 'voice'));
                setChatbotGoal(suggestGoal(industry, businessName.trim(), 'chat'));
              }}
            >
              Let AI Suggest
            </button>
            <button className="btn primary" onClick={next}>Next</button>
          </div>
          <p className="muted small">Suggestions are generated from the industry and business name, and can be edited.</p>
        </>
      )}
      {step === 4 && (
        <>
          <textarea rows={4} value={services} onChange={(e) => setServices(e.target.value)} placeholder={'Haircut — Rs. 800\nFacial — Rs. 2,500'} aria-label="Services and prices" />
          <button className="btn primary" onClick={next}>Next</button>
        </>
      )}
      {step === 5 && (
        <div className="widget-input inline">
          <input value={hours} onChange={(e) => setHours(e.target.value)} placeholder="Open daily from 11 AM to 9 PM" aria-label="Business hours" />
          <button onClick={next}>Next</button>
        </div>
      )}
      {step === 6 && (
        <>
          <textarea rows={2} value={firstMessage} onChange={(e) => setFirstMessage(e.target.value)} aria-label="First message" />
          <button className="btn primary" onClick={next}>Next</button>
        </>
      )}
      {step === 7 && (
        <button className="btn primary big" onClick={finish}>Create Agent</button>
      )}
      {err && <p className="err">{err}</p>}
      <p className="muted small">Goals are filled in from the template — you can edit them in Studio.</p>
    </div>
  );
}

interface AIHomeProps {
  agentCount: number;
  leadCount: number;
  clientCount: number;
  onCreate: (input: GuidedAgentInput) => string;
  onCreated: (agentId: string) => void;
  onOpenAdvanced: () => void;
}

function detectType(text: string): AgentType {
  const t = text.toLowerCase();
  const wantsCall = /\b(call|calls|phone|voice|calling)\b/.test(t);
  const wantsChat = /\b(chat|chatbot|website|whatsapp|message|messages)\b/.test(t);
  if (/\bboth\b/.test(t) || (wantsCall && wantsChat)) return 'both';
  if (wantsCall) return 'voice';
  if (wantsChat) return 'chat';
  return 'both';
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export default function AIHome(p: AIHomeProps) {
  const [started, setStarted] = useState(false);
  const [prompt, setPrompt] = useState('');
  const [seedPrompt, setSeedPrompt] = useState('');
  const [initialType, setInitialType] = useState<AgentType>('both');
  const [chatKey, setChatKey] = useState(0);

  function start(type: AgentType, text: string) {
    setInitialType(type);
    setSeedPrompt(text);
    setStarted(true);
  }

  function submitPrompt(e: React.FormEvent) {
    e.preventDefault();
    const text = prompt.trim();
    start(detectType(text), text);
  }

  function newChat() {
    setStarted(false);
    setPrompt('');
    setSeedPrompt('');
    setInitialType('both');
    setChatKey((k) => k + 1);
  }

  return (
    <div style={{ maxWidth: 760, margin: '0 auto', paddingTop: 24 }}>
      <div className="client-row">
        <span className="eyebrow">AI Home</span>
        <button className="btn small ghost" onClick={newChat}>New Chat</button>
      </div>

      {!started ? (
        <>
          <h1 style={{ fontSize: 34, letterSpacing: '-0.02em', margin: '18px 0 8px' }}>What do you want to build today?</h1>
          <p className="muted" style={{ fontSize: 16, maxWidth: 560 }}>
            Describe the agent you need, or start with an option below. A short guided chat will set it up for you.
          </p>
          <form className="widget-input inline" onSubmit={submitPrompt} style={{ marginTop: 18 }}>
            <input
              value={prompt}
              onChange={(e) => setPrompt(e.target.value)}
              placeholder="e.g. A booking agent for my salon…"
              aria-label="Describe the agent you want to build"
            />
            <button type="submit">Start</button>
          </form>
          <div className="cta-row" role="group" aria-label="Build options">
            <button className="btn" onClick={() => start('voice', '')}>Call Agent</button>
            <button className="btn" onClick={() => start('chat', '')}>Chatbot</button>
            <button className="btn" onClick={() => start('both', '')}>Both</button>
          </div>
          <p className="muted small" style={{ marginTop: 22 }}>
            {plural(p.agentCount, 'agent')} · {plural(p.leadCount, 'lead')} · {plural(p.clientCount, 'client')}
          </p>
          <p style={{ marginTop: 6 }}>
            <button className="btn small ghost" onClick={p.onOpenAdvanced}>Advanced Dashboard</button>
          </p>
        </>
      ) : (
        <>
          {seedPrompt && (
            <div className="transcript">
              <div className="bubble user">{seedPrompt}</div>
            </div>
          )}
          <GuidedBuilder key={chatKey} initialAgentType={initialType} onCreate={p.onCreate} onCreated={p.onCreated} />
          <p style={{ marginTop: 6 }}>
            <button className="btn small ghost" onClick={p.onOpenAdvanced}>Advanced Dashboard</button>
          </p>
        </>
      )}
    </div>
  );
}
