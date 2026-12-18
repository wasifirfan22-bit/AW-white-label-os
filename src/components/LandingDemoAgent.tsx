import { useCallback, useEffect, useRef, useState } from 'react';
import { answerQuestionAsync } from '../lib/chatbot';
import { chunkSpeechText } from '../lib/text';
import { PLATFORM_NAME, SUPPORT_WHATSAPP, effectiveDomainPriceUsd, effectivePhonePriceUsd, effectiveYearlyFee, formatPkr, sanePkrFee } from '../lib/config';
import type { ChatMessage, PlatformSettings } from '../lib/types';

interface Props {
  settings: PlatformSettings;
  onPlatformLead: (name: string, phone: string, interest: string) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  inline?: boolean;
  landingPanel?: boolean;
  // Hero voice mode: no side panel/chat box — Ava listens and answers
  // right on the landing screen (compact transcript + reply only).
  heroVoice?: boolean;
  soundOn?: boolean;
  onToggleSound?: () => void;
  onSpeakingChange?: (speaking: boolean) => void;
  // Set by the hero orb / "Start talking" tap: open the panel already in
  // voice mode (voice on + listening). Consumed once via onAutoTalkDone.
  autoTalk?: boolean;
  onAutoTalkDone?: () => void;
  // Orb mic toggle (landing hero image): each increment of this counter
  // toggles the mic WITHOUT opening the side panel. Mic state is reported
  // back via onListeningChange so the orb can show listening state.
  talkToggleRequest?: number;
  onListeningChange?: (listening: boolean) => void;
  // Mic problems (blocked mic, no mic, start failure) are reported back
  // so the landing hero can show them next to the orb — the side panel
  // stays closed on the orb path, so the panel's own error line is hidden.
  onMicError?: (message: string) => void;
}

const GREETING = `Hi, I'm Ava — the ${PLATFORM_NAME} demo assistant (a demo, not a human). I can explain how to become a seller, what the yearly fee is, and what your agents can do for clients. Pick a question below or type your own.`;

// Landing demo agent is voice-only: no chat box, just talk to Ava.
const VOICE_GREETING = `Hi, I'm Ava — the ${PLATFORM_NAME} demo assistant, not a human. Tap the mic and talk to me — I can explain how to become a seller, what the yearly fee is, and what your agents can do for clients.`;

type Mode = 'platform' | 'salon' | 'clinic' | 'restaurant' | 'gym';
type LeadStage = 'idle' | 'askName' | 'askPhone';

const MODE_LABELS: Record<Mode, string> = {
  platform: 'Explore the Platform',
  salon: 'Salon Demo',
  clinic: 'Clinic Demo',
  restaurant: 'Restaurant Demo',
  gym: 'Gym Demo',
};

// Short context stored in platform_leads.note for each demo mode.
const NOTE_LABELS: Record<Mode, string> = {
  platform: 'Platform demo',
  salon: 'Salon demo',
  clinic: 'Clinic demo',
  restaurant: 'Restaurant demo',
  gym: 'Gym demo',
};

function platformKnowledge(settings: PlatformSettings): string {
  const fee = formatPkr(effectiveYearlyFee(settings));
  const regularFee = sanePkrFee(settings.yearlyFeePkr);
  return [
    `Q: What is AW White Label Hub platform about? A: ${PLATFORM_NAME} is the seller platform by AW Tech Solutions. Sellers receive a white-label dashboard under their own brand and sell AI calling agents and website chatbots to businesses such as salons, clinics and restaurants. Our platform, your brand, your clients.`,
    `Q: How do I become a seller signup sign up register join get started? A: Becoming a seller is simple: take a yearly platform account and start right away. You receive a branded dashboard, a landing page and a client portal. Tap Get Started to buy, or message us on WhatsApp with any question.`,
    `Q: What is the fee price cost charges yearly fee pricing? A: The seller yearly fee is ${fee} Pakistani rupees${sanePkrFee(settings.foundingFeePkr) !== null ? ` (${settings.foundingLabel}, regular fee ${formatPkr(regularFee ?? effectiveYearlyFee(settings))})` : ''}. It is paid by bank transfer to the IBAN shown at checkout; upload the payment screenshot and the account activates only after owner verification. It is a single yearly charge with unlimited agents and clients for the full year. A phone number at $${effectivePhonePriceUsd(settings)}/month and a domain at $${effectiveDomainPriceUsd(settings)}/month are billed separately. Real phone calls and custom-domain routing are Setup pending until their providers are connected.`,
    `Q: What can the agent do services calling agent chatbot features hours timings? A: The agent answers business calls, shares prices and opening hours, takes bookings, and chats with website visitors to generate leads. Every call and chat history is available to the client in their own portal.`,
    `Q: How is an agent created builder create setup build chatbot? A: Agents are created in two ways: answer step-by-step questions in the guided chat builder, or write the greeting and business knowledge in a simple form. No technical settings are required.`,
    `Q: Whose API keys are used LLM voice cost charges? A: Platform AI is included in the yearly fee. A seller can optionally connect their own Gemini API key in Settings — it is stored encrypted on the server, never in the browser, and then usage is billed to the seller's own provider account.`,
    `Q: Which businesses niches industries services location is this for? A: Any business where calls and bookings drive revenue: salons, dental and healthcare clinics, restaurants, gyms, real estate, home services, e-commerce and professional services. Sellers can offer agents to businesses in any city or location.`,
    `Q: How can I get a demo trial preview? A: Sellers buy the yearly account and start directly — inside, you can build demo agents for your own clients and send them test links. Questions first? Message us on WhatsApp: wa.me/${SUPPORT_WHATSAPP}.`,
    `Q: Are phone calls live real calls working? A: To be transparent: Phase 1 includes a test-call simulation so you can experience how the agent speaks. Real phone calls are Setup pending until telephony provider keys are connected — we do not make false live-call claims.`,
    `Q: Can a demo be created from my website URL website demo? A: Yes — in AI Home, when you create an agent, tap 'Read website' and enter the business website address; the builder reads the site and drafts the agent's knowledge from it — always review and correct the draft before publishing, because no website read is perfect. You can also try the Salon, Clinic, Restaurant or Gym demo modes above to test the agent as a receptionist.`,
  ].join('\n');
}

