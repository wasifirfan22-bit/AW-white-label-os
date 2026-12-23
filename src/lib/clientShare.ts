import type { Client } from './types';

/** WhatsApp digits (wa.me needs full international format, no '+', no
 *  trunk 0). Safe transforms only:
 *  - already international (+1 US, +44 UK, +971 UAE, +92 PK …) is kept;
 *    a leading 00 is the international prefix and is stripped;
 *  - "+92 0300 …" drops the trunk 0 after the PK country code;
 *  - a bare PK mobile in local format (03xx xxxxxxx, 11 digits) becomes
 *    92… — this product's sellers/clients are PK-first (JazzCash /
 *    Easypaisa / PKR billing), so 03 is unambiguously a PK mobile here;
 *  - any other bare local 0 number (UK 07…, UAE 05…) is NOT guessed:
 *    '' is returned so the UI hides the WhatsApp button instead of
 *    opening a dead wa.me link. Junk / too short / too long also ''.
 *  Callers already guard on `.length >= 7`, so '' hides the button. */
export function waDigits(phone: string): string {
  // Drop a trailing extension ("… ext 89" / "x89"): its digits are not
  // part of the WhatsApp number and would silently make a wrong link.
  // ";ext=89", "extension 89" and "(ext 89)" are the same extension:
  // their digits used to be appended, making a wrong wa.me number.
  const raw = (phone ?? '').trim()
    .replace(/(?:;\s*ext\.?\s*=?|\bextension\b|\bext\.?|\(\s*ext\.?|\bx)\s*\d+\s*\)?\s*$/i, '')
    .trim();
  let digits = raw.replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2); // 0092… / 0044… -> country code first
  } else if (!raw.startsWith('+') && /^03\d{9}$/.test(digits)) {
    digits = `92${digits.slice(1)}`; // PK local mobile 0300… -> 92300…
  }
  // Trunk 0 typed after the PK country code: +92 0300… -> 92300…
  if (/^9203\d{9}$/.test(digits)) digits = `92${digits.slice(3)}`;
  // Same slip for other trunk-0 countries sold into here (UK 44,
  // UAE 971, Saudi 966, India 91, Germany 49, France 33, …):
  // +44 07123… is a dead wa.me link until the trunk 0 drops. Italy
  // (39) keeps its 0 and Spain/Singapore/Qatar/Kuwait/Bahrain/Oman
  // have no trunk 0, so they are deliberately not listed. Mirrors
  // dropTrunkZero in publicFlowGuard.ts.
  const trunk = digits.match(/^(880|971|966|353|254|234|94|91|90|81|64|61|60|49|44|41|33|31|27|20)0(\d{6,12})$/);
  if (trunk) digits = `${trunk[1]}${trunk[2]}`;
  // Still starts with 0 (other countries' local format, or +0…): the
  // country cannot be known, so no link rather than a dead one.
  if (digits.startsWith('0')) return '';
  if (digits.length < 7 || digits.length > 15) return '';
  return digits;
}

/** Prepared portal-access message the seller sends in one tap (WhatsApp / email). */
export function portalInviteText(c: Client, link: string): string {
  // Whitespace-only legacy fields must not greet "Hello   ,".
  const name = c.contactName?.trim() || c.businessName?.trim() || 'there';
  const email = c.contactEmail?.trim();
  const lines = [
    `Hello ${name}, your AI agent portal is ready.`,
    '',
    `Open your portal here: ${link}`,
    '',
    email
      ? `Create your account with this email (${email}), then sign in with the same email — your portal opens automatically.`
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
  return `${base}#/join/${encodeURIComponent((sellerId ?? '').trim())}`;
}

/** Seller checkout link, optionally carrying a referral (?ref=<sellerId>).
 *  The referred signup is linked to the referrer on verify. */
export function checkoutLink(referrerSellerId?: string | null): string {
  const base = typeof window !== 'undefined'
    ? `${window.location.origin}${window.location.pathname}`
    : 'https://app.awtech.solutions';
  const ref = (referrerSellerId ?? '').trim();
  return ref ? `${base}#/checkout?ref=${encodeURIComponent(ref)}` : `${base}#/checkout`;
}

/** Read the ?ref=<sellerId> referral from a #/checkout?ref=… hash. */
export function referralFromHash(hash: string): string | null {
  const m = hash.match(/^#\/checkout\?(.+)$/);
  if (!m) return null;
  try {
    // A trailing #fragment is not part of the seller id.
    const ref = new URLSearchParams(m[1].split('#')[0]).get('ref')?.trim();
    return ref ? ref : null;
  } catch {
    return null;
  }
}

/** Prepared demo message for a prospect test link. */
export function demoInviteText(businessName: string, link: string): string {
  return [
    `Hello,`,
    '',
    `I built a demo AI agent for ${businessName?.trim() || 'your business'}. You can test it yourself here:`,
    link,
    '',
    // Neutral wording: a chat-only agent has no Call button, and this
    // helper does not know the agent type — never send the prospect
    // looking for a control that is not on the page.
    'Open the link and try the agent yourself — it answers questions about your business and can take booking requests.',
    '',
    'Want me to set this up for your business? Reply and I will walk you through it.',
  ].join('\n');
}
