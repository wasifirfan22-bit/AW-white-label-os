// Seller-flow guards (gap-hunt 2026-12-22a): pure checks shared by the
// seller screens so a duplicate contact email, a dead payment link, or
// a junk price/URL is stopped with a clear message instead of silently
// saving something the seller (or their client) cannot use.

/** Another client already uses this contact email (portal claim matches
 *  on contact_email, so a duplicate makes sign-in ambiguous). */
export function duplicateClientEmailIssue(
  clients: Array<{ id: string; businessName: string; contactEmail?: string }>,
  email: string,
  excludeClientId?: string | null,
): string | null {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  const clash = clients.find(
    (c) => c.id !== excludeClientId && (c.contactEmail ?? '').trim().toLowerCase() === clean,
  );
  return clash
    ? `That contact email is already used by ${clash.businessName?.trim() || 'another client'}. Portal sign-in matches on the contact email, so each client needs a different one — nothing was saved.`
    : null;
}

/** Digits-only phone for duplicate comparison: "+44 20…" and
 *  "0044 20…" are the same number; too-short values never match.
 *  A local trunk-0 form ("0300…", "020…") drops its 0 so it can be
 *  compared against the international form the signup stores. */
function duplicatePhoneKey(phone: string | undefined): string {
  const digits = (phone ?? '').replace(/\D/g, '').replace(/^00/, '').replace(/^0/, '');
  return digits.length >= 7 ? digits : '';
}

/** Same number in local vs international dress: the seller typed
 *  "0300 1234567" on the existing client while the signup stored
 *  "+923001234567" — exact-key comparison missed that duplicate
 *  entirely. The shorter (subscriber) part must be at least 9 digits
 *  and differ only by a dial code (1–3 digits); this is warn-only,
 *  the seller still decides. */
function duplicatePhoneKeysMatch(a: string, b: string): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  const [shorter, longer] = a.length < b.length ? [a, b] : [b, a];
  return shorter.length >= 9
    && longer.length - shorter.length <= 3
    && longer.endsWith(shorter);
}

/** A pending signup request that looks like a duplicate of another
 *  client (same contact email, or same contact/business phone under a
 *  different email). The signup RPC blocks a second request with the
 *  same email, but a second email for the same business still lands
 *  as its own pending row — without this note the seller can approve
 *  both and end up with duplicate clients. Warn only: the seller
 *  decides which request to approve and which to reject. */
export function pendingClientDuplicateNote(
  clients: Array<{
    id: string; businessName: string; contactEmail?: string;
    contactPhone?: string; phone?: string; status?: string;
  }>,
  client: {
    id: string; contactEmail?: string; contactPhone?: string; phone?: string;
  },
): string | null {
  const email = (client.contactEmail ?? '').trim().toLowerCase();
  const phones = new Set(
    [duplicatePhoneKey(client.contactPhone), duplicatePhoneKey(client.phone)].filter(Boolean),
  );
  if (!email && phones.size === 0) return null;
  let phoneClash: (typeof clients)[number] | undefined;
  for (const other of clients) {
    if (other.id === client.id) continue;
    if (email && (other.contactEmail ?? '').trim().toLowerCase() === email) {
      return `Possible duplicate: ${other.businessName?.trim() || 'Another client'} (${other.status ?? 'active'}) already uses this contact email. Approving both makes portal sign-in ambiguous — approve one and reject the other.`;
    }
    if (!phoneClash && phones.size > 0
      && [duplicatePhoneKey(other.contactPhone), duplicatePhoneKey(other.phone)]
        .some((key) => [...phones].some((mine) => duplicatePhoneKeysMatch(key, mine)))) {
      phoneClash = other;
    }
  }
  return phoneClash
    ? `Possible duplicate: ${phoneClash.businessName?.trim() || 'Another client'} (${phoneClash.status ?? 'active'}) already uses this phone number. Check before approving — if it is the same business, approve one request and reject the other.`
    : null;
}

export function duplicateProspectEmailIssue(
  prospects: Array<{ businessName: string; email: string }>,
  email: string,
): string | null {
  const clean = email.trim().toLowerCase();
  if (!clean) return null;
  const clash = prospects.find((p) => (p.email ?? '').trim().toLowerCase() === clean);
  return clash
    ? `${clash.businessName?.trim() || 'That business'} is already in your prospect list with that email — nothing was saved. Open the existing prospect instead of adding it twice.`
    : null;
}

/** Only an active link may be (re)sent to a client: sending a claimed,
 *  paid, cancelled, refunded or disputed link invites a double payment
 *  or a payment to a dead link. */
