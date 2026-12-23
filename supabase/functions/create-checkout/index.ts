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
// Contract (non-topup): the caller names ONE unpaid database row and the
// amount + metadata are derived from that row server-side — a caller
// amount is never trusted (a mismatched one is rejected):
//   POST { paymentLinkToken | paymentLinkId | paymentRequestId,
//          successUrl, cancelUrl, customerEmail? }
//   (metadata.payment_link_token / payment_link_id / payment_request_id
//    are accepted as aliases for the row reference only.)
//   payment_links row must be 'active'; amount_pkr on manual USD links
//   holds whole USD, charged as USD cents. Seller subscription
//   payment_requests are PKR bank-transfer only (2026-12-18) and are
//   REJECTED here — a PKR amount must never be charged as USD. Safepay
//   Safepay USD-priced/PKR-charged links are likewise rejected
//   (safepay-create-checkout owns them; provider check, not currency).
//   200  { id, url }                       (redirect the payer to url)
//   400  { error, code: 'bad_request' }    (amount / URL validation)
//   401  { error, code: 'unauthorized' }
//   502  { error, code: 'provider_error' }
//   503  { error, code: 'not_configured' } (STRIPE_SECRET_KEY unset)
//
// Wallet top-up (DELTA #19): POST { purpose: 'wallet_topup',
// topupRequestId, successUrl, cancelUrl }. The amount is re-derived
// server-side from the pending topup_requests row (fixed denominations
// only, $10/$25/$50/$100) — a caller-supplied amount is never trusted
// on this path, and the request must belong to the signed-in seller.
// stripe-webhook credits the wallet on checkout.session.completed.
//
// Abuse guards: 16 KB body cap, per-IP (20/min) and per-target
// (5/min) in-memory rate limits (per-isolate, best-effort — not a
// durable quota), a Stripe Idempotency-Key on every session create
// (caller-supplied idempotencyKey, else derived from target+amount+
// hour so a double-click/retry returns the same session instead of
// minting duplicates), and a live-seller gate: a payment link whose
// seller is suspended/expired (or whose link itself expired) cannot
// start a checkout. Amount is capped ($0.50–$10,000) after derivation. successUrl/cancelUrl must be https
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
const TOPUP_DENOMINATIONS_CENTS = [1000, 2500, 5000, 10000];
const MAX_BODY_BYTES = 16 * 1024;
const RATE_WINDOW_MS = 60_000;
const rateStore = new Map<string, number[]>();

function clientIp(headers: Headers): string {
  const raw = headers.get('cf-connecting-ip') || headers.get('x-real-ip')
    || headers.get('x-forwarded-for') || '';
  const ip = String(raw).split(',')[0].trim().toLowerCase();
  return ip && ip.length <= 45 && /^[0-9a-f:.]+$/.test(ip) ? ip : 'unknown';
}

function checkRate(key: string, limit: number): boolean {
  const now = Date.now();
  const stamps = (rateStore.get(key) ?? []).filter((t) => t > now - RATE_WINDOW_MS);
  if (stamps.length >= limit) {
    rateStore.set(key, stamps);
    return false;
  }
  // Memory bound: a distinct-key flood inside one window must not grow
  // the store past its cap (pruning only expired keys never shrank it).
  // New keys fail closed while full; tracked keys keep working.
  if (!rateStore.has(key) && rateStore.size >= 10000) {
    for (const [k, v] of rateStore) {
      if (v.every((t) => t <= now - RATE_WINDOW_MS)) rateStore.delete(k);
    }
    if (rateStore.size >= 10000) return false;
  }
  stamps.push(now);
  rateStore.set(key, stamps);
  return true;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function json(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json', ...extra },
  });
}

function rateLimited(): Response {
  return json(
    { error: 'Too many checkout attempts. Please wait and try again.', code: 'rate_limited' },
    429,
    { 'Retry-After': '60' },
  );
}

