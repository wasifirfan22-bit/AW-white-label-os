import { useEffect, useRef, useState } from 'react';
import {
  answerQuestionDetailed,
  answerSourceLabel,
  buildKnowledge,
  enabledFields,
  fieldPrompt,
  isBookingIntent,
  validateField,
  validPrefilled,
} from '../lib/chatbot';
import { ackFor, bookingSummary, conversationalFieldPrompt, detectLanguageStyle, extractGivenDetails, isInterruption } from '../lib/brain';
import type { Agent, CallDoneResult, Client, DataField, KnowledgeSource } from '../lib/types';
import { isSelfEcho } from '../lib/text';

interface Props {
  client: Client;
  agent: Agent;
  sources: KnowledgeSource[];
  accent: string;
  onClose: () => void;
  onCallDone?: (result: CallDoneResult) => void;
  closeLabel?: string;
  /** Demo sandbox: anon rate-limited AI path, ignore any session. */
  demoMode?: boolean;
}

interface Turn {
  who: 'agent' | 'caller';
  text: string;
}

// Minimal Web Speech recognition typing (webkit-prefixed in Chromium).
interface RecognitionResultLike {
  isFinal: boolean;
  0: { transcript: string };
}
interface RecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<RecognitionResultLike>;
}
interface RecognitionErrorLike {
  error: string;
}
interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: RecognitionEventLike) => void) | null;
  onerror: ((event: RecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}
type RecognitionCtor = new () => RecognitionLike;

function getRecognitionCtor(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

interface Collecting {
  fields: DataField[];
  index: number;
  purpose: 'booking' | 'lead';
}

// A real interactive test call. The agent speaks ONLY its greeting, then
// the mic opens and the visitor speaks. Every caller turn in the transcript
// is the visitor's real spoken words; the agent answers each real question
// with its own brain (Gemini first, keyword fallback) and speaks the reply.
// If the visitor says they want to book, the agent asks for the enabled
// booking fields one by one and records the visitor's actual spoken
// answers. If nobody speaks, no answers appear — nothing is scripted.
// True when a transcript is the agent's own last line coming back
// through the speakers (normalised containment / high word overlap).

export default function TestCall({ client, agent, sources, accent, onClose, onCallDone, closeLabel, demoMode }: Props) {
  const [stage, setStage] = useState<'ringing' | 'live' | 'ended'>('ringing');
  const [turns, setTurns] = useState<Turn[]>([]);
  // Batch 9: which brain answered last (AI platform key / keyword) — shown
  // to the seller only, never to the end caller. Voice is honestly labelled
  // below: browser speech until ElevenLabs is wired in Phase 2.
  const [answerSource, setAnswerSource] = useState<string | null>(null);
  const [seconds, setSeconds] = useState(0);
  // Voice defaults ON: the agent speaks its replies unless the seller
  // turns it off. Speaking is triggered by the Answer-call click, a user
  // gesture, so autoplay rules do not block it.
  const [voiceOn, setVoiceOn] = useState(true);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [interim, setInterim] = useState('');
  const [micError, setMicError] = useState('');
  const [micAvailable] = useState(() => getRecognitionCtor() !== null);

  const stageRef = useRef(stage);
  const voiceOnRef = useRef(voiceOn);
  const micErrorRef = useRef('');
  const timersRef = useRef<number[]>([]);
  const restartTimerRef = useRef<number | undefined>(undefined);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const collectingRef = useRef<Collecting | null>(null);
  const collectedRef = useRef<Record<string, string>>({});
  const turnsRef = useRef<Turn[]>([]);
  const doneRef = useRef(false);
  const selfEchoCountRef = useRef(0);

  useEffect(() => {
    voiceOnRef.current = voiceOn;
    if (!voiceOn) {
      try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
      setSpeaking(false);
    }
  }, [voiceOn]);

  useEffect(() => {
    if (stage !== 'live') return;
    const t = window.setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(t);
  }, [stage]);

  useEffect(() => () => {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    window.clearTimeout(restartTimerRef.current);
    stopRecognition();
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function setMicErrorMsg(msg: string) {
    micErrorRef.current = msg;
    setMicError(msg);
  }

  function clearTimers() {
    timersRef.current.forEach((t) => window.clearTimeout(t));
    timersRef.current = [];
    window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = undefined;
  }

  function stopRecognition() {
    try { recognitionRef.current?.stop(); } catch { /* ignore */ }
    recognitionRef.current = null;
    setListening(false);
  }

  // Speak one agent line via browser TTS, then call onDone. When voice is
  // off (or TTS is missing) onDone runs at once. A safety timer covers
  // embedded previews where the utterance 'end' event never fires, so the
  // mic still opens instead of waiting forever.
  function speak(text: string, onDone?: () => void) {
    if (!voiceOnRef.current || !('speechSynthesis' in window)) {
      onDone?.();
      return;
    }
    try {
      const synth = window.speechSynthesis;
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.02;
      u.lang = /urdu/i.test(agent.language || '') ? 'ur-PK' : 'en-US';
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        setSpeaking(false);
        onDone?.();
      };
      u.onend = finish;
      u.onerror = finish;
      setSpeaking(true);
      synth.speak(u);
      const words = text.split(/\s+/).filter(Boolean).length;
      const est = Math.min(15000, Math.max(4000, words * 450 + 2000));
      timersRef.current.push(window.setTimeout(finish, est));
    } catch {
      setSpeaking(false);
      onDone?.();
    }
  }

  function pushTurn(who: Turn['who'], text: string) {
    turnsRef.current = [...turnsRef.current, { who, text }];
    setTurns(turnsRef.current);
  }

  // Say one agent line (text + voice), then open the mic for the reply.
  function agentSay(text: string) {
    pushTurn('agent', text);
    speak(text, () => {
      if (stageRef.current === 'live') startListening();
    });
  }

  // Reopen the mic a moment later (single pending timer, so a no-speech
  // error followed by an 'end' event cannot double-schedule it).
  function scheduleRestart(delay: number) {
    window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = undefined;
      if (stageRef.current === 'live' && !micErrorRef.current) startListening();
    }, delay);
  }

  function startListening() {
    if (stageRef.current !== 'live') return;
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setMicErrorMsg('Voice input needs Chrome or Edge to talk on a test call.');
      setListening(false);
      return;
    }
    window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = undefined;
    try { recognitionRef.current?.stop(); } catch { /* ignore */ }
    recognitionRef.current = null;
    try {
      const rec = new Ctor();
      rec.lang = /urdu/i.test(agent.language || '') ? 'ur-PK' : 'en-US';
      rec.interimResults = true;
      rec.continuous = false;
      let gotFinal = false;
      rec.onresult = (event) => {
        let interimText = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (result.isFinal) finalText += result[0].transcript;
          else interimText += result[0].transcript;
        }
        if (interimText) setInterim(interimText);
        if (finalText.trim()) {
          gotFinal = true;
          const text = finalText.trim();
          setInterim('');
          stopRecognition();
          void handleCaller(text);
        }
      };
      rec.onerror = (event) => {
        const code = event?.error ?? '';
        if (code === 'aborted') return;
        if (code === 'no-speech') {
          // Visitor did not speak in time — listen again, no error shown.
          setListening(false);
          scheduleRestart(700);
          return;
        }
        setListening(false);
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setMicErrorMsg(`Microphone is blocked — allow mic access for this site, then tap “Try mic again”. (error: ${code})`);
        } else if (code === 'audio-capture') {
          setMicErrorMsg(`No microphone was found on this device. (error: ${code})`);
        } else if (code === 'network') {
          setMicErrorMsg(`Voice input is unavailable right now — check your connection and tap “Try mic again”. (error: ${code})`);
        } else {
          setMicErrorMsg(`Voice input could not start — tap “Try mic again”. (error: ${code || 'unknown'})`);
        }
      };
      rec.onend = () => {
        // Recognition ends after a pause; reopen so the visitor can keep
        // talking. Skip when a final result was already handled, the call
        // ended, or a hard mic error is showing.
        recognitionRef.current = null;
        if (gotFinal) return;
        setListening(false);
        if (stageRef.current !== 'live' || micErrorRef.current) return;
        scheduleRestart(350);
      };
      recognitionRef.current = rec;
      setMicErrorMsg('');
      setInterim('');
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
      setMicErrorMsg('Microphone could not be started — allow mic access for this site and tap “Try mic again”. (error: start-failed)');
    }
  }

  async function handleCaller(text: string) {
    if (stageRef.current !== 'live') return;
    // Self-hearing guard: the mic can catch the agent's own TTS tail
    // (safety timer reopening the mic while speech still plays). A
    // transcript that is (mostly) the agent's last line is echo, not
    // the caller — ignore it and listen again, capped so a real
    // repeat-back cannot loop forever.
    const lastAgent = [...turnsRef.current].reverse().find((t) => t.who === 'agent')?.text ?? '';
    if (isSelfEcho(text, lastAgent)) {
      selfEchoCountRef.current += 1;
      if (selfEchoCountRef.current <= 3) {
        scheduleRestart(400);
        return;
      }
      setMicErrorMsg('The mic keeps hearing the agent voice — please use headphones or lower the speaker volume, then tap “Try mic again”.');
      return;
    }
    selfEchoCountRef.current = 0;
    pushTurn('caller', text);
    const knowledge = buildKnowledge(agent, sources, 'voice');
    const collecting = collectingRef.current;
    if (collecting && isInterruption(text)) {
      // Side question / correction mid-booking: answer it like a person,
      // then gently resume the one detail still missing.
      const lang = detectLanguageStyle(text);
      const history = turnsRef.current.slice(0, -1).slice(-6).map((t) => ({ role: t.who === 'agent' ? 'agent' as const : 'user' as const, text: t.text }));
      const result = await answerQuestionDetailed(text, knowledge, client.businessName, { agent, history, channel: 'voice', forceAnon: demoMode });
      if (stageRef.current !== 'live') return;
      setAnswerSource(answerSourceLabel(result.source));
      agentSay(`${result.text} ${conversationalFieldPrompt(collecting.fields[collecting.index], lang)}`);
      return;
    }
    if (collecting) {
      const field = collecting.fields[collecting.index];
      const problem = validateField(field, text, { timezone: agent.timezone });
      if (problem) {
        agentSay(`${problem} ${fieldPrompt(field)}`);
        return;
      }
      collectedRef.current[field.key] = text.trim();
      const nextIndex = collecting.index + 1;
      if (nextIndex < collecting.fields.length) {
        collectingRef.current = { fields: collecting.fields, index: nextIndex, purpose: collecting.purpose };
        agentSay(conversationalFieldPrompt(collecting.fields[nextIndex], detectLanguageStyle(text), ackFor(text.trim(), detectLanguageStyle(text))));
      } else {
        const purpose = collecting.purpose;
        collectingRef.current = null;
        const summary = bookingSummary(collecting.fields, collectedRef.current);
        agentSay(purpose === 'booking'
          ? `Thank you! Let me confirm: ${summary}. Your booking request is noted and our team will confirm shortly. Is there anything else I can help with?`
          : `Thank you! I have noted: ${summary}. Our team will call you back shortly. Is there anything else I can help with?`);
      }
      return;
    }
    if (isBookingIntent(text)) {
      if (agent.botLeadCapture === false) {
        // Lead capture OFF for this agent: never collect booking fields
        // and never promise a callback/confirmation from this call.
        // Answer informationally and route to the business directly
        // (transfer number when set). Default (undefined/true) is
        // unchanged below.
        const transferPhone = agent.transferPhone?.trim();
        agentSay(transferPhone
          ? `I can't take booking details on this call, but I can answer questions about ${client.businessName}. To book, please contact ${client.businessName} directly on ${transferPhone}. Is there anything else I can help with?`
          : `I can't take booking details on this call, but I can answer questions about ${client.businessName}. To book, please contact ${client.businessName} directly. Is there anything else I can help with?`);
        return;
      }
      const fields = enabledFields(agent);
      const given = extractGivenDetails(text);
      const lang = detectLanguageStyle(text);
      // Fresh collection: never carry a previous booking's name/phone
      // into this one. Prefill only values passing validation.
      collectedRef.current = validPrefilled(fields, given, { timezone: agent.timezone });
      const firstMissing = fields.findIndex((f) => !collectedRef.current[f.key]);
      if (firstMissing === -1) {
        const summary = bookingSummary(fields, collectedRef.current);
        agentSay(lang === 'roman-urdu'
          ? `Perfect, sab note ho gaya: ${summary}. Team jald confirm karegi. Aur kuch help karun?`
          : `Perfect, I have everything: ${summary}. The team confirms shortly. Anything else I can help with?`);
        return;
      }
      collectingRef.current = { fields, index: firstMissing, purpose: 'booking' };
      const heard = Object.values(collectedRef.current).filter(Boolean).join(', ');
      agentSay(lang === 'roman-urdu'
        ? `Zaroor, booking kar deta hoon.${heard ? ` ${heard} note kar liya.` : ''} ${conversationalFieldPrompt(fields[firstMissing], lang)}`
        : `Of course, let's get you booked.${heard ? ` I've noted ${heard}.` : ''} ${conversationalFieldPrompt(fields[firstMissing], lang)}`);
      return;
    }
    // Batch 9: the agent's own prompt + the last turns go to Gemini with
    // the question, so answers follow the conversation instead of starting
    // fresh every time. Keyword matcher stays the fallback.
    const history = turnsRef.current.slice(0, -1).slice(-6).map((t) => ({ role: t.who === 'agent' ? 'agent' as const : 'user' as const, text: t.text }));
    const result = await answerQuestionDetailed(text, knowledge, client.businessName, { agent, history, channel: 'voice', forceAnon: demoMode });
    if (stageRef.current !== 'live') return;
    setAnswerSource(answerSourceLabel(result.source));
    if (result.needsLead) {
      // Unknown answer or upset caller: apologise (result.text) and take
      // name + phone so a human follows up — never leave them stranded.
      const leadFields = enabledFields(agent).filter((f) => f.key === 'name' || f.key === 'phone');
      collectedRef.current = {};
      collectingRef.current = { fields: leadFields, index: 0, purpose: 'lead' };
      agentSay(`${result.text} ${fieldPrompt(leadFields[0])}`);
      return;
    }
    agentSay(result.text);
  }

  function answer() {
    if (stageRef.current !== 'ringing') return;
    stageRef.current = 'live';
    setStage('live');
    setSeconds(0);
    collectedRef.current = {};
    collectingRef.current = null;
    selfEchoCountRef.current = 0;
    // The greeting is the ONLY scripted agent line: speak it, then open
    // the mic. Everything after that is the visitor's real speech.
    const greeting = agent.firstMessage || agent.greeting;
    pushTurn('agent', greeting);
    speak(greeting, () => {
      if (stageRef.current === 'live') startListening();
    });
  }

  // Record the call exactly once — on manual End, on closing the screen
  // mid-call, or not at all when the call was never answered.
  function finishCall() {
    if (doneRef.current) return;
    doneRef.current = true;
    // Empty call (answered, nobody spoke): no lead, no call record —
    // a greeting-only transcript must not become a fake lead.
    if (!turnsRef.current.some((t) => t.who === 'caller')) return;
    onCallDone?.({ collected: collectedRef.current, transcript: turnsRef.current, durationSec: seconds });
  }

  function end() {
    if (stageRef.current !== 'live') return;
    finishCall();
    clearTimers();
    stopRecognition();
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    setSpeaking(false);
    setStageBoth('ended');
  }

  function setStageBoth(next: 'ringing' | 'live' | 'ended') {
    stageRef.current = next;
    setStage(next);
  }

  function close() {
    if (stageRef.current === 'live') finishCall();
    clearTimers();
    stopRecognition();
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    onClose();
  }

  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');

  return (
    <div className="call-screen">
      <p className="sim-banner">This is a simulation — real phone calls will work once telephony provider keys are connected (Setup pending).</p>
      <div className={`call-avatar call-orb${listening ? ' is-listening' : ''}${speaking ? ' is-speaking' : ''}`} style={{ background: accent }} aria-hidden="true">{client.businessName.slice(0, 1)}</div>
      <h2>{client.businessName}</h2>
      <p className="muted">{agent.name} · {agent.voiceProvider} — {agent.voiceName}</p>
      <p className="muted small">Voice: browser speech — the {agent.voiceProvider} voice is Setup pending (server-side voice key), not from this browser.</p>
      {answerSource && <p className="muted small">Last answer: {answerSource}</p>}
      <p className="call-status">
        {stage === 'ringing' && 'Incoming test call…'}
        {stage === 'live' && listening && 'Listening… speak now'}
        {stage === 'live' && !listening && speaking && 'Agent speaking…'}
        {stage === 'live' && !listening && !speaking && `Call in progress · ${mm}:${ss}`}
        {stage === 'ended' && `Call ended · ${mm}:${ss}`}
      </p>

      <label className="voice-toggle">
        <input type="checkbox" checked={voiceOn} onChange={(e) => setVoiceOn(e.target.checked)} />
        Enable browser voice (optional)
      </label>

      {stage === 'live' && listening && interim && (
        <p className="muted">Hearing: “{interim}”</p>
      )}

      {micError && (
        <div>
          <p className="voice-error" role="alert">{micError}</p>
          {stage === 'live' && micAvailable && (
            <button className="btn small" type="button" onClick={() => startListening()}>Try mic again</button>
          )}
        </div>
      )}

      <div className="transcript">
        {turns.length === 0 && <p className="muted">Answer the call and the transcript will appear here. Speak, and the agent will answer your real question.</p>}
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
        <button className="btn" onClick={close}>{closeLabel ?? 'Back to dashboard'}</button>
      </div>
    </div>
  );
}
