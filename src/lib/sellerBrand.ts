// Per-seller white-label brand for client-facing surfaces (Wave 6):
// the client signup link (#/join/<sellerId>), the client portal (and its
// sign-in), the public pay page, the public test link / demo and the
// embed chat must show the SELLER's brand (name / logo / accent), not
// the platform's, whenever the seller behind the surface is known and
// has actually set branding. The platform brand is the honest fallback
// only when no branding is set, the seller is unknown / not live, or
// the brand RPC (DELTA #17b) has not been deployed yet.
//
// This module is pure (no Supabase import) so the normalisation rules
// are unit-testable in node. The RPC call itself lives in realData.ts
// (loadSellerBrand); the React hook + header mark live in
// components/SellerBrandMark.tsx.

// .ts extensions so node tests can import this pure module directly
// (same convention as chatbot.ts / webhooks.ts).
import { PLATFORM_NAME } from './config.ts';
import type { Brand } from './types.ts';

export interface SellerBrand {
  /** Display name: the seller's brand name, or PLATFORM_NAME on fallback. */
  name: string;
  /** Seller logo URL / data URL; '' means "use the platform logo". */
  logoUrl: string;
  /** Monochrome accent shade (same three shades the dashboard allows). */
  accent: string;
  /** Seller's own display name, when known (never an email). */
  sellerName: string;
  /** True only when a real seller brand was set — false = AW fallback. */
  isSellerBrand: boolean;
  /** True when the lookup confirmed a live seller row, even if that
   *  seller has not set branding yet. The seller landing page loads
   *  for live sellers with graceful fallback branding; unknown /
   *  suspended / expired sellers return no row, so this stays false. */
  liveSeller: boolean;
}

/** Shape returned by the get_seller_brand RPC (DELTA #17b). */
export interface SellerBrandRow {
  brand_name?: unknown;
  logo_url?: unknown;
  accent_color?: unknown;
  seller_name?: unknown;
}

/** How a client-facing surface identifies its seller to the RPC. */
export interface SellerBrandLookup {
  sellerId?: string;
  clientId?: string;
  payToken?: string;
}

/**
 * Outcome of a brand lookup, for surfaces where "could not load" must
 * not be dressed up as "does not exist" (the seller landing page):
 *  - loaded: the RPC confirmed a live seller row (branding may still
 *    be unset — see liveSeller / isSellerBrand on the brand).
 *  - not-found: no live seller row (unknown / suspended / expired),
 *    no usable lookup key, or the brand RPC is not deployed yet
 *    (pre-DELTA #17b) — the deliberate graceful fallback.
 *  - load-failed: the lookup itself failed (network / RPC error), so
 *    nothing is known about the seller; the surface must say so and
 *    offer a retry instead of claiming the page is unavailable.
 */
export type SellerBrandLoadStatus = 'loaded' | 'not-found' | 'load-failed';

export interface SellerBrandLoadResult {
  status: SellerBrandLoadStatus;
  brand: SellerBrand;
}

export const BRAND_ACCENTS = ['#111111', '#3f3f46', '#6b7280'];
export const DEFAULT_BRAND_ACCENT = '#111111';

// Names that mean "the seller never set a brand", even when a branding
// row exists: the DB column default, and the platform name the seller
// dashboard pre-fills (saving Settings without touching the brand field
// persists PLATFORM_NAME as brand_name). Showing either as if it were
// the seller's own brand would be a lie, so both fall back to AW.
const PLACEHOLDER_BRAND_NAMES = ['my ai agency', PLATFORM_NAME.toLowerCase()];

export function awFallbackBrand(): SellerBrand {
  return {
    name: PLATFORM_NAME,
    logoUrl: '',
    accent: DEFAULT_BRAND_ACCENT,
    sellerName: '',
    isSellerBrand: false,
    liveSeller: false,
  };
}

function cleanText(v: unknown, max: number): string {
  if (typeof v !== 'string') return '';
  // Strip control characters (a brand name is one line of plain text)
  // and collapse whitespace; React escapes the rest on render.
  // Slice by code point: a plain slice(0, max) could cut an emoji
  // (surrogate pair) in half and render a broken character.
  const cleaned = v.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return [...cleaned].slice(0, max).join('');
}

/**
 * A seller-supplied logo is rendered as <img src>. Only web-safe image
 * sources pass: http(s) URLs, root-relative paths, and data:image/…
 * (the dashboard stores uploaded logos as data URLs). Anything else
 * (javascript:, data:text/html, protocol-relative //host, …) is
 * dropped and the platform logo shows instead.
 */
