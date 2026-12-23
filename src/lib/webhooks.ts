// Live seller-webhook delivery — client helper.
//
// fireWebhookEvent(event, data) asks the webhook-deliver Edge Function to
// POST the event to the signed-in seller's saved webhook endpoints
// (Dashboard → Settings → Webhooks). The browser never sends a URL: the
// function loads the seller's own active, event-matching rows from the
// database server-side, so destinations cannot be tampered with from the
// client, and delivery works even where a direct browser POST would be
// blocked by CORS (which is all the old test ping could do).
//
// Honest status, always: the result says exactly how many endpoints were
// attempted and how many answered 2xx. Zero matching webhooks, demo mode,
// no session, a missing/unreachable function — each is its own named
// outcome, never dressed up as a delivery. The helper never throws, so
// callers can fire-and-forget (`void fireWebhookEvent(...)`) right after
// the real work (lead saved, booking saved, payment verified) without
// risking that flow; await it only when the UI wants to show the result.
//
// Payload the endpoint receives (built server-side):
//   { event, created_at, data }
// plus X-AW-Event / X-AW-Delivery headers and, when the
// WEBHOOK_SIGNING_SECRET Edge Function secret is set, an
// X-AW-Signature: sha256=<HMAC-SHA256 of the raw body> header.

import { isRealMode, supabase } from './supabase.ts';
import type { Webhook, WebhookEvent } from './types.ts';

/**
 * Events the delivery function accepts. booking_created is newer than the
 * original three in types.ts WebhookEvent — until the Dashboard picker
 * offers it, no saved row can subscribe to it and firing it honestly
 * reports attempted: 0.
 */
export type WebhookDeliveryEvent = WebhookEvent | 'booking_created';

export const WEBHOOK_DELIVERY_EVENTS: WebhookDeliveryEvent[] = [
  'call_ended',
  'lead_captured',
  'booking_created',
  'payment_paid',
];

/** Must match MAX_DATA_JSON_CHARS in supabase/functions/webhook-deliver. */
export const MAX_WEBHOOK_DATA_JSON_CHARS = 16384;

export interface WebhookDeliveryResultRow {
  webhookId: string;
  delivered: boolean;
  status: number | null;
  error?: string;
}

export type WebhookFireReason =
  | 'delivered'
  | 'partial_failure'
  | 'all_failed'
  | 'no_matching_webhooks'
  | 'demo_mode'
  | 'not_signed_in'
  | 'data_too_large'
  | 'function_error'
  | 'timeout';

export interface WebhookFireResult {
  /** True only when at least one endpoint was attempted and every
   *  attempted endpoint answered 2xx. Anything else is false. */
  ok: boolean;
  /** True when nothing was sent by design (demo mode, no session, no
   *  matching webhook, oversized data) — check this before alarming. */
  skipped: boolean;
  reason: WebhookFireReason;
  event: WebhookDeliveryEvent;
  attempted: number;
  delivered: number;
  results: WebhookDeliveryResultRow[];
  /** Human-readable detail for logs/UI. Never contains a webhook URL. */
  message: string;
}

// ---------- pure helpers (mirrored server-side in the Edge Function) ----

// Keys stripped from `data` before sending, however the caller built it.
// Matched case-insensitively after removing _ and -. Mirrors the
// webhook-deliver Edge Function guard (exact names + substrings +
// *token suffix): the client copy used to be exact-name only, so
// x-api-key / clientSecret / authToken slipped past it and only the
// server stood between them and the endpoint. 'accesskey' is
// stripped client-side too (stricter here is safe — it never leaves).
const SECRET_KEY_NAMES = new Set([
  'password', 'passwd', 'secret', 'apikey', 'accesstoken', 'refreshtoken',
  'authorization', 'servicerolekey', 'signingsecret', 'token', 'privatekey',
  // Exact names only (substring would kill author/authority): auth
  // headers, session ids and payment secrets never leave in a payload.
  'auth', 'bearer', 'session', 'sessionid', 'otp', 'pin', 'cvv', 'cvc',
  'cardnumber', 'creditcard', 'cardno',
]);
const SECRET_KEY_SUBSTRINGS = [
  'password', 'passwd', 'secret', 'apikey', 'accesstoken', 'refreshtoken',
  'authorization', 'servicerole', 'signingsecret', 'privatekey',
  'credential', 'cookie', 'sessiontoken', 'bearertoken', 'accesskey',
];

