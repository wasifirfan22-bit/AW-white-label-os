// Per-seller white-label landing page (#/s/<sellerId>, Wave 7): the
// page a seller shares so businesses discover their offer and click
// through to client signup (#/join/<sellerId>).
//
// The brand comes from the same lookup as the other client surfaces
// (loadSellerBrandResult, DELTA #17b RPC): real mode resolves it by seller
// id, demo mode uses this browser's own seller brand. Unlike the
// join/portal/pay surfaces there is NO platform fallback here — this
// page exists to be the seller's own page, so when no real seller
// brand resolves (unknown seller, not live, lookup not deployed
// yet) it says so plainly instead of dressing platform marketing up
// as the seller's offer. A lookup that FAILS (network / RPC error)
// is different: nothing is known about the seller, so the page says
// it could not load and offers a retry — never "not available". Custom-domain routing is a
// separate later step; this page lives on the platform origin.

import { useEffect, useRef, useState } from 'react';
import { isSupabaseConfigured } from '../lib/supabase';
import { loadSellerBrandResult } from '../lib/realData';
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
import { INDUSTRIES, prospectDemoKnowledge, suggestGoal } from '../lib/industries';
import { answerQuestion } from '../lib/chatbot';
import { applyPageSeo } from '../lib/marketing';
import type { Brand } from '../lib/types';
import { copyTextWithFallback } from '../lib/publicFlowGuard';
import { normalizeWebsiteUrl } from '../lib/sellerFlowGuard';


interface DemoMsg { role: 'user' | 'agent'; text: string }

/**
 * Sandbox demo-builder: industry + business name + website + goal ->
 * a working demo agent/chat on this page. Honesty rules: the website
 * is NOT read/fetched, answers come from starter industry knowledge,
 * and nothing is sent to the seller — prospect details stay in this
 * browser until the visitor creates an account or contacts the seller.
 */
interface BuiltDemo {
  name: string; industry: string; website: string; goal: string; knowledge: string;
  // Raw form values at build time, so later edits can be flagged stale
  // instead of the copy summary silently mixing old demo + new contact.
  rawWebsite: string; rawGoal: string; contactName: string; contactPhone: string;
}

