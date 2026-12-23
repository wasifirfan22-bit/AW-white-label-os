// Outreach email draft for AI Home lead finder results.
//
// Pure function, no AI/Gemini dependency: the seller asks AI Home to find
// businesses, then "Write email" produces a ready-to-send draft with the
// seller's own brand and landing (client signup) link already filled in.
// No placeholders are left behind — every value is either filled from the
// input or the sentence that needs it is omitted cleanly.

export interface OutreachDraftInput {
  businessName: string;
  industry?: string;
  city?: string;
  sellerName?: string;
  brandName?: string;
  landingLink?: string;
  /** Optional monthly price in USD; shown only when the seller sets it. */
  priceUsd?: number;
}

export interface OutreachDraft {
  subject: string;
  body: string;
}

function clean(value: string | undefined): string {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

/** Build a copy-ready outreach email for one found business. */
export function buildOutreachDraft(input: OutreachDraftInput): OutreachDraft {
  const business = clean(input.businessName) || 'your business';
  const industry = clean(input.industry);
  const city = clean(input.city);
  const seller = clean(input.sellerName);
  const brand = clean(input.brandName);
  // Only a real http(s) link goes in the email: a broken value
  // ("https://exam ple.com") or a leftover placeholder
  // ("{landing_link}") sent to a prospect is worse than the
  // reply-for-a-demo sentence used when no link is set.
  const rawLink = (input.landingLink ?? '').trim();
  let link = '';
  if (rawLink && !/\s/.test(rawLink)) {
    try {
      const parsed = new URL(rawLink);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') link = rawLink;
    } catch { /* not a URL — omit the link sentence */ }
  }

  const subject = `Build your own AI call agent for ${business} in just 1 minute`;

  const where = city ? ` in ${city}` : '';
  // Lowercase the trade, but keep acronyms ("IT Services", not "it services").
  // Industries that already read as a plural ("Professional Services",
  // "Salons") or as a catch-all ("Other") must not gain a second
  // "businesses" — "I help other businesses" tells the prospect nothing.
  const tradeWords = industry
    ? industry.split(' ').map((w) => (/^[A-Z]{2,}$/.test(w) ? w : w.toLowerCase())).join(' ')
    : '';
  const lastWord = tradeWords.split(' ').pop() ?? '';
  const trade = !industry || tradeWords === 'other'
    ? 'businesses like yours'
    : lastWord === 'business'
      ? `${tradeWords.slice(0, -'business'.length)}businesses`
      : /s$/.test(lastWord) && !/ss$/.test(lastWord)
        ? tradeWords
        : `${tradeWords} businesses`;

  const lines: string[] = [
    `Hello ${business} team,`,
    '',
    `I help ${trade}${where} answer every call and message, even after hours. ` +
      `With an AI call agent and chatbot, ${business} can take bookings, answer common ` +
      'questions, and capture leads automatically — no missed calls, no waiting on replies.',
    '',
  ];

  if (link) {
    lines.push(
      'You can build and test your own AI agent in about a minute here:',
      link,
      '',
      'Talk to the agent yourself first. If you like it, we set it up on your number and website for you.',
      '',
    );
  } else {
    lines.push(
      'Reply to this email and I will send you a live demo you can talk to yourself. ' +
        'If you like it, we set it up on your number and website for you.',
      '',
    );
  }

  // Round to whole cents first: a sub-cent price (0.001) used to
  // print "Plans start from $0/month" — a price nobody set.
  // (priceUsd * 100 can overflow to Infinity for absurd inputs,
  // which printed "Plans start from $∞/month".)
  const rawCents = input.priceUsd && Number.isFinite(input.priceUsd)
    ? Math.round(input.priceUsd * 100)
    : 0;
  const priceCents = Number.isFinite(rawCents) ? rawCents : 0;
  if (priceCents >= 1) {
    const price = (priceCents / 100).toLocaleString('en-US', { maximumFractionDigits: 2 });
    lines.push(`Plans start from $${price}/month, with no long-term contract.`, '');
  }
  lines.push('Would a short demo this week work for you?', '');

  if (seller && brand) lines.push('Best regards,', seller, brand);
  else if (seller) lines.push('Best regards,', seller);
  else if (brand) lines.push('Best regards,', brand);
  else lines.push('Best regards');

  return { subject, body: lines.join('\n') };
}

/** Full copy-ready text: subject line first, then the body. */
export function outreachDraftText(draft: OutreachDraft): string {
  return `Subject: ${draft.subject}\n\n${draft.body}`;
}
