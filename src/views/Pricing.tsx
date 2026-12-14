import { useEffect, useState } from 'react';
import type { PlatformSettings } from '../lib/types';
import { loadCheckoutPaymentDetails } from '../lib/realData';
import { isRealMode } from '../lib/supabase';
import { saneUsdFee } from '../lib/config';
import { PLATFORM_NAME, effectiveYearlyFee } from '../lib/config';
import { SiteFooter, SiteHeader } from '../components/SiteChrome';

interface Props {
  settings: PlatformSettings;
  onSignIn: () => void;
  onGetStarted: () => void;
  onHome: () => void;
  signedIn?: boolean;
  onDashboard?: () => void;
}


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
      <SiteHeader onHome={onHome} onSignIn={onSignIn} onGetStarted={onGetStarted} signedIn={signedIn} onDashboard={onDashboard} />

      <main className="pricing-main">
        <section className="pricing-intro">
          <span className="eyebrow-pill">Pricing</span>
          <h1 className="pricing-headline">One plan. Your brand.<br />Your clients.</h1>
          <p className="pricing-para">
            Build and sell AI agents under your own name. One yearly USD fee covers your
            dashboard, agents and clients — unlimited, worldwide. You set your client prices.
          </p>
        </section>

        <section className="pricing-split" aria-label="Annual plan">
          <div className="pricing-fee-panel">
            <p className="pricing-fee-label">Annual Plan Fee</p>
            <p className="pricing-fee-amount">${fee.toLocaleString()}</p>
            <p className="pricing-fee-note">USD, billed annually. Card (Stripe) and PayPal: Setup pending. {hasBankDetails ? 'Bank transfer (USD) available — details at checkout.' : 'Payment details are confirmed with you at checkout before you pay.'}</p>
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
            Platform AI is included in the yearly fee. Or connect your own Gemini key in
            Settings — stored encrypted on the server (never in the browser), billed to your
            provider account. Voice keys: Setup pending.
          </p>
        </section>

        <section className="pricing-infra" aria-label="Optional infrastructure">
          <div className="pricing-card">
            <h2>Phone numbers</h2>
            <p className="pricing-infra-price">${settings.phonePriceUsd}<span>/month</span></p>
            <p className="muted">Per number, billed separately. Setup pending until telephony keys connect.</p>
          </div>
          <div className="pricing-card">
            <h2>Custom domain</h2>
            <p className="pricing-infra-price">${settings.domainPriceUsd}<span>/month</span></p>
            <p className="muted">Your seller pages on your own domain, billed separately.</p>
          </div>
        </section>

        <section className="pricing-card marketing-card">
          <h2>Do the maths, then ask anything</h2>
          <p>Example earnings with costs included, or read the FAQ.</p>
          <div className="row-actions">
            <a className="pill-btn outline" href="#/income-calculator">Income calculator</a>
            <a className="pill-btn outline" href="#/faq">Read the FAQ</a>
          </div>
        </section>

        <section className="pricing-cta">
          <p className="pricing-cta-fee">Annual Plan Fee · ${fee.toLocaleString()} · Billed annually</p>
          <h2>Start selling AI agents under your own brand.</h2>
          <button type="button" className="pill-btn black big" onClick={onGetStarted}>Get Started</button>
        </section>
      </main>

      <SiteFooter onSignIn={onSignIn} supportEmail={supportEmail} />
    </div>
  );
}
