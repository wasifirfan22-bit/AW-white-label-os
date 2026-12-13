// Seller's OWN Gemini key — client helpers for the seller-keys Edge
// Function.
//
// Security contract (do not weaken):
// - The raw key exists in the browser only in the input field the seller
//   typed it into and in the single 'set' request body below. It is
//   NEVER written to localStorage/sessionStorage, never cached in module
//   state, never logged, and the server never returns it — status only
//   says whether a key is saved and when.
// - After a successful set, the UI must clear its input field; from then
//   on the key lives only encrypted on the server (seller_secrets,
//   AES-GCM) and gemini-proxy decrypts it server-side for that seller's
//   signed-in calls.
// - Honest states: when the server encryption secret is not set yet the
//   function answers 503 not_configured and these helpers surface a
//   plain "Setup pending" message — nothing is stored in that case.
//
// Parent UI wiring (Settings → AI connection / Phase 2 connections):
//   const status = await getSellerKeyStatus();   // on mount
//   await setSellerKey(inputValue);              // Save button, then clear input
//   await deleteSellerKey();                     // Remove button
// Show status.set ? "Your own AI key is saved" + updatedAt : "Using the
// platform AI key"; when status.configured === false show "Setup
// pending — saving your own key is not enabled on the server yet".

import { getGeminiProxyConfig } from './gemini';
import { supabase } from './supabase';

export interface SellerKeyStatus {
  /** True when the seller has a saved (encrypted) key on the server. */
  set: boolean;
  /** ISO timestamp of the last save, when set. */
  updatedAt?: string;
  /** False while the server encryption secret is unset (Setup pending):
   *  saving will fail honestly with not_configured until it is set. */
  configured: boolean;
}

export type SellerKeyErrorCode =
  | 'not_configured' // server encryption secret unset — Setup pending
  | 'invalid_key_shape'
  | 'unauthorized' // no/expired session
  | 'no_seller'
  | 'rate_limited'
  | 'demo_mode' // Supabase not configured in this build
  | 'unavailable'; // network / function not deployed / unexpected reply

export type SellerKeyResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: SellerKeyErrorCode; message: string };

/**
 * Loose client-side shape mirror of the server check, for instant UI
 * feedback only — the server re-validates and is the authority. Current
 * Google AI Studio keys start with "AQ.", older keys with "AIza"; both
 * are accepted. Returns the cleaned key (trimmed, surrounding quotes
 * stripped) or null. Never log the value.
 */
export function cleanSellerKeyInput(raw: string): string | null {
  const v = (raw ?? '').trim().replace(/^["']|["']$/g, '').trim();
  if (v.length < 20 || v.length > 512) return null;
  if (/\s/.test(v)) return null;
  if (!v.startsWith('AQ.') && !v.startsWith('AIza')) return null;
  return v;
}

/** Plain, honest message for each failure — safe to show the seller. */
export function sellerKeyErrorMessage(code: SellerKeyErrorCode): string {
  switch (code) {
    case 'not_configured':
      return 'Setup pending — saving your own AI key is not enabled on the server yet. Nothing was stored.';
    case 'invalid_key_shape':
      return 'That does not look like a Gemini API key. Paste the full key from Google AI Studio (it starts with AQ. or AIza).';
    case 'unauthorized':
      return 'Your session has expired. Sign in again, then retry.';
    case 'no_seller':
      return 'No active seller account was found for this session.';
    case 'rate_limited':
      return 'Too many attempts. Please wait a minute and try again.';
    case 'demo_mode':
      return 'Demo mode — connect Supabase to save your own AI key.';
    default:
      return 'Could not reach the server. Please check your connection and try again.';
  }
}

function failure<T>(code: SellerKeyErrorCode): SellerKeyResult<T> {
  return { ok: false, code, message: sellerKeyErrorMessage(code) };
}

interface SellerKeysReply {
  set?: unknown;
  updatedAt?: unknown;
  configured?: unknown;
  code?: unknown;
}

function toStatus(reply: SellerKeysReply): SellerKeyStatus {
  return {
    set: reply.set === true,
    ...(typeof reply.updatedAt === 'string' && reply.updatedAt
      ? { updatedAt: reply.updatedAt }
      : {}),
    // Older/absent field reads as configured only when a key is set;
    // a fresh 200 from the current function always sends the flag.
    configured: typeof reply.configured === 'boolean' ? reply.configured : reply.set === true,
  };
}

function mapErrorCode(status: number, serverCode: unknown): SellerKeyErrorCode {
  if (serverCode === 'not_configured') return 'not_configured';
  if (serverCode === 'invalid_key_shape') return 'invalid_key_shape';
  if (serverCode === 'no_seller') return 'no_seller';
  if (serverCode === 'rate_limited' || status === 429) return 'rate_limited';
  if (serverCode === 'unauthorized' || status === 401) return 'unauthorized';
  return 'unavailable';
}

async function callSellerKeys(
  body: { action: 'status' | 'set' | 'delete'; key?: string },
): Promise<SellerKeyResult<SellerKeyStatus>> {
  const config = getGeminiProxyConfig();
  if (!config || !supabase) return failure('demo_mode');

  let accessToken = '';
  try {
    const { data } = await supabase.auth.getSession();
    accessToken = data.session?.access_token ?? '';
  } catch {
    accessToken = '';
  }
  if (!accessToken) return failure('unauthorized');

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const res = await fetch(`${config.url}/functions/v1/seller-keys`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        apikey: config.anonKey,
        // The signed-in seller's JWT — the server derives the seller
        // from this alone; no seller id is ever sent in the body.
        Authorization: `Bearer ${accessToken}`,
      },
      body: JSON.stringify(body),
      signal: controller.signal,
    });
    const reply = (await res.json().catch(() => null)) as SellerKeysReply | null;
    if (!res.ok || !reply) return failure(mapErrorCode(res.status, reply?.code));
    return { ok: true, value: toStatus(reply) };
  } catch {
    return failure('unavailable');
  } finally {
    clearTimeout(timeout);
  }
}

/** Whether this seller has a saved key (and when). Never returns a key. */
export async function getSellerKeyStatus(): Promise<SellerKeyResult<SellerKeyStatus>> {
  return callSellerKeys({ action: 'status' });
}

/**
 * Save (or replace) the seller's own Gemini key. The key is sent once in
 * this request body and kept nowhere on the client — clear the input
 * field after calling, whatever the result. On not_configured the
 * server stored nothing (Setup pending).
 */
export async function setSellerKey(key: string): Promise<SellerKeyResult<SellerKeyStatus>> {
  const cleaned = cleanSellerKeyInput(key);
  if (!cleaned) return failure('invalid_key_shape');
  return callSellerKeys({ action: 'set', key: cleaned });
}

/** Remove the seller's saved key; their calls return to the platform key. */
export async function deleteSellerKey(): Promise<SellerKeyResult<SellerKeyStatus>> {
  return callSellerKeys({ action: 'delete' });
}