function parseReturnUrl(raw: unknown): URL | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const url = new URL(raw.trim());
    const isLocalhost = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.username || url.password) return null;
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

  if (!checkRate(`ip:${clientIp(req.headers)}`, 20)) return rateLimited();

  let body: Record<string, unknown>;
  try {
    const declared = Number.parseInt(req.headers.get('Content-Length') ?? '', 10);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
    }
    const rawText = await req.text();
    if (new TextEncoder().encode(rawText).length > MAX_BODY_BYTES) {
      return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
    }
    body = JSON.parse(rawText) as Record<string, unknown>;
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'Request body must be a JSON object.', code: 'bad_request' }, 400);
  }

  // Wallet top-up: amount comes from the server-side request row only.
  let topup: { requestId: string; sellerId: string } | null = null;
  // Durable duplicate-session guard (DELTA #22 columns): a still-open
  // checkout session for this exact row is reused, never duplicated.
  let existingSession: { id: string; url: string } | null = null;
  let sessionTable = '';
  const readExistingSession = (row: Record<string, unknown> | undefined) => {
    const sid = typeof row?.checkout_session_id === 'string' ? row.checkout_session_id : '';
    const surl = typeof row?.checkout_url === 'string' ? row.checkout_url : '';
    const created = typeof row?.checkout_created_at === 'string'
      ? new Date(row.checkout_created_at).getTime() : 0;
    // Stripe sessions expire within 24h; reuse only while fresh.
    if (sid && surl && created && Date.now() - created < 23 * 60 * 60 * 1000) {
      existingSession = { id: sid, url: surl };
    }
  };
  let amountCents =
    typeof body.amountCents === 'number'
      ? body.amountCents
      : typeof body.amount_cents === 'number'
        ? body.amount_cents
        : NaN;
  if (body.purpose === 'wallet_topup') {
    const requestId = typeof body.topupRequestId === 'string' ? body.topupRequestId.trim() : '';
    if (!UUID_RE.test(requestId)) {
      return json({ error: 'topupRequestId must be the id of a pending top-up request.', code: 'bad_request' }, 400);
    }
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
    const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
    const anonKey = (Deno.env.get('SUPABASE_ANON_KEY') ?? '').trim();
    if (!supabaseUrl || !serviceKey || !anonKey) {
      return json(
        { error: 'Wallet top-up is not configured on the server yet.', code: 'not_configured' },
        503,
      );
    }
    // The request must belong to the signed-in seller.
    let userId = '';
    try {
      const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { apikey: anonKey, Authorization: authorization },
        signal: AbortSignal.timeout(8000),
      });
      if (!userRes.ok) return json({ error: 'Invalid or expired session.', code: 'unauthorized' }, 401);
      const user = (await userRes.json()) as { id?: string; role?: string };
      if (!user.id || user.role === 'anon') {
        return json({ error: 'A signed-in seller session is required to top up.', code: 'unauthorized' }, 401);
      }
      userId = user.id;
    } catch {
      return json({ error: 'Could not verify the session. Please try again.', code: 'auth_check_failed' }, 502);
    }
    const dbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
    const sellerRes = await fetch(
      `${supabaseUrl}/rest/v1/sellers?user_id=eq.${encodeURIComponent(userId)}&status=eq.active&select=id,expires_at&limit=1`,
      { headers: dbHeaders, signal: AbortSignal.timeout(8000) },
    ).catch(() => null);
    if (!sellerRes?.ok) {
      return json({ error: 'Could not load your seller account. Please try again.', code: 'db_error' }, 502);
    }
    const sellerRows = ((await sellerRes.json().catch(() => null)) as Array<{ id?: string; expires_at?: string | null }> | null);
    const sellerId = Array.isArray(sellerRows) ? sellerRows[0]?.id : undefined;
    if (!sellerId) {
      return json({ error: 'Only an active seller account can top up a wallet.', code: 'forbidden' }, 403);
    }
    const sellerExpiry = Array.isArray(sellerRows) ? sellerRows[0]?.expires_at : null;
    if (sellerExpiry && new Date(sellerExpiry).getTime() <= Date.now()) {
      return json({ error: 'Your seller account has expired. Please renew to continue.', code: 'seller_expired' }, 403);
    }
    const reqRes = await fetch(
      `${supabaseUrl}/rest/v1/topup_requests?id=eq.${encodeURIComponent(requestId)}&select=*&limit=1`,
      { headers: dbHeaders, signal: AbortSignal.timeout(8000) },
    ).catch(() => null);
    if (!reqRes?.ok) {
      return json({ error: 'Could not load the top-up request. Please try again.', code: 'db_error' }, 502);
    }
    const reqRows = ((await reqRes.json().catch(() => null)) as Array<{ seller_id?: string; amount_cents?: number; status?: string }> | null);
    const row = Array.isArray(reqRows) ? reqRows[0] : undefined;
    if (!row || row.seller_id !== sellerId) {
      return json({ error: 'Top-up request not found for this account.', code: 'bad_request' }, 400);
    }
    if (row.status !== 'pending') {
      return json({ error: 'This top-up request is no longer pending.', code: 'bad_request' }, 400);
    }
    if (!TOPUP_DENOMINATIONS_CENTS.includes(Number(row.amount_cents))) {
      return json({ error: 'This top-up amount is not a fixed denomination.', code: 'bad_request' }, 400);
    }
    // Server-derived amount wins; a mismatched caller amount is rejected
    // outright instead of silently charging either value.
    if (Number.isInteger(amountCents) && amountCents !== Number(row.amount_cents)) {
      return json({ error: 'Amount does not match the top-up request.', code: 'bad_request' }, 400);
    }
    amountCents = Number(row.amount_cents);
    topup = { requestId, sellerId };
    sessionTable = 'topup_requests';
    readExistingSession(row as unknown as Record<string, unknown>);
  }
  // Non-topup: amount + metadata come from the unpaid DB row only.
  let derived: { label: string; metadata: Record<string, string>; referenceId: string } | null = null;
  if (!topup) {
    const metaIn =
      body.metadata && typeof body.metadata === 'object'
        ? (body.metadata as Record<string, unknown>)
        : {};
    const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
    const linkToken = str(body.paymentLinkToken) || str(metaIn.payment_link_token);
    const linkId = str(body.paymentLinkId) || str(metaIn.payment_link_id);
    const requestId = str(body.paymentRequestId) || str(metaIn.payment_request_id);
    const targets = [linkToken, linkId, requestId].filter(Boolean).length;
    if (targets !== 1) {
      return json(
        { error: 'Name exactly one unpaid payment link or payment request to pay.', code: 'bad_request' },
        400,
      );
    }
    if (requestId) {
      return json({ error: 'Seller subscription is paid by PKR bank transfer at checkout, not by card.', code: 'bad_request' }, 400);
    }
    if (linkId && !UUID_RE.test(linkId)) {
      return json({ error: 'Payment reference is not valid.', code: 'bad_request' }, 400);
    }
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
    const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
    if (!supabaseUrl || !serviceKey) {
      return json({ error: 'Card payments are not configured on the server yet.', code: 'not_configured' }, 503);
    }
    const dbHeaders = { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` };
    const path = requestId
      ? `payment_requests?id=eq.${encodeURIComponent(requestId)}&select=*&limit=1`
      : linkToken
        ? `payment_links?token=eq.${encodeURIComponent(linkToken)}&select=*&limit=1`
        : `payment_links?id=eq.${encodeURIComponent(linkId)}&select=*&limit=1`;
    const rowRes = await fetch(`${supabaseUrl}/rest/v1/${path}`, { headers: dbHeaders, signal: AbortSignal.timeout(8000) }).catch(() => null);
    if (!rowRes?.ok) {
      return json({ error: 'Could not load this payment. Please try again.', code: 'db_error' }, 502);
    }
    const rows = ((await rowRes.json().catch(() => null)) as Array<Record<string, unknown>> | null);
    const row = Array.isArray(rows) ? rows[0] : undefined;
    if (!row) {
      return json({ error: 'Payment not found.', code: 'bad_request' }, 400);
    }
    if (row.provider === 'safepay' || row.currency === 'PKR') {
      return json({ error: 'This is a Safepay payment link — use Safepay checkout.', code: 'bad_request' }, 400);
    }
    const wantStatus = 'active';
    if (row.status !== wantStatus) {
      return json({ error: 'This payment is no longer awaiting payment.', code: 'bad_request' }, 400);
    }
    if (!requestId) {
      // Live-seller gate: an expired link, or a suspended/expired
      // seller's link, cannot start a card checkout.
      const linkExpiry = typeof row.expires_at === 'string' ? row.expires_at : null;
      if (linkExpiry && new Date(linkExpiry).getTime() <= Date.now()) {
        return json({ error: 'This payment link has expired. Please ask the seller for a new link.', code: 'payment_link_expired' }, 400);
      }
      // No seller at all also fails closed (safepay-create-checkout
      // parity): taking a card payment for an orphaned link strands
      // it with no seller to credit or invoice.
      if (!row.seller_id) {
        return json(
          { error: 'This payment link cannot be paid right now.', code: 'seller_expired' },
          403,
        );
      }
      {
        const sellerRes2 = await fetch(
          `${supabaseUrl}/rest/v1/sellers?id=eq.${encodeURIComponent(String(row.seller_id))}&select=status,expires_at&limit=1`,
          { headers: dbHeaders, signal: AbortSignal.timeout(8000) },
        ).catch(() => null);
        if (!sellerRes2?.ok) {
          return json({ error: 'Could not load this payment. Please try again.', code: 'db_error' }, 502);
        }
        const sellerRows2 = ((await sellerRes2.json().catch(() => null)) as Array<{ status?: string; expires_at?: string | null }> | null);
        const sellerRow2 = Array.isArray(sellerRows2) ? sellerRows2[0] : undefined;
        const sellerLive = Boolean(sellerRow2)
          && sellerRow2?.status === 'active'
          && !(sellerRow2?.expires_at && new Date(sellerRow2.expires_at).getTime() <= Date.now());
        if (!sellerLive) {
          return json(
            { error: 'This seller account is not active, so this payment link cannot be paid right now.', code: 'seller_expired' },
            403,
          );
        }
      }
    }
    sessionTable = requestId ? 'payment_requests' : 'payment_links';
    readExistingSession(row);
    const rowAmountCents = Math.round(Number(row.amount_pkr)) * 100;
    if (!Number.isInteger(rowAmountCents) || rowAmountCents <= 0) {
      return json({ error: 'This payment has no payable amount.', code: 'bad_request' }, 400);
    }
    if (Number.isInteger(amountCents) && amountCents !== rowAmountCents) {
      return json({ error: 'Amount does not match the payment record.', code: 'bad_request' }, 400);
    }
    amountCents = rowAmountCents;
    derived = requestId
      ? {
          label: 'AW White Label Hub — yearly seller account',
          metadata: { payment_request_id: String(row.id) },
          referenceId: String(row.id),
        }
      : {
          label: String(row.label ?? 'Payment').slice(0, MAX_LABEL_CHARS) || 'Payment',
          metadata: {
            payment_link_id: String(row.id),
            payment_link_token: String(row.token ?? ''),
            ...(row.seller_id ? { seller_id: String(row.seller_id) } : {}),
          },
          referenceId: String(row.id),
        };
  }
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

  const label = topup ? 'Phone wallet top-up' : derived!.label;
  const customerEmail =
    typeof body.customerEmail === 'string' && body.customerEmail.trim().length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(body.customerEmail.trim())
      ? body.customerEmail.trim()
      : '';

  const targetId = topup ? topup.requestId : derived!.referenceId;
  // A recorded session is reused only while Stripe still shows it
  // open, unpaid and for exactly this amount/currency. Reusing a
  // completed/expired session (or one minted before the amount
  // changed) strands the payer on a dead page or charges the wrong
  // amount, which the webhook then refuses to mark paid. When
  // Stripe cannot be asked, reuse stands — minting a second payable
  // session blind is the worse failure.
  let staleSessionId = '';
  if (existingSession) {
    let reusable = true;
    try {
      const checkRes = await fetch(
        `https://api.stripe.com/v1/checkout/sessions/${encodeURIComponent(existingSession.id)}`,
        { headers: { Authorization: `Bearer ${secretKey}` }, signal: AbortSignal.timeout(8000) },
      );
      if (checkRes.status === 404) {
        reusable = false; // definitively gone — mint a replacement
      } else if (checkRes.ok) {
        const live = (await checkRes.json().catch(() => null)) as {
          status?: string; payment_status?: string; amount_total?: number; currency?: string;
        } | null;
        if (live && (live.status !== 'open' || live.payment_status === 'paid'
          || live.amount_total !== amountCents
          || (live.currency ?? '').toLowerCase() !== 'usd')) {
          reusable = false;
        }
      }
    } catch {
      reusable = true;
    }
    if (reusable) return json(existingSession);
    staleSessionId = existingSession.id;
  }
  if (!checkRate(`target:${targetId}`, 5)) return rateLimited();

  const form = new URLSearchParams();
  form.set('mode', 'payment');
  form.set('success_url', successUrl.toString());
  form.set('cancel_url', cancelUrl.toString());
  form.set('line_items[0][quantity]', '1');
  form.set('line_items[0][price_data][currency]', 'usd');
  form.set('line_items[0][price_data][unit_amount]', String(amountCents));
  form.set('line_items[0][price_data][product_data][name]', label);
  if (customerEmail) form.set('customer_email', customerEmail);

  // Metadata is server-derived from the DB row (or the top-up request) —
  // caller metadata beyond the row reference is never echoed to Stripe.
  form.set('metadata[amount_cents]', String(amountCents));
  if (topup) {
    form.set('metadata[purpose]', 'wallet_topup');
    form.set('metadata[topup_request_id]', topup.requestId);
    form.set('metadata[seller_id]', topup.sellerId);
    form.set('client_reference_id', topup.requestId);
  } else if (derived) {
    for (const [key, value] of Object.entries(derived.metadata)) {
      if (value) form.set(`metadata[${key}]`, value.slice(0, 200));
    }
    form.set('client_reference_id', derived.referenceId);
  }

  // Mirror the ids into payment_intent metadata so refund/dispute
  // events (which carry the charge, not the session) can be matched
  // back to the exact row by stripe-webhook.
  for (const [key, value] of [...form.entries()]) {
    if (key.startsWith('metadata[')) {
      form.set(`payment_intent_data[${key}]`, value);
    }
  }

  // Caller-supplied idempotency keys are IGNORED: varying the key
  // per click minted duplicate payable sessions for one row. The
  // derived key is stable for the row+amount (Stripe retains keys
  // 24h, matching session lifetime) — no hour bucket, which used to
  // allow a second live session an hour later.
  // A replacement for a dead session needs its own key: the base key
  // would make Stripe hand back the completed/expired session. The
  // suffix is the dead session id, so repeat clicks derive the same
  // replacement instead of minting duplicates.
  const idempotencyKey = staleSessionId
    ? `aw-checkout-${targetId}-${amountCents}-after-${staleSessionId}`
    : `aw-checkout-${targetId}-${amountCents}`;

  try {
    const res = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secretKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        'Idempotency-Key': idempotencyKey,
      },
      body: form.toString(),
      signal: AbortSignal.timeout(15000),
    });
    const data = (await res.json().catch(() => null)) as { id?: string; url?: string } | null;
    if (!res.ok || !data?.id || !data?.url) {
      console.warn('[create-checkout] Stripe session creation failed with status', res.status);
      return json(
        { error: 'The payment provider could not create a checkout session.', code: 'provider_error', status: res.status },
        502,
      );
    }
    // Record the session on the row (DELTA #22) so the next click
    // reuses it durably; pre-delta this PATCH fails and is ignored —
    // the stable idempotency key still guards duplicates.
    {
      const supabaseUrl2 = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
      const serviceKey2 = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
      if (supabaseUrl2 && serviceKey2 && sessionTable) {
        await fetch(`${supabaseUrl2}/rest/v1/${sessionTable}?id=eq.${encodeURIComponent(targetId)}`, {
          method: 'PATCH',
          headers: {
            apikey: serviceKey2,
            Authorization: `Bearer ${serviceKey2}`,
            'Content-Type': 'application/json',
            Prefer: 'return=minimal',
          },
          body: JSON.stringify({
            checkout_session_id: data.id,
            checkout_url: data.url,
            checkout_created_at: new Date().toISOString(),
          }),
          signal: AbortSignal.timeout(8000),
        }).catch(() => null);
      }
    }
    return json({ id: data.id, url: data.url });
  } catch {
    console.warn('[create-checkout] Stripe request error');
    return json({ error: 'The payment provider could not be reached.', code: 'provider_error' }, 502);
  }
});
