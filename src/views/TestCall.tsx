import { useEffect, useRef, useState } from 'react';
import { answerQuestion } from '../lib/chatbot';
import type { Agent, Client } from '../lib/types';

interface Props {
  client: Client;
  agent: Agent;
  accent: string;
  onClose: () => void;
}

interface Turn {
  who: 'agent' | 'caller';
  text: string;
}

const CALLER_SCRIPT = [
  'Assalam-o-Alaikum, mujhe price maloom karna tha.',
  'Aur timings kya hain aapke?',
  'Theek hai, mujhe booking karni hai kal ke liye.',
];

export default function TestCall({ client, agent, accent, onClose }: Props) {
  const [stage, setStage] = useState<'ringing' | 'live' | 'ended'>('ringing');
  const [turns, setTurns] = useState<Turn[]>([]);
  const [seconds, setSeconds] = useState(0);
  const [voiceOn, setVoiceOn] = useState(false);
  const timers = useRef<number[]>([]);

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
    push('agent', agent.greeting, 600);
    let d = 2600;
    for (const line of CALLER_SCRIPT) {
      push('caller', line, d);
      d += 2200;
      push('agent', answerQuestion(line, agent.knowledge, client.businessName), d);
      d += 2600;
    }
    push('agent', 'Shukriya! Aapki booking note kar li hai. Allah Hafiz.', d);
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
      <p className="sim-banner">Simulation hai — asal phone call Phase 2 mein telephony connect hone par chalegi.</p>
      <div className="call-avatar">{client.businessName.slice(0, 1)}</div>
      <h2>{client.businessName}</h2>
      <p className="muted">{agent.name} · {agent.voice}</p>
      <p className="call-status">
        {stage === 'ringing' && 'Incoming test call…'}
        {stage === 'live' && `Call chal rahi hai · ${mm}:${ss}`}
        {stage === 'ended' && `Call khatam · ${mm}:${ss}`}
      </p>

      <label className="voice-toggle">
        <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} />
        Browser awaaz on karein (optional)
      </label>

      <div className="transcript">
        {turns.length === 0 && <p className="muted">Call answer karein, transcript yahan aayegi.</p>}
        {turns.map((t, i) => (
          <div key={i} className={`bubble ${t.who === 'agent' ? 'agent' : 'user'}`}>
            <strong>{t.who === 'agent' ? agent.name : 'Caller'}:</strong> {t.text}
          </div>
        ))}
      </div>

      <div className="cta-row center">
        {stage === 'ringing' && (
          <button className="btn primary big" onClick={answer}>Answer karein</button>
        )}
        {stage === 'live' && (
          <button className="btn big" onClick={end}>Call khatam karein</button>
        )}
        <button className="btn" onClick={onClose}>Wapas dashboard</button>
      </div>
    </div>
  );
}