export function safeLogoUrl(v: unknown): string {
  if (typeof v !== 'string') return '';
  const url = v.trim();
  if (!url || url.length > 2_000_000) return '';
  if (/^https?:\/\//i.test(url)) {
    // A regex alone accepted broken sources ("https://.", "https://?x")
    // that rendered as a broken-image icon instead of the platform
    // logo, and credentialed URLs. Require a real public hostname.
    if (/[\s"'<>\\]/.test(url)) return '';
    try {
      const parsed = new URL(url);
      if (parsed.username || parsed.password) return '';
      const host = parsed.hostname;
      if (!host.includes('.') || !/^[a-z0-9.-]+$/i.test(host) || host.startsWith('.') || host.endsWith('.')) return '';
      return url;
    } catch {
      return '';
    }
  }
  // Root-relative only; a backslash ("/\evil.example/…") is treated
  // as a slash by browsers and becomes protocol-relative.
  if (/^\/(?![/\\])[^\s"'<>\\]*$/.test(url)) return url;
  // data:image needs an actual payload after the comma — a bare
  // "data:image/png;" is a broken image, while the comma form
  // ("data:image/png;base64,…", "data:image/svg+xml,<svg…>") is how
  // uploads are stored.
  if (/^data:image\/(png|jpe?g|gif|webp|svg\+xml)(;[^,]*)?,.+$/is.test(url)) return url;
  return '';
}

export function safeAccent(v: unknown): string {
  return typeof v === 'string' && BRAND_ACCENTS.includes(v.trim().toLowerCase())
    ? v.trim().toLowerCase()
    : DEFAULT_BRAND_ACCENT;
}

export function isPlaceholderBrandName(name: string): boolean {
  return PLACEHOLDER_BRAND_NAMES.includes(name.trim().toLowerCase());
}

/**
 * Normalise one RPC row (or null / garbage) into a display brand.
 * No row => AW fallback (unknown / not-live seller). A row means the
 * RPC confirmed a LIVE seller: when that seller has not set a brand
 * name yet (empty or placeholder), fall back gracefully to their
 * display name, then the platform name, keeping any logo/accent they
 * did set — a live seller's page must load, not read "unavailable".
 * isSellerBrand stays false in that case so other surfaces do not
 * claim a chosen brand exists.
 */
export function normalizeSellerBrand(row: SellerBrandRow | null | undefined): SellerBrand {
  if (!row || typeof row !== 'object') return awFallbackBrand();
  const name = cleanText(row.brand_name, 80);
  const rawSellerName = cleanText(row.seller_name, 80);
  // The seller's display name is shown on public client surfaces;
  // if the stored name is actually their email address, showing it
  // leaks the login email to every visitor — treat it as unset.
  const sellerName = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(rawSellerName) ? '' : rawSellerName;
  if (!name || isPlaceholderBrandName(name)) {
    return {
      name: sellerName || PLATFORM_NAME,
      logoUrl: safeLogoUrl(row.logo_url),
      accent: safeAccent(row.accent_color),
      sellerName,
      isSellerBrand: false,
      liveSeller: true,
    };
  }
  return {
    name,
    logoUrl: safeLogoUrl(row.logo_url),
    accent: safeAccent(row.accent_color),
    sellerName,
    isSellerBrand: true,
    liveSeller: true,
  };
}

/** Demo / local mode: the seller's own in-browser brand, same rules. */
export function brandFromLocalBrand(brand: Brand | null | undefined): SellerBrand {
  if (!brand) return awFallbackBrand();
  return normalizeSellerBrand({
    brand_name: brand.name,
    logo_url: brand.logoUrl,
    accent_color: brand.accent,
  });
}

/** Exactly one lookup key must be set, or the RPC is not called at all. */
export function sellerBrandLookupKey(lookup: SellerBrandLookup | null | undefined): string {
  if (!lookup) return '';
  const parts = [
    lookup.sellerId?.trim() ? `seller:${lookup.sellerId.trim()}` : '',
    lookup.clientId?.trim() ? `client:${lookup.clientId.trim()}` : '',
    lookup.payToken?.trim() ? `pay:${lookup.payToken.trim()}` : '',
  ].filter(Boolean);
  return parts.length === 1 ? parts[0] : '';
}

/**
 * True only for "the get_seller_brand function does not exist" —
 * PostgREST PGRST202 (not in the schema cache) or Postgres 42883
 * (undefined_function), or the matching message. That is the
 * pre-DELTA #17b state, where the platform fallback is deliberate;
 * every other error is a real load failure.
 */
export function isMissingSellerBrandRpcError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false;
  const e = error as { code?: unknown; message?: unknown };
  if (e.code === 'PGRST202' || e.code === '42883') return true;
  const message = typeof e.message === 'string' ? e.message : '';
  return /could not find the function[^.]*get_seller_brand/i.test(message)
    || /function[^.]*get_seller_brand[^.]*does not exist/i.test(message);
}

/** Classify one RPC response (data + error) into a load result. */
export function sellerBrandLoadResultFromRpc(
  data: unknown,
  error: unknown,
): SellerBrandLoadResult {
  if (error) {
    return isMissingSellerBrandRpcError(error)
      ? { status: 'not-found', brand: awFallbackBrand() }
      : { status: 'load-failed', brand: awFallbackBrand() };
  }
  const row = (Array.isArray(data) ? data[0] : data) as SellerBrandRow | null;
  if (!row || typeof row !== 'object') {
    return { status: 'not-found', brand: awFallbackBrand() };
  }
  return { status: 'loaded', brand: normalizeSellerBrand(row) };
}
