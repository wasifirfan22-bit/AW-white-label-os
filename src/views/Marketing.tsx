import { useEffect, useMemo, useState } from 'react';
import type { PlatformSettings } from '../lib/types';
import { SUPPORT_WHATSAPP, effectiveDomainPriceUsd, effectivePhonePriceUsd, effectiveYearlyFee, formatPkr, formatUsd, yearlyFeeIsFallback } from '../lib/config';
import {
  LEGAL_PAGES, MARKETING_PAGES, applyPageSeo, buildFaq, incomeCalculator,
  resolveMarketingSlug, seoForSlug,
  type MarketingPage, type MarketingSlug,
} from '../lib/marketing';
import { TUTORIAL_VIDEOS, TutorialVideo } from '../components/TutorialVideo';
import { SiteFooter, SiteHeader } from '../components/SiteChrome';
import { calculatorNumber } from '../lib/publicFlowGuard';

interface Props {
  slug: MarketingSlug;
  settings: PlatformSettings;
  onHome: () => void;
  onSignIn: () => void;
  onGetStarted: () => void;
  signedIn?: boolean;
  onDashboard?: () => void;
}

function PageBody({ page }: { page: MarketingPage }) {
  return (
    <>
      <section className="pricing-intro">
        <span className="eyebrow-pill">{page.eyebrow}</span>
        <h1 className="pricing-headline">{page.title}</h1>
        <p className="pricing-para">{page.intro}</p>
      </section>
      {page.sections.map((s) => (
        <section key={s.heading} className="pricing-card marketing-card">
          <h2>{s.heading}</h2>
          {s.body ? <p>{s.body}</p> : null}
          {s.bullets ? (
            <ul className="marketing-bullets">
              {s.bullets.map((b) => <li key={b}><span className="tick" aria-hidden="true">✓</span>{b}</li>)}
            </ul>
          ) : null}
        </section>
      ))}
    </>
  );
}

function FaqBody({ settings }: { settings: PlatformSettings }) {
  const fee = effectiveYearlyFee(settings);
  const items = buildFaq(fee, effectivePhonePriceUsd(settings), effectiveDomainPriceUsd(settings), yearlyFeeIsFallback(settings));
  return (
    <>
      <section className="pricing-intro">
        <span className="eyebrow-pill">FAQ</span>
        <h1 className="pricing-headline">Questions, answered plainly.</h1>
        <p className="pricing-para">
          One yearly plan at {formatPkr(fee)}/year in Pakistani rupees{yearlyFeeIsFallback(settings) ? ' (indicative — final fee confirmed at checkout)' : ''}, unlimited agents and clients.
          Anything not live yet is labelled Setup pending.
        </p>
      </section>
      <section className="faq-list" aria-label="Frequently asked questions">
        {items.map((item) => (
          <details key={item.q} className="faq-item">
            <summary>{item.q}</summary>
            <p>{item.a}</p>
          </details>
        ))}
      </section>
    </>
  );
}

function CalculatorBody({ settings }: { settings: PlatformSettings }) {
  const fee = effectiveYearlyFee(settings);
  const [clientsRaw, setClientsRaw] = useState('5');
  const [priceRaw, setPriceRaw] = useState('599');
  const [usageRaw, setUsageRaw] = useState('25');
  const clients = calculatorNumber(clientsRaw, 10000, true);
  const price = calculatorNumber(priceRaw, 100000);
  const usage = calculatorNumber(usageRaw, 100000);
  const [withDomain, setWithDomain] = useState(true);
  const result = useMemo(() => incomeCalculator({
    clients,
    pricePerClient: price,
    yearlyFeePkr: fee,
    numberPerClientUsd: effectivePhonePriceUsd(settings),
    usagePerClientUsd: usage,
    domainUsd: withDomain ? effectiveDomainPriceUsd(settings) : 0,
  }), [clients, price, usage, withDomain, fee, settings]);

  return (
    <>
      <section className="pricing-intro">
        <span className="eyebrow-pill">Income calculator</span>
        <h1 className="pricing-headline">What could your client book earn?</h1>
        <p className="pricing-para">
          Example maths only, in US dollars for your client pricing. USD costs included:
          ${effectivePhonePriceUsd(settings)}/month number per client, usage, and the optional
          ${effectiveDomainPriceUsd(settings)}/month domain. The AW platform fee is
          {formatPkr(fee)}/year in Pakistani rupees and is shown separately below —
          it is not mixed into these USD totals.
        </p>
      </section>
      <section className="pricing-card calculator-card" aria-label="Income calculator">
        <div className="calculator-inputs">
          <label>Clients
            <input type="number" min={0} max={10000} value={clientsRaw} inputMode="numeric"
              onChange={(e) => {
                const clamped = Math.min(10000, Math.max(0, Math.floor(Number(e.target.value) || 0)));
                setClientsRaw(e.target.value === '' ? '' : String(clamped));
              }} />
          </label>
          <label>You charge per client ($/month)
            <input type="number" min={0} max={100000} step="0.01" value={priceRaw} inputMode="decimal"
              onChange={(e) => {
                const clamped = Math.min(100000, Math.max(0, Number(e.target.value) || 0));
                setPriceRaw(e.target.value === '' || e.target.value.endsWith('.') ? e.target.value : String(clamped));
              }} />
          </label>
          <label>Call/AI usage per client ($/month)
            <input type="number" min={0} max={100000} step="0.01" value={usageRaw} inputMode="decimal"
              onChange={(e) => {
                const clamped = Math.min(100000, Math.max(0, Number(e.target.value) || 0));
                setUsageRaw(e.target.value === '' || e.target.value.endsWith('.') ? e.target.value : String(clamped));
              }} />
          </label>
          <label className="calculator-check">
            <input type="checkbox" checked={withDomain} onChange={(e) => setWithDomain(e.target.checked)} />
            Include custom domain (${effectiveDomainPriceUsd(settings)}/month)
          </label>
        </div>
        <dl className="calculator-results">
          <div><dt>Monthly revenue</dt><dd>{formatUsd(Math.round(result.monthlyRevenue))}</dd></div>
          <div><dt>Monthly USD costs (excl. PKR platform fee)</dt><dd>{formatUsd(Math.round(result.monthlyCosts))}</dd></div>
          <div><dt>Monthly profit before PKR platform fee</dt><dd>{formatUsd(Math.round(result.monthlyProfit))}</dd></div>
          <div><dt>Yearly profit before PKR platform fee</dt><dd>{formatUsd(Math.round(result.yearlyProfit))}</dd></div>
          <div><dt>Break-even</dt><dd>{result.breakEvenClients === null ? '—' : `${result.breakEvenClients} client${result.breakEvenClients === 1 ? '' : 's'}`}</dd></div>
        </dl>
        <p className="muted small">Platform fee: {formatPkr(fee)}/year{yearlyFeeIsFallback(settings) ? ' (indicative — final fee confirmed at checkout)' : ''} (PKR, paid by bank transfer). Illustrative only — not a guarantee of income.</p>
      </section>
    </>
  );
}

