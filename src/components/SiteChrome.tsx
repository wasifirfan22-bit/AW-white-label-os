import { useEffect, useState } from 'react';
import { COMPANY_NAME, PLATFORM_NAME, SUPPORT_WHATSAPP } from '../lib/config';

// Current-page marking (gap-hunt 2026-12-23av): header/footer links
// never carried aria-current, so screen-reader users got no "you
// are here". Derived from the hash the chrome links themselves set
// (canonical '#/pricing' form; query/trailing slash ignored), so
// callers need no new prop. Alias hashes simply mark nothing.
function useCurrentHash(): string {
  const read = () => (typeof window === 'undefined' ? '' : window.location.hash);
  const [hash, setHash] = useState(read);
  useEffect(() => {
    const onChange = () => setHash(read());
    onChange();
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return hash;
}

function ariaCurrent(href: string, hash: string): 'page' | undefined {
  const norm = (h: string) => h.split('?')[0].replace(/\/+$/, '').toLowerCase();
  return norm(href) !== '' && norm(href) === norm(hash) ? 'page' : undefined;
}

export const WA_LINK =
  `https://wa.me/${SUPPORT_WHATSAPP}?text=` +
  encodeURIComponent(`Hello Wasif, I have a question about ${PLATFORM_NAME}.`);

interface ChromeProps {
  onHome: () => void;
  onSignIn: () => void;
  onGetStarted: () => void;
  signedIn?: boolean;
  onDashboard?: () => void;
  supportEmail?: string | null;
}

const PRODUCT_LINKS: Array<[string, string]> = [
  ['White label', '#/white-label'],
  ['Platform overview', '#/platform-overview'],
  ['AI call agents', '#/ai-call-agents'],
  ['Website chatbots', '#/website-chatbots'],
  ['AI landing page', '#/ai-powered-landing-page'],
  ['Client portal', '#/client-portal'],
];
const PLATFORM_LINKS: Array<[string, string]> = [
  ['How it works', '#/how-it-works'],
  ['Use cases', '#/use-cases'],
  ['Voice library', '#/ai-voice-library'],
  ['Integrations', '#/ai-integrations'],
  ['Pricing', '#/pricing'],
];
const RESOURCE_LINKS: Array<[string, string]> = [
  ['Learn more', '#/learn-more'],
  ['Seller playbook', '#/playbook'],
  ['Sales resources', '#/sales-resources'],
  ['Affiliate', '#/affiliate'],
  ['Income calculator', '#/income-calculator'],
  ['Tutorials', '#/tutorials'],
  ['Help', '#/help'],
  ['Support', '#/support'],
  ['Community waitlist', '#/community'],
  ['FAQ', '#/faq'],
];
const LEGAL_LINKS: Array<[string, string]> = [
  ['Terms of Service', '#/terms'],
  ['Privacy Policy', '#/privacy'],
  ['Refund Policy', '#/refund-policy'],
  ['Cookie Policy', '#/cookie-policy'],
  ['Acceptable Use', '#/acceptable-use'],
  ['Data Processing', '#/data-processing'],
];

export function SiteHeader({ onHome, onSignIn, onGetStarted, signedIn, onDashboard }: ChromeProps) {
  const hash = useCurrentHash();
  return (
    <header className="pricing-header site-header">
      <button type="button" className="brand-row brand-btn" onClick={onHome} aria-label={`${PLATFORM_NAME} home`}>
        <img src="/logo.svg" alt={`${COMPANY_NAME} logo`} className="logo" />
        <strong>{PLATFORM_NAME}</strong>
      </button>
      <nav className="site-nav" aria-label="Main">
        <a className="site-nav-link" href="#/platform-overview" aria-current={ariaCurrent('#/platform-overview', hash)}>Platform</a>
        <a className="site-nav-link" href="#/ai-call-agents" aria-current={ariaCurrent('#/ai-call-agents', hash)}>Call agents</a>
        <a className="site-nav-link" href="#/website-chatbots" aria-current={ariaCurrent('#/website-chatbots', hash)}>Chatbots</a>
        <a className="site-nav-link" href="#/pricing" aria-current={ariaCurrent('#/pricing', hash)}>Pricing</a>
        <a className="site-nav-link" href="#/playbook" aria-current={ariaCurrent('#/playbook', hash)}>Playbook</a>
        <a className="site-nav-link" href="#/faq" aria-current={ariaCurrent('#/faq', hash)}>FAQ</a>
      </nav>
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
  );
}

function FooterGroup({ title, links, hash }: { title: string; links: Array<[string, string]>; hash: string }) {
  return (
    <nav aria-label={title}>
      <h3>{title}</h3>
      {links.map(([label, href]) => (
        <a key={href + label} className="footer-link" href={href} aria-current={ariaCurrent(href, hash)}>{label}</a>
      ))}
    </nav>
  );
}

export function SiteFooter({ onSignIn, supportEmail, signedIn, onDashboard }: Pick<ChromeProps, 'onSignIn' | 'supportEmail' | 'signedIn' | 'onDashboard'>) {
  // Owner-typed support email: only render a mailto when it is actually
  // email-shaped, otherwise the footer shows a dead/confusing link.
  const hash = useCurrentHash();
  const email = supportEmail?.trim() && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(supportEmail.trim())
    ? supportEmail.trim() : null;
  return (
    <footer className="pricing-footer site-footer">
      <div className="pricing-footer-grid site-footer-grid">
        <div>
          <div className="brand-row">
            <img src="/logo.svg" alt={`${COMPANY_NAME} logo`} className="logo" />
            <strong>{PLATFORM_NAME}</strong>
          </div>
          <p className="muted small">by {COMPANY_NAME} — Build • Automate • Grow</p>
          {signedIn && onDashboard
            ? <button type="button" className="footer-link" onClick={onDashboard}>Open Dashboard</button>
            : <button type="button" className="footer-link" onClick={onSignIn}>Seller Login</button>}
        </div>
        <FooterGroup title="Product" links={PRODUCT_LINKS} hash={hash} />
        <FooterGroup title="Platform" links={PLATFORM_LINKS} hash={hash} />
        <FooterGroup title="Resources" links={RESOURCE_LINKS} hash={hash} />
        <FooterGroup title="Legal" links={LEGAL_LINKS} hash={hash} />
        <div>
          <h3>Contact</h3>
          <a className="footer-link" href={WA_LINK} target="_blank" rel="noreferrer">WhatsApp: +{SUPPORT_WHATSAPP}</a>
          {email ? (
            <a className="footer-link" href={`mailto:${email}`}>{email}</a>
          ) : null}
        </div>
      </div>
      <p className="muted small" style={{ padding: '0 24px' }}>
        Honest status: real phone calls, WhatsApp Business messaging, Safepay card
        checkout and custom-domain routing are Setup pending until their provider accounts
        are connected. Browser test calls, chatbots, client portals and payment links work today.
      </p>
      <div className="pricing-footer-bar">
        <span>© {new Date().getFullYear()} {COMPANY_NAME}. All rights reserved.</span>
      </div>
    </footer>
  );
}
