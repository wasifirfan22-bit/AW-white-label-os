import { COMPANY_NAME, PLATFORM_NAME, SUPPORT_WHATSAPP } from '../lib/config';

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
  return (
    <header className="pricing-header site-header">
      <button type="button" className="brand-row brand-btn" onClick={onHome} aria-label={`${PLATFORM_NAME} home`}>
        <img src="/logo.svg" alt={`${COMPANY_NAME} logo`} className="logo" />
        <strong>{PLATFORM_NAME}</strong>
      </button>
      <nav className="site-nav" aria-label="Main">
        <a className="site-nav-link" href="#/platform-overview">Platform</a>
        <a className="site-nav-link" href="#/ai-call-agents">Call agents</a>
        <a className="site-nav-link" href="#/website-chatbots">Chatbots</a>
        <a className="site-nav-link" href="#/demo">Live demo</a>
        <a className="site-nav-link" href="#/pricing">Pricing</a>
        <a className="site-nav-link" href="#/playbook">Playbook</a>
        <a className="site-nav-link" href="#/faq">FAQ</a>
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

function FooterGroup({ title, links }: { title: string; links: Array<[string, string]> }) {
  return (
    <nav aria-label={title}>
      <h3>{title}</h3>
      {links.map(([label, href]) => (
        <a key={href + label} className="footer-link" href={href}>{label}</a>
      ))}
    </nav>
  );
}

export function SiteFooter({ onSignIn, supportEmail }: Pick<ChromeProps, 'onSignIn' | 'supportEmail'>) {
  return (
    <footer className="pricing-footer site-footer">
      <div className="pricing-footer-grid site-footer-grid">
        <div>
          <div className="brand-row">
            <img src="/logo.svg" alt={`${COMPANY_NAME} logo`} className="logo" />
            <strong>{PLATFORM_NAME}</strong>
          </div>
          <p className="muted small">by {COMPANY_NAME} — Build • Automate • Grow</p>
          <button type="button" className="footer-link" onClick={onSignIn}>Seller Login</button>
        </div>
        <FooterGroup title="Product" links={PRODUCT_LINKS} />
        <FooterGroup title="Platform" links={PLATFORM_LINKS} />
        <FooterGroup title="Resources" links={RESOURCE_LINKS} />
        <FooterGroup title="Legal" links={LEGAL_LINKS} />
        <div>
          <h3>Contact</h3>
          <a className="footer-link" href={WA_LINK} target="_blank" rel="noreferrer">WhatsApp: +{SUPPORT_WHATSAPP}</a>
          {supportEmail ? (
            <a className="footer-link" href={`mailto:${supportEmail}`}>{supportEmail}</a>
          ) : null}
        </div>
      </div>
      <p className="muted small" style={{ padding: '0 24px' }}>
        Honest status: real phone calls, WhatsApp Business messaging, card (Stripe)/PayPal
        checkout and custom-domain routing are Setup pending until their provider accounts
        are connected. Browser test calls, chatbots, client portals and payment links work today.
      </p>
      <div className="pricing-footer-bar">
        <span>© {new Date().getFullYear()} {COMPANY_NAME}. All rights reserved.</span>
      </div>
    </footer>
  );
}
