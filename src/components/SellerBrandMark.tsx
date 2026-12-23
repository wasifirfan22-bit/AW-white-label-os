// Seller white-label brand for client-facing surfaces (Wave 6).
//
// useSellerBrand resolves the brand behind a surface (join link,
// portal sign-in, …) through the get_seller_brand RPC (DELTA #17b).
// Until the RPC is deployed — or when the seller set no branding, is
// unknown, or is not live — it returns the platform fallback, so every
// surface keeps working exactly as before, just unbranded.
//
// SellerBrandMark is the one header rendering used by those surfaces:
// seller logo + brand name + accent rule, platform logo + platform
// name on fallback. It also keeps the browser tab title on the same
// brand while mounted (a white-label page titled with the platform
// name would give the game away) and restores the previous title on
// unmount.

import { useEffect, useState } from 'react';
import { loadSellerBrand } from '../lib/realData';
import {
  awFallbackBrand,
  sellerBrandLookupKey,
  type SellerBrand,
  type SellerBrandLookup,
} from '../lib/sellerBrand';

export function useSellerBrand(lookup: SellerBrandLookup | null | undefined): SellerBrand {
  const [brand, setBrand] = useState<SellerBrand>(() => awFallbackBrand());
  const key = sellerBrandLookupKey(lookup);
  const sellerId = lookup?.sellerId?.trim() || undefined;
  const clientId = lookup?.clientId?.trim() || undefined;
  const payToken = lookup?.payToken?.trim() || undefined;

  useEffect(() => {
    if (!key) {
      setBrand(awFallbackBrand());
      return;
    }
    let cancelled = false;
    loadSellerBrand({ sellerId, clientId, payToken }).then((b) => {
      if (!cancelled) setBrand(b);
    });
    return () => {
      cancelled = true;
    };
  }, [key, sellerId, clientId, payToken]);

  return brand;
}

export default function SellerBrandMark({
  brand,
  size = 'big',
  align = 'center',
}: {
  brand: SellerBrand;
  size?: 'big' | 'small';
  align?: 'center' | 'left';
}) {
  const [logoFailed, setLogoFailed] = useState(false);

  // A new brand (lookup resolved, or a different seller's surface)
  // gets a fresh chance to load its logo.
  useEffect(() => {
    setLogoFailed(false);
  }, [brand.logoUrl]);

  useEffect(() => {
    const previous = document.title;
    document.title = brand.name;
    return () => {
      document.title = previous;
    };
  }, [brand.name]);

  const logoSrc = (brand.isSellerBrand || brand.liveSeller) && brand.logoUrl && !logoFailed ? brand.logoUrl : '/logo.svg';
  const centered = align === 'center';
  return (
    <div
      className="seller-brand-mark"
      style={{
        display: 'flex',
        flexDirection: 'column',
        alignItems: centered ? 'center' : 'flex-start',
        gap: 6,
        textAlign: centered ? 'center' : 'left',
      }}
    >
      <img
        src={logoSrc}
        alt={`${brand.name} logo`}
        className={size === 'big' ? 'logo big' : 'logo'}
        onError={() => setLogoFailed(true)}
      />
      {size === 'big' ? (
        <h1 style={{ margin: 0, maxWidth: '100%', overflowWrap: 'anywhere' }}>{brand.name}</h1>
      ) : (
        <strong style={{ fontSize: 17, maxWidth: '100%', overflowWrap: 'anywhere' }}>{brand.name}</strong>
      )}
      <span
        aria-hidden="true"
        style={{
          display: 'block',
          width: 44,
          height: 3,
          borderRadius: 999,
          background: brand.accent,
        }}
      />
    </div>
  );
}
