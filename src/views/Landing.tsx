import { useState } from 'react';
import type { PlatformSettings } from '../lib/types';
import { COMPANY_NAME, PLATFORM_NAME, PLATFORM_TAGLINE, SUPPORT_WHATSAPP } from '../lib/config';
import LandingDemoAgent from '../components/LandingDemoAgent';

interface Props {
  onSellerLogin: () => void;
  onOwnerLogin: () => void;
  accent: string;
  brandName: string;
  settings: PlatformSettings;
  onPlatformLead: (name: string, phone: string, interest: string) => void;
}

const WA = `https://wa.me/${SUPPORT_WHATSAPP}?text=` + encodeURIComponent(`Assalam-o-Alaikum Wasif, mujhe ${PLATFORM_NAME} ka demo chahiye.`);

export default function Landing({ onSellerLogin, onOwnerLogin, accent, brandName, settings, onPlatformLead }: Props) {
  const [demoOpen, setDemoOpen] = useState(false);
  const effectiveFee = settings.foundingFeePkr ?? settings.yearlyFeePkr;
  const cheaperThanAfaq = effectiveFee < 99900;
  return (
    <div className="landing">
      <header className="topbar">
        <div className="brand-row">
          <img src="/logo.svg" alt={`${COMPANY_NAME} logo`} className="logo" />
          <div>
            <strong>{PLATFORM_NAME}</strong>
            <div className="muted small">by {COMPANY_NAME} · {PLATFORM_TAGLINE}</div>
          </div>
        </div>
        <div className="cta-row">
          <button className="btn ghost" onClick={onOwnerLogin}>Owner Login (Demo)</button>
          <button className="btn ghost" onClick={onSellerLogin}>Seller Login (Demo)</button>
        </div>
      </header>

      <section className="hero">
        <p className="eyebrow">Sellers ke liye — clients ke liye nahi</p>
        <h1>AI calling agents aur chatbots <span className="underline-accent">apne brand</span> se bechein.</h1>
        <p className="lead">
          Aap platform account lein, apna white-label dashboard milega. Aap salon, clinic,
          restaurant aur gym jaise businesses ko AI agents bechein — agent unki calls answer
          karega, booking lega aur website par chat karega. Platform hamara, brand aapka,
          clients aapke.
        </p>
        <div className="cta-row">
          <a className="btn primary" href={WA} target="_blank" rel="noreferrer">WhatsApp par Demo Maangein</a>
          <button className="btn" onClick={onSellerLogin}>Demo Dashboard Dekhein</button>
        </div>
        <p className="muted small">Phase 1 demo hai: dashboard, chatbot widget aur test-call simulation chalti hai. Asal phone calls Phase 2 mein telephony connect hone par chaleingi.</p>
      </section>

      <section className="card wide demo-agent-section">
        <p className="eyebrow">Live Demo Agent</p>
        <h2>Agent se khud baat karke dekhein</h2>
        <p className="lead">
          Neeche wala demo agent aapko batayega hamara kaam kya hai — seller kaise bante hain, fee kitni hai,
          agent kya karta hai. Salon, Clinic, Restaurant ya Gym demo mode chalayein to agent us business ki
          receptionist ban kar booking bhi leta hai. Koi signup nahi chahiye.
        </p>
        <div className="cta-row">
          <button className="btn primary big" onClick={() => setDemoOpen(true)}>Demo agent se baat karein</button>
          <a className="btn big ghost" href={WA} target="_blank" rel="noreferrer">WhatsApp par demo maangein</a>
        </div>
        <p className="muted small">
          Phase 2 mein aap apni website ka URL deinge aur agent khud demo bana dega — abhi demo agent hamari
          tayyar knowledge aur business demo modes se jawab deta hai. Ye hum saaf bata rahe hain, chhupa nahi rahe.
        </p>
      </section>

      <section className="steps">
        <h2>Kaise kaam karta hai</h2>
        <div className="grid3">
          <div className="card">
            <div className="step-num">1</div>
            <h3>Seller account lein</h3>
            <p>Saalana platform account par apna branded dashboard, landing page aur client portal milta hai. Saal bhar jitne clients aur agents banayein, platform fee ek hi hai.</p>
          </div>
          <div className="card">
            <div className="step-num">2</div>
            <h3>Apni API keys connect karein</h3>
            <p>LLM aur voice ki API keys aapki apni hoti hain — usage ka bill seedha aapke provider account par aata hai. AW Tech aapko free keys nahi deta, is liye aapki cost aapke control mein rehti hai.</p>
          </div>
          <div className="card">
            <div className="step-num">3</div>
            <h3>Businesses ko agent bechein</h3>
            <p>Har client ko alag portal milta hai. Aap apni monthly price khud set karte hain. Agent calls aur website chat se bookings lata hai — client khush, aapki monthly income pakki.</p>
          </div>
        </div>
      </section>

      <section className="niches">
        <h2>Kin businesses ko bech sakte hain</h2>
        <p className="muted">Jahan calls aur bookings se paisa banta hai, wahan agent bikta hai:</p>
        <div className="grid3">
          {[
            ['Restaurants', 'Phone orders, table booking, rush mein gum hone wale orders bachayein.'],
            ['Dental / Healthcare', 'Appointments, fees ke sawal, missed calls par follow-up.'],
            ['Real Estate', 'Property inquiries qualify karke agent ko lead bhejna.'],
            ['Home Services', 'Plumber, electrician, AC service — call par booking aur rates.'],
            ['Salons / Fitness', 'No-show kam karein, booking confirm karein, packages bechein.'],
            ['E-commerce', 'Order status, product sawal aur chat se lead capture.'],
            ['Professional Services', 'Law, accounting, consulting — pehli call aur appointment set karna.'],
          ].map(([title, body]) => (
            <div className="card" key={title}>
              <h3>{title}</h3>
              <p className="muted">{body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="model card wide">
        <h2>Seller model saaf hai</h2>
        <p className="fee-line">
          <strong>
            {settings.foundingFeePkr !== null ? `${settings.foundingLabel}: ` : ''}
            PKR {effectiveFee.toLocaleString()}/year
            {settings.foundingFeePkr !== null && <> (asal fee PKR {settings.yearlyFeePkr.toLocaleString()})</>}
            {cheaperThanAfaq ? ' — Afaq ke PKR 99,900/year se kam.' : '.'}
          </strong>{' '}
          Ek hi yearly charge, saal bhar unlimited agents aur clients. Ye fee platform owner ke
          dashboard se set hoti hai — jo yahan dikh raha hai, wahi asal fee hai.
        </p>
        <ul className="checklist">
          <li>Ek saalana platform fee — saal bhar jitne agents banayein, fee ek hi hai.</li>
          <li>LLM + voice usage aapki apni API keys se — kharcha aapka, control aapka. AW Tech free keys nahi deta.</li>
          <li>Phone number ${settings.phonePriceUsd}/month aur custom domain ${settings.domainPriceUsd}/month alag se, jab Phase 2 mein asal calls shuru hongi.</li>
          <li>Har seller ka data dusre seller se bilkul alag — ye platform ki bunyaad hai.</li>
        </ul>
        <a className="btn primary" href={WA} target="_blank" rel="noreferrer">Demo ke liye WhatsApp karein</a>
      </section>

      <footer className="footer">
        <p>{PLATFORM_NAME} by {COMPANY_NAME} (Phase 1 demo). Koi fake testimonial nahi, koi fake price nahi. Jo demo mein chal raha hai, wahi dikhaya gaya hai.</p>
      </footer>

      <LandingDemoAgent settings={settings} onPlatformLead={onPlatformLead} open={demoOpen} setOpen={setDemoOpen} />
    </div>
  );
}
