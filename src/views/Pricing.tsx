import { useEffect, useState } from 'react';
import type { PlatformSettings } from '../lib/types';
import { loadCheckoutPaymentDetails } from '../lib/realData';
import { isRealMode } from '../lib/supabase';
import { saneUsdFee } from '../lib/config';
import { COMPANY_NAME, PLATFORM_NAME, SUPPORT_WHATSAPP, effectiveYearlyFee } from '../lib/config';

interface Props {
  settings: PlatformSettings;
  onSignIn: () => void;
  onGetStarted: () => void;
  onHome: () => void;
  signedIn?: boolean;
  onDashboard?: () => void;
}

const WA = `https://wa.me/${SUPPORT_WHATSAPP}?text=` + encodeURIComponent(`Hello Wasif, I have a question about ${PLATFORM_NAME} pricing.`);

const INCLUDED = [
  'White-label dashboard',
  'AI agent builder',
  'Chatbot builder',
  'Client portal',
  'Your own branding',
  'Pricing controls',
  'Knowledge base',
  'Support chat',
  'Test links',
  'Lead capture',
  'Prospects tracker',
  'Platform updates',
];

export default function Pricing({ settings, onSignIn, onGetStarted, onHome, signedIn, onDashboard }: Props) {
  const fee = effectiveYearlyFee(settings);
  const supportEmail = settings.supportEmail?.trim() ? settings.supportEmail.trim() : null;
  // Bank transfer is only promised when the owner has actually set the
  // receiving details; until then the copy stays neutral (no invented details).
  // Bank details no longer ride in public settings (delta20); ask the
  // narrow checkout RPC whether bank transfer is actually set up, so
  // pricing never promises what checkout cannot show (or vice versa).
  const [checkoutBank, setCheckoutBank] = useState<boolean | null>(null);
  useEffect(() => {
    if (!isRealMode) return;
    let cancelled = false;
    loadCheckoutPaymentDetails().then((d) => {
      if (!cancelled && d) setCheckoutBank(Boolean(d.iban?.trim() || (d.bankName?.trim() && d.accountTitle?.trim())));
    }).catch(() => { /* neutral copy stays */ });
    return () => { cancelled = true; };
  }, []);
  const hasBankDetails = checkoutBank ?? Boolean(settings.iban?.trim() || (settings.bankName?.trim() && settings.accountTitle?.trim()));

  return (
    <div className="pricing-page">
      <header className="pricing-header">
        <button type="button" className="brand-row brand-btn" onClick={onHome} aria-label={`${PLATFORM_NAME} home`}>
          <img src="/logo.svg" alt={`${COMPANY_NAME} logo`} className="logo" />
          <strong>{PLATFORM_NAME}</strong>
        </button>
        <div className="row-actions">
          {signedIn && onDashboard ? (
            <button type="button" className="pill-btn black" onClick={onDashboard}>Dashboard</button>
          ) : (
            <>
              <button type="button" className="pill-btn outline" onClick={onSignIn}>Sign in</button>
              <button type="button" className="pill-btn black" onClick={onGetStarted}>Get Started</button>
            </>
          )}
        </div>
      </header>

      <main className="pricing-main">
        <section className="pricing-intro">
          <span className="eyebrow-pill">Pricing</span>
          <h1 className="pricing-headline">One plan. Your brand.<br />Your clients.</h1>
          <p className="pricing-para">
            {PLATFORM_NAME} gives you a complete white-label platform to build and sell AI agents
            under your own name. One yearly fee in US dollars covers your dashboard, your agents and your clients — sell to businesses in the US, UK, Dubai/UAE and worldwide, under your own brand. Your clients are billed in US dollars (USD).
          </p>
          <p className="pricing-para">
            You set the prices your clients pay. We keep the platform running, updated and ready
            to sell — so you can focus on signing clients, not building software.
          </p>
        </section>

        <section className="pricing-split" aria-label="Annual plan">
          <div className="pricing-fee-panel">
            <p className="pricing-fee-label">Annual Plan Fee</p>
            <p className="pricing-fee-amount">${fee.toLocaleString()}</p>
            <p className="pricing-fee-note">USD, billed annually. Card (Stripe) and PayPal checkout are Setup pending. {hasBankDetails ? 'Bank transfer (USD) is available now; the receiving details are shown at checkout.' : 'Payment details are confirmed with you at checkout before you pay.'}</p>
            {settings.foundingFeePkr !== null && (
              <p className="pricing-fee-sub">
                {settings.foundingLabel} · Regular fee ${(saneUsdFee(settings.yearlyFeePkr) ?? fee).toLocaleString()}
              </p>
            )}
            <p className="pricing-fee-sub">Unlimited agents and clients for a full year.</p>
          </div>
          <div className="pricing-included-panel">
            <h2 className="pricing-included-title">Everything included</h2>
            <ul className="tick-grid">
              {INCLUDED.map((item) => (
                <li key={item}><span className="tick" aria-hidden="true">✓</span>{item}</li>
              ))}
            </ul>
          </div>
        </section>

        <section className="pricing-card pricing-byok">
          <span className="eyebrow-pill">Your keys, your usage</span>
          <h2>Platform AI included — your own key optional</h2>
          <p>
            Your agents run on the platform&apos;s AI, included in the yearly fee. If you prefer,
            connect your own Gemini API key in Settings: it is stored encrypted on the server
            (never in the browser) and usage is then billed directly to your provider account,
            so your running costs stay fully under your control. Voice provider keys are
            Setup pending until real calls launch.
          </p>
        </section>

        <section className="pricing-infra" aria-label="Optional infrastructure">
          <div className="pricing-card">
            <h2>Phone numbers</h2>
            <p className="pricing-infra-price">${settings.phonePriceUsd}<span>/month</span></p>
            <p className="muted">Per number, billed separately when real phone calls are connected for your clients (Setup pending until telephony keys are connected).</p>
          </div>
          <div className="pricing-card">
            <h2>Custom domain</h2>
            <p className="pricing-infra-price">${settings.domainPriceUsd}<span>/month</span></p>
            <p className="muted">Run your seller pages on your own domain, billed separately from the annual plan.</p>
          </div>
        </section>

        <section className="pricing-cta">
          <p className="pricing-cta-fee">Annual Plan Fee · ${fee.toLocaleString()} · Billed annually</p>
          <h2>Start selling AI agents under your own brand.</h2>
          <button type="button" className="pill-btn black big" onClick={onGetStarted}>Get Started</button>
        </section>
      </main>

      <footer className="pricing-footer">
        <div className="pricing-footer-grid">
          <div>
            <div className="brand-row">
              <img src="/logo.svg" alt={`${COMPANY_NAME} logo`} className="logo" />
              <strong>{PLATFORM_NAME}</strong>
            </div>
            <p className="muted small">by {COMPANY_NAME}</p>
          </div>
          <nav aria-label="Product">
            <h3>Product</h3>
            <button type="button" className="footer-link" onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}>Pricing</button>
            <button type="button" className="footer-link" onClick={onSignIn}>Seller Login</button>
          </nav>
          <nav aria-label="Legal">
            <h3>Legal</h3>
            <a className="footer-link" href={WA} target="_blank" rel="noreferrer">Terms on request</a>
            <a className="footer-link" href={WA} target="_blank" rel="noreferrer">Privacy on request</a>
          </nav>
          <div>
            <h3>Contact</h3>
            <a className="footer-link" href={WA} target="_blank" rel="noreferrer">WhatsApp: +{SUPPORT_WHATSAPP}</a>
            {supportEmail && (
              <a className="footer-link" href={`mailto:${supportEmail}`}>{supportEmail}</a>
            )}
          </div>
        </div>
        <div className="pricing-footer-bar">
          <span>© {new Date().getFullYear()} {COMPANY_NAME}. All rights reserved.</span>
        </div>
      </footer>
    </div>
  );
}
