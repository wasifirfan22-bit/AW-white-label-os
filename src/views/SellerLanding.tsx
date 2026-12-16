// Per-seller white-label landing page (#/s/<sellerId>, Wave 7): the
// page a seller shares so businesses discover their offer and click
// through to client signup (#/join/<sellerId>).
//
// The brand comes from the same lookup as the other client surfaces
// (loadSellerBrand, DELTA #17b RPC): real mode resolves it by seller
// id, demo mode uses this browser's own seller brand. Unlike the
// join/portal/pay surfaces there is NO platform fallback here — this
// page exists to be the seller's own page, so when no real seller
// brand resolves (unknown seller, not live, no branding set, lookup
// not deployed yet) it says so plainly instead of dressing platform
// marketing up as the seller's offer. Custom-domain routing is a
// separate later step; this page lives on the platform origin.

import { useEffect, useState } from 'react';
import { isSupabaseConfigured } from '../lib/supabase';
import { loadSellerBrand } from '../lib/realData';
import { brandFromLocalBrand, type SellerBrand } from '../lib/sellerBrand';
import {
  SELLER_LANDING_FEATURES,
  SELLER_LANDING_STEPS,
  SELLER_LANDING_UNAVAILABLE,
  clientSignupHash,
  sellerLandingCopy,
  sellerLandingState,
} from '../lib/sellerLanding';
import SellerBrandMark from '../components/SellerBrandMark';
import { INDUSTRIES, industryTemplate, suggestGoal } from '../lib/industries';
import { answerQuestion } from '../lib/chatbot';
import { applyPageSeo } from '../lib/marketing';
import type { Brand } from '../lib/types';


interface DemoMsg { role: 'user' | 'agent'; text: string }

/**
 * Sandbox demo-builder: industry + business name + website + goal ->
 * a working demo agent/chat on this page. Honesty rules: the website
 * is NOT read/fetched, answers come from starter industry knowledge,
 * and nothing is sent to the seller — prospect details stay in this
 * browser until the visitor creates an account or contacts the seller.
 */
