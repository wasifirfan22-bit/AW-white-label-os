// @ts-nocheck -- Deno Edge Function (see _shared/safepay.ts for the
// verified Safepay API surface and the unverified adapter boundary).
//
// safepay-create-checkout — server-side Safepay hosted checkout for a
// seller's USD-priced client payment link. Safepay charges the exact
// PKR snapshot amount locked on the link (owner USD/PKR rate at link
// creation); the client pays by card to AW first and the signed
// webhook (safepay-webhook) credits the seller's USD Wallet as pending
// settlement. Redirect back is UI only. A link without an FX snapshot
// (owner rate was unset) is honest Setup pending — never re-priced.
//
// Secrets (set by Wasif himself in Supabase Secrets, never in chat):
//   SAFEPAY_SECRET_KEY, SAFEPAY_PUBLIC_KEY (merchant_api_key),
//   SAFEPAY_ENVIRONMENT (sandbox|production), SAFEPAY_INTENT
//   (CYBERSOURCE|MPGS, from Safepay account setup).
// Without them: 503 not_configured — honest Setup pending, no fake
// checkout. Deploy with JWT verification ON (anon/user JWT gateway).
import { buildSafepayCheckoutUrl, safepayApiBase } from '../_shared/safepay.ts';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const secretKey = (Deno.env.get('SAFEPAY_SECRET_KEY') ?? '').trim();
  const publicKey = (Deno.env.get('SAFEPAY_PUBLIC_KEY') ?? '').trim();
  const intent = (Deno.env.get('SAFEPAY_INTENT') ?? '').trim();
  const environment = (Deno.env.get('SAFEPAY_ENVIRONMENT') ?? 'sandbox').trim() === 'production'
    ? 'production' : 'sandbox';
  if (!secretKey || !publicKey || !intent) {
    return json({ error: 'Safepay card checkout is Setup pending.', code: 'not_configured' }, 503);
  }

  const body = await req.json().catch(() => ({}));
  const token = typeof body?.token === 'string' ? body.token.trim() : '';
  if (token.length < 8 || token.length > 200) {
    return json({ error: 'Payment link token is not valid.', code: 'bad_request' }, 400);
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'Safepay card checkout is Setup pending.', code: 'not_configured' }, 503);
  }
  const dbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
  const linkRes = await fetch(
    `${supabaseUrl}/rest/v1/payment_links?token=eq.${encodeURIComponent(token)}&select=id,seller_id,client_id,label,amount_pkr,currency,provider,amount_usd_minor,fx_rate_pkr_per_usd,amount_pkr_minor,status,expires_at&limit=1`,
    { headers: dbHeaders },
  ).catch(() => null);
  const links = linkRes?.ok ? await linkRes.json().catch(() => null) : null;
  const link = Array.isArray(links) ? links[0] : undefined;
  if (!link) return json({ error: 'Payment link not found.', code: 'bad_request' }, 400);
  if (link.provider !== 'safepay' || link.currency !== 'USD'
      || !link.amount_usd_minor || !link.fx_rate_pkr_per_usd || !link.amount_pkr_minor) {
    return json({ error: 'Safepay USD checkout is Setup pending for this link.', code: 'not_configured' }, 503);
  }
  if (link.status !== 'active' || (link.expires_at && new Date(link.expires_at).getTime() <= Date.now())) {
    return json({ error: 'This payment link is no longer payable.', code: 'bad_request' }, 400);
  }
  // Exact PKR charge from the link snapshot — never recomputed from a
  // later owner rate, never derived from caller input.
  const amountMinor = Math.round(Number(link.amount_pkr_minor));
  const expectedMinor = Math.ceil(Number(link.amount_usd_minor) * Number(link.fx_rate_pkr_per_usd));
  if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor !== expectedMinor) {
    return json({ error: 'This payment link has no payable amount.', code: 'bad_request' }, 400);
  }

  const apiBase = safepayApiBase(environment);
  const sessionRes = await fetch(`${apiBase}/order/payments/v3/`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-SFPY-MERCHANT-SECRET': secretKey },
    body: JSON.stringify({
      merchant_api_key: publicKey,
      intent,
      mode: 'payment',
      currency: 'PKR',
      amount: amountMinor,
      metadata: {
        source: 'aw_white_label_hub', order_id: String(link.id),
        usd_amount_minor: String(link.amount_usd_minor),
        fx_rate_pkr_per_usd: String(link.fx_rate_pkr_per_usd),
      },
    }),
  }).catch(() => null);
  const session = sessionRes?.ok ? await sessionRes.json().catch(() => null) : null;
  const trackerToken = session?.data?.tracker?.token ?? session?.tracker?.token ?? '';
  if (!trackerToken) {
    return json({ error: 'Safepay could not start checkout. Please try again or ask your seller for a manual payment link.', code: 'provider_error' }, 502);
  }

  // Short-lived checkout auth token (Express guide). Request shape is
  // part of the unverified adapter boundary — if it fails we still
  // return the ASP.NET-guide URL shape without tbt rather than
  // blocking a payer; confirm the exact shape in sandbox onboarding.
  let authToken = '';
  try {
    const tokenRes = await fetch(`${apiBase}/client/passport/v1/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-SFPY-MERCHANT-SECRET': secretKey },
      body: JSON.stringify({ merchant_api_key: publicKey }),
    });
    if (tokenRes.ok) {
      const tokenJson = await tokenRes.json().catch(() => null);
      authToken = tokenJson?.data?.token ?? tokenJson?.token ?? '';
    }
  } catch { /* adapter boundary: proceed without tbt */ }

  const origin = (req.headers.get('origin') ?? '').trim()
    || (Deno.env.get('SITE_URL') ?? '').trim().replace(/\/+$/, '');
  const returnUrl = origin ? `${origin}/#/pay/${encodeURIComponent(token)}` : '';
  const checkoutUrl = buildSafepayCheckoutUrl({
    environment,
    trackerToken,
    authToken,
    redirectUrl: returnUrl,
    cancelUrl: returnUrl,
  });
  return json({ checkoutUrl, tracker: trackerToken });
});
