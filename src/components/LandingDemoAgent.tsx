import { useEffect, useRef, useState } from 'react';
import { answerQuestion } from '../lib/chatbot';
import { PLATFORM_NAME, SUPPORT_WHATSAPP } from '../lib/config';
import type { ChatMessage, PlatformSettings } from '../lib/types';

interface Props {
  settings: PlatformSettings;
  onPlatformLead: (name: string, phone: string, interest: string) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  inline?: boolean;
}

const GREETING = `Assalam-o-Alaikum! Main ${PLATFORM_NAME} ka demo agent hoon. Main aapko batata hoon hamara kaam kya hai — seller kaise bante hain, fee kitni hai, agent kya karta hai. Neeche sawal chunein ya apna sawal likhein.`;

type Mode = 'platform' | 'salon' | 'clinic' | 'restaurant' | 'gym';
type LeadStage = 'idle' | 'askName' | 'askPhone';

const MODE_LABELS: Record<Mode, string> = {
  platform: 'Platform samjhein',
  salon: 'Salon demo',
  clinic: 'Clinic demo',
  restaurant: 'Restaurant demo',
  gym: 'Gym demo',
};

function platformKnowledge(settings: PlatformSettings): string {
  const fee = (settings.foundingFeePkr ?? settings.yearlyFeePkr).toLocaleString();
  return [
    `Q: AW White Label Hub kya hai platform kya hai? A: ${PLATFORM_NAME} AW Tech Solutions ka seller platform hai. Sellers ko apne brand ka white-label dashboard milta hai, aur wo salon, clinic, restaurant jaise businesses ko AI calling agents aur website chatbots bechte hain. Platform hamara, brand seller ka, clients seller ke.`,
    `Q: Seller kaise banun seller banna hai shuru kaise karun? A: Seller banna asaan hai: pehle demo dekhein, phir yearly platform account lein. Aapko branded dashboard, landing page aur client portal milta hai. Demo ke liye yahan apna naam aur number de dein ya WhatsApp karein.`,
    `Q: Fee kitni hai price kitna hai yearly fee? A: Seller yearly fee PKR ${fee} hai${settings.foundingFeePkr !== null ? ` (${settings.foundingLabel}, asal fee PKR ${settings.yearlyFeePkr.toLocaleString()})` : ''} — Afaq ke PKR 99,900/year se kam. Ek hi yearly charge hai, saal bhar unlimited agents aur clients. Phone number $${settings.phonePriceUsd}/month aur domain $${settings.domainPriceUsd}/month alag se hain jab asal calls shuru hongi.`,
    `Q: Agent kya kya karta hai calling agent chatbot kya karta hai? A: Agent business ki calls answer karta hai, prices aur timings batata hai, booking leta hai aur website par chat karke leads lata hai. Client ko har call aur chat ki history apne portal mein milti hai.`,
    `Q: Agent kaise banta hai chatbot kaise banayein builder? A: Agent do tareeqon se banta hai: guided chat builder mein step-by-step sawalon ke jawab dein, ya form mein greeting aur business knowledge likhein. Technical settings ki zaroorat nahi.`,
    `Q: API keys kis ki hoti hain LLM voice kharcha? A: LLM aur voice ki API keys seller ki apni hoti hain — usage ka bill seedha seller ke provider account par aata hai. AW Tech free keys nahi deta, is liye seller ki cost uske apne control mein rehti hai.`,
    `Q: Kis business ke liye hai niches? A: Jahan calls aur bookings se paisa banta hai: salons, dental aur healthcare clinics, restaurants, gyms, real estate, home services, e-commerce aur professional services.`,
    `Q: Demo kaise milega demo chahiye? A: Demo ke liye yahan apna naam aur WhatsApp number de dein, Wasif khud rabta karke demo dikhayega. Ya seedha WhatsApp karein: wa.me/${SUPPORT_WHATSAPP}.`,
    `Q: Kya phone calls asal mein chalti hain live call? A: Sach ye hai ke Phase 1 mein test-call simulation hai taake aap agent ka andaaz dekh saken. Asal phone calls Phase 2 mein telephony connect hone par chaleingi — hum jhoota live-call claim nahi karte.`,
    `Q: Apni website se demo ban sakta hai URL demo? A: Website URL de kar auto-demo banana Phase 2 mein aayega. Abhi aap upar Salon, Clinic, Restaurant ya Gym demo mode chala kar agent ko receptionist ke roop mein test kar sakte hain.`,
  ].join('\n');
}