function isSecretKey(key: string): boolean {
  const normalised = key.toLowerCase().replace(/[_-]/g, '');
  return SECRET_KEY_NAMES.has(normalised)
    || SECRET_KEY_SUBSTRINGS.some((part) => normalised.includes(part))
    || normalised.endsWith('token');
}

// Secret-looking string VALUES are redacted wherever they hide (a
// note field quoting a key must not leave either) — same patterns
// as the Edge Function.
function scrubSecretValue(value: string): string {
  return value
    .replace(/AIza[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/AQ\.[0-9A-Za-z_-]{10,}/g, '[redacted]')
    .replace(/sk_(live|test)_[0-9A-Za-z]{8,}/g, '[redacted]')
    .replace(/(rk|whsec)_(live|test)?_?[0-9A-Za-z]{8,}/g, '[redacted]')
    .replace(/eyJ[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{10,}\.[0-9A-Za-z_-]{5,}/g, '[redacted]')
    .replace(/Bearer\s+[0-9A-Za-z._-]{10,}/gi, 'Bearer [redacted]')
    // Other providers' key shapes quoted in a note field, and secret
    // query params in a URL value (gap-hunt 2026-12-23at).
    .replace(/\bsk-[0-9A-Za-z_-]{16,}/g, '[redacted]')
    .replace(/\bgh[pousr]_[0-9A-Za-z]{16,}/g, '[redacted]')
    .replace(/\bgithub_pat_[0-9A-Za-z_]{16,}/g, '[redacted]')
    .replace(/\bxox[baprs]-[0-9A-Za-z-]{10,}/g, '[redacted]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[redacted]')
    .replace(/\bBasic\s+[0-9A-Za-z+/]{8,}={0,2}(?![0-9A-Za-z+/=])/g, 'Basic [redacted]')
    .replace(/([?&](?:api[_-]?key|access[_-]?token|auth[_-]?token|token|secret|password)=)[^&\s]+/gi, '$1[redacted]');
}

/**
 * Deep-copy `value` with secret-looking keys removed at every level.
 * Depth-capped and cycle-safe: a circular or absurdly nested `data`
 * object must degrade to null at the cap, never stack-overflow the
 * caller's real flow (lead save, booking, payment).
 */
export function scrubWebhookData<T>(value: T, depth = 0, seen = new WeakSet<object>()): T {
  if (depth > 20) return null as T;
  // Values JSON cannot carry honestly: a Date used to become {} and
  // a BigInt made JSON.stringify throw in the caller. Send the ISO
  // string / decimal string the endpoint can actually read.
  if (value instanceof Date) {
    return (Number.isNaN(value.getTime()) ? null : value.toISOString()) as T;
  }
  if (typeof value === 'bigint') return value.toString() as T;
  if (typeof value === 'string') return scrubSecretValue(value) as T;
  if (Array.isArray(value)) {
    if (seen.has(value)) return null as T;
    seen.add(value);
    const mapped = value.map((v) => scrubWebhookData(v, depth + 1, seen));
    seen.delete(value);
    return mapped as T;
  }
  if (value && typeof value === 'object') {
    if (seen.has(value)) return null as T;
    seen.add(value);
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value as Record<string, unknown>)) {
      if (isSecretKey(key)) continue;
      out[key] = scrubWebhookData(v, depth + 1, seen);
    }
    seen.delete(value);
    return out as T;
  }
  return value;
}

/** The exact body shape endpoints receive (server builds the real one). */
export function buildWebhookPayload(
  event: WebhookDeliveryEvent,
  data: Record<string, unknown>,
  now: Date = new Date(),
): { event: WebhookDeliveryEvent; created_at: string; data: Record<string, unknown> } {
  const at = now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date();
  return { event, created_at: at.toISOString(), data: scrubWebhookData(data) };
}

