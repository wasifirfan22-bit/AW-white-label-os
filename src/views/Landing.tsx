import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlatformSettings } from '../lib/types';
import { COMPANY_NAME, PLATFORM_NAME, SUPPORT_WHATSAPP, effectiveDomainPriceUsd, effectivePhonePriceUsd, effectiveYearlyFee } from '../lib/config';
import { MARKETING_PAGES, applyPageSeo, buildFaq, DEFAULT_SEO } from '../lib/marketing';
import LandingDemoAgent from '../components/LandingDemoAgent';
import { SiteFooter } from '../components/SiteChrome';
import { HERO_HEAD_IMAGE } from '../assets/heroHead';

interface Props {
  onSellerLogin: () => void;
  accent?: string;
  brandName?: string;
  settings: PlatformSettings;
  onPlatformLead: (name: string, phone: string, interest: string) => void;
  onGetStarted?: () => void;
  onPricing?: () => void;
  signedIn?: boolean;
  onDashboard?: () => void;
}

const WA =
  `https://wa.me/${SUPPORT_WHATSAPP}?text=` +
  encodeURIComponent(`Hello Wasif, I have a question about ${PLATFORM_NAME}.`);

interface PadNodes {
  ctx: AudioContext;
  master: GainNode;
  oscs: OscillatorNode[];
  lfos: OscillatorNode[];
  // Slow chord-shift timer (cleared in stopPad).
  timer?: number;
}

function SpeakerIcon({ on }: { on: boolean }) {
  return (
    <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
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

function SparkleIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" />
    </svg>
  );
}


function AgentHeadVisual() {
  // Premium AI head image, blended into the blue-grey hero with a soft
  // radial mask so no square box edge shows.
  return (
    <img
      className="cine-head"
      src={HERO_HEAD_IMAGE}
      alt=""
      aria-hidden="true"
      draggable={false}
    />
  );
}

