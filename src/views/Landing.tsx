import { useCallback, useEffect, useRef, useState } from 'react';
import type { PlatformSettings } from '../lib/types';
import { COMPANY_NAME, PLATFORM_NAME, SUPPORT_WHATSAPP } from '../lib/config';
import LandingDemoAgent from '../components/LandingDemoAgent';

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
  const soundRef = useRef(false);
  const padRef = useRef<PadNodes | null>(null);

  const effectiveFee = settings.foundingFeePkr ?? settings.yearlyFeePkr;
  const feeText = `PKR ${effectiveFee.toLocaleString()}/year`;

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
      filter.frequency.value = 620;
      filter.Q.value = 0.4;
      filter.connect(master);
      master.connect(ctx.destination);

      // Slow filter drift so the pad breathes instead of sitting flat.
      const filterLfo = ctx.createOscillator();
      filterLfo.frequency.value = 0.05;
      const filterLfoGain = ctx.createGain();
      filterLfoGain.gain.value = 180;
      filterLfo.connect(filterLfoGain);
      filterLfoGain.connect(filter.frequency);
      filterLfo.start();

      // Gentle volume swell.
      const gainLfo = ctx.createOscillator();
      gainLfo.frequency.value = 0.07;
      const gainLfoGain = ctx.createGain();
      gainLfoGain.gain.value = 0.008;
      gainLfo.connect(gainLfoGain);
      gainLfoGain.connect(master.gain);
      gainLfo.start();

      const notes: Array<{ freq: number; type: OscillatorType; level: number }> = [
        { freq: 110, type: 'sine', level: 0.5 },
        { freq: 164.81, type: 'sine', level: 0.34 },
        { freq: 246.94, type: 'triangle', level: 0.2 },
        { freq: 329.63, type: 'sine', level: 0.14 },
      ];
      const oscs = notes.map((n) => {
        const osc = ctx.createOscillator();
        osc.type = n.type;
        osc.frequency.value = n.freq;
        const g = ctx.createGain();
        g.gain.value = n.level;
        osc.connect(g);
        g.connect(filter);
        osc.start();
        return osc;
      });

      master.gain.linearRampToValueAtTime(0.05, ctx.currentTime + 2.2);
      padRef.current = { ctx, master, oscs, lfos: [filterLfo, gainLfo] };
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
      pad.master.gain.linearRampToValueAtTime(speaking ? 0.02 : 0.05, t + 0.4);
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
            <p className="cine-eyebrow">AW White Label Hub</p>
            <h1 className="cine-h">
              <span className="cine-h-bold">SELL AI AGENTS.</span>
              <span className="cine-h-light">under your own brand.</span>
            </h1>
          </div>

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
            <button type="button" className="cine-greet-btn" onClick={openPanelTalk}>
              <span className="cine-greet-1">Hi, I&rsquo;m Ava.</span>
              <span className="cine-greet-2">Talk to me — I&rsquo;ll show you how it works.</span>
              <span className="cine-greet-hint">{orbListening ? 'Listening… tap Ava again to stop' : 'Tap Ava to talk — or tap here to chat'}</span>
            </button>
          </div>
        </div>
      </section>

      <section className="cine-cards" aria-label="Get started options">
        <article className="cine-card">
          <p className="cine-card-eyebrow">Live Demo</p>
          <h2>Talk to the demo agent</h2>
          <p>Ask Ava about fees, setup, selling.</p>
          <button type="button" className="cine-link" onClick={openPanelTalk}>
            Start talking <span aria-hidden="true">→</span>
          </button>
        </article>

        <article className="cine-card cine-card-centre">
          <span className="cine-badge" aria-hidden="true"><SparkleIcon /></span>
          <h2>
            Become a seller.
            <span className="dim">Your brand. Your clients.</span>
          </h2>
          <p>
            <span className="cine-fee-line">
              {feeText}
              {settings.foundingFeePkr !== null ? ` · ${settings.foundingLabel}` : ''}
            </span>
            <span>Unlimited agents, clients, your dashboard.</span>
          </p>
          <button type="button" className="cine-cta" onClick={goCheckout}>Become a Seller</button>
          <a className="cine-wa" href={WA} target="_blank" rel="noreferrer">Questions? WhatsApp us</a>
        </article>

        <article className="cine-card">
          <p className="cine-card-eyebrow">Pricing</p>
          <h2>One simple price</h2>
          <p>One yearly fee. Unlimited agents and clients.</p>
          <button type="button" className="cine-link" onClick={goPricing}>
            See pricing <span aria-hidden="true">→</span>
          </button>
        </article>
      </section>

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
          />
        </div>
      </div>
    </div>
  );
}
