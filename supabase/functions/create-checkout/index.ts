// @ts-nocheck -- Deno Edge Function: Deno globals are not in the app tsconfig
// (which only includes src/ + vite.config.ts), so this file is type-checked
// separately with a Deno shim. Runtime is Supabase Edge Functions (Deno).
//
// create-checkout — Phase 2 Stripe Checkout Session creator (USD only).
//
// The Stripe secret key lives ONLY as the STRIPE_SECRET_KEY Edge Function
// secret; without it the answer is 503 not_configured. Card details are
// entered on Stripe's hosted page — they never touch this platform.
//
// Deploy (JWT verification ON — the Supabase gateway verifies the anon or
// user JWT; this function only checks the header is present):
//   supabase functions deploy create-checkout
//
// Contract:
//   POST { amountCents, label?, successUrl, cancelUrl, customerEmail?,
//          metadata?: { payment_link_token?, payment_link_id?,
//                       payment_request_id?, seller_id? } }
//   200  { id, url }                       (redirect the payer to url)
//   400  { error, code: 'bad_request' }    (amount / URL validation)
//   401  { error, code: 'unauthorized' }
//   502  { error, code: 'provider_error' }
//   503  { error, code: 'not_configured' } (STRIPE_SECRET_KEY unset)
//
// Amount is capped ($0.50–$10,000). successUrl/cancelUrl must be https
// (http only for localhost development), share one origin with each other,
// and match the request Origin header when the browser sends one — so a
// checkout can never bounce a payer to an unrelated site. The metadata is
// echoed back by Stripe to stripe-webhook, which marks the payment paid.

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const MIN_AMOUNT_CENTS = 50;
const MAX_AMOUNT_CENTS = 1_000_000; // $10,000
const MAX_LABEL_CHARS = 120;
const METADATA_KEYS = ['payment_link_token', 'payment_link_id', 'payment_request_id', 'seller_id'];

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
  });
}

function parseReturnUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    const isLocalhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && isLocalhost)) return null;
    return url;
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed. Use POST.', code: 'method_not_allowed' }, 405);
  }

  const authorization = req.headers.get('Authorization') ?? '';
  if (!authorization.toLowerCase().startsWith('bearer ') || authorization.trim().length <= 7) {
    return json({ error: 'Authorization header required.', code: 'unauthorized' }, 401);
  }

  const secretKey = (Deno.env.get('STRIPE_SECRET_KEY') ?? '').trim();
  if (!secretKey) {
    return json(
      { error: 'Card payments are not configured on the server yet (STRIPE_SECRET_KEY secret is not set).', code: 'not_configured' },
      503,
    );
  }

  let body: Record<string, unknown>;
  try {
    body = (await req.json()) as Record<string, unknown>;
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
  }

  const amountCents =
    typeof body.amountCents === 'number'
      ? body.amountCents
      : typeof body.amount_cents === 'number'
        ? body.amount_cents
        : NaN;
  if (!Number.isInteger(amountCents) || amountCents < MIN_AMOUNT_CENTS || amountCents > MAX_AMOUNT_CENTS) {
    return json(
      {
        error: `amountCents must be an integer between ${MIN_AMOUNT_CENTS} and ${MAX_AMOUNT_CENTS} (USD cents).`,
        code: 'bad_request',
      },
      400,
    );
  }
  if (body.currency !== undefined && String(body.currency).toLowerCase() !== 'usd') {
    return json({ error: 'Only USD checkout is supported.', code: 'bad_request' }, 400);
  }

  const successUrl = parseReturnUrl(body.successUrl);
  const cancelUrl = parseReturnUrl(body.cancelUrl);
  if (!successUrl || !cancelUrl) {
    return json(
      { error: 'successUrl and cancelUrl are required and must be https URLs.', code: 'bad_request' },
      400,
    );
  }
  if (successUrl.origin !== cancelUrl.origin) {
    return json({ error: 'successUrl and cancelUrl must share the same origin.', code: 'bad_request' }, 400);
  }
  const originHeader = (req.headers.get('Origin') ?? '').trim();
  if (originHeader && originHeader !== successUrl.origin) {
    return json({ error: 'Return URLs must match the site origin.', code: 'bad_request' }, 400);
  }

  const label =
    (typeof body.label === 'string' && body.label.trim().slice(0, MAX_LABEL_CHARS)) || 'Payment';
  const customerEmail =
    typeof body.customerEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.customerEmail.trim())
      ? body.customerEmail.trim()
      : '';

  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('success_url', successUrl.toString());
  form.set('cancel_url', cancelUrl.toString());
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', 'usd');
  form.set('line_items[0][price_data][unit_amount]', String(amountCents));
  form.set('line_items[0][price_data][product_data][name]', label);
  if (customerEmail) form.set('customer_email', customerEmail);

  // Allowlisted metadata only — stripe-webhook uses it to mark the right
  // payment_links / payment_requests row paid. amount_cents is always set
  // server-side so the webhook can cross-check the paid total.
  const metadataIn =
    body.metadata && typeof body.metadata === 'object'
      ? (body.metadata as Record<string, unknown>)
      : {};
  for (const key of METADATA_KEYS) {
    const value = metadataIn[key];
    if (typeof value === 'string' && value.trim()) {
      form.set(`metadata[${key}]`, value.trim().slice(0, 200));
    }
  }
  form.set('metadata[amount_cents]', String(amountCents));
  const requestId = metadataIn.payment_request_id;
  if (typeof requestId === 'string' && requestId.trim()) {
    form.set('client_reference_id', requestId.trim().slice(0, 200));
  }

  try {
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    const data = (await res.json().catch(() => null)) as { id?: string; url?: string } | null;
    if (!res.ok || !data?.id || !data?.url) {
      console.warn('[create-checkout] Stripe session creation failed with status', res.status);
      return json(
        { error: 'The payment provider could not create a checkout session.', code: 'provider_error', status: res.status },
        502,
      );
    }
    return json({ id: data.id, url: data.url });
  } catch {
    console.warn('[create-checkout] Stripe request error');
    return json({ error: 'The payment provider could not be reached.', code: 'provider_error' }, 502);
  }
});
