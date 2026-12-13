// @ts-nocheck -- Deno Edge Function: Deno globals are not in the app tsconfig
// (which only includes src/ + vite.config.ts), so this file is type-checked
// separately with a Deno shim. Runtime is Supabase Edge Functions (Deno).
//
// stripe-webhook — Phase 2 Stripe webhook receiver.
//
// Verifies the Stripe-Signature header (HMAC-SHA256 over "<t>.<raw body>"
// with STRIPE_WEBHOOK_SECRET, 5-minute timestamp tolerance). Without that
// secret the answer is 503 not_configured — an unverified event is never
// treated as a payment.
//
// On checkout.session.completed the session metadata decides what was paid:
//   metadata.payment_link_token  -> public.payment_links row (by token)
//   metadata.payment_link_id     -> public.payment_links row (by id)
//   metadata.payment_request_id  -> public.payment_requests row (by id)
//   metadata.purpose=wallet_topup + metadata.topup_request_id
//     -> credit the seller wallet (DELTA #19) by the request row's
//        fixed denomination, then mark the request paid. The credit
//        is idempotent per Stripe session, so replays never double-pay.
//   client_reference_id          -> same as payment_request_id (fallback)
// Updates run with the service role and only from the unpaid state
// (payment_links.status 'active' -> 'paid', payment_requests.status
// 'pending' -> 'verified'), so a replayed event cannot double-apply. The
// session must be payment_status 'paid' in USD, and amount_total must
// equal the amount on the database row being marked paid (metadata alone
// is never trusted) — otherwise nothing is marked paid. Every verified
// event is also recorded
// in public.webhook_events (best effort).
//
// Deploy with --no-verify-jwt (Stripe sends no Supabase JWT; the Stripe
// signature is the authentication):
//   supabase functions deploy stripe-webhook --no-verify-jwt
// Webhook URL: https://<project-ref>.supabase.co/functions/v1/stripe-webhook