const BUSINESS_DEMOS: Record<Exclude<Mode, 'platform'>, { business: string; greeting: string; knowledge: string }> = {
  salon: {
    business: 'Demo Salon',
    greeting: 'Assalam-o-Alaikum! Demo Salon mein khush amdeed. (Ye demo mode hai — asal salon ka agent aise hi jawab dega.) Price ya booking pooch kar test karein.',
    knowledge: [
      'Q: Haircut price kya hai? A: Haircut Rs. 800 se shuru hai, styling ke saath Rs. 1,200. (Demo prices)',
      'Q: Bridal package? A: Bridal package Rs. 25,000 se shuru hai, trial makeup included hai. (Demo prices)',
      'Q: Timings kya hain? A: Hum roz subah 11 baje se raat 9 baje tak khule hain.',
      'Q: Facial price? A: HydraFacial Rs. 4,500 hai, cleanup Rs. 1,500. (Demo prices)',
    ].join('\n'),
  },
  clinic: {
    business: 'Demo Dental Clinic',
    greeting: 'Assalam-o-Alaikum! Demo Dental Clinic mein khush amdeed. (Ye demo mode hai.) Appointment ya fees pooch kar test karein.',
    knowledge: [
      'Q: Consultation fee kya hai? A: Consultation fee Rs. 1,000 hai. (Demo prices)',
      'Q: Timings? A: Clinic Monday se Saturday subah 10 se raat 10 tak khula hai.',
      'Q: Root canal price? A: Root canal Rs. 12,000 se shuru hai. (Demo prices)',
    ].join('\n'),
  },
  restaurant: {
    business: 'Demo Restaurant',
    greeting: 'Assalam-o-Alaikum! Demo Restaurant mein khush amdeed. (Ye demo mode hai.) Table booking ya menu pooch kar test karein.',
    knowledge: [
      'Q: Table booking ho sakti hai? A: Ji bilkul, naam aur number de dein, table reserve kar dete hain.',
      'Q: Menu prices kya hain khana? A: Chicken karahi Rs. 1,800, biryani Rs. 450, BBQ platter Rs. 2,500. (Demo prices)',
      'Q: Timings? A: Hum roz dopahar 12 se raat 12 tak khule hain.',
      'Q: Home delivery hai? A: Ji, 5 km ke andar home delivery hai, 45 minute lagte hain.',
    ].join('\n'),
  },
  gym: {
    business: 'Demo Gym',
    greeting: 'Assalam-o-Alaikum! Demo Gym mein khush amdeed. (Ye demo mode hai.) Membership ya trial pooch kar test karein.',
    knowledge: [
      'Q: Monthly fee kya hai membership? A: Monthly membership Rs. 5,000 hai, admission free hai. (Demo prices)',
      'Q: Timings? A: Gym subah 6 se raat 11 tak khula hai, Sunday subah 8 se dopahar 2 tak.',
      'Q: Trial milta hai? A: Ji, pehla din free trial hai — naam aur number de dein, trial book kar dete hain.',
    ].join('\n'),
  },
};

const LEAD_INTENT = [
  'demo', 'book', 'booking', 'appointment', 'order', 'contact', 'rabta',
  'seller banna', 'shuru karna', 'trial', 'reserve',
];