const BUSINESS_DEMOS: Record<Exclude<Mode, 'platform'>, { business: string; greeting: string; knowledge: string }> = {
  salon: {
    business: 'Demo Salon',
    greeting: 'Welcome to Demo Salon. (This is demo mode — a real salon agent would reply just like this.) Ask about prices or booking to try it.',
    knowledge: [
      'Q: What is the haircut price cost charges? A: Haircuts start at $25, or $40 with styling. (Demo prices)',
      'Q: Bridal package price services? A: Bridal packages start at $499, including a makeup trial. (Demo prices)',
      'Q: What are your timings hours opening times? A: We are open every day from 11 am to 9 pm.',
      'Q: Facial price services treatments? A: HydraFacial is $120 and a cleanup is $45. (Demo prices)',
      'Q: Where are you located location address directions? A: Please call us for directions, or leave your name and number and the team will share the location.',
    ].join('\n'),
  },
  clinic: {
    business: 'Demo Dental Clinic',
    greeting: 'Welcome to Demo Dental Clinic. (This is demo mode.) Ask about appointments or fees to try it.',
    knowledge: [
      'Q: What is the consultation fee price cost? A: The consultation fee is $60. (Demo prices)',
      'Q: What are your timings hours opening times? A: The clinic is open Monday to Saturday, from 10 am to 10 pm.',
      'Q: Root canal price cost charges? A: Root canal treatment starts at $450. (Demo prices)',
      'Q: What services treatments do you offer? A: We offer consultations and root canal treatment, with more services confirmed by the clinic team. (Demo services)',
      'Q: Where are you located location address directions? A: Please call us for directions, or leave your name and number and the team will share the location.',
    ].join('\n'),
  },
  restaurant: {
    business: 'Demo Restaurant',
    greeting: 'Welcome to Demo Restaurant. (This is demo mode.) Ask about table booking or the menu to try it.',
    knowledge: [
      'Q: Can I book a table reservation booking? A: Of course — please share your name and number and we will reserve your table.',
      'Q: What are your menu prices food dishes services? A: Grilled chicken $18, biryani $14, BBQ platter $32. (Demo prices)',
      'Q: What are your timings hours opening times? A: We are open every day from 12 noon to 12 midnight.',
      'Q: Do you offer home delivery? A: Yes, home delivery is available within 5 km and takes about 45 minutes.',
      'Q: Where are you located location address directions? A: Please call us for directions, or leave your name and number and the team will share the location.',
    ].join('\n'),
  },
  gym: {
    business: 'Demo Gym',
    greeting: 'Welcome to Demo Gym. (This is demo mode.) Ask about membership or a trial to try it.',
    knowledge: [
      'Q: What is the monthly fee membership price cost? A: Monthly membership is $49 with free admission. (Demo prices)',
      'Q: What are your timings hours opening times? A: The gym is open from 6 am to 11 pm, and on Sundays from 8 am to 2 pm.',
      'Q: Do you offer a trial demo? A: Yes, your first day is a free trial — please share your name and number and we will book your trial.',
      'Q: What services facilities do you offer? A: Membership includes full gym access during opening hours, with a free first-day trial. (Demo services)',
      'Q: Where are you located location address directions? A: Please call us for directions, or leave your name and number and the team will share the location.',
    ].join('\n'),
  },
};

