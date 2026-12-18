import { useEffect, useState } from 'react';
import type { PlatformSettings } from '../lib/types';
import { loadCheckoutPaymentDetails } from '../lib/realData';
import { isRealMode } from '../lib/supabase';
import { PLATFORM_NAME, effectiveDomainPriceUsd, effectivePhonePriceUsd, effectiveYearlyFee, formatPkr, sanePkrFee } from '../lib/config';
import { applyPageSeo, buildFaq } from '../lib/marketing';
import { SiteFooter, SiteHeader } from '../components/SiteChrome';

interface Props {
  settings: PlatformSettings;
  onSignIn: () => void;
  onGetStarted: () => void;
  onHome: () => void;
  signedIn?: boolean;
  onDashboard?: () => void;
}


// Only what actually ships today. Setup-pending items (real phone
// numbers, WhatsApp Business, card checkout, custom-domain routing)
// are named separately below — never dressed up as included-and-live.
const INCLUDED = [
  'White-label dashboard',
  'AI agent builder',
  'Chatbot builder',
  'Client portal',
  'Your own branding',
  'Seller landing page with demo builder',
  'Pricing controls',
  'Knowledge base',
  'Support chat',
  'Test links',
  'Lead capture',
  'Prospects tracker',
  'Referral link',
  'CSV export (leads & contacts)',
  'Tutorial videos',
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
  useEffect(() => {
    applyPageSeo({ title: 'Pricing — AW White Label Hub', description: 'One yearly PKR plan: unlimited agents and clients under your own brand. Optional phone number and domain extras billed separately; Setup-pending items labelled honestly.' });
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
            Build and sell AI agents under your own name. One yearly fee in Pakistani rupees covers your
            dashboard, agents and clients — unlimited, worldwide. You set your client prices.
          </p>
        </section>

        <section className="pricing-split" aria-label="Annual plan">
          <div className="pricing-fee-panel">
            <p className="pricing-fee-label">Annual Plan Fee</p>
            <p className="pricing-fee-amount">{formatPkr(fee)}</p>
            <p className="pricing-fee-note">Pakistani rupees, billed annually. Pay by normal bank transfer to the IBAN shown at checkout, upload your payment screenshot, and your account activates only after owner verification. {hasBankDetails ? 'Bank transfer details are shown at checkout.' : 'Payment details are confirmed with you at checkout before you pay.'}</p>
            {sanePkrFee(settings.foundingFeePkr) !== null && (
              <p className="pricing-fee-sub">
                {settings.foundingLabel} · Regular fee {formatPkr(sanePkrFee(settings.yearlyFeePkr) ?? fee)}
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
            <p className="pricing-infra-price">${effectivePhonePriceUsd(settings)}<span>/month</span></p>
            <p className="muted">Per number, billed separately. Setup pending until telephony keys connect.</p>
          </div>
          <div className="pricing-card">
            <h2>Custom domain</h2>
            <p className="pricing-infra-price">${effectiveDomainPriceUsd(settings)}<span>/month</span></p>
            <p className="muted">Your seller pages on your own domain, billed separately. Domain routing is Setup pending until switched on for your account.</p>
          </div>
        </section>

        <section className="pricing-card marketing-card" aria-label="Pricing questions">
          <h2>Affiliate, domain, support &amp; export</h2>
          {buildFaq(fee, effectivePhonePriceUsd(settings), effectiveDomainPriceUsd(settings))
            .filter((item) => /affiliate|custom domain|support hours|export|Setup pending/i.test(item.q))
            .map((item) => (
              <details key={item.q} className="faq-item">
                <summary>{item.q}</summary>
                <p>{item.a}</p>
              </details>
            ))}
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
          <p className="pricing-cta-fee">Annual Plan Fee · {formatPkr(fee)} · Billed annually</p>
          <h2>Start selling AI agents under your own brand.</h2>
          <button type="button" className="pill-btn black big" onClick={onGetStarted}>Get Started</button>
        </section>
      </main>

      <SiteFooter onSignIn={onSignIn} supportEmail={supportEmail} />
    </div>
  );
}