const SIGNATURE_TOLERANCE_SEC = 300;

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function notConfigured(what: string): Response {
  return json({ error: `${what} is not configured on the server yet.`, code: 'not_configured' }, 503);
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacSha256Hex(secret: string, data: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(data));
  return [...new Uint8Array(signature)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Stripe-Signature: "t=<unix>,v1=<hex>[,v1=<hex>...]" (multiple v1 values
// appear during secret rotation — any match accepts).
async function verifyStripeSignature(
  secret: string,
  rawBody: string,
  header: string,
): Promise<boolean> {
  if (!header) return false;
  let timestamp = '';
  const signatures: string[] = [];
  for (const part of header.split(',')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const value = part.slice(eq + 1).trim();
    if (key === 't') timestamp = value;
    if (key === 'v1') signatures.push(value);
  }
  if (!timestamp || signatures.length === 0) return false;
  const ts = Number.parseInt(timestamp, 10);
  if (!Number.isFinite(ts)) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - ts) > SIGNATURE_TOLERANCE_SEC) return false;
  const expected = await hmacSha256Hex(secret, `${timestamp}.${rawBody}`);
  return signatures.some((sig) => timingSafeEqual(sig, expected));
}

// ---------- Supabase REST (service role, no SDK import) ----------

interface DbConfig {
  url: string;
  serviceKey: string;
}

function dbConfig(): DbConfig | null {
  const url = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
}

async function dbFetch(
  db: DbConfig,
  path: string,
  init: { method?: string; body?: unknown; prefer?: string } = {},
): Promise<{ ok: boolean; status: number; data: unknown }> {
  try {
    const res = await fetch(`${db.url}/rest/v1/${path}`, {
      method: init.method ?? 'GET',
      headers: {
        apikey: db.serviceKey,
        Authorization: `Bearer ${db.serviceKey}`,
        'Content-Type': 'application/json',
        ...(init.prefer ? { Prefer: init.prefer } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
    });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  }
}

interface CheckoutSession {
  id?: string;
  amount_total?: number;
  currency?: string;
  payment_status?: string;
  payment_intent?: string;
  client_reference_id?: string;
  metadata?: Record<string, string>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed. Use POST.', code: 'method_not_allowed' }, 405);
  }

  const webhookSecret = (Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '').trim();
  if (!webhookSecret) return notConfigured('Stripe webhook (STRIPE_WEBHOOK_SECRET)');

  const rawBody = await req.text();
  const signatureHeader = req.headers.get('Stripe-Signature') ?? '';
  const verified = await verifyStripeSignature(webhookSecret, rawBody, signatureHeader);
  if (!verified) {
    console.warn('[stripe-webhook] signature verification failed');
    return json({ error: 'Invalid Stripe signature.', code: 'invalid_signature' }, 400);
  }

  const db = dbConfig();
  if (!db) {
    // 503 makes Stripe retry later, once the function is fully configured —
    // the payment is not silently dropped.
    return notConfigured('Stripe webhook database access (SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY)');
  }

  let event: { id?: string; type?: string; data?: { object?: CheckoutSession } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
  }

  const eventType = event.type ?? 'unknown';
  const session: CheckoutSession = event.data?.object ?? {};
  const metadata = session.metadata ?? {};

  let handled = 'ignored';

  if (eventType === 'checkout.session.completed') {
    if (session.payment_status !== 'paid') {
      handled = 'ignored_unpaid_session';
    } else if ((session.currency ?? '').toLowerCase() !== 'usd') {
      console.warn('[stripe-webhook] non-USD session — nothing marked paid');
      handled = 'ignored_currency_mismatch';
    } else if (typeof session.amount_total !== 'number') {
      handled = 'ignored_amount_mismatch';
    } else {
      const expectedCents = Number.parseInt(metadata.amount_cents ?? '', 10);
      const amountMismatch =
        Number.isFinite(expectedCents) &&
        typeof session.amount_total === 'number' &&
        expectedCents !== session.amount_total;
      if (amountMismatch) {
        console.warn('[stripe-webhook] amount mismatch — nothing marked paid');
        handled = 'ignored_amount_mismatch';
      } else {
        const reference = session.payment_intent || session.id || null;
        const topupRequestId = (metadata.topup_request_id ?? '').trim();
        if (metadata.purpose === 'wallet_topup' && UUID_RE.test(topupRequestId)) {
          // Amount comes from the request row, never from metadata:
          // it must be a fixed denomination and equal what was paid.
          const reqRes = await dbFetch(
            db,
            `topup_requests?id=eq.${encodeURIComponent(topupRequestId)}&select=id,seller_id,amount_cents,status&limit=1`,
          );
          const reqRows = reqRes.data as Array<{ seller_id?: string; amount_cents?: number; status?: string }> | null;
          const row = reqRes.ok && Array.isArray(reqRows) ? reqRows[0] : undefined;
          if (!row?.seller_id || ![1000, 2500, 5000, 10000].includes(Number(row.amount_cents))) {
            handled = 'topup_request_invalid';
          } else if (typeof session.amount_total === 'number' && session.amount_total !== Number(row.amount_cents)) {
            console.warn('[stripe-webhook] top-up amount mismatch — wallet not credited');
            handled = 'ignored_amount_mismatch';
          } else {
            const credit = await dbFetch(db, 'rpc/wallet_topup_credit', {
              method: 'POST',
              body: {
                p_seller_id: row.seller_id,
                p_amount_cents: Number(row.amount_cents),
                p_ref_type: 'topup_request',
                p_ref_id: topupRequestId,
                p_idempotency_key: `stripe_topup:${session.id ?? topupRequestId}`,
                p_kind: 'topup',
              },
            });
            if (!credit.ok) {
              // Leave the request pending; the 503 below makes Stripe
              // retry, and the idempotent credit then applies once.
              console.warn('[stripe-webhook] wallet credit failed with status', credit.status);
              handled = 'topup_credit_failed';
            } else {
              await dbFetch(db, `topup_requests?id=eq.${encodeURIComponent(topupRequestId)}&status=eq.pending`, {
                method: 'PATCH',
                body: { status: 'paid', paid_at: new Date().toISOString() },
                prefer: 'return=minimal',
              });
              handled = 'wallet_topup_credited';
            }
          }
        } else {
        const linkToken = (metadata.payment_link_token ?? '').trim();
        const linkId = (metadata.payment_link_id ?? '').trim();
        const requestId = (metadata.payment_request_id ?? session.client_reference_id ?? '').trim();

        if (linkToken || (linkId && UUID_RE.test(linkId))) {
          const filter = linkToken
            ? `token=eq.${encodeURIComponent(linkToken)}`
            : `id=eq.${encodeURIComponent(linkId)}`;
          // Amount is verified against the DB row, never metadata alone.
          const rowRes = await dbFetch(db, `payment_links?${filter}&select=id,amount_pkr,status&limit=1`);
          const rowRows = rowRes.data as Array<{ id?: string; amount_pkr?: number; status?: string }> | null;
          const row = rowRes.ok && Array.isArray(rowRows) ? rowRows[0] : undefined;
          if (!row?.id || row.status !== 'active') {
            handled = 'payment_link_not_active';
          } else if (session.amount_total !== Math.round(Number(row.amount_pkr)) * 100) {
            console.warn('[stripe-webhook] payment link amount mismatch — nothing marked paid');
            handled = 'ignored_amount_mismatch';
          } else {
            const { ok, data } = await dbFetch(db, `payment_links?id=eq.${encodeURIComponent(row.id)}&status=eq.active`, {
              method: 'PATCH',
              body: { status: 'paid', method: 'card', reference, paid_at: new Date().toISOString() },
              prefer: 'return=representation',
            });
            handled = ok && Array.isArray(data) && data.length > 0 ? 'payment_link_paid' : 'payment_link_not_active';
          }
        } else if (requestId && UUID_RE.test(requestId)) {
          const rowRes = await dbFetch(db, `payment_requests?id=eq.${encodeURIComponent(requestId)}&select=id,amount_pkr,status&limit=1`);
          const rowRows = rowRes.data as Array<{ id?: string; amount_pkr?: number; status?: string }> | null;
          const row = rowRes.ok && Array.isArray(rowRows) ? rowRows[0] : undefined;
          if (!row?.id || row.status !== 'pending') {
            handled = 'payment_request_not_pending';
          } else if (session.amount_total !== Math.round(Number(row.amount_pkr)) * 100) {
            console.warn('[stripe-webhook] payment request amount mismatch — nothing marked paid');
            handled = 'ignored_amount_mismatch';
          } else {
            const { ok, data } = await dbFetch(db, `payment_requests?id=eq.${encodeURIComponent(row.id)}&status=eq.pending`, {
              method: 'PATCH',
              body: { status: 'verified' },
              prefer: 'return=representation',
            });
            handled = ok && Array.isArray(data) && data.length > 0 ? 'payment_request_verified' : 'payment_request_not_pending';
          }
        } else {
          handled = 'ignored_no_metadata_target';
        }
        }
      }
    }
  }

  if (handled === 'topup_credit_failed') {
    return json({ error: 'Wallet credit failed; please retry.', code: 'credit_failed', handled }, 503);
  }

  // Audit trail (best effort — the payment update above is what matters).
  await dbFetch(db, 'webhook_events', {
    method: 'POST',
    body: {
      provider: 'stripe',
      event_type: eventType,
      payload: {
        stripe_event_id: event.id ?? null,
        session_id: session.id ?? null,
        amount_total: session.amount_total ?? null,
        currency: session.currency ?? null,
        handled,
      },
      processed_at: new Date().toISOString(),
    },
    prefer: 'return=minimal',
  });

  return json({ received: true, handled });
});