const LEAD_INTENT = [
  'demo', 'book', 'booking', 'appointment', 'order', 'contact', 'trial', 'reserve',
  'sign up', 'signup', 'register', 'join', 'get started', 'become a seller',
  // Roman Urdu aliases (extra matching only; UI text stays English)
  'rabta', 'seller banna', 'shuru karna',
];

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

function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M11 5 6 9H3v6h3l5 4z" fill="currentColor" stroke="none" />
      {on ? (
        <>
          <path d="M15.5 8.5a5 5 0 0 1 0 7" />
          <path d="M18.4 5.6a9 9 0 0 1 0 12.8" />
        </>
      ) : (
        <>
          <path d="M16 9.5l5 5" />
          <path d="M21 9.5l-5 5" />
        </>
      )}
    </svg>
  );
}

function MicIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="9" y="3" width="6" height="11" rx="3" />
      <path d="M5 11a7 7 0 0 0 14 0" />
      <path d="M12 18v3" />
    </svg>
  );
}

// Split TTS text into <=180-char sentence chunks (Chrome cuts long
// single utterances). Exported for regression tests via source check.

export default function LandingDemoAgent({
  settings,
  onPlatformLead,
  open,
  setOpen,
  inline = false,
  landingPanel = false,
  heroVoice = false,
  soundOn = false,
  onToggleSound,
  onSpeakingChange,
  autoTalk = false,
  onAutoTalkDone,
  talkToggleRequest = 0,
  onListeningChange,
  onMicError,
}: Props) {
  const [mode, setMode] = useState<Mode>('platform');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [typedGreeting, setTypedGreeting] = useState('');
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const [leadStage, setLeadStage] = useState<LeadStage>('idle');
  const [leadName, setLeadName] = useState('');
  const [leadDone, setLeadDone] = useState(false);
  const [userCount, setUserCount] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState('');
  const [interim, setInterim] = useState('');
  // Recognition language: English default, Urdu toggle for Roman Urdu /
  // Urdu speakers (en-US garbles Urdu speech so Ava 'does not understand').
  const [recLang, setRecLang] = useState<'en-US' | 'ur-PK'>(() => {
    try {
      const saved = window.localStorage.getItem('ava-rec-lang');
      if (saved === 'ur-PK' || saved === 'en-US') return saved;
    } catch { /* ignore */ }
    return typeof navigator !== 'undefined' && /^ur/i.test(navigator.language || '') ? 'ur-PK' : 'en-US';
  });
  const recLangRef = useRef(recLang);
  recLangRef.current = recLang;
  const finalBufferRef = useRef('');
  const finalTimerRef = useRef<number | undefined>(undefined);
  const [micAvailable] = useState(() => getRecognitionCtor() !== null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const spokenCountRef = useRef(0);
  const prevSoundRef = useRef(soundOn);
  // Orb mic-toggle bookkeeping: mirrors `listening` for use inside the
  // toggle effect, and marks a voice session started from the hero orb
  // (panel stays closed) so the panel-close cleanup below does not kill it.
  const listeningRef = useRef(false);
  const messagesRef = useRef<ChatMessage[]>([]);
  const orbVoiceRef = useRef(false);
  // Voice conversation: after Ava answers a spoken question, reopen the
  // mic automatically so the visitor can keep talking hands-free. Set
  // when a final transcript is sent; cleared on manual stop/close.
  const resumeMicRef = useRef(false);
  const startListeningLateRef = useRef<() => void>(() => {});
  const cancelSpeechRef = useRef<() => void>(() => {});
  // Latest onMicError callback (landing hero shows mic errors next to the orb).
  const onMicErrorRef = useRef(onMicError);
  onMicErrorRef.current = onMicError;
  // When the current recognition session started — guards the auto-resume
  // below against instant restart loops when the browser ends a session.
  const recStartedAtRef = useRef(0);
  const recRestartAttemptsRef = useRef(0);
  const noSpeechCountRef = useRef(0);
  // One place for mic errors: panel line + landing hero (orb path).
  const reportMicError = useCallback((msg: string) => {
    setMicError(msg);
    onMicErrorRef.current?.(msg);
  }, []);

  useEffect(() => {
    messagesRef.current = messages;
  }, [messages]);

  useEffect(() => {
    listeningRef.current = listening;
    onListeningChange?.(listening);
  }, [listening, onListeningChange]);

  const business = mode === 'platform' ? PLATFORM_NAME : BUSINESS_DEMOS[mode].business;
  // Voice-only on the landing panel: the greeting invites a tap on the mic.
  const greetingText = landingPanel ? VOICE_GREETING : GREETING;

  const cancelSpeech = useCallback(() => {
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
    setSpeaking(false);
    onSpeakingChange?.(false);
  }, [onSpeakingChange]);

  // Keep a ref so the orb-toggle effect can silence Ava when the mic
  // is toggled off.
  cancelSpeechRef.current = cancelSpeech;

  const speak = useCallback((text: string) => {
    if (!soundOn) return;
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      const clean = text
        .replace(/wa\.me\/\S+/g, 'WhatsApp')
        .replace(/https?:\/\/\S+/g, '')
        .replace(/\s+/g, ' ')
        .trim();
      if (!clean) return;
      synth.cancel();
      const voices = synth.getVoices();
      // Urdu replies need an Urdu voice: an English voice reading
      // Urdu script / Roman Urdu is unintelligible. Detect Urdu
      // script, the Urdu listening toggle, or Roman-Urdu wording.
      const urduText = /[\u0600-\u06FF]/.test(clean)
        || recLangRef.current === 'ur-PK'
        || /\b(bata dein|kar dein|chahiye|theek hai|zaroor|shukriya|aap ka|mera naam)\b/i.test(clean);
      const voice = urduText
        ? voices.find((v) => v.lang.toLowerCase().startsWith('ur'))
          ?? voices.find((v) => v.lang.toLowerCase().startsWith('hi'))
        : voices.find((v) => v.lang.toLowerCase() === 'en-gb')
          ?? voices.find((v) => v.lang.toLowerCase().startsWith('en-us'))
          ?? voices.find((v) => v.lang.toLowerCase().startsWith('en'));
      const done = () => {
        setSpeaking(false);
        onSpeakingChange?.(false);
        if (resumeMicRef.current) {
          resumeMicRef.current = false;
          window.setTimeout(() => startListeningLateRef.current(), 250);
        }
      };
      // Chunk long replies: one long utterance is cut off by Chrome
      // (~15s) mid-sentence. Sentence chunks queue in order; only
      // the last chunk finishes (and reopens the mic).
      const chunks = chunkSpeechText(clean);
      chunks.forEach((chunk, i) => {
        const utter = new SpeechSynthesisUtterance(chunk);
        if (voice) {
          utter.voice = voice;
          utter.lang = voice.lang;
        } else {
          utter.lang = urduText ? 'ur-PK' : 'en-US';
        }
        utter.rate = 1;
        utter.pitch = 1.05;
        if (i === 0) {
          utter.onstart = () => {
            setSpeaking(true);
            onSpeakingChange?.(true);
          };
        }
        if (i === chunks.length - 1) {
          utter.onend = done;
          utter.onerror = done;
        }
        synth.speak(utter);
      });
    } catch { /* voice must never break text chat */ }
  }, [soundOn, onSpeakingChange]);

  // Warm the voice list; some browsers populate it asynchronously.
  useEffect(() => {
    try {
      const synth = window.speechSynthesis;
      if (!synth) return;
      synth.getVoices();
      const warm = () => { synth.getVoices(); };
      synth.addEventListener?.('voiceschanged', warm);
      return () => synth.removeEventListener?.('voiceschanged', warm);
    } catch {
      return undefined;
    }
  }, []);

  // Speak each new agent reply while sound is on; stay silent (but in sync) while off.
  useEffect(() => {
    if (listeningRef.current) {
      // Never speak while the mic is open: Ava's own voice (e.g. the
      // greeting added on an orb tap) ends the recognition session in
      // Chrome, so the orb silently dropped out of Listening.
      spokenCountRef.current = messages.length;
      return;
    }
    for (let i = spokenCountRef.current; i < messages.length; i += 1) {
      const m = messages[i];
      if (m.role === 'agent') speak(m.text);
    }
    if (!soundOn && resumeMicRef.current && messages[messages.length - 1]?.role === 'agent') {
      resumeMicRef.current = false;
      window.setTimeout(() => startListeningLateRef.current(), 350);
    }
    spokenCountRef.current = messages.length;
  }, [messages, soundOn, speak]);

  // Turning sound on mid-chat speaks the latest agent line once — unless
  // the mic is already open (tap-to-talk): then Ava stays silent so the
  // mic never hears her own voice. Turning it off silences Ava.
  useEffect(() => {
    const was = prevSoundRef.current;
    prevSoundRef.current = soundOn;
    if (soundOn && !was && open && !listening) {
      const lastAgent = [...messages].reverse().find((m) => m.role === 'agent');
      if (lastAgent) {
        spokenCountRef.current = messages.length;
        speak(lastAgent.text);
      }
    }
    if (!soundOn && was) cancelSpeech();
  }, [soundOn, open, messages, speak, cancelSpeech, listening]);

  const stopListening = useCallback(() => {
    resumeMicRef.current = false;
    listeningRef.current = false;
    // Kill the pending final-transcript timer too: it used to fire
    // after a manual stop, sending the buffered words and reopening
    // the mic the visitor had just turned off.
    window.clearTimeout(finalTimerRef.current);
    finalTimerRef.current = undefined;
    finalBufferRef.current = '';
    setInterim('');
    try { recognitionRef.current?.stop(); } catch { /* ignore */ }
    recognitionRef.current = null;
    setListening(false);
  }, []);

  // Closing the panel (or unmounting) stops voice in and out; text state is kept.
  // Exception: an orb voice session (hero image tap, panel never opened)
  // keeps talking with the panel closed — only a panel session is stopped here.
  useEffect(() => {
    if (!open) {
      if (!orbVoiceRef.current) {
        stopListening();
        cancelSpeech();
      }
    }
  }, [open, stopListening, cancelSpeech]);

  useEffect(() => () => {
    stopListening();
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
  }, [stopListening]);

  // Focus the input as the panel opens so typing can start immediately.
  useEffect(() => {
    if (!open) return undefined;
    const t = window.setTimeout(() => {
      inputRef.current?.focus({ preventScroll: true });
    }, 380);
    return () => window.clearTimeout(t);
  }, [open]);

  // Agent pehle khud bolta hai: typing indicator, phir greeting type hoti hai.
  useEffect(() => {
    const visible = inline || open;
    if (!visible || messages.length > 0 || typedGreeting) return undefined;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setMessages([{ role: 'agent', text: greetingText, at: new Date().toISOString() }]);
      return undefined;
    }
    setTyping(true);
    let i = 0;
    let interval: number | undefined;
    const start = window.setTimeout(() => {
      setTyping(false);
      interval = window.setInterval(() => {
        i += 2;
        setTypedGreeting(greetingText.slice(0, i));
        if (i >= greetingText.length) {
          window.clearInterval(interval);
          setMessages([{ role: 'agent', text: greetingText, at: new Date().toISOString() }]);
          setTypedGreeting('');
        }
      }, 14);
    }, 750);
    return () => {
      window.clearTimeout(start);
      if (interval) window.clearInterval(interval);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, inline]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight, behavior: 'smooth' });
  }, [messages, typing, open, typedGreeting]);

  function switchMode(next: Mode) {
    setMode(next);
    setLeadStage('idle');
    const greeting =
      next === 'platform'
        ? `Platform mode is on. Ask me anything about the seller model, fees or the agent.`
        : BUSINESS_DEMOS[next].greeting;
    setMessages((m) => [...m, { role: 'agent', text: greeting, at: new Date().toISOString() }]);
  }

  function agentReply(base: ChatMessage[], text: string) {
    setTyping(true);
    window.setTimeout(() => {
      setMessages([...base, { role: 'agent', text, at: new Date().toISOString() }]);
      setTyping(false);
    }, 120);
  }

  async function send(raw?: string) {
    const text = (raw ?? draft).trim();
    if (!text) return;
    if (leadDone && leadStage !== 'idle') return;
    setDraft('');
    const withUser: ChatMessage[] = [...messages, { role: 'user', text, at: new Date().toISOString() }];
    setMessages(withUser);
    const count = userCount + 1;
    setUserCount(count);

    if (leadStage === 'askName') {
      setLeadName(text);
      setLeadStage('askPhone');
      agentReply(withUser, `Thank you, ${text}! Please share your WhatsApp number, and Wasif will contact you about the demo.`);
      return;
    }
    if (leadStage === 'askPhone') {
      const digits = text.replace(/\D/g, '');
      if (digits.length < 7) {
        agentReply(withUser, 'That number does not look right. Please enter your mobile/WhatsApp number again, for example +44 20 7946 0958.');
        return;
      }
      // ONE lead write only: onPlatformLead (App) inserts into
      // platform_leads in real mode / local state in demo. This
      // component used to ALSO insert directly, so every Ava lead
      // landed twice in the owner's list.
      onPlatformLead(leadName, text, `Lead from landing demo agent (${MODE_LABELS[mode]} mode)`);
      setLeadStage('idle');
      setLeadDone(true);
      agentReply(withUser, `Done! Your details have reached Wasif. For a quicker demo, you can also message us directly on WhatsApp: wa.me/${SUPPORT_WHATSAPP}`);
      return;
    }

    const lower = text.toLowerCase();
    const wantsLead = LEAD_INTENT.some((w) => lower.includes(w));
    if (wantsLead && !leadDone) {
      setLeadStage('askName');
      agentReply(
        withUser,
        mode === 'platform'
          ? 'Of course! To arrange your demo, please share your name first.'
          : `Of course! To book with ${business}, please share your name first. (Demo: this lead will go to the seller.)`,
      );
      return;
    }

    const knowledge = mode === 'platform' ? platformKnowledge(settings) : BUSINESS_DEMOS[mode].knowledge;
    // Batch 9: last turns go to Gemini with the question, so Ava follows
    // the conversation. No source label here — this is the public demo.
    const history = withUser.slice(-6).map((m) => ({ role: m.role, text: m.text }));
    const reply = await answerQuestionAsync(text, knowledge, business, { history });

    // 3 exchanges ke baad demo offer (ek dafa).
    if (mode === 'platform' && count >= 3 && !leadDone) {
      setLeadStage('askName');
      agentReply(withUser, `${reply}\n\nBy the way, would you like a live demo? Share your name and I will pass it to Wasif.`);
      return;
    }
    agentReply(withUser, reply);
  }

  const sendRef = useRef(send);
  sendRef.current = send;

  function startListening() {
    const Ctor = getRecognitionCtor();
    if (!Ctor) {
      reportMicError('Voice input needs Chrome or Edge to talk to Ava.');
      return;
    }
    try {
      cancelSpeech();
      const rec = new Ctor();
      rec.lang = recLangRef.current;
      rec.interimResults = true;
      // Continuous: the mic must stay on while the user thinks or pauses.
      // With continuous=false Chrome ends the session after a few silent
      // seconds, so the orb silently stops "Listening…" on its own.
      rec.continuous = true;
      rec.onresult = (event) => {
        recRestartAttemptsRef.current = 0;
        noSpeechCountRef.current = 0;
        let interim = '';
        let finalText = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const result = event.results[i];
          if (result.isFinal) finalText += result[0].transcript;
          else interim += result[0].transcript;
        }
        if (finalText.trim()) {
          // Accumulate final chunks and send after a short silence, so a
          // full sentence is heard instead of the first fragment.
          finalBufferRef.current = `${finalBufferRef.current} ${finalText.trim()}`.trim();
          setInterim(finalBufferRef.current);
          setDraft(finalBufferRef.current);
          window.clearTimeout(finalTimerRef.current);
          finalTimerRef.current = window.setTimeout(() => {
            const text = finalBufferRef.current.trim();
            finalBufferRef.current = '';
            setInterim('');
            if (!text) return;
            listeningRef.current = false;
            setListening(false);
            resumeMicRef.current = true;
            try { rec.stop(); } catch { /* already stopped */ }
            void sendRef.current(text);
          }, 900);
        } else if (interim) {
          setInterim(interim);
          setDraft(interim);
        }
      };
      rec.onerror = (event) => {
        const code = event?.error ?? '';
        if (code === 'aborted') return;
        if (code === 'no-speech') {
          // No speech is not silent forever: retry a capped number of
          // times (onend restarts while listeningRef is true), then
          // stop honestly with a visible hint instead of looping.
          noSpeechCountRef.current += 1;
          if (noSpeechCountRef.current >= 3) {
            listeningRef.current = false;
            setListening(false);
            reportMicError('No speech heard — tap the mic and speak again.');
          }
          return;
        }
        listeningRef.current = false;
        setListening(false);
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          reportMicError(`Microphone is blocked — allow mic access for this site, then tap the mic again. (error: ${code})`);
        } else if (code === 'audio-capture') {
          reportMicError(`No microphone was found on this device. (error: ${code})`);
        } else if (code === 'network') {
          reportMicError(`Voice input is unavailable right now — check your connection and tap the mic again. (error: ${code})`);
        } else {
          reportMicError(`Voice input could not start — tap the mic again. (error: ${code || 'unknown'})`);
        }
      };
      rec.onend = () => {
        // Chrome can end a session after a long silence even in continuous
        // mode. While the user has not tapped stop, resume so the mic
        // stays on. A session that dies at once is a real failure, not a
        // pause — stop and show it instead of looping restarts.
        if (!listeningRef.current) { setListening(false); return; }
        if (Date.now() - recStartedAtRef.current > 4000) {
          recRestartAttemptsRef.current = 0;
          try { startListening(); } catch { setListening(false); }
        } else if (recRestartAttemptsRef.current < 2) {
          // Instant end (common right after an orb tap, while Ava's
          // greeting/TTS settles): retry briefly instead of dropping
          // out of Listening on the first tap. Listening stays shown.
          recRestartAttemptsRef.current += 1;
          window.setTimeout(() => {
            if (listeningRef.current) {
              try { startListening(); } catch { setListening(false); }
            }
          }, 350);
        } else {
          listeningRef.current = false;
          setListening(false);
          reportMicError('Voice input stopped unexpectedly — tap the mic again to keep talking.');
        }
      };
      recognitionRef.current = rec;
      reportMicError('');
      setListening(true);
      recStartedAtRef.current = Date.now();
      rec.start();
    } catch {
      setListening(false);
      reportMicError('Microphone could not be started — allow mic access for this site and tap the mic again. (error: start-failed)');
    }
  }

  // One tap: voice on + mic listening, right away. The spoken question
  // flows through the same send() -> answerQuestionAsync() brain as typed
  // questions, and the reply is spoken via the existing TTS path (messages
  // effect above). The mic is NOT gated on Ava's greeting finishing:
  // starting recognition stops any greeting still playing, so the mic
  // never hears Ava's own voice. A failed start shows a visible message
  // instead of silently doing nothing.
  function talkToAva() {
    if (listening) {
      stopListening();
      return;
    }
    if (!soundOn && onToggleSound) onToggleSound();
    if (!micAvailable) {
      reportMicError('Voice input needs Chrome or Edge to talk to Ava.');
      return;
    }
    startListening();
  }

  const talkToAvaRef = useRef(talkToAva);
  talkToAvaRef.current = talkToAva;
  const startListeningRef = useRef(startListening);
  startListeningRef.current = startListening;
  startListeningLateRef.current = startListening;
  const soundOnRef = useRef(soundOn);
  soundOnRef.current = soundOn;
  const onToggleSoundRef = useRef(onToggleSound);
  onToggleSoundRef.current = onToggleSound;

  // Hero orb mic toggle: each tap on Ava's image toggles the mic WITHOUT
  // opening the side panel. Mic ON: greet (spoken via the messages effect)
  // then listen, exactly like the panel's Talk to Ava. Mic OFF: stop
  // listening and silence Ava. No panel is opened by this path.
  const talkToggleSeenRef = useRef(0);
  useEffect(() => {
    if (!talkToggleRequest || talkToggleRequest === talkToggleSeenRef.current) return;
    talkToggleSeenRef.current = talkToggleRequest;
    const wasListening = listeningRef.current;
    // Only mark an orb voice session when the mic can actually start;
    // otherwise the panel-close cleanup must stay able to stop voice.
    orbVoiceRef.current = !wasListening && getRecognitionCtor() !== null;
    if (wasListening) {
      talkToAvaRef.current();
      cancelSpeechRef.current();
      return;
    }
    if (!micAvailable) {
      reportMicError('Voice input needs Chrome or Edge to talk to Ava.');
      return;
    }
    // Mic FIRST, greeting/sound after: enabling sound + adding the
    // greeting before recognition started let Ava's TTS greeting kill
    // the fresh mic session, so the orb never showed Listening (the
    // panel mic button, which starts recognition directly, worked).
    recRestartAttemptsRef.current = 0;
    startListeningRef.current();
    if (messagesRef.current.length === 0) {
      setMessages([{ role: 'agent', text: greetingText, at: new Date().toISOString() }]);
    }
    if (!soundOnRef.current && onToggleSoundRef.current) onToggleSoundRef.current();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [talkToggleRequest]);

  // Orb / "Start talking" tap (a real user gesture): open already talking.
  // The greeting is spoken automatically when voice is on — the messages
  // effect speaks each new agent line, and the sound-on effect speaks the
  // latest line — and reduced-motion still shows it as text only.
  useEffect(() => {
    if (open && autoTalk) {
      onAutoTalkDone?.();
      talkToAvaRef.current();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, autoTalk]);

  const chips =
    mode === 'platform'
      ? ['How do I become a seller?', 'What is the yearly fee?', 'What can the agent do?', 'I want a demo']
      : ['Show me prices', 'What are your hours?', 'I want to book'];

  if (heroVoice) {
    const lastAgent = [...messages].reverse().find((m) => m.role === 'agent');
    const lastUser = [...messages].reverse().find((m) => m.role === 'user');
    return (
      <div className="ava-hero-voice" aria-live="polite">
        <div className="chips" role="group" aria-label="Ava listening language">
          <button type="button" className={`chip${recLang === 'en-US' ? ' active' : ''}`} aria-pressed={recLang === 'en-US'} onClick={() => { setRecLang('en-US'); try { window.localStorage.setItem('ava-rec-lang', 'en-US'); } catch { /* ignore */ } }}>English</button>
          <button type="button" className={`chip${recLang === 'ur-PK' ? ' active' : ''}`} aria-pressed={recLang === 'ur-PK'} onClick={() => { setRecLang('ur-PK'); try { window.localStorage.setItem('ava-rec-lang', 'ur-PK'); } catch { /* ignore */ } }}>اردو / Roman Urdu</button>
        </div>
        {listening && interim && <div className="bubble user">🎙 {interim}</div>}
        {!listening && lastUser && <div className="bubble user">{lastUser.text}</div>}
        {typing && <div className="bubble agent typing">Ava is thinking…</div>}
        {!typing && lastAgent && (lastUser || listening) && <div className="bubble agent">{lastAgent.text}</div>}
        {micError && <p className="voice-error" role="alert">{micError}</p>}
      </div>
    );
  }

  if (!inline && !landingPanel && !open) {
    return (
      <button className="widget-fab" onClick={() => setOpen(true)} aria-label="Open live demo agent">
        Live Demo Agent
      </button>
    );
  }

  return (
    <div
      className={`widget-box${inline ? ' inline' : ''}${landingPanel ? ' is-landing-panel' : ''}`}
      role="dialog"
      aria-label={`${PLATFORM_NAME} demo agent Ava`}
    >
      <div className="widget-head">
        <div>
          <strong>Ava</strong>
          <div className="widget-sub">{PLATFORM_NAME} · Demo — no signup needed</div>
        </div>
        <div className="widget-head-actions">
          {onToggleSound && (
            <button
              type="button"
              className={`voice-pill${speaking ? ' is-speaking' : ''}`}
              onClick={onToggleSound}
              aria-pressed={soundOn}
              aria-label={soundOn ? 'Turn Ava voice off' : 'Turn Ava voice on'}
              title={soundOn ? 'Voice on' : 'Voice off'}
            >
              <SpeakerIcon on={soundOn} />
              <span>{soundOn ? 'Voice on' : 'Voice off'}</span>
            </button>
          )}
          {!inline && <button className="widget-close" onClick={() => setOpen(false)} aria-label="Close demo agent">✕</button>}
        </div>
      </div>
      <div className="mode-tabs">
        {(Object.keys(MODE_LABELS) as Mode[]).map((m) => (
          <button key={m} className={`mode-tab ${mode === m ? 'active' : ''}`} onClick={() => switchMode(m)}>
            {MODE_LABELS[m]}
          </button>
        ))}
      </div>
      {landingPanel && (
        <>
          <button
            type="button"
            className={`talk-btn${listening ? ' listening' : ''}`}
            onClick={talkToAva}
            aria-pressed={listening}
            aria-label={listening ? 'Stop listening' : micAvailable ? 'Talk to Ava — tap and speak' : 'Talk to Ava needs Chrome or Edge'}
            title={micAvailable ? 'Talk to Ava — tap and speak' : 'Voice input needs Chrome or Edge'}
          >
            <MicIcon />
            <span>{listening ? 'Listening… tap to stop' : 'Talk to Ava'}</span>
          </button>
          <p className="voice-hint">
            {micAvailable
              ? 'Tap the mic and ask Ava — voice only. Urdu mein baat karni hai to اردو select karein.'
              : 'Voice input needs Chrome or Edge to talk to Ava.'}
          </p>
          <div className="chips" role="group" aria-label="Ava listening language">
            <button type="button" className={`chip${recLang === 'en-US' ? ' active' : ''}`} aria-pressed={recLang === 'en-US'} onClick={() => { setRecLang('en-US'); try { window.localStorage.setItem('ava-rec-lang', 'en-US'); } catch { /* ignore */ } }}>English</button>
            <button type="button" className={`chip${recLang === 'ur-PK' ? ' active' : ''}`} aria-pressed={recLang === 'ur-PK'} onClick={() => { setRecLang('ur-PK'); try { window.localStorage.setItem('ava-rec-lang', 'ur-PK'); } catch { /* ignore */ } }}>اردو / Roman Urdu</button>
          </div>
          {micError && <p className="voice-error" role="alert">{micError}</p>}
        </>
      )}
      <div className="widget-body" ref={scrollRef}>
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.text}</div>
        ))}
        {typedGreeting && <div className="bubble agent">{typedGreeting}<span className="caret" aria-hidden="true" /></div>}
        {listening && interim && <div className="bubble user" aria-live="polite">🎙 {interim}</div>}
        {typing && <div className="bubble agent typing">Typing…</div>}
      </div>
      {!landingPanel && (
        <>
          <div className="chips">
            {chips.map((c) => (
              <button key={c} className="chip" onClick={() => send(c)}>{c}</button>
            ))}
          </div>
          <div className="widget-input">
            <button
              type="button"
              className={`mic-btn${listening ? ' listening' : ''}`}
              onClick={() => (listening ? stopListening() : startListening())}
              aria-pressed={listening}
              aria-label={listening ? 'Stop listening' : micAvailable ? 'Speak to Ava' : 'Voice input needs Chrome or Edge'}
              title={listening ? 'Listening… tap to stop' : micAvailable ? 'Speak to Ava' : 'Voice input needs Chrome or Edge — you can type instead'}
            >
              <MicIcon />
            </button>
            <input
              ref={inputRef}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && send()}
              placeholder={listening ? 'Listening… speak now' : leadStage === 'askName' ? 'Enter your name…' : leadStage === 'askPhone' ? 'Enter your WhatsApp number…' : 'Ask a question…'}
              aria-label="Ask the demo agent a question"
            />
            <button type="button" className="send-btn" onClick={() => send()}>Send</button>
          </div>
          {micError && <p className="voice-error" role="alert">{micError}</p>}
        </>
      )}
      <a className="wa-cta" href={`https://wa.me/${SUPPORT_WHATSAPP}`} target="_blank" rel="noreferrer">
        Chat with us directly on WhatsApp
      </a>
    </div>
  );
}