export default function Landing({ onSellerLogin, settings, onPlatformLead, onGetStarted, onPricing, signedIn = false, onDashboard }: Props) {
  const [panelOpen, setPanelOpen] = useState(false);
  const [autoTalk, setAutoTalk] = useState(false);
  const [soundOn, setSoundOn] = useState(false);
  const [agentSpeaking, setAgentSpeaking] = useState(false);
  // Hero orb mic toggle: tapping Ava's image toggles the mic directly —
  // the side panel does NOT open on this click. Each tap bumps the
  // request counter; the demo agent reports mic state back.
  const [orbListening, setOrbListening] = useState(false);
  const [orbTalkRequest, setOrbTalkRequest] = useState(0);
  // Mic errors from the orb path: the side panel stays closed on orb taps,
  // so without this the user would see nothing when the mic fails.
  const [orbError, setOrbError] = useState('');
  const soundRef = useRef(false);
  const padRef = useRef<PadNodes | null>(null);

  const effectiveFee = effectiveYearlyFee(settings);
  const feeText = `$${effectiveFee.toLocaleString('en-US')} USD/year`;

  useEffect(() => { applyPageSeo(DEFAULT_SEO); }, []);

  const goCheckout = useCallback(() => {
    if (onGetStarted) onGetStarted();
    else window.location.hash = '#/checkout';
  }, [onGetStarted]);

  const goPricing = useCallback(() => {
    if (onPricing) onPricing();
    else window.location.hash = '#/pricing';
  }, [onPricing]);

  const stopPad = useCallback(() => {
    const pad = padRef.current;
    if (!pad) return;
    padRef.current = null;
    if (pad.timer !== undefined) window.clearInterval(pad.timer);
    try {
      const t = pad.ctx.currentTime;
      pad.master.gain.cancelScheduledValues(t);
      pad.master.gain.setValueAtTime(pad.master.gain.value, t);
      pad.master.gain.linearRampToValueAtTime(0, t + 0.6);
      window.setTimeout(() => {
        try {
          pad.oscs.forEach((o) => { try { o.stop(); } catch { /* already stopped */ } });
          pad.lfos.forEach((o) => { try { o.stop(); } catch { /* already stopped */ } });
          void pad.ctx.close();
        } catch { /* context already closed */ }
      }, 700);
    } catch { /* audio unavailable — voice/text still work */ }
  }, []);

  // Background pad (Batch 6 music fix): soft, premium, calm ambience.
  // Wasif said the old pad felt like a "vibration", not a soft tone. The
  // causes were the triangle oscillator (harsh harmonics) and the volume
  // LFO (the swell itself felt like buzzing). Fixed: pure sine waves only,
  // a warm Cmaj7 chord at low levels, master gain 0.03 (was 0.05), a slow
  // 4-second fade-in, NO gain LFO at all, and only a very light filter
  // drift. The chord shifts very slowly (every ~25s, 6s crossfade) between
  // Cmaj7 and Am7 so it stays alive without ever getting busy. Ducking
  // (Ava speaks → pad drops further) still works.
  const startPad = useCallback(() => {
    if (padRef.current) return;
    try {
      const AC = window.AudioContext
        ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      void ctx.resume();
      const master = ctx.createGain();
      master.gain.value = 0;
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 520;
      filter.Q.value = 0.3;
      filter.connect(master);
      master.connect(ctx.destination);

      // Very light filter drift only — no volume LFO: the old 0.07 Hz gain
      // swell is what made the pad feel like a vibration.
      const filterLfo = ctx.createOscillator();
      filterLfo.type = 'sine';
      filterLfo.frequency.value = 0.04;
      const filterLfoGain = ctx.createGain();
      filterLfoGain.gain.value = 90;
      filterLfo.connect(filterLfoGain);
      filterLfoGain.connect(filter.frequency);
      filterLfo.start();

      // Warm Cmaj7 voicing, pure sines, low levels (sum 0.90 × master 0.03).
      const CHORD_A = [130.81, 164.81, 196.0, 246.94]; // C E G B
      const CHORD_B = [110.0, 130.81, 164.81, 196.0]; // A C E G (Am7)
      const levels = [0.32, 0.24, 0.2, 0.14];
      const oscs = CHORD_A.map((freq, i) => {
        const osc = ctx.createOscillator();
        osc.type = 'sine';
        osc.frequency.value = freq;
        const g = ctx.createGain();
        g.gain.value = levels[i] ?? 0.14;
        osc.connect(g);
        g.connect(filter);
        osc.start();
        return osc;
      });

      // Slow chord shift: every 25s, crossfade to the other chord over 6s.
      let onA = true;
      const timer = window.setInterval(() => {
        try {
          onA = !onA;
          const target = onA ? CHORD_A : CHORD_B;
          const t = ctx.currentTime;
          oscs.forEach((osc, i) => {
            osc.frequency.cancelScheduledValues(t);
            osc.frequency.setValueAtTime(osc.frequency.value, t);
            osc.frequency.linearRampToValueAtTime(target[i] ?? 130.81, t + 6);
          });
        } catch { /* audio unavailable — pad keeps playing */ }
      }, 25000);

      master.gain.linearRampToValueAtTime(0.03, ctx.currentTime + 4);
      padRef.current = { ctx, master, oscs, lfos: [filterLfo], timer };
    } catch { /* audio unavailable — voice/text still work */ }
  }, []);

  const toggleSound = useCallback(() => {
    const next = !soundRef.current;
    soundRef.current = next;
    setSoundOn(next);
    if (next) {
      startPad();
    } else {
      stopPad();
      try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
      setAgentSpeaking(false);
    }
  }, [startPad, stopPad]);

  const duckPad = useCallback((speaking: boolean) => {
    setAgentSpeaking(speaking);
    const pad = padRef.current;
    if (!pad) return;
    try {
      const t = pad.ctx.currentTime;
      pad.master.gain.cancelScheduledValues(t);
      pad.master.gain.setValueAtTime(pad.master.gain.value, t);
      // Ava speaks → pad drops to 0.012; silent again → back to 0.03.
      pad.master.gain.linearRampToValueAtTime(speaking ? 0.012 : 0.03, t + 0.4);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => () => {
    stopPad();
    try { window.speechSynthesis?.cancel(); } catch { /* ignore */ }
  }, [stopPad]);

  useEffect(() => {
    if (!panelOpen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setPanelOpen(false);
    }
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prevOverflow;
      window.removeEventListener('keydown', onKey);
    };
  }, [panelOpen]);

  // Orb / greeting / "Start talking": open already in voice mode — Ava
  // greets by voice, then the mic opens so the visitor can talk.
  const openPanelTalk = useCallback(() => {
    setAutoTalk(true);
    setPanelOpen(true);
  }, []);

  return (
    <div className="landing-cine">
      <section className="cine-hero">
        <header className="cine-topbar">
          <div className="cine-brand">
            <img src="/logo.svg" alt={`${COMPANY_NAME} logo`} className="logo" />
            <span className="cine-brand-name">{PLATFORM_NAME}</span>
          </div>
          <nav className="cine-top-actions" aria-label="Main" style={{ flexWrap: 'wrap' }}>
            <a className="cine-signin" href="#/platform-overview">Platform</a>
            <a className="cine-signin" href="#/demo">Live demo</a>
            <a className="cine-signin" href="#/pricing">Pricing</a>
            <a className="cine-signin" href="#/playbook">Playbook</a>
            <a className="cine-signin" href="#/faq">FAQ</a>
          </nav>
          <div className="cine-top-actions">
            <button
              type="button"
              className="cine-sound-btn"
              onClick={toggleSound}
              aria-pressed={soundOn}
              aria-label={soundOn ? 'Turn sound off' : 'Turn sound on'}
              title={soundOn ? 'Sound on — ambient pad and Ava voice' : 'Sound off — tap for ambient pad and Ava voice'}
            >
              <SpeakerIcon on={soundOn} />
            </button>
            {signedIn ? (
              <button type="button" className="cine-signin" onClick={() => onDashboard?.()}>Dashboard</button>
            ) : (
              <button type="button" className="cine-signin" onClick={onSellerLogin}>Sign in</button>
            )}
            <button type="button" className="cine-getstarted" onClick={goCheckout}>Get Started</button>
          </div>
        </header>

        <div className="cine-main">
          <div className="cine-copy">
            <p className="cine-eyebrow">AW Tech Solutions</p>
            <h1 className="cine-h">
              <span className="cine-h-bold">SELL AI</span>
              <span className="cine-h-light">AGENTS.</span>
            </h1>
          </div>

          <AgentHeadVisual />
          <div className={`cine-agent${agentSpeaking ? ' is-speaking' : ''}${orbListening ? ' is-listening' : ''}`}>
            <button
              type="button"
              className={`cine-orb-btn${orbListening ? ' listening' : ''}`}
              onClick={() => setOrbTalkRequest((r) => r + 1)}
              aria-pressed={orbListening}
              aria-label={orbListening ? 'Stop listening to Ava — tap to turn the mic off' : 'Talk to Ava — tap the mic on, tap again to turn it off'}
              title={orbListening ? 'Listening… tap Ava again to stop' : 'Tap Ava to talk — mic on/off'}
            >
              <span className="cine-orb" aria-hidden="true">
                <span className="cine-orb-ring r2" />
                <span className="cine-orb-ring" />
                <span className="cine-orb-core" />
              </span>
            </button>
            <div className="cine-agent-id">
              <span className="cine-agent-name">Ava</span>
              <span className="cine-agent-role">AI assistant</span>
              <span className="cine-greet-2">Hi, I&rsquo;m Ava, the demo assistant. Talk to me — I&rsquo;ll show you how it works.</span>
              <button type="button" className="cine-talk-btn" onClick={openPanelTalk}>Talk to Ava</button>
              <a className="cine-talk-btn cine-demo-link" href="#/demo">View live demo dashboard</a>
              <span className="cine-orb-state" role="status" aria-live="polite">
                {orbListening ? '● Listening' : agentSpeaking ? '● Ava is speaking' : '● Ready — tap the orb to talk'}
              </span>
            </div>
            {orbError && <p className="voice-error" role="alert">{orbError}</p>}
          </div>
        </div>
      </section>

      <section className="cine-cards" aria-label="Get started options">
        <article className="cine-card">
          <p className="cine-card-eyebrow">Your brand. Your business.</p>
          <h2>Run agents under your name.</h2>
          <p>Your dashboard, your clients, your prices — powered by AW.</p>
          <button type="button" className="cine-link" onClick={goPricing}>
            Learn more <span aria-hidden="true">→</span>
          </button>
        </article>

        <article className="cine-card cine-card-centre">
          <span className="cine-badge" aria-hidden="true"><SparkleIcon /></span>
          <h2>
            Start selling agents
            <span className="dim">under your own brand.</span>
          </h2>
          <p>
            <span className="cine-fee-line">
              {feeText}
              {settings.foundingFeePkr !== null && settings.foundingFeePkr > 0 && settings.foundingFeePkr <= 5000 ? ` · ${settings.foundingLabel}` : ''}
            </span>
            <span>Unlimited agents and clients for a full year, worldwide.</span>
          </p>
          <button type="button" className="cine-cta" onClick={goCheckout}>Become a Seller</button>
          <a className="cine-wa" href={WA} target="_blank" rel="noreferrer">Questions? WhatsApp us</a>
        </article>

        <article className="cine-card">
          <p className="cine-card-eyebrow">Seller community — waitlist</p>
          <h2>Community opening soon.</h2>
          <p>It is not live yet, so we will not pretend otherwise. Join the waitlist and we will tell you when it opens. Until then, setup help comes direct from us.</p>
          <a className="cine-link" href="#/community">
            Join the waitlist <span aria-hidden="true">→</span>
          </a>
        </article>
      </section>


      <section className="cine-cards" aria-label="Capabilities">
        {(['ai-call-agents', 'website-chatbots', 'client-portal'] as const).map((slug) => {
          const page = MARKETING_PAGES[slug];
          return (
            <article className="cine-card" key={slug}>
              <p className="cine-card-eyebrow">{page.eyebrow}</p>
              <h2>{page.title}</h2>
              <p>{page.intro}</p>
              <a className="cine-link" href={`#/${slug}`}>Learn more <span aria-hidden="true">→</span></a>
            </article>
          );
        })}
      </section>

      <section className="cine-cards" aria-label="How it works and use cases">
        <article className="cine-card">
          <p className="cine-card-eyebrow">How it works</p>
          <h2>From sign-up to first client.</h2>
          <ol>
            {(MARKETING_PAGES['how-it-works'].sections[0].bullets ?? []).map((step) => (
              <li key={step}>{step.replace(/^\d+\.\s*/, '')}</li>
            ))}
          </ol>
          <a className="cine-link" href="#/how-it-works">See the full process <span aria-hidden="true">→</span></a>
        </article>
        <article className="cine-card">
          <p className="cine-card-eyebrow">Use cases</p>
          <h2>Built for businesses that live on enquiries.</h2>
          <ul>
            {(MARKETING_PAGES['use-cases'].sections[0].bullets ?? []).map((u) => <li key={u}>{u}</li>)}
          </ul>
          <a className="cine-link" href="#/use-cases">All use cases <span aria-hidden="true">→</span></a>
        </article>
        <article className="cine-card">
          <p className="cine-card-eyebrow">Honest status</p>
          <h2>What is live, what is Setup pending.</h2>
          <p>
            Live today: seller dashboard, agent and chatbot builders, browser test calls,
            client portals, landing pages and payment links. Setup pending: real phone
            calls/numbers, WhatsApp Business messaging, card (Stripe)/PayPal checkout and
            custom-domain routing — they switch on when their provider accounts connect.
          </p>
          <a className="cine-link" href="#/ai-integrations">Integration status <span aria-hidden="true">→</span></a>
        </article>
      </section>

      <section className="cine-cards" aria-label="Frequently asked questions">
        <article className="cine-card" style={{ gridColumn: '1 / -1' }}>
          <p className="cine-card-eyebrow">FAQ</p>
          <h2>Questions, answered plainly.</h2>
          {buildFaq(effectiveFee, effectivePhonePriceUsd(settings), effectiveDomainPriceUsd(settings)).slice(0, 6).map((item) => (
            <details key={item.q}>
              <summary>{item.q}</summary>
              <p>{item.a}</p>
            </details>
          ))}
          <a className="cine-link" href="#/faq">Read all questions <span aria-hidden="true">→</span></a>
        </article>
      </section>

      {(settings.landingHeadline?.trim() || settings.landingFeatures?.trim() || settings.landingFaq?.trim()) && (
        <section className="cine-cards" aria-label="More about the platform">
          {settings.landingHeadline?.trim() && (
            <article className="cine-card">
              <h2>{settings.landingHeadline.trim()}</h2>
            </article>
          )}
          {settings.landingFeatures?.trim() && (
            <article className="cine-card">
              <p className="cine-card-eyebrow">What you get</p>
              <ul>
                {settings.landingFeatures.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
            </article>
          )}
          {settings.landingFaq?.trim() && (
            <article className="cine-card">
              <p className="cine-card-eyebrow">Questions</p>
              {settings.landingFaq.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => (
                <p key={line}>{line}</p>
              ))}
            </article>
          )}
        </section>
      )}

      <div className="landing-footer-wrap">
        <SiteFooter onSignIn={onSellerLogin} supportEmail={settings.supportEmail?.trim() || null} />
      </div>

      <div className={`cine-panel-layer${panelOpen ? ' is-open' : ''}`} aria-hidden={!panelOpen}>
        <button
          type="button"
          className="cine-panel-scrim"
          aria-label="Close demo chat"
          tabIndex={panelOpen ? 0 : -1}
          onClick={() => setPanelOpen(false)}
        />
        <div className="cine-panel">
          <LandingDemoAgent
            settings={settings}
            onPlatformLead={onPlatformLead}
            open={panelOpen}
            setOpen={setPanelOpen}
            landingPanel
            soundOn={soundOn}
            onToggleSound={toggleSound}
            onSpeakingChange={duckPad}
            autoTalk={autoTalk}
            onAutoTalkDone={() => setAutoTalk(false)}
            talkToggleRequest={orbTalkRequest}
            onListeningChange={setOrbListening}
            onMicError={setOrbError}
          />
        </div>
      </div>
    </div>
  );
}