export default function Marketing(p: Props) {
  const fee = effectiveYearlyFee(p.settings);
  const slug = resolveMarketingSlug(p.slug) ?? p.slug;
  useEffect(() => { window.scrollTo(0, 0); applyPageSeo(seoForSlug(slug)); }, [slug]);
  const page = MARKETING_PAGES[slug] ?? LEGAL_PAGES[slug];
  const wa = `https://wa.me/${SUPPORT_WHATSAPP}?text=` + encodeURIComponent(
    slug === 'community' ? 'Community waitlist — please add me.' : 'Hello Wasif, I need help with AW White Label Hub.',
  );
  return (
    <div className="pricing-page">
      <SiteHeader {...p} />
      <main className="pricing-main">
        {slug === 'faq' ? <FaqBody settings={p.settings} />
          : slug === 'income-calculator' ? <CalculatorBody settings={p.settings} />
          : page ? <PageBody page={page} /> : (
            <section className="pricing-intro">
              <span className="eyebrow-pill">Not found</span>
              <h1 className="pricing-headline">That page does not exist.</h1>
              <p className="pricing-para">The link may be old or mistyped. Start from pricing or the FAQ instead.</p>
              <div className="row-actions">
                <a className="pill-btn outline" href="#/pricing">Pricing</a>
                <a className="pill-btn outline" href="#/faq">Read the FAQ</a>
              </div>
            </section>
          )}
        {slug === 'tutorials' && (
          <section className="pricing-card marketing-card" aria-label="Tutorial videos">
            <h2>Watch the tutorials</h2>
            {TUTORIAL_VIDEOS.map((v) => <TutorialVideo key={v.id} id={v.id} compact />)}
          </section>
        )}
        {(slug === 'support' || slug === 'help' || slug === 'community') && (
          <section className="pricing-card marketing-card">
            <h2>{slug === 'community' ? 'Join the waitlist on WhatsApp' : 'Message us on WhatsApp'}</h2>
            <p>{slug === 'community'
              ? 'One message adds you to the waitlist. We will only message you when the community opens.'
              : 'Include your account email and a screenshot if something looks wrong.'}</p>
            <div className="row-actions">
              <a className="pill-btn black" href={wa} target="_blank" rel="noreferrer">WhatsApp us</a>
              <a className="pill-btn outline" href="#/faq">Read the FAQ</a>
              <a className="pill-btn outline" href="#/tutorials">Tutorials</a>
            </div>
          </section>
        )}
        {(slug === 'learn-more' || slug === 'sales-resources' || slug === 'playbook') && (
          <section className="pricing-card marketing-card">
            <h2>Keep exploring</h2>
            <div className="row-actions">
              {slug !== 'playbook' && <a className="pill-btn outline" href="#/playbook">Seller playbook</a>}
              <a className="pill-btn outline" href="#/income-calculator">Income calculator</a>
              <a className="pill-btn outline" href="#/pricing">Pricing</a>
            </div>
          </section>
        )}
        <section className="pricing-cta">
          <p className="pricing-cta-fee">Annual Plan Fee · {formatPkr(fee)}{yearlyFeeIsFallback(p.settings) ? ' (indicative)' : ''} · Billed annually</p>
          <h2>Start selling AI agents under your own brand.</h2>
          {p.signedIn && p.onDashboard
            ? <button type="button" className="pill-btn black big" onClick={p.onDashboard}>Open Dashboard</button>
            : <button type="button" className="pill-btn black big" onClick={p.onGetStarted}>Get Started</button>}
        </section>
      </main>
      <SiteFooter onSignIn={p.onSignIn} signedIn={p.signedIn} onDashboard={p.onDashboard} supportEmail={p.settings.supportEmail?.trim() || null} />
    </div>
  );
}
