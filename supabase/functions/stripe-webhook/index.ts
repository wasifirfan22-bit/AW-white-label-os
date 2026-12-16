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
// Livemode check (fail-closed): event.livemode must match this
// deployment — STRIPE_LIVEMODE=true/false when set, else the
// STRIPE_SECRET_KEY prefix. Unconfigured = 503; a test event never
// activates a seller live, and vice versa. A paid payment_request
// activates the seller via the service-role-only
// activate_seller_from_payment_request RPC (DELTA #21: claim +
// create/extend + subscription + audit, replay-safe); failure is
// 503 so Stripe retries. charge.refunded / charge.dispute.* mark
// the matching row refunded/disputed (won dispute restores) with an
// owner-audit row; access is not auto-revoked.
//
// Deploy with --no-verify-jwt (Stripe sends no Supabase JWT; the Stripe
// signature is the authentication):
//   supabase functions deploy stripe-webhook --no-verify-jwt
// Webhook URL: https://<project-ref>.supabase.co/functions/v1/stripe-webhook

const SIGNATURE_TOLERANCE_SEC = 300;
const MAX_BODY_BYTES = 512 * 1024;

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

function expectedLivemode(): boolean | null {
  const raw = (Deno.env.get('STRIPE_LIVEMODE') ?? '').trim().toLowerCase();
  if (raw === 'true' || raw === '1' || raw === 'live') return true;
  if (raw === 'false' || raw === '0' || raw === 'test') return false;
  const key = (Deno.env.get('STRIPE_SECRET_KEY') ?? '').trim();
  if (key.startsWith('sk_live_') || key.startsWith('rk_live_')) return true;
  if (key.startsWith('sk_test_') || key.startsWith('rk_test_')) return false;
  return null;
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


interface ChargeLike {
  id?: string;
  payment_intent?: string | { id?: string };
  amount?: number;
  amount_refunded?: number;
  refunded?: boolean;
  status?: string;
  metadata?: Record<string, string>;
}

function paymentIntentId(obj: ChargeLike): string {
  if (typeof obj.payment_intent === 'string') return obj.payment_intent;
  return obj.payment_intent?.id ?? '';
}

// Mark refund/dispute on the matching row (stored Stripe reference
// first, metadata ids as fallback) + owner-audit row, AND apply the
// protective side effect immediately (audit 2026-12-16: marking
// alone left a refunded seller fully active and a disputed top-up
// spendable):
//   payment_request refund/dispute -> seller suspended
//   topup refund/dispute           -> wallet frozen (frozen_at)
//   dispute won (restored)         -> seller reactivated / unfrozen
//   payment_link                   -> mark only (seller owes the
//                                     client; owner follows up)
async function markRefundOrDispute(
  db: DbConfig,
  kind: 'refunded' | 'disputed' | 'restored',
  obj: ChargeLike,
): Promise<string> {
  const reference = paymentIntentId(obj);
  const metadata = obj.metadata ?? {};
  const now = new Date().toISOString();
  const audit = async (targetType: string, targetId: string) => {
    await dbFetch(db, 'owner_audit_log', {
      method: 'POST',
      body: {
        actor_user_id: null,
        action: kind === 'disputed' ? 'payment_disputed' : 'payment_refunded',
        target_type: targetType,
        target_id: targetId,
        detail: `Stripe ${kind} (reference ${reference || obj.id || 'unknown'})`,
      },
      prefer: 'return=minimal',
    });
  };
  const attempt = async (
    table: string,
    filter: string,
    from: string,
    to: string,
    patch: Record<string, unknown>,
    targetType: string,
  ): Promise<Record<string, unknown> | null> => {
    if (!filter) return null;
    const { ok, data } = await dbFetch(
      db,
      `${table}?${filter}&status=eq.${from}&select=*`,
      { method: 'PATCH', body: { status: to, ...patch }, prefer: 'return=representation' },
    );
    const rows = data as Array<Record<string, unknown>> | null;
    if (ok && Array.isArray(rows) && rows[0]?.id) {
      await audit(targetType, String(rows[0].id));
      return rows[0];
    }
    return null;
  };
  const suspendSellerByEmail = async (email: unknown, suspend: boolean) => {
    if (typeof email !== 'string' || !email.trim()) return;
    await dbFetch(
      db,
      `sellers?email=ilike.${encodeURIComponent(email.trim().replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_'))}`,
      { method: 'PATCH', body: { status: suspend ? 'suspended' : 'active' }, prefer: 'return=minimal' },
    );
  };
  const freezeWallet = async (sellerId: unknown, freeze: boolean) => {
    if (typeof sellerId !== 'string' || !sellerId) return;
    // frozen_at arrives with DELTA #22; before it runs this PATCH
    // fails and is ignored (marking + audit still applied).
    await dbFetch(db, `wallets?seller_id=eq.${encodeURIComponent(sellerId)}`, {
      method: 'PATCH',
      body: { frozen_at: freeze ? now : null },
      prefer: 'return=minimal',
    });
  };
  const requestId = (metadata.payment_request_id ?? '').trim();
  const linkId = (metadata.payment_link_id ?? '').trim();
  const topupId = (metadata.topup_request_id ?? '').trim();
  const enc = encodeURIComponent;
  const requestRow = await attempt(
    'payment_requests',
    reference ? `stripe_reference=eq.${enc(reference)}` : UUID_RE.test(requestId) ? `id=eq.${enc(requestId)}` : '',
    kind === 'restored' ? 'disputed' : 'verified',
    kind === 'restored' ? 'verified' : kind,
    kind === 'refunded' ? { refunded_at: now } : kind === 'disputed' ? { disputed_at: now } : {},
    'payment_request',
  );
  if (requestRow) {
    await suspendSellerByEmail(requestRow.email, kind !== 'restored');
    return `payment_request_${kind}`;
  }
  const linkRow = await attempt(
    'payment_links',
    reference ? `reference=eq.${enc(reference)}` : UUID_RE.test(linkId) ? `id=eq.${enc(linkId)}` : '',
    kind === 'restored' ? 'disputed' : 'paid',
    kind === 'restored' ? 'paid' : kind,
    {},
    'payment_link',
  );
  if (linkRow) return `payment_link_${kind}`;
  const topupRow = await attempt(
    'topup_requests',
    reference ? `stripe_reference=eq.${enc(reference)}` : UUID_RE.test(topupId) ? `id=eq.${enc(topupId)}` : '',
    kind === 'restored' ? 'disputed' : 'paid',
    kind === 'restored' ? 'paid' : kind,
    {},
    'topup_request',
  );
  if (topupRow) {
    await freezeWallet(topupRow.seller_id, kind !== 'restored');
    return `topup_request_${kind}`;
  }
  return `${kind}_unmatched`;
}

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed. Use POST.', code: 'method_not_allowed' }, 405);
  }

  const webhookSecret = (Deno.env.get('STRIPE_WEBHOOK_SECRET') ?? '').trim();
  if (!webhookSecret) return notConfigured('Stripe webhook (STRIPE_WEBHOOK_SECRET)');

  const declared = Number.parseInt(req.headers.get('Content-Length') ?? '', 10);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
  }
  const rawBody = await req.text();
  if (new TextEncoder().encode(rawBody).length > MAX_BODY_BYTES) {
    return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
  }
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

  let event: { id?: string; type?: string; livemode?: boolean; data?: { object?: CheckoutSession & ChargeLike } };
  try {
    event = JSON.parse(rawBody);
  } catch {
    return json({ error: 'Request body must be valid JSON.', code: 'bad_request' }, 400);
  }

  const expected = expectedLivemode();
  if (expected === null) {
    return notConfigured('Stripe livemode (set STRIPE_LIVEMODE=true/false or STRIPE_SECRET_KEY)');
  }
  if (typeof event.livemode !== 'boolean' || event.livemode !== expected) {
    console.warn('[stripe-webhook] livemode mismatch — event ignored');
    return json(
      { error: 'Stripe event livemode does not match this deployment.', code: 'livemode_mismatch', handled: 'ignored_livemode_mismatch' },
      400,
    );
  }

  const eventType = event.type ?? 'unknown';
  const session: CheckoutSession & ChargeLike = event.data?.object ?? {};
  const metadata = session.metadata ?? {};

  let handled = 'ignored';

  if (eventType === 'charge.refunded') {
    const full = session.refunded === true
      || (typeof session.amount === 'number' && typeof session.amount_refunded === 'number'
        && session.amount > 0 && session.amount_refunded >= session.amount);
    handled = full ? await markRefundOrDispute(db, 'refunded', session) : 'partial_refund_recorded';
  } else if (eventType === 'charge.dispute.created') {
    handled = await markRefundOrDispute(db, 'disputed', session);
  } else if (eventType === 'charge.dispute.closed') {
    handled = session.status === 'won'
      ? await markRefundOrDispute(db, 'restored', session)
      : session.status === 'lost'
        ? await markRefundOrDispute(db, 'refunded', session)
        : 'dispute_closed_recorded';
  } else if (eventType === 'checkout.session.completed') {
    if (session.payment_status !== 'paid') {
      handled = 'ignored_unpaid_session';
    } else if (typeof (session as { livemode?: boolean }).livemode === 'boolean'
      && (session as { livemode?: boolean }).livemode !== expected) {
      handled = 'ignored_livemode_mismatch';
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
                body: { status: 'paid', paid_at: new Date().toISOString(), stripe_reference: reference },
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
          const rowRes = await dbFetch(db, `payment_links?${filter}&select=id,seller_id,client_id,label,amount_pkr,status,expires_at&limit=1`);
          const rowRows = rowRes.data as Array<{ id?: string; seller_id?: string; client_id?: string; label?: string; amount_pkr?: number; status?: string; expires_at?: string | null }> | null;
          const row = rowRes.ok && Array.isArray(rowRows) ? rowRows[0] : undefined;
          const linkExpired = Boolean(row?.expires_at && new Date(row.expires_at).getTime() <= Date.now());
          if (!row?.id || row.status !== 'active' || linkExpired) {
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
            if (ok && Array.isArray(data) && data.length > 0) {
              handled = 'payment_link_paid';
              // Verified-invoice evidence (DELTA #21): one Paid
              // invoice per link; duplicates on replay are ignored.
              if (row.seller_id) {
                await dbFetch(db, 'invoices', {
                  method: 'POST',
                  body: {
                    seller_id: row.seller_id,
                    client_id: row.client_id ?? null,
                    amount_pkr: Math.round(Number(row.amount_pkr)),
                    method: 'card',
                    status: 'paid',
                    link_id: row.id,
                    label: `${row.label ?? 'Payment'} (payment link)`,
                  },
                  prefer: 'return=minimal',
                });
              }
            } else {
              handled = 'payment_link_not_active';
            }
          }
        } else if (requestId && UUID_RE.test(requestId)) {
          const rowRes = await dbFetch(db, `payment_requests?id=eq.${encodeURIComponent(requestId)}&select=id,amount_pkr,status&limit=1`);
          const rowRows = rowRes.data as Array<{ id?: string; amount_pkr?: number; status?: string }> | null;
          const row = rowRes.ok && Array.isArray(rowRows) ? rowRows[0] : undefined;
          if (!row?.id || (row.status !== 'pending' && row.status !== 'verified')) {
            handled = 'payment_request_not_pending';
          } else if (session.amount_total !== Math.round(Number(row.amount_pkr)) * 100) {
            console.warn('[stripe-webhook] payment request amount mismatch — nothing marked paid');
            handled = 'ignored_amount_mismatch';
          } else {
            // Activate in one transaction (DELTA #21 RPC): claim +
            // create/extend seller + subscription + audit.
            const activation = await dbFetch(db, 'rpc/activate_seller_from_payment_request', {
              method: 'POST',
              body: {
                p_payment_request_id: row.id,
                p_reference: reference,
                p_session_id: session.id ?? null,
              },
            });
            const result = activation.data as { status?: string } | null;
            if (!activation.ok || !result?.status) {
              console.warn('[stripe-webhook] seller activation failed with status', activation.status);
              handled = 'activation_failed';
            } else if (result.status === 'activated') {
              handled = 'payment_request_verified_seller_activated';
            } else if (result.status === 'already_verified') {
              handled = 'payment_request_already_verified';
            } else {
              handled = `payment_request_${result.status}`;
            }
          }
        } else {
          handled = 'ignored_no_metadata_target';
        }
        }
      }
    }
  }

  if (handled === 'topup_credit_failed' || handled === 'activation_failed') {
    return json({ error: 'Payment processing failed; please retry.', code: 'processing_failed', handled }, 503);
  }

  // Audit trail (best effort — the payment update above is what matters).
  await dbFetch(db, 'webhook_events', {
    method: 'POST',
    body: {
      provider: 'stripe',
      event_type: eventType,
      payload: {
        stripe_event_id: event.id ?? null,
        livemode: event.livemode ?? null,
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