export default function LandingDemoAgent({ settings, onPlatformLead, open, setOpen, inline = false }: Props) {
  const [mode, setMode] = useState<Mode>('platform');
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [typedGreeting, setTypedGreeting] = useState('');
  const [draft, setDraft] = useState('');
  const [typing, setTyping] = useState(false);
  const [leadStage, setLeadStage] = useState<LeadStage>('idle');
  const [leadName, setLeadName] = useState('');
  const [leadDone, setLeadDone] = useState(false);
  const [userCount, setUserCount] = useState(0);
  const scrollRef = useRef<HTMLDivElement>(null);

  const business = mode === 'platform' ? PLATFORM_NAME : BUSINESS_DEMOS[mode].business;

  // Agent pehle khud bolta hai: typing indicator, phir greeting type hoti hai.
  useEffect(() => {
    const visible = inline || open;
    if (!visible || messages.length > 0 || typedGreeting) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reduced) {
      setMessages([{ role: 'agent', text: GREETING, at: new Date().toISOString() }]);
      return;
    }
    setTyping(true);
    let i = 0;
    let interval: number | undefined;
    const start = window.setTimeout(() => {
      setTyping(false);
      interval = window.setInterval(() => {
        i += 2;
        setTypedGreeting(GREETING.slice(0, i));
        if (i >= GREETING.length) {
          window.clearInterval(interval);
          setMessages([{ role: 'agent', text: GREETING, at: new Date().toISOString() }]);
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
        ? `Platform mode on hai. Seller model, fee ya agent ke baare mein kuch bhi poochein.`
        : BUSINESS_DEMOS[next].greeting;
    setMessages((m) => [...m, { role: 'agent', text: greeting, at: new Date().toISOString() }]);
  }

  function agentReply(base: ChatMessage[], text: string) {
    setTyping(true);
    window.setTimeout(() => {
      setMessages([...base, { role: 'agent', text, at: new Date().toISOString() }]);
      setTyping(false);
    }, 600);
  }

  function send(raw?: string) {
    const text = (raw ?? draft).trim();
    if (!text) return;
    setDraft('');
    const withUser: ChatMessage[] = [...messages, { role: 'user', text, at: new Date().toISOString() }];
    setMessages(withUser);
    const count = userCount + 1;
    setUserCount(count);

    if (leadStage === 'askName') {
      setLeadName(text);
      setLeadStage('askPhone');
      agentReply(withUser, `Shukriya ${text}! Ab apna WhatsApp number bata dein, Wasif demo ke liye rabta karega.`);
      return;
    }
    if (leadStage === 'askPhone') {
      const digits = text.replace(/\D/g, '');
      if (digits.length < 7) {
        agentReply(withUser, 'Ye number theek nahi lag raha. Apna mobile/WhatsApp number dobara likhein, masalan 0300-1234567.');
        return;
      }
      onPlatformLead(leadName, text, `Landing demo agent (${MODE_LABELS[mode]} mode) se lead`);
      setLeadStage('idle');
      setLeadDone(true);
      agentReply(withUser, `Ho gaya! Aapki maloomat Wasif tak pohanch gayi hain. Jaldi demo ke liye seedha WhatsApp bhi kar sakte hain: wa.me/${SUPPORT_WHATSAPP}`);
      return;
    }

    const lower = text.toLowerCase();
    const wantsLead = LEAD_INTENT.some((w) => lower.includes(w));
    if (wantsLead && !leadDone) {
      setLeadStage('askName');
      agentReply(
        withUser,
        mode === 'platform'
          ? 'Zaroor! Demo ke liye pehle apna naam bata dein.'
          : `Zaroor! ${business} ki booking ke liye pehle apna naam bata dein. (Demo: ye lead seller tak jayegi.)`,
      );
      return;
    }

    const knowledge = mode === 'platform' ? platformKnowledge(settings) : BUSINESS_DEMOS[mode].knowledge;
    const reply = answerQuestion(text, knowledge, business);

    // 3 exchanges ke baad demo offer (ek dafa).
    if (mode === 'platform' && count >= 3 && !leadDone) {
      setLeadStage('askName');
      agentReply(withUser, `${reply}\n\nWaise, kya aapko live demo chahiye? Apna naam bata dein, main Wasif ko bhej deta hoon.`);
      return;
    }
    agentReply(withUser, reply);
  }

  const chips =
    mode === 'platform'
      ? ['Seller kaise banun?', 'Fee kitni hai?', 'Agent kya kya karta hai?', 'Demo chahiye']
      : ['Prices bataein', 'Timings kya hain?', 'Booking karni hai'];

  if (!inline && !open) {
    return (
      <button className="widget-fab" onClick={() => setOpen(true)} aria-label="Live demo agent kholein">
        Live Demo Agent
      </button>
    );
  }

  return (
    <div className={`widget-box ${inline ? 'inline' : ''}`} role="dialog" aria-label={`${PLATFORM_NAME} live demo agent`}>
      <div className="widget-head">
        <div>
          <strong>Live Demo Agent</strong>
          <div className="widget-sub">{PLATFORM_NAME} · Demo — koi signup nahi chahiye</div>
        </div>
        {!inline && <button className="widget-close" onClick={() => setOpen(false)} aria-label="Demo agent band karein">✕</button>}
      </div>
      <div className="mode-tabs">
        {(Object.keys(MODE_LABELS) as Mode[]).map((m) => (
          <button key={m} className={`mode-tab ${mode === m ? 'active' : ''}`} onClick={() => switchMode(m)}>
            {MODE_LABELS[m]}
          </button>
        ))}
      </div>
      <div className="widget-body" ref={scrollRef}>
        {messages.map((m, i) => (
          <div key={i} className={`bubble ${m.role}`}>{m.text}</div>
        ))}
        {typedGreeting && <div className="bubble agent">{typedGreeting}<span className="caret" aria-hidden="true" /></div>}
        {typing && <div className="bubble agent typing">likh raha hai…</div>}
      </div>
      <div className="chips">
        {chips.map((c) => (
          <button key={c} className="chip" onClick={() => send(c)}>{c}</button>
        ))}
      </div>
      <div className="widget-input">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && send()}
          placeholder={leadStage === 'askName' ? 'Apna naam likhein…' : leadStage === 'askPhone' ? 'Apna WhatsApp number likhein…' : 'Apna sawal likhein…'}
          aria-label="Demo agent se sawal"
        />
        <button onClick={() => send()}>Bhejein</button>
      </div>
      <a className="wa-cta" href={`https://wa.me/${SUPPORT_WHATSAPP}`} target="_blank" rel="noreferrer">
        WhatsApp par seedha baat karein
      </a>
    </div>
  );
}
