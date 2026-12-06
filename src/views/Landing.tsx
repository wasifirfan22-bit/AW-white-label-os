import type { PlatformSettings } from '../lib/types';
import { COMPANY_NAME, PLATFORM_NAME, SUPPORT_WHATSAPP } from '../lib/config';
import LandingDemoAgent from '../components/LandingDemoAgent';

interface Props {
  onSellerLogin: () => void;
  accent: string;
  brandName: string;
  settings: PlatformSettings;
  onPlatformLead: (name: string, phone: string, interest: string) => void;
}

const WA = `https://wa.me/${SUPPORT_WHATSAPP}?text=` + encodeURIComponent(`Assalam-o-Alaikum Wasif, mujhe ${PLATFORM_NAME} ka demo chahiye.`);

const NICHES = ['Restaurants', 'Dental / Healthcare', 'Real Estate', 'Home Services', 'Salons / Fitness', 'E-commerce', 'Professional Services'];

export default function Landing({ onSellerLogin, settings, onPlatformLead }: Props) {
  const effectiveFee = settings.foundingFeePkr ?? settings.yearlyFeePkr;
  return (
    <div className="landing">
      <header className="topbar landing-top">
        <div className="brand-row">
          <img src="/logo.svg" alt={`${COMPANY_NAME} logo`} className="logo" />
          <strong>{PLATFORM_NAME}</strong>
        </div>
        <button className="btn ghost" onClick={onSellerLogin}>Seller Login</button>
      </header>

      <section className="landing-hero">
        <div className="hero-copy fade-up">
          <p className="eyebrow">Sellers ke liye</p>
          <h1>AI agents bechein, apne brand se.</h1>
          <p className="hero-sub">Salon, clinic, restaurant — har business ko AI agent dein jo calls aur bookings sambhale.</p>
          <div className="cta-row">
            <a className="btn primary big" href={WA} target="_blank" rel="noreferrer">WhatsApp par Demo</a>
            <button className="btn big ghost" onClick={onSellerLogin}>Dashboard Dekhein</button>
          </div>
          <p className="fee-chip">
            {settings.foundingFeePkr !== null ? `${settings.foundingLabel}: ` : ''}
            <strong>PKR {effectiveFee.toLocaleString()}/year</strong>
            {settings.foundingFeePkr !== null && <> · asal fee PKR {settings.yearlyFeePkr.toLocaleString()}</>}
            {' '}— saal bhar unlimited agents aur clients.
          </p>
          <p className="muted small">API keys aapki apni · Asal phone calls Phase 2 mein · Demo mein test-call simulation hai.</p>
        </div>
        <div className="hero-agent fade-up">
          <LandingDemoAgent settings={settings} onPlatformLead={onPlatformLead} open setOpen={() => {}} inline />
        </div>
      </section>

      <section className="landing-steps fade-up">
        <div className="step-line"><span className="step-num">1</span><p><strong>Account lein</strong> — apna branded dashboard milta hai.</p></div>
        <div className="step-line"><span className="step-num">2</span><p><strong>Keys connect karein</strong> — usage aapke provider account par bill hota hai.</p></div>
        <div className="step-line"><span className="step-num">3</span><p><strong>Agent bechein</strong> — har client ko alag portal, price aapki marzi.</p></div>
      </section>

      <section className="landing-niches fade-up">
        <p className="eyebrow">Kin businesses ko bech sakte hain</p>
        <div className="niche-row">
          {NICHES.map((n) => <span className="niche-chip" key={n}>{n}</span>)}
        </div>
      </section>

      <footer className="footer landing-footer">
        <span>{PLATFORM_NAME} · by {COMPANY_NAME}</span>
        <a href={WA} target="_blank" rel="noreferrer">WhatsApp: +{SUPPORT_WHATSAPP}</a>
      </footer>
    </div>
  );
}
