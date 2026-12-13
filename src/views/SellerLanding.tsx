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
import type { Brand } from '../lib/types';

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
