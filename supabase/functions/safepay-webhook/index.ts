// @ts-nocheck -- Deno Edge Function (see _shared/safepay.ts).
//
// safepay-webhook — Safepay signed webhook, the ONLY confirmation that
// credits a seller's USD Wallet (redirect back is UI only). The PKR
// gross must equal the link's PKR snapshot charge exactly (RPC checks).
// X-SFPY-SIGNATURE is verified as HMAC-SHA512 over the raw body with
// SAFEPAY_WEBHOOK_SECRET (dashboard shared secret, set by Wasif
// himself in Supabase Secrets). Recording goes through the
// service-role-only record_safepay_payment RPC, idempotent on the
// Safepay tracker reference — repeated webhooks credit nothing twice.
// Deploy with JWT verification OFF (Safepay sends no Supabase JWT;
// the signature is the authentication).
import { parseSafepayWebhook, verifySafepaySignature } from '../_shared/safepay.ts';

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method !== 'POST') return json({ error: 'Method not allowed.' }, 405);

  const webhookSecret = (Deno.env.get('SAFEPAY_WEBHOOK_SECRET') ?? '').trim();
  if (!webhookSecret) {
    return json({ error: 'Safepay webhook is Setup pending.', code: 'not_configured' }, 503);
  }

  const declared = Number.parseInt(req.headers.get('Content-Length') ?? '', 10);
  if (Number.isFinite(declared) && declared > 512 * 1024) {
    return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
  }
  const rawBody = await req.text();
  if (new TextEncoder().encode(rawBody).length > 512 * 1024) {
    return json({ error: 'Request body is too large.', code: 'payload_too_large' }, 413);
  }
  const signature = req.headers.get('x-sfpy-signature');
  const valid = await verifySafepaySignature(rawBody, signature, webhookSecret);
  if (!valid) {
    return json({ error: 'Invalid Safepay signature.', code: 'unauthorized' }, 401);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return json({ error: 'Invalid JSON.', code: 'bad_request' }, 400);
  }

  const payment = parseSafepayWebhook(payload);
  if (!payment) {
    // Failed/unknown events are acknowledged so Safepay stops
    // retrying; nothing is credited.
    return json({ handled: 'ignored_not_successful_payment' });
  }
  // A named non-success event (payment.failed etc.) must never credit
  // just because its tracker also reached an ended state.
  if (payment.eventType.startsWith('payment.') && payment.eventType !== 'payment.succeeded') {
    return json({ handled: 'ignored_not_successful_payment' });
  }
  // The RPC refuses references outside 3..200 chars with a raise —
  // ack instead of asking Safepay to retry a permanent failure.
  if (payment.trackerToken.length < 3 || payment.trackerToken.length > 200) {
    return json({ handled: 'ignored_invalid_reference' });
  }
  if (payment.currency && payment.currency.toUpperCase() !== 'PKR') {
    return json({ handled: 'ignored_currency_mismatch' });
  }
  // A non-UUID order id can never record (RPC uuid cast); ack it
  // instead of asking Safepay to retry a permanent failure.
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payment.paymentLinkId)) {
    return json({ handled: 'ignored_invalid_link_id' });
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
  const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'Safepay webhook is Setup pending.', code: 'not_configured' }, 503);
  }
  const dbHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
    'Content-Type': 'application/json',
  };

  // Gross amount: prefer the webhook's own figure (RPC validates it
  // against the link); when the payload shape carries none, derive it
  // from the link row — never from caller input.
  let grossMinor = payment.grossMinor;
  if (grossMinor === null) {
    const linkRes = await fetch(
      `${supabaseUrl}/rest/v1/payment_links?id=eq.${encodeURIComponent(payment.paymentLinkId)}&select=amount_pkr_minor&limit=1`,
      { headers: dbHeaders, signal: AbortSignal.timeout(8000) },
    ).catch(() => null);
    if (!linkRes?.ok) {
      // DB read failure is not 'link not found': acking would drop
      // a paid webhook with no retry.
      return json({ error: 'Wallet recording failed; please retry.', code: 'provider_error' }, 502);
    }
    const links = await linkRes.json().catch(() => null);
    const link = Array.isArray(links) ? links[0] : undefined;
    if (!link || !link.amount_pkr_minor) return json({ handled: 'ignored_link_not_found' });
    grossMinor = Math.round(Number(link.amount_pkr_minor));
  }

  if (!Number.isInteger(grossMinor) || grossMinor <= 0) {
    return json({ handled: 'ignored_invalid_amount' });
  }
  // Fee/net shapes are part of the unverified adapter boundary: an
  // out-of-range or inconsistent pair must not make the RPC raise and
  // retry a paid webhook forever — record the gross (which the RPC
  // validates exactly against the link) with fee/net unknown.
  let feeMinor = payment.feeMinor;
  let netMinor = payment.netMinor;
  if (feeMinor !== null && (feeMinor < 0 || feeMinor > grossMinor)) feeMinor = null;
  if (netMinor !== null && (netMinor < 0 || netMinor > grossMinor)) netMinor = null;
  if (feeMinor !== null && netMinor !== null && feeMinor + netMinor !== grossMinor) {
    feeMinor = null;
    netMinor = null;
  }
  const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/record_safepay_payment`, {
    method: 'POST',
    headers: dbHeaders,
    body: JSON.stringify({
      p_payment_link_id: payment.paymentLinkId,
      p_provider_reference: payment.trackerToken,
      p_provider_event_id: payment.eventId ? payment.eventId.slice(0, 200) : null,
      p_gross_minor: grossMinor,
      p_fee_minor: feeMinor,
      p_net_minor: netMinor,
    }),
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);
  if (!rpcRes?.ok) {
    // Non-2xx makes Safepay retry; the RPC is idempotent, so a retry
    // after a partial failure is safe.
    return json({ error: 'Wallet recording failed; please retry.', code: 'provider_error' }, 502);
  }
  const result = await rpcRes.json().catch(() => null);
  return json({ handled: result?.status ?? 'recorded', wallet_status: result?.wallet_status ?? null });
});