export function paymentLinkSendable(status: string): boolean {
  return status === 'active';
}

export function paymentLinkStatusLabel(status: string): string {
  switch (status) {
    case 'active': return 'Active — waiting for payment';
    case 'claimed': return 'Client says paid — verify it';
    case 'paid': return 'Paid';
    case 'cancelled': return 'Cancelled';
    case 'refunded': return 'Refunded';
    case 'disputed': return 'Disputed — under review';
    default: return status || 'Unknown status';
  }
}

/** What the client should read on the pay page for a non-active link.
 *  Refunded/disputed/unknown used to render amount + method with no
 *  message and no button — a dead page. */
export function payLinkStatusNotice(status: string): { tone: 'ok' | 'err'; text: string } | null {
  switch (status) {
    case 'active': return null;
    case 'cancelled':
      return { tone: 'err', text: 'This payment link was cancelled by the seller. Please ask for a new link — do not pay on this page.' };
    case 'paid':
      return { tone: 'ok', text: 'Payment confirmed for this link. Please do not pay again.' };
    case 'claimed':
      return { tone: 'ok', text: 'You already told the seller you paid — they will verify it shortly. Please do not pay again.' };
    case 'refunded':
      return { tone: 'err', text: 'This payment was refunded. Please contact your seller before paying anything again — do not pay on this page.' };
    case 'disputed':
      return { tone: 'err', text: 'This payment is disputed and under review. Please contact your seller — do not pay again on this page.' };
    default:
      return { tone: 'err', text: 'This payment link is not open for payment. Please ask your seller to send a new payment link — do not pay on this page.' };
  }
}

/** Checkout Step 2 instructions must name the SELECTED method: a
 *  JazzCash/Easypaisa payer was told to copy an IBAN that is not shown. */
export function checkoutPayInstruction(method: string, totalLabel: string): string {
  if (method === 'jazzcash') {
    return `Send ${totalLabel} by JazzCash to the number below, then upload your payment screenshot. Your request stays pending until the owner verifies the payment; only then is your seller account activated.`;
  }
  if (method === 'easypaisa') {
    return `Send ${totalLabel} by Easypaisa to the number below, then upload your payment screenshot. Your request stays pending until the owner verifies the payment; only then is your seller account activated.`;
  }
  return `Transfer ${totalLabel} by normal bank transfer to the IBAN below, then upload your payment screenshot. Your request stays pending until the owner verifies the payment; only then is your seller account activated.`;
}

export function checkoutSendInstruction(method: string, totalLabel: string, promoCode?: string | null): string {
  const promo = promoCode ? ` (promo ${promoCode} applied)` : '';
  if (method === 'jazzcash') {
    return `Send ${totalLabel} to the JazzCash number above${promo}. Copy the number exactly, complete the transfer in your JazzCash app, then upload the payment screenshot below.`;
  }
  if (method === 'easypaisa') {
    return `Send ${totalLabel} to the Easypaisa number above${promo}. Copy the number exactly, complete the transfer in your Easypaisa app, then upload the payment screenshot below.`;
  }
  return `Send ${totalLabel} to the details above${promo}. Copy the IBAN exactly, complete the transfer in your banking app, then upload the payment screenshot below.`;
}

/** Checkout phone: 10-15 digits, and not a placeholder run. */
export function checkoutPhoneValid(phone: string): boolean {
  if (/[A-Za-z]/.test(phone)) return false;
  const digits = phone.replace(/\D/g, '');
  if (digits.length < 10 || digits.length > 15) return false;
  if (/^(\d)\1+$/.test(digits)) return false;
  // Placeholder examples (+1 555 000 0000, +92 300 0000000,
  // +44 20 0000 0000) must not pass as the seller's contact number.
  if (/0{7,}$/.test(digits)) return false;
  if (digits === '1234567890' || digits === '0123456789') return false;
  // Longer sequential runs (12345678901, 98765432109…) are the same
  // placeholder typing with a dial code glued on.
  const seq = digits.replace(/^0+/, '');
  if (seq.length >= 9 && ('12345678901234567890'.includes(seq) || '98765432109876543210'.includes(seq))) return false;
  return true;
}

/** Normalise a website/review URL the way sellers actually type it:
 *  "www.example.com" becomes https://www.example.com instead of the
 *  browser silently blocking the form (input type=url). Junk schemes
 *  and hostnames without a dot are rejected with a clear message. */
