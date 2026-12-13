import { useEffect, useMemo, useState } from 'react';
import type { PlatformSettings } from '../lib/types';
import { effectiveYearlyFee, formatUsd } from '../lib/config';
import {
  LEGAL_PAGES, MARKETING_PAGES, buildFaq, incomeCalculator,
  type MarketingPage, type MarketingSlug,
} from '../lib/marketing';
import { SiteFooter, SiteHeader } from '../components/SiteChrome';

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
  const items = buildFaq(fee, settings.phonePriceUsd, settings.domainPriceUsd);
  return (
    <>
      <section className="pricing-intro">
        <span className="eyebrow-pill">FAQ</span>
        <h1 className="pricing-headline">Questions, answered plainly.</h1>
        <p className="pricing-para">
          One yearly plan at ${fee.toLocaleString('en-US')} USD, unlimited agents and clients.
          Anything not live yet is labelled Setup pending — here and everywhere else.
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
  const [clients, setClients] = useState(5);
  const [price, setPrice] = useState(599);
  const [usage, setUsage] = useState(25);
  const [withDomain, setWithDomain] = useState(true);
  const result = useMemo(() => incomeCalculator({
    clients,
    pricePerClient: price,
    yearlyFeeUsd: fee,
    numberPerClientUsd: settings.phonePriceUsd,
    usagePerClientUsd: usage,
    domainUsd: withDomain ? settings.domainPriceUsd : 0,
  }), [clients, price, usage, withDomain, fee, settings.phonePriceUsd, settings.domainPriceUsd]);

  return (
    <>
      <section className="pricing-intro">
        <span className="eyebrow-pill">Income calculator</span>
        <h1 className="pricing-headline">What could your client book earn?</h1>
        <p className="pricing-para">
          Example maths only — your prices and your market decide the real numbers.
          Costs are included: the ${fee.toLocaleString('en-US')} USD yearly platform fee,
          a ${settings.phonePriceUsd}/month number per client, your estimated usage,
          and the optional ${settings.domainPriceUsd}/month domain.
        </p>
      </section>
      <section className="pricing-card calculator-card" aria-label="Income calculator">
        <div className="calculator-inputs">
          <label>Clients
            <input type="number" min={0} max={10000} value={clients}
              onChange={(e) => setClients(Math.max(0, Number(e.target.value) || 0))} />
          </label>
          <label>You charge per client ($/month)
            <input type="number" min={0} max={100000} value={price}
              onChange={(e) => setPrice(Math.max(0, Number(e.target.value) || 0))} />
          </label>
          <label>Call/AI usage per client ($/month)
            <input type="number" min={0} max={100000} value={usage}
              onChange={(e) => setUsage(Math.max(0, Number(e.target.value) || 0))} />
          </label>
          <label className="calculator-check">
            <input type="checkbox" checked={withDomain} onChange={(e) => setWithDomain(e.target.checked)} />
            Include custom domain (${settings.domainPriceUsd}/month)
          </label>
        </div>
        <dl className="calculator-results">
          <div><dt>Monthly revenue</dt><dd>{formatUsd(Math.round(result.monthlyRevenue))}</dd></div>
          <div><dt>Monthly costs (incl. platform fee)</dt><dd>{formatUsd(Math.round(result.monthlyCosts))}</dd></div>
          <div><dt>Monthly profit</dt><dd>{formatUsd(Math.round(result.monthlyProfit))}</dd></div>
          <div><dt>Yearly profit</dt><dd>{formatUsd(Math.round(result.yearlyProfit))}</dd></div>
          <div><dt>Break-even</dt><dd>{result.breakEvenClients === null ? '—' : `${result.breakEvenClients} client${result.breakEvenClients === 1 ? '' : 's'}`}</dd></div>
        </dl>
        <p className="muted small">Illustrative only, not a guarantee of income. Phone usage varies by call volume; set your client markup to cover it.</p>
      </section>
    </>
  );
}

export default function Marketing(p: Props) {
  const fee = effectiveYearlyFee(p.settings);
  useEffect(() => { window.scrollTo(0, 0); }, [p.slug]);
  const page = MARKETING_PAGES[p.slug] ?? LEGAL_PAGES[p.slug];
  return (
    <div className="pricing-page">
      <SiteHeader {...p} />
      <main className="pricing-main">
        {p.slug === 'faq' ? <FaqBody settings={p.settings} />
          : p.slug === 'income-calculator' ? <CalculatorBody settings={p.settings} />
          : page ? <PageBody page={page} /> : null}
        <section className="pricing-cta">
          <p className="pricing-cta-fee">Annual Plan Fee · ${fee.toLocaleString('en-US')} USD · Billed annually</p>
          <h2>Start selling AI agents under your own brand.</h2>
          <button type="button" className="pill-btn black big" onClick={p.onGetStarted}>Get Started</button>
        </section>
      </main>
      <SiteFooter onSignIn={p.onSignIn} supportEmail={p.settings.supportEmail?.trim() || null} />
    </div>
  );
}