function DemoBuilder({ brandName, accent, signupHash }: { brandName: string; accent: string; signupHash: string }) {
  const [industry, setIndustry] = useState(INDUSTRIES[14]?.name ?? 'Other');
  const [businessName, setBusinessName] = useState('');
  const [website, setWebsite] = useState('');
  const [goal, setGoal] = useState('');
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [built, setBuilt] = useState<null | { name: string; industry: string; website: string; goal: string; knowledge: string }>(null);
  const [msgs, setMsgs] = useState<DemoMsg[]>([]);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);

  function build() {
    const name = businessName.trim();
    if (!name) { setError('Please enter your business name.'); return; }
    const site = website.trim();
    if (site && !/^(https?:\/\/)?[\w-]+(\.[\w-]+)+(\/\S*)?$/i.test(site)) {
      setError('That website does not look right — check it, or leave it blank.');
      return;
    }
    setError('');
    const t = industryTemplate(industry);
    const finalGoal = goal.trim() || suggestGoal(industry, name, 'chat');
    const knowledge = [
      ...t.knowledge,
      `Q: What is your goal what do you do services? A: ${finalGoal}`,
      ...(site ? [`Q: What is your website online? A: Our website is ${site}.`] : []),
    ].join('\n');
    setBuilt({ name, industry, website: site, goal: finalGoal, knowledge });
    setMsgs([{ role: 'agent', text: `Hello! Welcome to ${name}. I am your sandbox demo agent from ${brandName}. Ask me about services, timings or booking. (Demo: I answer from starter ${industry} knowledge — your real agent is trained on your own prices and timings.)` }]);
  }

  function ask(text: string) {
    const q = text.trim();
    if (!q || !built) return;
    setMsgs((m) => [...m, { role: 'user', text: q }, { role: 'agent', text: answerQuestion(q, built.knowledge, built.name) }]);
    setDraft('');
  }

  async function copySummary() {
    if (!built) return;
    const summary = [
      `Demo request for ${brandName}`,
      `Business: ${built.name}`,
      `Industry: ${built.industry}`,
      built.website ? `Website: ${built.website}` : '',
      `Goal: ${built.goal}`,
      contactName.trim() ? `Contact: ${contactName.trim()}` : '',
      contactPhone.trim() ? `Phone: ${contactPhone.trim()}` : '',
    ].filter(Boolean).join('\n');
    try { await navigator.clipboard.writeText(summary); setCopied(true); } catch { setCopied(false); }
  }

  return (
    <section aria-label="Build your demo" className="card seller-landing-card">
      <h2>Try a demo agent for your business</h2>
      <p className="muted">
        Pick your industry and build a sandbox demo right here — no signup.
        Honest note: we do not read your website for this demo, and nothing you
        type is sent to {brandName}. It stays in your browser.
      </p>
      <div style={{ display: 'grid', gap: 10 }}>
        <label>Industry
          <select value={industry} onChange={(e) => setIndustry(e.target.value)}>
            {INDUSTRIES.map((i) => <option key={i.name} value={i.name}>{i.name}</option>)}
          </select>
        </label>
        <label>Business name
          <input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. City Dental Clinic" autoComplete="organization" />
        </label>
        <label>Website (optional, not read by the demo)
          <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="www.yourbusiness.com" inputMode="url" autoComplete="url" />
        </label>
        <label>Goal for your agent (optional)
          <textarea value={goal} onChange={(e) => setGoal(e.target.value)} rows={2} placeholder={suggestGoal(industry, businessName, 'chat')} />
        </label>
        <label>Your name (optional)
          <input value={contactName} onChange={(e) => setContactName(e.target.value)} autoComplete="name" />
        </label>
        <label>Your phone / WhatsApp (optional)
          <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} type="tel" autoComplete="tel" />
        </label>
        {error && <p className="err" role="alert">{error}</p>}
        <button type="button" className="btn primary" style={{ background: accent, borderColor: accent }} onClick={build}>
          Build my demo
        </button>
      </div>

      {built && (
        <div style={{ marginTop: 16 }}>
          <h3>{built.name} — demo agent (sandbox)</h3>
          <p className="muted small">Goal: {built.goal}</p>
          <div aria-live="polite" style={{ display: 'grid', gap: 8 }}>
            {msgs.map((m, i) => (
              <p key={i} className={m.role === 'user' ? '' : 'muted'} style={{ margin: 0 }}>
                <strong>{m.role === 'user' ? 'You: ' : `${built.name} agent: `}</strong>{m.text}
              </p>
            ))}
          </div>
          <div className="cta-row" style={{ marginTop: 10, flexWrap: 'wrap' }}>
            {['What are your timings?', 'How do I book?', 'What are your prices?'].map((q) => (
              <button key={q} type="button" className="btn small" onClick={() => ask(q)}>{q}</button>
            ))}
          </div>
          <div className="cta-row" style={{ marginTop: 10 }}>
            <input
              value={draft} onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') ask(draft); }}
              placeholder="Ask the demo agent…" aria-label="Ask the demo agent" style={{ flex: 1 }}
            />
            <button type="button" className="btn primary" style={{ background: accent, borderColor: accent }} onClick={() => ask(draft)}>Send</button>
          </div>
          <p className="muted small">
            Like it? This demo was not sent to {brandName}. Copy your demo summary to share
            with them, or create your account and they will set up the real agent trained on
            your business. Real phone calls are Setup pending until telephony is connected.
          </p>
          <div className="cta-row" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="btn" onClick={copySummary}>{copied ? 'Copied' : 'Copy demo summary'}</button>
            <a className="btn primary" href={signupHash} style={{ background: accent, borderColor: accent }}>Get started with {brandName}</a>
          </div>
        </div>
      )}
    </section>
  );
}

