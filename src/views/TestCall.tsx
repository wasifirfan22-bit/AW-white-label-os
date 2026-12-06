import { useEffect, useRef, useState } from 'react';
import { answerQuestion, buildKnowledge, demoCallerAnswer, demoCallerValue, enabledFields, fieldPrompt } from '../lib/chatbot';
import type { Agent, Client, KnowledgeSource } from '../lib/types';

interface Props {
  client: Client;
  agent: Agent;
  sources: KnowledgeSource[];
  accent: string;
  onClose: () => void;
  onCallDone?: (collectedData: Record<string, string>) => void;
  closeLabel?: string;
}

interface Turn {
  who: 'agent' | 'caller';
  text: string;
}

export default function TestCall({ client, agent, sources, accent, onClose, onCallDone, closeLabel }: Props) {
  const [stage, setStage] = useState<'ringing' | 'live' | 'ended'>('ringing');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [seconds, setSeconds] = useState(0);
  const [voiceOn, setVoiceOn] = useState(false);
  const timers = useRef<number[]>([]);
  const doneRef = useRef(false);

  useEffect(() => {
    if (stage !== 'live') return;
    const t = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [stage]);

  useEffect(() => () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
  }, []);

  function speak(text: string) {
    if (!voiceOn || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text);
    u.rate = 1.02;
    window.speechSynthesis.speak(u);
  }

  function push(who: Turn['who'], text: string, delay: number) {
    const t = window.setTimeout(() => {
      setTurns((prev) => [...prev, { who, text }]);
      if (who === 'agent') speak(text);
    }, delay);
    timers.current.push(t);
  }

  function answer() {
    setStage('live');
    setSeconds(0);
    const knowledge = buildKnowledge(agent, sources);
    const fields = enabledFields(agent);
    push('agent', agent.firstMessage || agent.greeting, 600);
    let d = 2600;
    push('caller', 'Hello, I would like to know your prices.', d);
    d += 2200;
    push('agent', answerQuestion('What is the price?', knowledge, client.businessName), d);
    d += 2600;
    push('caller', 'Great, I would like to make a booking.', d);
    d += 2200;
    push('agent', 'Certainly! I just need a few details to complete your booking.', d);
    d += 2200;
    const collected: Record<string, string> = {};
    for (const f of fields) {
      push('agent', fieldPrompt(f), d);
      d += 2000;
      push('caller', demoCallerAnswer(f), d);
      collected[f.key] = demoCallerValue(f);
      d += 2200;
    }
    push('agent', 'Thank you! Your booking has been noted. Our team will confirm shortly. Goodbye.', d);
    const finishAt = d + 800;
    const t = window.setTimeout(() => {
      if (!doneRef.current) {
        doneRef.current = true;
        onCallDone?.(collected);
      }
    }, finishAt);
    timers.current.push(t);
  }

  function end() {
    timers.current.forEach((t) => window.clearTimeout(t));
    if ('speechSynthesis' in window) window.speechSynthesis.cancel();
    setStage('ended');
  }

  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');

  return (
    <div className="call-screen">
      <p className="sim-banner">This is a simulation — real phone calls will work once telephony is connected in Phase 2.</p>
      <div className="call-avatar" style={{ background: accent }}>{client.businessName.slice(0, 1)}</div>
      <h2>{client.businessName}</h2>
      <p className="muted">{agent.name} · {agent.voiceProvider} — {agent.voiceName}</p>
      <p className="call-status">
        {stage === 'ringing' && 'Incoming test call…'}
        {stage === 'live' && `Call in progress · ${mm}:${ss}`}
        {stage === 'ended' && `Call ended · ${mm}:${ss}`}
      </p>

      <label className="voice-toggle">
        <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} />
        Enable browser voice (optional)
      </label>

      <div className="transcript">
        {turns.length === 0 && <p className="muted">Answer the call and the transcript will appear here. The agent will ask for the enabled booking data fields.</p>}
        {turns.map((t, i) => (
          <div key={i} className={`bubble ${t.who === 'agent' ? 'agent' : 'user'}`}>
            <strong>{t.who === 'agent' ? agent.name : 'Caller'}:</strong> {t.text}
          </div>
        ))}
      </div>

      <div className="cta-row center">
        {stage === 'ringing' && (
          <button className="btn primary big" onClick={answer}>Answer call</button>
        )}
        {stage === 'live' && (
          <button className="btn big" onClick={end}>End call</button>
        )}
        <button className="btn" onClick={onClose}>{closeLabel ?? 'Back to dashboard'}</button>
      </div>
    </div>
  );
}
