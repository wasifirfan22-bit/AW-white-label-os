// Server-side custom-domain verification — client wrapper for the
// domain-verify Edge Function.
//
// Security contract (do not weaken):
// - The request body carries NO seller id and NO domain. The server
//   resolves the seller from the signed-in JWT and checks the domain
//   saved on that seller's seller_branding row, so the browser cannot
//   substitute another seller or a domain it happens to control.
// - Only the server can mark domain_status='verified' (exact TXT match,
//   service-role write). This wrapper never writes the status itself.
// - Honest fallback: while the function is not deployed (404 / network /
//   non-JSON reply / 503 not_configured) the outcome is 'unavailable'
//   and the UI falls back to the browser-only check in domainVerify.ts
//   with "pending platform activation" copy — the DB status stays
//   Pending. Structured server errors (rate limit, no saved domain,
//   DNS failure) are surfaced as-is and are NOT bypassed by the
//   fallback, so the server's minimum-interval guard cannot be dodged.

import { getGeminiProxyConfig } from './gemini';
import { supabase } from './supabase';
import {
  parseServerDomainCheck,
  type ServerDomainCheckResult,
} from './domainVerify';

export type DomainVerifyOutcome =
  | { kind: 'server'; result: ServerDomainCheckResult }
  /** Function not deployed / unreachable — UI may run the browser check. */
  | { kind: 'unavailable'; message: string }
  /** The server answered and refused/failed — show it, do not fall back. */
  | { kind: 'error'; code: string; message: string; retryAfterSeconds?: number };

const UNAVAILABLE_MESSAGE =
  'Server verification is not switched on yet, so this is a browser-only check — your domain stays Pending platform activation until the server confirms it.';

function errorMessage(code: string, serverError: unknown): string {
  if (typeof serverError === 'string' && serverError.trim()) return serverError.trim();
  switch (code) {
    case 'unauthorized':
      return 'Your session has expired. Sign in again, then retry.';
    case 'no_seller':
      return 'No active seller account was found for this session.';
    case 'no_domain':
      return 'No custom domain is saved yet. Save your domain in Settings first, then check it.';
    case 'rate_limited':
      return 'Please wait a little before checking again — DNS changes need time to spread.';
    case 'dns_error':
      return 'The DNS lookup could not be completed right now. Your domain stays Pending — please try again in a moment.';
    case 'domain_changed':
      return 'Your saved domain changed while the check was running, so nothing was verified. Check the new domain again.';
    default:
      return 'The domain check could not be completed. Your domain stays Pending — please try again.';
  }
}

/**
 * Ask the server to verify the signed-in seller's saved custom domain.
 * Resolves to a discriminated outcome; never throws.
 */
export async function verifyDomainOnServer(): Promise<DomainVerifyOutcome> {
  const config = getGeminiProxyConfig();
  if (!config || !supabase) return { kind: 'unavailable', message: UNAVAILABLE_MESSAGE };

  let accessToken = '';
  try {
    const { data } = await supabase.auth.getSession();
    accessToken = data.session?.access_token ?? '';
  } catch {
    accessToken = '';
  }
  if (!accessToken) {
    return { kind: 'error', code: 'unauthorized', message: errorMessage('unauthorized', null) };
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 20000);
  try {
    const res = await fetch(`${config.url}/functions/v1/domain-verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.anonKey,
        // The signed-in seller's JWT — the server derives the seller
        // (and the saved domain to check) from this alone.
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify({ action: 'verify' }),
      signal: controller.signal,
    });
    const reply = (await res.json().catch(() => null)) as Record<string, unknown> | null;

    // Not deployed yet: the functions gateway answers 404 (or a
    // non-JSON body) for an unknown function name. 503 not_configured
    // means deployed but server env missing — same honest fallback.
    if (res.status === 404 || !reply || reply.code === 'not_configured') {
      return { kind: 'unavailable', message: UNAVAILABLE_MESSAGE };
    }
    if (!res.ok) {
      const code = typeof reply.code === 'string' ? reply.code : 'unavailable';
      const retryAfter = Number(reply.retryAfterSeconds);
      return {
        kind: 'error',
        code,
        message: errorMessage(code, reply.error),
        ...(Number.isFinite(retryAfter) && retryAfter > 0
          ? { retryAfterSeconds: Math.ceil(retryAfter) }
          : {}),
      };
    }
    const result = parseServerDomainCheck(reply);
    if (!result) return { kind: 'unavailable', message: UNAVAILABLE_MESSAGE };
    return { kind: 'server', result };
  } catch {
    // Network failure / timeout: cannot tell whether the function is
    // deployed, so the browser-only fallback (Pending copy) is honest.
    return { kind: 'unavailable', message: UNAVAILABLE_MESSAGE };
  } finally {
    clearTimeout(timeout);
  }
}
