import type { Client } from './types';

/** WhatsApp digits for a Pakistani number: strip non-digits, 0 → 92. */
export function waDigits(phone: string): string {
  return phone.replace(/\D/g, '').replace(/^0/, '92');
}

/** Prepared portal-access message the seller sends in one tap (WhatsApp / email). */
export function portalInviteText(c: Client, link: string): string {
  const name = c.contactName || c.businessName;
  const lines = [
    `Hello ${name}, your AI agent portal is ready.`,
    '',
    `Open your portal here: ${link}`,
    '',
    c.contactEmail
      ? `Create your account with this email (${c.contactEmail}), then sign in with the same email — your portal opens automatically.`
      : 'Create your account with your email, then sign in — your portal opens automatically.',
    '',
    'Inside you can see your AI agent, calls, leads, billing and message us in Support.',
  ];
  return lines.join('\n');
}

/** Public client self-signup link for one seller: #/join/<sellerId>. */
export function clientSignupLink(sellerId: string): string {
  const base = typeof window !== 'undefined'
    ? `${window.location.origin}${window.location.pathname}`
    : 'https://app.awtech.solutions';
  return `${base}#/join/${sellerId}`;
}

/** Seller checkout link, optionally carrying a referral (?ref=<sellerId>).
 *  The referred signup is linked to the referrer on verify. */
export function checkoutLink(referrerSellerId?: string | null): string {
  const base = typeof window !== 'undefined'
    ? `${window.location.origin}${window.location.pathname}`
    : 'https://app.awtech.solutions';
  return referrerSellerId ? `${base}#/checkout?ref=${encodeURIComponent(referrerSellerId)}` : `${base}#/checkout`;
}

/** Read the ?ref=<sellerId> referral from a #/checkout?ref=… hash. */
export function referralFromHash(hash: string): string | null {
  const m = hash.match(/^#\/checkout\?(.+)$/);
  if (!m) return null;
  try {
    return new URLSearchParams(m[1]).get('ref');
  } catch {
    return null;
  }
}

/** Prepared demo message for a prospect test link. */
export function demoInviteText(businessName: string, link: string): string {
  return [
    `Hello,`,
    '',
    `I built a demo AI agent for ${businessName}. You can test it yourself here:`,
    link,
    '',
    'Press Call and talk to the agent — it answers questions and takes bookings, just like a real receptionist.',
    '',
    'Want me to set this up for your business? Reply and I will walk you through it.',
  ].join('\n');
}