/** True when a saved webhook should receive this event. */
export function webhookMatchesEvent(
  webhook: Pick<Webhook, 'active' | 'events'>,
  event: WebhookDeliveryEvent,
): boolean {
  // A corrupt events value (null, or a bare string whose .includes
  // substring-matches) must not match or crash.
  return webhook.active === true && Array.isArray(webhook.events)
    && webhook.events.includes(event as WebhookEvent);
}

function isPrivateIpv4(octets: number[]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8 "this host"
  if (a === 10) return true; // private
  if (a === 127) return true; // loopback
  if (a === 169 && b === 254) return true; // link-local (cloud metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // private
  if (a === 192 && b === 168) return true; // private
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
  if (a === 192 && b === 0 && c === 0) return true; // IETF special
  if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a >= 224) return true; // multicast + reserved
  return false;
}

function parseIpv4(host: string): number[] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    octets.push(n);
  }
  return octets;
}

function parseIpv6(host: string): number[] | null {
  let text = host.toLowerCase();
  const v4Tail = text.match(/(\d{1,3}(?:\.\d{1,3}){3})$/);
  if (v4Tail) {
    const octets = parseIpv4(v4Tail[1]);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    text = `${text.slice(0, text.length - v4Tail[1].length)}${hi}:${lo}`;
  }
  const halves = text.split('::');
  if (halves.length > 2) return null;
  const parseSide = (side: string): number[] | null => {
    if (side === '') return [];
    const groups: number[] = [];
    for (const part of side.split(':')) {
      if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
      groups.push(parseInt(part, 16));
    }
    return groups;
  };
  const left = parseSide(halves[0]);
  const right = halves.length === 2 ? parseSide(halves[1]) : [];
  if (left === null || right === null) return null;
  if (halves.length === 1) return left.length === 8 ? left : null;
  const missing = 8 - left.length - right.length;
  if (missing < 1) return null;
  return [...left, ...Array(missing).fill(0), ...right];
}

function isPrivateIpv6(groups: number[]): boolean {
  const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
  const head = [g0, g1, g2, g3, g4, g5];
  if (groups.every((g) => g === 0)) return true; // :: unspecified
  if (head.every((g) => g === 0) && g6 === 0 && g7 === 1) return true; // ::1
  if ((g0 & 0xffc0) === 0xfe80) return true; // link-local
  if ((g0 & 0xfe00) === 0xfc00) return true; // unique-local
  if ((g0 & 0xff00) === 0xff00) return true; // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // documentation
  if (g0 === 0x2001 && g1 === 0x0000) return true; // Teredo 2001::/32 (embeds IPv4)
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // discard
  const mapped = head.slice(0, 5).every((g) => g === 0) && g5 === 0xffff;
  // Deprecated IPv4-compatible ::a.b.c.d — never a legitimate public
  // webhook target, whatever the embedded address claims. (Kept in
  // step with the webhook-deliver Edge Function guard: a URL this
  // check allows but the server refuses would save as "Active" and
  // silently never deliver.)
  if (head.every((g) => g === 0)) return true;
  const nat64 = g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (mapped || nat64) return isPrivateIpv4([g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff]);
  // NAT64 local-use 64:ff9b:1::/48 embeds the IPv4 in the next groups.
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) {
    return isPrivateIpv4([g3 >> 8, g3 & 0xff, g4 >> 8, g4 & 0xff]);
  }
  // 6to4 2002:<ipv4>:: embeds the IPv4 in groups 1-2.
  if (g0 === 0x2002) return isPrivateIpv4([g1 >> 8, g1 & 0xff, g2 >> 8, g2 & 0xff]);
  return false;
}

const BLOCKED_HOST_SUFFIXES = [
  '.localhost', '.local', '.internal', '.intranet', '.home', '.corp',
  '.lan', '.onion',
];

