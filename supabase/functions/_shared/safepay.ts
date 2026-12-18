// Safepay adapter — verified against Safepay's public docs on
// 2026-12-18:
// - Express Checkout guide: https://safepay-docs.netlify.app/build-your-integration/express-checkout/
//   POST /order/payments/v3/ with X-SFPY-MERCHANT-SECRET header,
//   merchant_api_key, intent (CYBERSOURCE|MPGS), mode, currency,
//   amount in minor units, metadata {source, order_id}; response
//   data.tracker.token; POST /client/passport/v1/token for the
//   short-lived checkout auth token (tbt).
// - ASP.NET guide: https://safepay.helpscoutdocs.com/article/173-asp-net-integration-guide
//   sandbox https://sandbox.api.getsafepay.com, production API
//   https://api.getsafepay.com, production checkout
//   https://getsafepay.com/checkout/pay, PKR 100 = 10000 minor units,
//   webhook is the source of truth (redirect is UI only), webhooks
//   may repeat and must be handled idempotently.
// - HMAC guide: https://safepay-docs.netlify.app/developers/webhooks/verify-hmac-signatures/
//   X-SFPY-SIGNATURE = HMAC-SHA512 hex of the raw body with the
//   dashboard shared secret; events include payment.succeeded /
//   payment.failed.
//
// UNVERIFIED until sandbox/production onboarding (adapter boundary):
// exact hosted-checkout URL parameter set (the ASP.NET guide shows
// tracker/source/redirect_url/cancel_url; the Express guide adds the
// tbt auth token + environment), the account's intent value, and the
// exact webhook payload field names for fee/net. Parsing below is
// defensive across documented shapes; fee/net stay null when absent
// and are never invented. Confirm all three with Safepay before live
// use, together with written approval for collecting client card
// payments for multiple sellers under this wallet model.

export interface SafepayConfig {
  secretKey: string;
  publicKey: string;
  webhookSecret: string;
  environment: 'sandbox' | 'production';
  intent: string;
}

export function safepayApiBase(env: 'sandbox' | 'production'): string {
  return env === 'production' ? 'https://api.getsafepay.com' : 'https://sandbox.api.getsafepay.com';
}

export function safepayCheckoutBase(env: 'sandbox' | 'production'): string {
  return env === 'production'
    ? 'https://getsafepay.com/checkout/pay'
    : 'https://sandbox.api.getsafepay.com/checkout/pay';
}

export function buildSafepayCheckoutUrl(args: {
  environment: 'sandbox' | 'production';
  trackerToken: string;
  authToken: string;
  redirectUrl: string;
  cancelUrl: string;
}): string {
  const url = new URL(safepayCheckoutBase(args.environment));
  url.searchParams.set('tracker', args.trackerToken);
  if (args.authToken) url.searchParams.set('tbt', args.authToken);
  url.searchParams.set('env', args.environment);
  url.searchParams.set('source', 'hosted');
  url.searchParams.set('redirect_url', args.redirectUrl);
  url.searchParams.set('cancel_url', args.cancelUrl);
  return url.toString();
}

function hex(bytes: ArrayBuffer): string {
  return [...new Uint8Array(bytes)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function verifySafepaySignature(
  rawBody: string,
  signatureHeader: string | null,
  webhookSecret: string,
): Promise<boolean> {
  if (!signatureHeader || !webhookSecret) return false;
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw', enc.encode(webhookSecret), { name: 'HMAC', hash: 'SHA-512' }, false, ['sign'],
  );
  const expected = hex(await crypto.subtle.sign('HMAC', key, enc.encode(rawBody)));
  const given = signatureHeader.trim().toLowerCase();
  if (given.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i += 1) diff |= expected.charCodeAt(i) ^ given.charCodeAt(i);
  return diff === 0;
}

export interface SafepayWebhookPayment {
  eventType: string;
  trackerToken: string;
  paymentLinkId: string;
  eventId: string | null;
  grossMinor: number | null;
  feeMinor: number | null;
  netMinor: number | null;
  currency: string | null;
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === 'object' ? (v as Record<string, unknown>) : {};
}

function firstString(...values: unknown[]): string {
  for (const v of values) if (typeof v === 'string' && v.trim()) return v.trim();
  return '';
}

function firstNumber(...values: unknown[]): number | null {
  for (const v of values) {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    if (Number.isFinite(n)) return Math.round(n);
  }
  return null;
}

/** Defensive parse across documented payload shapes; null when the
 *  event is not a successful payment we can tie to a payment link. */
export function parseSafepayWebhook(payload: unknown): SafepayWebhookPayment | null {
  const root = asRecord(payload);
  const data = asRecord(root.data ?? root);
  const tracker = asRecord(data.tracker ?? root.tracker);
  const metadata = asRecord(data.metadata ?? tracker.metadata ?? root.metadata);
  const eventType = firstString(root.type, root.event, root.event_type, data.type, data.event);
  const state = firstString(tracker.state, data.state);
  const succeeded = eventType === 'payment.succeeded' || state === 'TRACKER_ENDED';
  if (!succeeded) return null;
  const trackerToken = firstString(tracker.token, data.tracker_token, root.tracker_token, data.token);
  const paymentLinkId = firstString(metadata.order_id, metadata.payment_link_id, data.order_id);
  if (!trackerToken || !paymentLinkId) return null;
  return {
    eventType: eventType || state,
    trackerToken,
    paymentLinkId,
    eventId: firstString(root.id, data.id, root.event_id) || null,
    grossMinor: firstNumber(data.amount, tracker.amount, root.amount),
    feeMinor: firstNumber(data.fee, data.gateway_fee, tracker.fee),
    netMinor: firstNumber(data.net_amount, data.net, tracker.net_amount),
    currency: firstString(data.currency, tracker.currency, root.currency) || null,
  };
}