export function normalizeWebsiteUrl(
  input: string,
  label = 'Website',
): { ok: true; value: string } | { ok: false; error: string } {
  const raw = input.trim();
  if (!raw) return { ok: true, value: '' };
  if (/\s/.test(raw)) return { ok: false, error: `${label} must be one web address with no spaces, e.g. https://yourwebsite.com — nothing was saved.` };
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw.replace(/^\/+/, '')}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return { ok: false, error: `${label} does not look like a web address — use e.g. https://yourwebsite.com. Nothing was saved.` };
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    return { ok: false, error: `${label} must start with https:// — nothing was saved.` };
  }
  if (url.username || url.password) {
    // user:pass@ in a stored/shown website or logo URL leaks the
    // password to every client who sees the link.
    return { ok: false, error: `${label} must not contain a username or password — use the plain web address, e.g. https://yourwebsite.com. Nothing was saved.` };
  }
  if (url.port === '0') {
    return { ok: false, error: `${label} has an invalid port — check the address, e.g. https://yourwebsite.com. Nothing was saved.` };
  }
  // A trailing dot is a valid fully-qualified domain (www.example.com.)
  // — accept and normalise it away instead of rejecting a real site.
  const host = url.hostname.replace(/\.$/, '');
  const labels = host.split('.');
  const isIpv4 = labels.length === 4 && labels.every((l) => /^\d{1,3}$/.test(l) && Number(l) <= 255);
  // Empty labels (example..com), underscore labels (my_site.com) and
  // one-letter TLDs (example.c) parse as URLs but can never resolve —
  // they used to save as the client's website/review link.
  if (labels.length < 2
    || labels.some((l) => l.length > 63 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/i.test(l))
    || (!isIpv4 && !/^[a-z]{2,}$/i.test(labels[labels.length - 1]))) {
    return { ok: false, error: `${label} needs a full domain, e.g. https://yourwebsite.com — nothing was saved.` };
  }
  if (host !== url.hostname) url.hostname = host;
  return { ok: true, value: url.toString().replace(/\/$/, '') };
}

/** Monthly client price: never silently clamp a negative/blank/huge
 *  entry to $0. $0 stays allowed (a free/trial client is the seller's
 *  choice), but it must be typed on purpose. */
export function monthlyPriceIssue(price: string): string | null {
  const raw = price.trim();
  if (!raw) return 'Enter the monthly price in USD (0 for a free/trial client) — nothing was saved.';
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return 'Monthly price must be $0 or more — nothing was saved.';
  if (n > 100000) return 'Monthly price looks too large — check it (maximum $100,000/month). Nothing was saved.';
  if (Math.round(n * 100) !== n * 100 && Math.abs(Math.round(n * 100) - n * 100) > 1e-9) {
    return 'Monthly price can have at most 2 decimal places (cents) — nothing was saved.';
  }
  return null;
}

/** Brand logo: an https image URL, or an uploaded raster data URL.
 *  Anything else renders as a broken logo on client-facing pages. */
export function logoUrlIssue(logoUrl: string): string | null {
  const raw = logoUrl.trim();
  if (!raw) return null;
  // Payload must actually be base64: "data:image/png;base64," (empty)
  // or junk characters saved fine and rendered as a broken logo.
  if (/^data:image\/(png|jpe?g|gif|webp);base64,[A-Za-z0-9+/]+={0,2}$/i.test(raw)) return null;
  if (/^https:\/\//i.test(raw)) {
    const check = normalizeWebsiteUrl(raw, 'Logo URL');
    return check.ok ? null : check.error;
  }
  return 'Logo URL must be an https:// image link (or upload a logo file on the Landing tab) — settings were not saved.';
}

/** Owner monthly extras: never silently clamp junk to $0/month (that
 *  reads as free) or an affiliate percent into range. */
export function ownerExtrasIssue(phonePrice: string, domainPrice: string, affiliatePercent: string): string | null {
  const phone = Number(phonePrice);
  const domain = Number(domainPrice);
  const affiliate = Number(affiliatePercent);
  if (!phonePrice.trim() || !Number.isFinite(phone) || phone <= 0 || phone > 500) {
    return 'Phone number price must be above $0 and at most $500/month. Nothing was saved — fix it and save again.';
  }
  if (!domainPrice.trim() || !Number.isFinite(domain) || domain <= 0 || domain > 500) {
    return 'Custom domain price must be above $0 and at most $500/month. Nothing was saved — fix it and save again.';
  }
  if (!affiliatePercent.trim() || !Number.isFinite(affiliate) || affiliate < 0 || affiliate > 100) {
    return 'Affiliate commission must be between 0% and 100%. Nothing was saved — fix it and save again.';
  }
  return null;
}
