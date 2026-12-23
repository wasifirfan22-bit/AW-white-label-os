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

// Per-isolate, best-effort: each call mints a new Safepay tracker,
// so one link cannot be used to spam trackers (mirrors create-checkout).
const rateStore = new Map<string, number[]>();
function checkRate(key: string, limit: number): boolean {
  const now = Date.now();
  const stamps = (rateStore.get(key) ?? []).filter((t) => t > now - 60_000);
  if (stamps.length >= limit) { rateStore.set(key, stamps); return false; }
  if (!rateStore.has(key) && rateStore.size >= 10000) {
    for (const [k, v] of rateStore) {
      if (v.every((t) => t <= now - 60_000)) rateStore.delete(k);
    }
    if (rateStore.size >= 10000) return false;
  }
  stamps.push(now);
  rateStore.set(key, stamps);
  return true;
}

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
  const intent = (Deno.env.get('SAFEPAY_INTENT') ?? '').trim().toUpperCase();
  const environmentRaw = (Deno.env.get('SAFEPAY_ENVIRONMENT') ?? 'sandbox').trim().toLowerCase();
  // A typo'd environment/intent must be honest Setup pending, never
  // a silent sandbox checkout presented as a real payment page.
  if (!secretKey || !publicKey || !['CYBERSOURCE', 'MPGS'].includes(intent)
      || !['sandbox', 'production'].includes(environmentRaw)) {
    return json({ error: 'Safepay card checkout is Setup pending.', code: 'not_configured' }, 503);
  }
  const environment = environmentRaw === 'production' ? 'production' : 'sandbox';

  const declared = Number.parseInt(req.headers.get('Content-Length') ?? '', 10);
  if (Number.isFinite(declared) && declared > 16 * 1024) {
    return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
  }
  const rawText = await req.text().catch(() => '');
  if (new TextEncoder().encode(rawText).length > 16 * 1024) {
    return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
  }
  let body: Record<string, unknown> = {};
  try { body = JSON.parse(rawText) as Record<string, unknown>; } catch { body = {}; }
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
    { headers: dbHeaders, signal: AbortSignal.timeout(8000) },
  ).catch(() => null);
  if (!linkRes?.ok) {
    return json({ error: 'Could not load this payment link. Please try again.', code: 'db_error' }, 502);
  }
  const links = await linkRes.json().catch(() => null);
  const link = Array.isArray(links) ? links[0] : undefined;
  if (!link) return json({ error: 'Payment link not found.', code: 'bad_request' }, 400);
  if (link.provider !== 'safepay' || link.currency !== 'USD'
      || !link.amount_usd_minor || !link.fx_rate_pkr_per_usd || !link.amount_pkr_minor) {
    return json({ error: 'Safepay USD checkout is Setup pending for this link.', code: 'not_configured' }, 503);
  }
  if (link.status !== 'active' || (link.expires_at && new Date(link.expires_at).getTime() <= Date.now())) {
    return json({ error: 'This payment link is no longer payable.', code: 'bad_request' }, 400);
  }
  // Live-seller gate (mirrors create-checkout): a suspended/expired
  // seller's link cannot start a card checkout on either provider.
  // No seller at all also fails closed: the webhook RPC refuses such
  // links, so taking the card payment would strand it uncredited.
  if (!link.seller_id) {
    return json({ error: 'This payment link cannot be paid right now.', code: 'seller_expired' }, 403);
  }
  {
    const sellerRes = await fetch(
      `${supabaseUrl}/rest/v1/sellers?id=eq.${encodeURIComponent(String(link.seller_id))}&select=status,expires_at&limit=1`,
      { headers: dbHeaders, signal: AbortSignal.timeout(8000) },
    ).catch(() => null);
    if (!sellerRes?.ok) {
      return json({ error: 'Could not load this payment link. Please try again.', code: 'db_error' }, 502);
    }
    const sellerRows = await sellerRes.json().catch(() => null);
    const sellerRow = Array.isArray(sellerRows) ? sellerRows[0] : undefined;
    const sellerLive = Boolean(sellerRow)
      && sellerRow.status === 'active'
      && !(sellerRow.expires_at && new Date(sellerRow.expires_at).getTime() <= Date.now());
    if (!sellerLive) {
      return json({ error: 'This seller account is not active, so this payment link cannot be paid right now.', code: 'seller_expired' }, 403);
    }
  }
  // Exact PKR charge from the link snapshot — never recomputed from a
  // later owner rate, never derived from caller input.
  const amountMinor = Math.round(Number(link.amount_pkr_minor));
  const usdMinor = Number(link.amount_usd_minor);
  const fxRate = Number(link.fx_rate_pkr_per_usd);
  const expectedMinor = Math.ceil(usdMinor * fxRate);
  if (!Number.isInteger(amountMinor) || amountMinor <= 0 || amountMinor !== expectedMinor
      || !Number.isInteger(usdMinor) || usdMinor <= 0 || !Number.isFinite(fxRate) || fxRate <= 0) {
    return json({ error: 'This payment link has no payable amount.', code: 'bad_request' }, 400);
  }

  if (!checkRate(`link:${link.id}`, 5)) {
    return json({ error: 'Too many checkout attempts. Please wait and try again.', code: 'rate_limited' }, 429);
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
    signal: AbortSignal.timeout(15000),
  }).catch(() => null);
  const session = sessionRes?.ok ? await sessionRes.json().catch(() => null) : null;
  const trackerRaw = session?.data?.tracker?.token ?? session?.tracker?.token ?? '';
  const trackerToken = typeof trackerRaw === 'string' && trackerRaw.length <= 500 ? trackerRaw : '';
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
      signal: AbortSignal.timeout(8000),
    });
    if (tokenRes.ok) {
      const tokenJson = await tokenRes.json().catch(() => null);
      const authRaw = tokenJson?.data?.token ?? tokenJson?.token ?? '';
      authToken = typeof authRaw === 'string' && authRaw.length <= 2000 ? authRaw : '';
    }
  } catch { /* adapter boundary: proceed without tbt */ }

  // Configured site wins over the caller-supplied Origin header, so a
  // non-browser caller cannot bounce a payer to an unrelated site
  // after payment; Origin is only the unconfigured fallback.
  const originCandidate = (Deno.env.get('SITE_URL') ?? '').trim().replace(/\/+$/, '')
    || (req.headers.get('origin') ?? '').trim();
  let origin = '';
  try {
    const parsed = new URL(originCandidate);
    const isLocalhost = parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1';
    if (parsed.protocol === 'https:' || (parsed.protocol === 'http:' && isLocalhost)) {
      origin = parsed.origin;
    }
  } catch { origin = ''; }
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