/**
 * Client-side mirror of the Edge Function's SSRF guard, for validating a
 * URL in the UI before saving. The server re-checks every saved URL at
 * delivery time — this copy is a convenience, never the authority.
 * Public https only: no credentials, no localhost / intranet names, no
 * private / loopback / link-local / CGNAT / documentation / multicast IPs.
 */
export function isSafeWebhookUrl(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username || url.password) return false;
  // Port 0 is never connectable — saving it would silently never deliver.
  if (url.port === '0') return false;
  // A fragment is never sent to the endpoint — saving one would
  // silently deliver to a different URL than the seller pasted.
  if (url.hash) return false;
  let host = url.hostname.toLowerCase();
  host = host.replace(/\.+$/, '');
  if (!host || host === 'localhost') return false;
  if (BLOCKED_HOST_SUFFIXES.some((suffix) => host.endsWith(suffix))) return false;
  if (host.startsWith('[') && host.endsWith(']')) {
    const groups = parseIpv6(host.slice(1, -1));
    return groups !== null && !isPrivateIpv6(groups);
  }
  const ipv4 = parseIpv4(host);
  if (ipv4) return !isPrivateIpv4(ipv4);
  if (!host.includes('.')) return false; // single-label = intranet name
  // Dead hostname shapes the URL parser tolerates (example..com,
  // -bad.example.com, example.c) can never resolve — refuse them
  // here instead of saving an endpoint that never delivers.
  if (host.length > 253) return false;
  const labels = host.split('.');
  for (const label of labels) {
    if (!label || label.length > 63) return false;
    if (label.startsWith('-') || label.endsWith('-')) return false;
  }
  const tld = labels[labels.length - 1];
  if (!/^[a-z]{2,}$/.test(tld) && !tld.startsWith('xn--')) return false;
  return true;
}

// ---------- delivery ----------

/** Minimal client shape fireWebhookEvent needs (injectable for tests). */
export interface WebhookInvokeClient {
  auth: {
    getSession: () => Promise<{ data: { session: unknown } }>;
  };
  functions: {
    invoke: (
      name: string,
      options: { body: Record<string, unknown> },
    ) => Promise<{ data: unknown; error: { message?: string } | null }>;
  };
}

export interface FireWebhookOptions {
  /** Override the Supabase client (tests). Defaults to the app client. */
  client?: WebhookInvokeClient | null;
  /** Give up waiting after this long (delivery may still land server-side;
   *  the result then honestly reports reason 'timeout', counts unknown). */
  timeoutMs?: number;
}

function result(
  event: WebhookDeliveryEvent,
  partial: Partial<WebhookFireResult> & Pick<WebhookFireResult, 'reason' | 'message'>,
): WebhookFireResult {
  return {
    ok: false,
    skipped: false,
    event,
    attempted: 0,
    delivered: 0,
    results: [],
    ...partial,
  };
}

/**
 * Fire one event to the signed-in seller's subscribed webhooks.
 * Never throws and never blocks the caller's real work when used as
 * `void fireWebhookEvent(...)`. In demo mode (no Supabase configured) it
 * is a no-op that reports skipped/demo_mode — demo data is never sent to
 * a real endpoint.
 *
 * Pass small, explicit data — ids and the fields the seller's system
 * needs, amounts in USD (e.g. amountUsd). Secret-looking keys are
 * stripped here and again server-side, but do not rely on that: never
 * put keys, passwords or tokens in `data` in the first place.
 */