export default function SellerLanding({
  sellerId,
  demoBrand,
  onHome,
}: {
  sellerId: string;
  demoBrand?: Brand;
  onHome?: () => void;
}) {
  // Own loading state (not useSellerBrand): that hook returns the
  // platform fallback immediately, which here would flash the
  // "not available" page at every real seller while the lookup runs.
  const [brand, setBrand] = useState<SellerBrand | null>(
    isSupabaseConfigured ? null : brandFromLocalBrand(demoBrand),
  );
  const [loading, setLoading] = useState(isSupabaseConfigured);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setBrand(brandFromLocalBrand(demoBrand));
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    loadSellerBrand({ sellerId })
      .then((b) => {
        if (!cancelled) setBrand(b);
      })
      .catch(() => {
        if (!cancelled) setBrand(null);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // demoBrand is demo-mode only; re-resolving on its change keeps the
    // preview honest when the seller edits their brand in Settings.
  }, [sellerId, demoBrand]);

  const pageState = sellerLandingState(brand, loading);
  // Per-seller SEO/tab summary (before any early return: hooks rule).
  useEffect(() => {
    if (brand && pageState === 'branded') {
      applyPageSeo({ title: `${brand.name} — AI agent for your business`, description: sellerLandingCopy(brand.name).subheading });
    }
  }, [brand, pageState]);

  if (pageState === 'loading') {
    return (
      <div className="card wide seller-landing">
        <p className="muted">Loading…</p>
      </div>
    );
  }

  if (pageState === 'unavailable' || !brand) {
    return (
      <div className="card wide seller-landing">
        <h2>{SELLER_LANDING_UNAVAILABLE.heading}</h2>
        <p className="muted">{SELLER_LANDING_UNAVAILABLE.text}</p>
        <div className="cta-row">
          {onHome ? (
            <button className="btn primary" type="button" onClick={onHome}>
              {SELLER_LANDING_UNAVAILABLE.homeLabel}
            </button>
          ) : (
            <a className="btn primary" href="#/">
              {SELLER_LANDING_UNAVAILABLE.homeLabel}
            </a>
          )}
        </div>
      </div>
    );
  }

  const copy = sellerLandingCopy(brand.name);
  const signupHash = clientSignupHash(sellerId);
  const accentStyle = { background: brand.accent, borderColor: brand.accent };

  return (
    <div className="seller-landing">
      <header className="seller-landing-head">
        {/* Brand mark also keeps the tab title on the seller's brand
            name while mounted and restores it on unmount. */}
        <SellerBrandMark brand={brand} size="small" align="left" />
        <a className="btn small" href="#/login">Sign in</a>
      </header>

      <section className="seller-landing-hero">
        <p className="eyebrow" style={{ color: brand.accent }}>{copy.eyebrow}</p>
        <h1>{copy.heading}</h1>
        <p className="lead">{copy.subheading}</p>
        <div className="cta-row">
          <a className="btn primary big" href={signupHash} style={accentStyle}>
            {copy.ctaLabel}
          </a>
        </div>
        <p className="muted small">{copy.ctaNote}</p>
      </section>

      <DemoBuilder brandName={brand.name} accent={brand.accent} signupHash={signupHash} />

      <section aria-label="What you get">
        <h2>What you get</h2>
        <div className="grid3">
          {SELLER_LANDING_FEATURES.map((f) => (
            <div className="card seller-landing-card" key={f.title}>
              <h3>{f.title}</h3>
              <p className="muted">{f.text}</p>
            </div>
          ))}
        </div>
      </section>

      <section aria-label="How it works">
        <h2>How it works</h2>
        <ol className="seller-landing-steps">
          {SELLER_LANDING_STEPS.map((s, i) => (
            <li className="card seller-landing-card" key={s.title}>
              <span className="seller-landing-step-num" style={{ background: brand.accent }}>
                {i + 1}
              </span>
              <h3>{s.title}</h3>
              <p className="muted">{s.text}</p>
            </li>
          ))}
        </ol>
      </section>

      <section className="seller-landing-final">
        <h2>Ready to get started with {brand.name}?</h2>
        <div className="cta-row center">
          <a className="btn primary big" href={signupHash} style={accentStyle}>
            {copy.ctaLabel}
          </a>
        </div>
      </section>

      <footer className="footer seller-landing-footer">
        <span>{brand.name}</span>
        {brand.sellerName && brand.sellerName !== brand.name && (
          <span className="muted"> · {brand.sellerName}</span>
        )}
      </footer>
    </div>
  );
}
