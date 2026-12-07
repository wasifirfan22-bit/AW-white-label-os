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