export async function fireWebhookEvent(
  event: WebhookDeliveryEvent,
  data: Record<string, unknown> = {},
  options: FireWebhookOptions = {},
): Promise<WebhookFireResult> {
  try {
    const client = options.client !== undefined
      ? options.client
      : (supabase as unknown as WebhookInvokeClient | null);
    if (!client || (options.client === undefined && !isRealMode)) {
      return result(event, {
        skipped: true,
        reason: 'demo_mode',
        message: 'Demo mode — webhook events are not sent.',
      });
    }

    const cleanData = scrubWebhookData(data ?? {});
    if (JSON.stringify(cleanData).length > MAX_WEBHOOK_DATA_JSON_CHARS) {
      return result(event, {
        skipped: true,
        reason: 'data_too_large',
        message: `Webhook data is too large (max ${MAX_WEBHOOK_DATA_JSON_CHARS} characters of JSON) — nothing sent.`,
      });
    }

    const { data: sessionData } = await client.auth.getSession();
    if (!sessionData?.session) {
      return result(event, {
        skipped: true,
        reason: 'not_signed_in',
        message: 'No signed-in seller session — webhook event not sent.',
      });
    }

    const timeoutMs = options.timeoutMs ?? 20000;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<'timeout'>((resolve) => {
      timer = setTimeout(() => resolve('timeout'), timeoutMs);
      // Node (tests) only: never keep a process alive for this timer.
      (timer as unknown as { unref?: () => void }).unref?.();
    });
    const invoke = client.functions.invoke('webhook-deliver', {
      body: { event, data: cleanData },
    });
    const settled = await Promise.race([invoke, timeout]);
    if (timer !== undefined) clearTimeout(timer);
    if (settled === 'timeout') {
      return result(event, {
        reason: 'timeout',
        message: 'Webhook delivery did not answer in time — the outcome is unknown, not a confirmed delivery.',
      });
    }

    const { data: reply, error } = settled;
    if (error) {
      return result(event, {
        reason: 'function_error',
        message: `Webhook delivery failed: ${error.message || 'the delivery function did not answer'}.`,
      });
    }
    const summary = (reply ?? {}) as {
      attempted?: unknown;
      delivered?: unknown;
      results?: unknown;
    };
    const rows: WebhookDeliveryResultRow[] = Array.isArray(summary.results)
      ? summary.results.map((row) => {
          const r = (row ?? {}) as Record<string, unknown>;
          return {
            webhookId: typeof r.webhook_id === 'string' ? r.webhook_id : '',
            delivered: r.delivered === true,
            status: typeof r.status === 'number' && Number.isFinite(r.status)
              ? Math.floor(r.status) : null,
            ...(typeof r.error === 'string' ? { error: r.error } : {}),
          };
        })
      : [];
    // Per-endpoint rows are the evidence: when they are present the
    // counts come from them, so a summary that disagrees with its
    // own rows can never claim a delivery the rows say failed (or
    // "nothing sent" beside a delivered row). Without rows, clamp
    // the summary to sane counts.
    const attempted = rows.length > 0
      ? rows.length
      : typeof summary.attempted === 'number' && Number.isFinite(summary.attempted)
        ? Math.max(0, Math.floor(summary.attempted))
        : 0;
    const delivered = rows.length > 0
      ? rows.filter((r) => r.delivered).length
      : typeof summary.delivered === 'number' && Number.isFinite(summary.delivered)
        ? Math.min(attempted, Math.max(0, Math.floor(summary.delivered)))
        : 0;

    if (attempted === 0) {
      return result(event, {
        skipped: true,
        reason: 'no_matching_webhooks',
        attempted,
        delivered,
        results: rows,
        message: `No active webhook is subscribed to ${event} — nothing sent.`,
      });
    }
    if (delivered === attempted) {
      return result(event, {
        ok: true,
        reason: 'delivered',
        attempted,
        delivered,
        results: rows,
        message: `Webhook ${event} delivered to ${delivered} of ${attempted} endpoint(s).`,
      });
    }
    if (delivered > 0) {
      return result(event, {
        reason: 'partial_failure',
        attempted,
        delivered,
        results: rows,
        message: `Webhook ${event} delivered to ${delivered} of ${attempted} endpoint(s) — the rest failed.`,
      });
    }
    return result(event, {
      reason: 'all_failed',
      attempted,
      delivered,
      results: rows,
      message: `Webhook ${event} failed on all ${attempted} endpoint(s).`,
    });
  } catch (err) {
    return result(event, {
      reason: 'function_error',
      message: `Webhook delivery failed: ${err instanceof Error ? err.message : 'unexpected error'}.`,
    });
  }
}
