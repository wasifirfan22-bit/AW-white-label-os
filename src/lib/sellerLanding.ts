// Per-seller white-label landing page (#/s/<sellerId>, Wave 7): the
// public page a seller shares so businesses discover their offer and
// click through to client signup (#/join/<sellerId>). Pure helpers +
// copy only — brand loading lives in views/SellerLanding.tsx via
// loadSellerBrand (realData.ts), same as the other client surfaces.
//
// Honesty rules baked into the copy: no prices (each seller sets their
// own, nothing public), no testimonials/stats/logos, and no promise
// of a live phone line — telephony is a later setup step, so the
// offer is phrased as agent/chatbot capability only.

import type { SellerBrand } from './sellerBrand.ts';

/** Public landing link for one seller: #/s/<sellerId>.
 *  Origin handling mirrors clientSignupLink (clientShare.ts). */
export function sellerLandingLink(sellerId: string): string {
  const base = typeof window !== 'undefined'
    ? `${window.location.origin}${window.location.pathname}`
    : 'https://app.awtech.solutions';
  return `${base}#/s/${encodeURIComponent(sellerId)}`;
}

/** In-app hash for the landing page (same encoding as the link). */
export function sellerLandingHash(sellerId: string): string {
  return `#/s/${encodeURIComponent(sellerId)}`;
}

/** In-app hash for the client signup CTA: #/join/<sellerId>. */
export function clientSignupHash(sellerId: string): string {
  return `#/join/${encodeURIComponent(sellerId)}`;
}

export type SellerLandingState = 'loading' | 'branded' | 'unavailable';

/**
 * What the page may show. Loads for every LIVE seller: with their
 * chosen brand when set, otherwise graceful fallback branding
 * (seller display name / platform name) — a live seller who has not
 * finished Settings branding still gets a working page. Unknown
 * seller, seller not live, or the brand lookup unavailable read
 * 'unavailable'.
 */
export function sellerLandingState(
  brand: SellerBrand | null | undefined,
  loading: boolean,
): SellerLandingState {
  if (loading) return 'loading';
  return brand?.isSellerBrand || brand?.liveSeller ? 'branded' : 'unavailable';
}

export interface SellerLandingCopy {
  eyebrow: string;
  heading: string;
  subheading: string;
  ctaLabel: string;
  ctaNote: string;
}

export function sellerLandingCopy(brandName: string): SellerLandingCopy {
  const name = brandName.trim();
  return {
    eyebrow: name,
    heading: 'An AI agent that answers enquiries and books appointments for your business',
    subheading:
      `${name} sets up an AI receptionist agent for your business: it answers customer ` +
      'enquiries, books appointments step by step, captures new leads, and chats with ' +
      'visitors on your website — while you see everything in your own client portal.',
    ctaLabel: 'Get started',
    ctaNote: 'Create your business account to get started. Your account is reviewed and approved before it goes live.',
  };
}

export interface SellerLandingFeature {
  title: string;
  text: string;
}

export const SELLER_LANDING_FEATURES: SellerLandingFeature[] = [
  {
    title: 'Answers enquiries',
    text: 'Your agent answers common customer questions from your own business details — your services and opening hours.',
  },
  {
    title: 'Books appointments',
    text: 'Bookings are taken field by field — name, contact details, service and time — so every appointment arrives complete.',
  },
  {
    title: 'Captures leads',
    text: 'New enquiries are saved as leads with the customer\u2019s details, ready for you to follow up.',
  },
  {
    title: 'Website chatbot',
    text: 'A chat assistant on your website answers visitors and takes bookings and enquiries right on the page.',
  },
  {
    title: 'Your own portal',
    text: 'Sign in to your client portal to see your agent, leads, bookings and billing in one place.',
  },
];

export interface SellerLandingStep {
  title: string;
  text: string;
}

export const SELLER_LANDING_STEPS: SellerLandingStep[] = [
  {
    title: 'Sign up',
    text: 'Create your business account from the Get started button — it takes a couple of minutes.',
  },
  {
    title: 'Get approved',
    text: 'Your account is reviewed and approved, then your portal access is switched on.',
  },
  {
    title: 'Agent set up',
    text: 'Your AI agent is set up with your business details, services and opening hours.',
  },
  {
    title: 'Use your portal',
    text: 'Sign in to your portal to follow leads, bookings and conversations as they come in.',
  },
];

export const SELLER_LANDING_UNAVAILABLE = {
  heading: 'This page is not available',
  text: 'The link may be incorrect, or this page is not live right now. Please check the link, or contact the business that shared it with you.',
  homeLabel: 'Back to home',
};