function DemoBuilder({ brandName, accent, signupHash }: { brandName: string; accent: string; signupHash: string }) {
  // Session draft: leaving for signup and coming back (or a reload)
  // must not wipe the demo the visitor just built. Session-only, so
  // contact details do not linger on a shared device after the tab.
  const draftKey = `aw-seller-landing-demo:${signupHash}`;
  const [saved] = useState<Record<string, unknown> | null>(() => {
    try {
      const raw = window.sessionStorage.getItem(draftKey);
      const parsed = raw ? JSON.parse(raw) as Record<string, unknown> : null;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch { return null; }
  });
  // Capped at each input's maxLength: corrupt/oversized stored
  // values otherwise re-save forever and can blow the session quota.
  const savedCaps: Record<string, number> = { industry: 80, businessName: 120, website: 2048, goal: 500, contactName: 80, contactPhone: 32, draft: 500 };
  const savedStr = (k: string) => (typeof saved?.[k] === 'string' ? (saved[k] as string).slice(0, savedCaps[k] ?? 500) : '');
  const [industry, setIndustry] = useState(
    INDUSTRIES.some((i) => i.name === savedStr('industry')) ? savedStr('industry') : INDUSTRIES[14]?.name ?? 'Other',
  );
  const [businessName, setBusinessName] = useState(savedStr('businessName'));
  const [website, setWebsite] = useState(savedStr('website'));
  const [goal, setGoal] = useState(savedStr('goal'));
  const [contactName, setContactName] = useState(savedStr('contactName'));
  const [contactPhone, setContactPhone] = useState(savedStr('contactPhone'));
  const [built, setBuilt] = useState<BuiltDemo | null>(() => {
    const b = saved?.built as Partial<BuiltDemo> | undefined;
    if (!b || typeof b.name !== 'string' || typeof b.knowledge !== 'string') return null;
    // Coerce every restored field: a non-string contactName crashed
    // copySummary's .trim(), a non-string goal rendered as junk.
    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    return {
      name: b.name, industry: str(b.industry), website: str(b.website),
      goal: str(b.goal), knowledge: b.knowledge,
      rawWebsite: str(b.rawWebsite ?? b.website), rawGoal: str(b.rawGoal ?? b.goal),
      contactName: str(b.contactName), contactPhone: str(b.contactPhone),
    };
  });
  const [msgs, setMsgs] = useState<DemoMsg[]>(() =>
    Array.isArray(saved?.msgs)
      ? (saved.msgs as DemoMsg[])
          .filter((m) => (m?.role === 'user' || m?.role === 'agent') && typeof m?.text === 'string')
          .map((m) => ({ role: m.role, text: m.text.slice(0, 2000) }))
          // Cap the restored transcript: an unbounded chat eventually
          // blows the sessionStorage quota and the whole draft save
          // starts failing silently, losing the built demo on reload.
          .slice(-50)
      : [],
  );
  // The half-typed question is part of the draft too — leaving for
  // signup and coming back must not wipe it.
  const [draft, setDraft] = useState(savedStr('draft'));
  useEffect(() => {
    try {
      window.sessionStorage.setItem(draftKey, JSON.stringify({
        industry, businessName, website, goal, contactName, contactPhone, built,
        msgs: msgs.slice(-50), draft,
      }));
    } catch { /* private mode */ }
  }, [draftKey, industry, businessName, website, goal, contactName, contactPhone, built, msgs, draft]);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');
  // Editing any field after copying makes the copied summary stale —
  // the button must not keep claiming 'Copied' for old text. The seq
  // also covers editing WHILE the copy is in flight: the late resolve
  // must not re-claim 'Copied' for the pre-edit summary.
  const copySeqRef = useRef(0);
  useEffect(() => { copySeqRef.current += 1; setCopied(false); setCopyError(''); },
    [industry, businessName, website, goal, contactName, contactPhone]);

  function build() {
    const name = businessName.trim();
    // Junk names ("!!!", "123") built a demo greeting and rode into
    // the copied summary the seller acts on — same letter rule as
    // client signup / checkout, any script.
    if (!name || !/\p{L}/u.test(name)) { setError('Please enter your business name.'); return; }
    // Same URL rule as the rest of the platform: a pasted address
    // with a query string or port (example.com?utm=…) is a real
    // website, not an error. Stored normalised for the summary.
    const siteCheck = normalizeWebsiteUrl(website, 'Website');
    if (!siteCheck.ok) {
      setError('That website does not look right — check it, or leave it blank.');
      return;
    }
    const site = siteCheck.value;
    // Optional contact details go into the copied summary the seller
    // acts on — junk ("abc", "1111111") must not ride along as a
    // phone number. Local or international form both accepted.
    if (contactName.trim() && !/\p{L}/u.test(contactName)) {
      setError('That name does not look right — check it, or leave it blank.');
      return;
    }
    const phoneDigits = contactPhone.replace(/\D/g, '');
    if (contactPhone.trim() && (
      /[A-Za-z]/.test(contactPhone) || phoneDigits.length < 7 || phoneDigits.length > 15 ||
      /^(\d)\1+$/.test(phoneDigits) || /0{7,}$/.test(phoneDigits)
    )) {
      setError('That phone / WhatsApp number does not look right — check it, or leave it blank.');
      return;
    }
    setError('');
    const finalGoal = goal.trim() || suggestGoal(industry, name, 'chat');
    // Sample-labelled knowledge, never the raw industry template:
    // its concrete facts (salon "open 11 am to 9 pm", retail
    // "delivery 1-2 days, returns within 7 days") were answered as
    // THIS visitor's own timings/policies. prospectDemoKnowledge
    // replaces concrete facts with a clearly-labelled sample answer.
    const knowledge = [
      prospectDemoKnowledge(industry, name),
      `Q: What is your goal what do you do services? A: ${finalGoal}`,
      ...(site ? [`Q: What is your website online? A: Our website is ${site}.`] : []),
    ].join('\n');
    setBuilt({ name, industry, website: site, goal: finalGoal, knowledge, rawWebsite: website, rawGoal: goal, contactName, contactPhone });
    setMsgs([{ role: 'agent', text: `Hello! Welcome to ${name}. I am your sandbox demo agent from ${brandName}. Ask me about services, timings or booking. (Demo: sample answers only — your real agent is trained on your own prices and timings.)` }]);
  }

  function ask(text: string) {
    const q = text.trim();
    if (!q || !built) return;
    setMsgs((m) => [...m, { role: 'user', text: q }, { role: 'agent', text: answerQuestion(q, built.knowledge, built.name, { history: msgs.slice(-6) }) }]);
    setDraft('');
  }

  const stale = built !== null && (
    built.name !== businessName.trim() || built.industry !== industry ||
    built.rawWebsite !== website || built.rawGoal !== goal ||
    built.contactName !== contactName || built.contactPhone !== contactPhone
  );

  async function copySummary() {
    if (!built || stale) return;
    const summary = [
      `Demo request for ${brandName}`,
      `Business: ${built.name}`,
      `Industry: ${built.industry}`,
      built.website ? `Website: ${built.website}` : '',
      `Goal: ${built.goal}`,
      built.contactName.trim() ? `Contact: ${built.contactName.trim()}` : '',
      built.contactPhone.trim() ? `Phone: ${built.contactPhone.trim()}` : '',
    ].filter(Boolean).join('\n');
    const seq = copySeqRef.current;
    const ok = await copyTextWithFallback(summary);
    if (seq !== copySeqRef.current) return;
    setCopied(ok);
    setCopyError(ok ? '' : 'Copy failed — your browser blocked it. Please select and copy the demo details above manually, or create your account and share them there.');
  }

  return (
    <section aria-label="Build your demo" className="card seller-landing-card">
      <h2>Try a demo agent for your business</h2>
      <p className="muted">
        Pick your industry and build a sandbox demo right here — no signup.
        Honest note: we do not read your website for this demo, and nothing you
        type is sent to {brandName}. It stays in your browser.
      </p>
      <form style={{ display: 'grid', gap: 10 }} onSubmit={(e) => { e.preventDefault(); build(); }}>
        <label>Industry
          <select value={industry} onChange={(e) => setIndustry(e.target.value)}>
            {INDUSTRIES.map((i) => <option key={i.name} value={i.name}>{i.name}</option>)}
          </select>
        </label>
        <label>Business name
          <input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. City Dental Clinic" autoComplete="organization" maxLength={120} />
        </label>
        <label>Website (optional, not read by the demo)
          <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="www.yourbusiness.com" inputMode="url" autoComplete="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={2048} />
        </label>
        <label>Goal for your agent (optional)
          <textarea value={goal} onChange={(e) => setGoal(e.target.value)} rows={2} maxLength={500} placeholder={suggestGoal(industry, businessName, 'chat')} />
        </label>
        <label>Your name (optional)
          <input value={contactName} onChange={(e) => setContactName(e.target.value)} autoComplete="name" maxLength={80} />
        </label>
        <label>Your phone / WhatsApp (optional)
          <input value={contactPhone} onChange={(e) => setContactPhone(e.target.value)} type="tel" inputMode="tel" autoComplete="tel" maxLength={32} />
        </label>
        {error && <p className="err" role="alert">{error}</p>}
        <button type="submit" className="btn primary" style={{ background: accent, borderColor: accent }}>
          Build my demo
        </button>
      </form>

      {built && (
        <div style={{ marginTop: 16 }}>
          <h3 style={{ overflowWrap: 'anywhere' }}>{built.name} — demo agent (sandbox)</h3>
          <p className="muted small" style={{ overflowWrap: 'anywhere' }}>Goal: {built.goal}</p>
          <div aria-live="polite" style={{ display: 'grid', gap: 8 }}>
            {msgs.map((m, i) => (
              <p key={i} className={m.role === 'user' ? '' : 'muted'} style={{ margin: 0, overflowWrap: 'anywhere' }}>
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
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) ask(draft); }}
              placeholder="Ask the demo agent…" aria-label="Ask the demo agent" maxLength={500} style={{ flex: 1, minWidth: 0 }}
            />
            <button type="button" className="btn primary" style={{ background: accent, borderColor: accent }} disabled={!draft.trim()} onClick={() => ask(draft)}>Send</button>
          </div>
          {stale && (
            <p className="muted small" role="status">
              You changed the details above after building this demo, so it still shows the
              earlier version. Tap “Build my demo” again to update it before copying the summary.
            </p>
          )}
          <p className="muted small">
            Like it? This demo was not sent to {brandName}. Copy your demo summary to share
            with them, or create your account and they will set up the real agent trained on
            your business. Real phone calls are Setup pending until telephony is connected.
          </p>
          <div className="cta-row" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="btn" disabled={stale} onClick={copySummary}>{copied ? 'Copied' : 'Copy demo summary'}</button>
            <a className="btn primary" href={signupHash} style={{ background: accent, borderColor: accent }}>Get started with {brandName}</a>
          </div>
          {copyError && <p className="err" role="alert">{copyError}</p>}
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
  const [loadFailed, setLoadFailed] = useState(false);
  const [retryCount, setRetryCount] = useState(0);

  useEffect(() => {
    if (!isSupabaseConfigured) {
      setBrand(brandFromLocalBrand(demoBrand));
      setLoadFailed(false);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    loadSellerBrandResult({ sellerId })
      .then((result) => {
        if (cancelled) return;
        setBrand(result.brand);
        setLoadFailed(result.status === 'load-failed');
      })
      .catch(() => {
        // The loader never throws by contract; if it ever did, that
        // is a load failure, not proof the page does not exist.
        if (!cancelled) { setBrand(null); setLoadFailed(true); }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // demoBrand is demo-mode only; re-resolving on its change keeps the
    // preview honest when the seller edits their brand in Settings.
  }, [sellerId, demoBrand, retryCount]);

  const pageState = sellerLandingState(brand, loading);
  // Per-seller SEO/tab summary (before any early return: hooks rule).
  useEffect(() => {
    if (brand && pageState === 'branded') {
      applyPageSeo({ title: `${brand.name} — AI agent for your business`, description: sellerLandingCopy(brand.name).subheading });
    } else if (loadFailed && pageState !== 'loading') {
      applyPageSeo({ title: 'Page could not load', description: 'This page could not be loaded. Please try again.' });
    } else if (pageState === 'unavailable') {
      applyPageSeo({ title: 'Page not available', description: SELLER_LANDING_UNAVAILABLE.text });
    }
  }, [brand, pageState, loadFailed]);

  if (pageState === 'loading') {
    return (
      <div className="card wide seller-landing">
        <p className="muted" role="status">Loading…</p>
      </div>
    );
  }

  if (loadFailed) {
    return (
      <div className="card wide seller-landing">
        <h2>We could not load this page</h2>
        <p className="muted" role="alert">
          Something went wrong while loading — this does not mean the page is
          gone. Please check your connection and try again.
        </p>
        <div className="cta-row">
          <button className="btn primary" type="button" onClick={() => setRetryCount((c) => c + 1)}>
            Try again
          </button>
          {onHome ? (
            <button className="btn" type="button" onClick={onHome}>
              {SELLER_LANDING_UNAVAILABLE.homeLabel}
            </button>
          ) : (
            <a className="btn" href="#/">
              {SELLER_LANDING_UNAVAILABLE.homeLabel}
            </a>
          )}
        </div>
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
        <h1 style={{ overflowWrap: 'anywhere' }}>{copy.heading}</h1>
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
        <h2 style={{ overflowWrap: 'anywhere' }}>Ready to get started with {brand.name}?</h2>
        <div className="cta-row center">
          <a className="btn primary big" href={signupHash} style={accentStyle}>
            {copy.ctaLabel}
          </a>
        </div>
      </section>

      <footer className="footer seller-landing-footer">
        <span style={{ overflowWrap: 'anywhere' }}>{brand.name}</span>
        {brand.sellerName && brand.sellerName !== brand.name && (
          <span className="muted"> · {brand.sellerName}</span>
        )}
      </footer>
    </div>
  );
}
