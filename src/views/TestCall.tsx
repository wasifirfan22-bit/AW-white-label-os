import { useEffect, useRef, useState } from 'react';
import {
  answerQuestionDetailed,
  answerSourceLabel,
  applyCollectionAnswer,
  buildKnowledge,
  enabledFields,
  fieldPrompt,
  isBookingIntent,
  validPrefilled,
} from '../lib/chatbot';
import { abandonReply, ackFor, alreadyCapturedReply, availabilityReply, bookingSummary, conversationalFieldPrompt, detectLanguageStyle, extractGivenDetails, isAvailabilityQuestion } from '../lib/brain';
import type { Agent, CallDoneResult, Client, DataField, KnowledgeSource } from '../lib/types';
import { isSelfEcho } from '../lib/text';
import { dialledNumberLabel, speechLangFor } from '../lib/callGuard';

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
  /** Number entered in the Dialer, shown for honesty. Simulation only:
   *  no real call is placed to it and it is never stored as the caller. */
  dialledNumber?: string;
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

export default function TestCall({ client, agent, sources, accent, onClose, onCallDone, closeLabel, demoMode, dialledNumber }: Props) {
  const shownNumber = dialledNumberLabel(dialledNumber);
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
  const [typedText, setTypedText] = useState('');

  const stageRef = useRef(stage);
  const voiceOnRef = useRef(voiceOn);
  const micErrorRef = useRef('');
  const timersRef = useRef<number[]>([]);
  const restartTimerRef = useRef<number | undefined>(undefined);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const collectingRef = useRef<Collecting | null>(null);
  const collectedRef = useRef<Record<string, string>>({});
  // Name + phone already captured on this call, and the last completed
  // collection snapshot (restored if a later collection is abandoned,
  // so abandoning never erases a completed booking's lead).
  const sessionIdentityRef = useRef<Record<string, string>>({});
  const completedRef = useRef<Record<string, string>>({});
  const turnsRef = useRef<Turn[]>([]);
  const doneRef = useRef(false);
  const selfEchoCountRef = useRef(0);
  // Lifecycle guards: disposed blocks late TTS/recognition callbacks from
  // reopening the mic after close/unmount; speakGen supersedes a queued
  // utterance; callerGen drops a stale brain answer after a newer turn.
  const disposedRef = useRef(false);
  const speakGenRef = useRef(0);
  const pendingSpeakFinishRef = useRef<(() => void) | null>(null);
  const callerGenRef = useRef(0);
  const startedAtRef = useRef<number | null>(null);

  useEffect(() => {
    voiceOnRef.current = voiceOn;
    if (!voiceOn) {
      // Barge-in: cancelling TTS must also run the pending speak finish,
      // otherwise the mic stays shut until the safety timer (up to 15s).
      cancelSpeech(true);
      setSpeaking(false);
    }
  }, [voiceOn]);

  useEffect(() => {
    if (stage !== 'live') return;
    const tick = () => {
      if (startedAtRef.current !== null) {
        setSeconds(Math.floor((Date.now() - startedAtRef.current) / 1000));
      }
    };
    tick();
    const t = window.setInterval(tick, 1000);
    return () => window.clearInterval(t);
  }, [stage]);

  useEffect(() => {
    disposedRef.current = false;
    return () => {
      // Mark disposed BEFORE cancelling: speechSynthesis.cancel() fires
      // the utterance end/error async, and that callback must not reopen
      // the mic on an unmounted screen. A mid-call unmount (navigation
      // without End/Back) still records the call exactly once.
      disposedRef.current = true;
      finishCall();
      timersRef.current.forEach((t) => window.clearTimeout(t));
      window.clearTimeout(restartTimerRef.current);
      stopRecognition();
      cancelSpeech(false);
    };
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
    const rec = recognitionRef.current;
    recognitionRef.current = null;
    if (rec) {
      // Detach first: a stopped session's late onend/onerror/onresult
      // must not clobber a newer session's ref or handle a stale turn.
      rec.onresult = null;
      rec.onerror = null;
      rec.onend = null;
      try { rec.stop(); } catch { /* ignore */ }
    }
    setListening(false);
  }

  // Cancel TTS. flush=true runs the pending finish (mic opens now —
  // voice toggled off); flush=false drops it (call ending/closing, where
  // reopening the mic would leak it past the screen).
  function cancelSpeech(flush: boolean) {
    speakGenRef.current += 1;
    const finish = pendingSpeakFinishRef.current;
    pendingSpeakFinishRef.current = null;
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    if (flush) finish?.();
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
      // Never queue behind a previous line: cancel it (without its
      // onDone, which would open the mic under this new line).
      cancelSpeech(false);
      const gen = speakGenRef.current;
      const u = new SpeechSynthesisUtterance(text);
      u.rate = 1.02;
      u.lang = speechLangFor(agent.language, text);
      let done = false;
      const finish = (force = false) => {
        if (done || (!force && gen !== speakGenRef.current)) return;
        done = true;
        pendingSpeakFinishRef.current = null;
        setSpeaking(false);
        if (!disposedRef.current) onDone?.();
      };
      pendingSpeakFinishRef.current = () => finish(true);
      u.onend = () => finish();
      u.onerror = () => finish();
      setSpeaking(true);
      synth.speak(u);
      const words = text.split(/\s+/).filter(Boolean).length;
      const est = Math.min(15000, Math.max(4000, words * 450 + 2000));
      timersRef.current.push(window.setTimeout(finish, est));
    } catch {
      pendingSpeakFinishRef.current = null;
      setSpeaking(false);
      if (!disposedRef.current) onDone?.();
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
      if (!disposedRef.current && stageRef.current === 'live' && !micErrorRef.current) startListening();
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
    if (disposedRef.current || stageRef.current !== 'live') return;
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      setMicErrorMsg('Voice input needs Chrome or Edge to talk on a test call.');
      setListening(false);
      return;
    }
    window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = undefined;
    stopRecognition();
    try {
      const rec = new Ctor();
      rec.lang = speechLangFor(agent.language);
      rec.interimResults = true;
      rec.continuous = false;
      let gotFinal = false;
      rec.onresult = (event) => {
        if (recognitionRef.current !== rec || gotFinal) return;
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
        if (recognitionRef.current !== rec) return;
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
          setMicErrorMsg(`Microphone is blocked — allow mic access for this site, then tap “Try mic again”.`);
        } else if (code === 'audio-capture') {
          setMicErrorMsg(`No microphone was found on this device.`);
        } else if (code === 'network') {
          setMicErrorMsg(`Voice input is unavailable right now — check your connection and tap “Try mic again”.`);
        } else {
          setMicErrorMsg(`Voice input could not start — tap “Try mic again”.`);
        }
      };
      rec.onend = () => {
        if (recognitionRef.current !== rec) return;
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
      setMicErrorMsg('Microphone could not be started — allow mic access for this site and tap “Try mic again”.');
    }
  }

  async function handleCaller(text: string) {
    const gen = ++callerGenRef.current;
    try {
      await handleCallerInner(text, gen);
    } catch {
      // A brain/network throw must not strand the call with the mic shut
      // and no error: apologise and reopen listening via agentSay.
      if (!disposedRef.current && stageRef.current === 'live' && gen === callerGenRef.current) {
        agentSay('Sorry, I could not process that. Please say it again.');
      }
    }
  }

  async function handleCallerInner(text: string, gen: number) {
    if (disposedRef.current || stageRef.current !== 'live') return;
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
    if (collecting) {
      // Shared collection logic with the chat widget: abandon exits
      // with nothing saved, corrections / multi-field answers merge
      // and resume at the next missing field, a real side question
      // is answered first, a pause stores nothing.
      const lang = detectLanguageStyle(text);
      const turn = applyCollectionAnswer(collecting.fields, collectedRef.current, collecting.index, text, { timezone: agent.timezone });
      if (turn.kind === 'abandon') {
        collectingRef.current = null;
        collectedRef.current = { ...completedRef.current };
        agentSay(`${abandonReply(lang)} ${lang === 'roman-urdu' ? 'Aur kuch help karun?' : 'Is there anything else I can help with?'}`);
        return;
      }
      if (turn.kind === 'question') {
        const history = turnsRef.current.slice(0, -1).slice(-6).map((t) => ({ role: t.who === 'agent' ? 'agent' as const : 'user' as const, text: t.text }));
        const result = await answerQuestionDetailed(text, knowledge, client.businessName, { agent, history, channel: 'voice', forceAnon: demoMode });
        if (disposedRef.current || stageRef.current !== 'live' || gen !== callerGenRef.current) return;
        setAnswerSource(answerSourceLabel(result.source));
        collectedRef.current = turn.data;
        if (turn.nextIndex === -1 && turn.applied.length) {
          collectingRef.current = null;
          if (turn.data.name && turn.data.phone) sessionIdentityRef.current = { name: turn.data.name, phone: turn.data.phone };
          completedRef.current = { ...turn.data };
          agentSay(`${result.text} Thank you! I have noted: ${bookingSummary(collecting.fields, turn.data)}. Our team will confirm shortly. Is there anything else I can help with?`);
        } else {
          const resumeIdx = turn.nextIndex >= 0 ? turn.nextIndex : collecting.index;
          collectingRef.current = { fields: collecting.fields, index: resumeIdx, purpose: collecting.purpose };
          agentSay(`${result.text} ${conversationalFieldPrompt(collecting.fields[resumeIdx], lang)}`);
        }
        return;
      }
      if (turn.kind === 'invalid') {
        agentSay(`${turn.error} ${fieldPrompt(collecting.fields[collecting.index], lang)}`);
        return;
      }
      if (turn.kind === 'pause') {
        agentSay(`${lang === 'roman-urdu' ? 'Koi baat nahi, aaram se bata dein.' : 'No problem, take your time.'} ${conversationalFieldPrompt(collecting.fields[collecting.index], lang)}`);
        return;
      }
      collectedRef.current = turn.data;
      if (turn.nextIndex >= 0) {
        collectingRef.current = { fields: collecting.fields, index: turn.nextIndex, purpose: collecting.purpose };
        const heard = turn.applied.map((k) => turn.data[k]).filter(Boolean).join(', ');
        agentSay(conversationalFieldPrompt(collecting.fields[turn.nextIndex], lang, ackFor(heard, lang)));
      } else {
        const purpose = collecting.purpose;
        collectingRef.current = null;
        if (turn.data.name && turn.data.phone) sessionIdentityRef.current = { name: turn.data.name, phone: turn.data.phone };
        completedRef.current = { ...turn.data };
        const summary = bookingSummary(collecting.fields, turn.data);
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
      // Second booking on this call: name/phone already captured are
      // reused, never re-asked; new booking fields are still
      // collected. Prefill only values passing validation, and
      // details in this message win over the reused identity.
      collectedRef.current = {
        ...validPrefilled(fields, sessionIdentityRef.current, { timezone: agent.timezone }),
        ...validPrefilled(fields, given, { timezone: agent.timezone }),
      };
      const firstMissing = fields.findIndex((f) => !collectedRef.current[f.key]);
      if (firstMissing === -1) {
        if (collectedRef.current.name && collectedRef.current.phone) {
          sessionIdentityRef.current = { name: collectedRef.current.name, phone: collectedRef.current.phone };
        }
        completedRef.current = { ...collectedRef.current };
        const summary = bookingSummary(fields, collectedRef.current);
        agentSay(lang === 'roman-urdu'
          ? `Perfect, sab note ho gaya: ${summary}. Team jald confirm karegi. Aur kuch help karun?`
          : `Perfect, I have everything: ${summary}. The team confirms shortly. Anything else I can help with?`);
        return;
      }
      collectingRef.current = { fields, index: firstMissing, purpose: 'booking' };
      const heard = Object.values(collectedRef.current).filter(Boolean).join(', ');
      // Availability question (gap-hunt 2026-12-23u): collection
      // starts here, but the opening must not imply the asked
      // slot is free — honest availability wording first
      // (availabilityReply's first sentence, acknowledging the
      // requested time), then heard, team-confirm and the field
      // prompt. Normal booking opening unchanged; lead capture
      // OFF returned above and never reaches this branch.
      const availOpening = isAvailabilityQuestion(text)
        ? availabilityReply(client.businessName, { lang, leadCapture: true, requestedTime: given.appointment })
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
      agentSay(availOpening
        ? `${availOpening}${heardNote}${teamConfirm} ${conversationalFieldPrompt(fields[firstMissing], lang)}`
        : lang === 'roman-urdu'
          ? `Zaroor, booking kar deta hoon.${heard ? ` ${heard} note kar liya.` : ''} ${conversationalFieldPrompt(fields[firstMissing], lang)}`
          : `Of course, let's get you booked.${heard ? ` I've noted ${heard}.` : ''} ${conversationalFieldPrompt(fields[firstMissing], lang)}`);
      return;
    }
    // Batch 9: the agent's own prompt + the last turns go to Gemini with
    // the question, so answers follow the conversation instead of starting
    // fresh every time. Keyword matcher stays the fallback.
    const history = turnsRef.current.slice(0, -1).slice(-6).map((t) => ({ role: t.who === 'agent' ? 'agent' as const : 'user' as const, text: t.text }));
    const result = await answerQuestionDetailed(text, knowledge, client.businessName, { agent, history, channel: 'voice', forceAnon: demoMode });
    if (disposedRef.current || stageRef.current !== 'live' || gen !== callerGenRef.current) return;
    setAnswerSource(answerSourceLabel(result.source));
    if (result.needsLead && sessionIdentityRef.current.name && sessionIdentityRef.current.phone) {
      // Name + phone already captured on this call: answer honestly
      // without re-collecting or creating a duplicate lead.
      agentSay(alreadyCapturedReply(result.text, detectLanguageStyle(text)));
      return;
    }
    if (result.needsLead) {
      // Unknown answer or upset caller: apologise (result.text) and take
      // name + phone so a human follows up — never leave them stranded.
      // Details already in the message are prefilled, never re-asked.
      const leadFields = enabledFields(agent).filter((f) => f.key === 'name' || f.key === 'phone');
      collectedRef.current = validPrefilled(leadFields, extractGivenDetails(text), { timezone: agent.timezone });
      const firstMissing = leadFields.findIndex((f) => !collectedRef.current[f.key]);
      if (firstMissing === -1) {
        sessionIdentityRef.current = { name: collectedRef.current.name, phone: collectedRef.current.phone };
        completedRef.current = { ...collectedRef.current };
        agentSay(`${result.text} Thank you! I have noted: ${bookingSummary(leadFields, collectedRef.current)}. Our team will call you back shortly.`);
        return;
      }
      collectingRef.current = { fields: leadFields, index: firstMissing, purpose: 'lead' };
      agentSay(`${result.text} ${fieldPrompt(leadFields[firstMissing], detectLanguageStyle(text))}`);
      return;
    }
    agentSay(result.text);
  }

  function answer() {
    if (stageRef.current !== 'ringing') return;
    stageRef.current = 'live';
    setStage('live');
    startedAtRef.current = Date.now();
    setSeconds(0);
    collectedRef.current = {};
    collectingRef.current = null;
    sessionIdentityRef.current = {};
    completedRef.current = {};
    selfEchoCountRef.current = 0;
    // The greeting is the ONLY scripted agent line: speak it, then open
    // the mic. Everything after that is the visitor's real speech.
    const greeting = agent.firstMessage || agent.greeting;
    pushTurn('agent', greeting);
    speak(greeting, () => {
      if (stageRef.current === 'live' && !micErrorRef.current) startListening();
    });
  }

  // Record the call exactly once — on manual End, on closing the screen
  // mid-call, or not at all when the call was never answered.
  function finishCall() {
    if (doneRef.current) return;
    // Empty call (answered, nobody spoke): no lead, no call record —
    // a greeting-only transcript must not become a fake lead. The
    // once-only flag is NOT set here, so a later real finish (or a
    // StrictMode remount after the ringing-stage cleanup) still records.
    if (!turnsRef.current.some((t) => t.who === 'caller')) return;
    doneRef.current = true;
    const durationSec = startedAtRef.current !== null
      ? Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000))
      : seconds;
    onCallDone?.({ collected: collectedRef.current, transcript: turnsRef.current, durationSec });
  }

  function end() {
    if (stageRef.current !== 'live') return;
    finishCall();
    if (startedAtRef.current !== null) {
      setSeconds(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000)));
    }
    clearTimers();
    stopRecognition();
    cancelSpeech(false);
    setSpeaking(false);
    setStageBoth('ended');
  }

  function setStageBoth(next: 'ringing' | 'live' | 'ended') {
    stageRef.current = next;
    setStage(next);
  }

  // Retry the same test call without going Back and re-dialling: full
  // reset so no transcript, collected fields, timer or once-only record
  // flag leaks from the ended call into the next one.
  function callAgain() {
    if (stageRef.current !== 'ended') return;
    callerGenRef.current += 1; // drop any stale brain answer
    doneRef.current = false;
    turnsRef.current = [];
    setTurns([]);
    collectedRef.current = {};
    collectingRef.current = null;
    sessionIdentityRef.current = {};
    completedRef.current = {};
    selfEchoCountRef.current = 0;
    startedAtRef.current = null;
    setSeconds(0);
    setAnswerSource(null);
    setInterim('');
    setTypedText('');
    setMicErrorMsg('');
    setSpeaking(false);
    clearTimers();
    stopRecognition();
    cancelSpeech(false);
    setStageBoth('ringing');
  }

  function close() {
    if (stageRef.current === 'live') finishCall();
    // Disposed before cancelling TTS so its async end callback cannot
    // reopen the mic after this screen is gone.
    disposedRef.current = true;
    clearTimers();
    stopRecognition();
    cancelSpeech(false);
    onClose();
  }

  // Typed fallback: unsupported browser / blocked mic must not be a dead
  // end — the seller can still test the brain and booking by typing.
  function submitTyped() {
    const text = typedText.trim();
    if (!text || stageRef.current !== 'live') return;
    setTypedText('');
    clearTimers();
    stopRecognition();
    cancelSpeech(false);
    setSpeaking(false);
    void handleCaller(text);
  }

  const mm = String(Math.floor(seconds / 60)).padStart(2, '0');
  const ss = String(seconds % 60).padStart(2, '0');

  return (
    <div className="call-screen">
      <p className="sim-banner">This is a simulation — real phone calls will work once telephony provider keys are connected (Setup pending).</p>
      <div className={`call-avatar call-orb${listening ? ' is-listening' : ''}${speaking ? ' is-speaking' : ''}`} style={{ background: accent }} aria-hidden="true">{Array.from(client.businessName.trim())[0] ?? '?'}</div>
      <h2 style={{ overflowWrap: 'anywhere' }}>{client.businessName}</h2>
      <p className="muted">{agent.name} · {agent.voiceProvider} — {agent.voiceName}</p>
      <p className="muted small">Voice: browser speech — the {agent.voiceProvider} voice is Setup pending (server-side voice key), not from this browser.</p>
      {shownNumber && (
        <p className="muted small">Dialled number: {shownNumber} — simulation only, no real phone call was placed to this number.</p>
      )}
      {answerSource && <p className="muted small">Last answer: {answerSource}</p>}
      <p className="call-status" aria-live="polite">
        {stage === 'ringing' && (shownNumber ? `Test call to ${shownNumber} (simulation)…` : 'Incoming test call…')}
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

      {stage === 'live' && (micError || !micAvailable) && (
        <form
          className="cta-row center"
          onSubmit={(e) => { e.preventDefault(); submitTyped(); }}
        >
          <input
            value={typedText}
            onChange={(e) => setTypedText(e.target.value)}
            placeholder="Mic unavailable — type what the caller would say"
            aria-label="Type caller message"
            maxLength={1000}
            style={{ flex: '1 1 240px', minWidth: 0 }}
          />
          <button className="btn small" type="submit" disabled={!typedText.trim()}>Send</button>
        </form>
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
          <button className="btn primary big" onClick={answer}>{shownNumber ? 'Start test call' : 'Answer call'}</button>
        )}
        {stage === 'live' && (
          <button className="btn big" onClick={end}>End call</button>
        )}
        {stage === 'ended' && (
          <button className="btn primary big" onClick={callAgain}>Call again</button>
        )}
        <button className="btn" onClick={close}>{closeLabel ?? 'Back to dashboard'}</button>
      </div>
    </div>
  );
}
