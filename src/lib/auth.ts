import type { Session } from '@supabase/supabase-js';
import { supabase, type ClientRow, type SellerRow } from './supabase';

export type { Session };

/** Current Supabase session, or null when signed out / demo mode. */
export async function getSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session;
}

/** Subscribe to auth changes. Returns an unsubscribe function.
 * The event name is passed through so the app can react to
 * PASSWORD_RECOVERY (the user arrived from a reset-email link and must
 * set a new password before normal routing resumes). */
export function onAuthChange(
  cb: (session: Session | null, event: string) => void,
): () => void {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((event, session) => cb(session, event));
  return () => data.subscription.unsubscribe();
}

// ---- Password reset / auth callback (hash-routed app) ----
//
// This app routes on the URL hash (#/owner, #/pay/<token>, …), but the
// auth service ALSO returns from email links in the hash:
//   success:  #access_token=…&refresh_token=…&type=recovery
//   failure:  #error=access_denied&error_code=otp_expired
//             &error_description=Email+link+is+invalid+or+has+expired
// Those hashes are not app routes. They must be recognised BEFORE the
// hash router sees them (otherwise a reset link lands on "Page not
// found"), and the token hash must be left in place until the auth
// client has consumed it — clearing it early would destroy the
// recovery session. The app clears it only after the new password is
// saved (or the user cancels); an error hash carries no token, so it
// can be cleared as soon as its message has been read.

export type AuthCallback =
  | { kind: 'recovery' }
  | { kind: 'session'; type: string }
  | { kind: 'error'; error: string; errorCode: string; description: string };

/** Parse an email-link callback hash. Returns null for normal app
 * routes (#/…) and for empty/unrelated hashes. Pure — unit-tested. */
export function parseAuthCallbackHash(hash: string): AuthCallback | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  if (!raw || raw.startsWith('/')) return null; // app route, not a callback
  const params = new URLSearchParams(raw);
  const error = params.get('error');
  const description = params.get('error_description');
  if (error || description) {
    return {
      kind: 'error',
      error: error ?? '',
      errorCode: params.get('error_code') ?? '',
      description: description ?? '',
    };
  }
  const type = params.get('type');
  if (!type) return null;
  if (type === 'recovery') {
    // A recovery link without a token cannot create a session (it was
    // truncated or already used) — report it like an expired link
    // instead of showing a set-password form that can only fail.
    if (!params.get('access_token')) {
      return {
        kind: 'error',
        error: 'access_denied',
        errorCode: 'otp_expired',
        description: 'Email link is invalid or has expired',
      };
    }
    return { kind: 'recovery' };
  }
  // Other email links (e.g. sign-up confirmation): the auth client
  // turns the token into a session; the app just routes normally.
  if (params.get('access_token')) return { kind: 'session', type };
  return null;
}

/** Where reset/confirmation emails should send the user back to: the
 * app origin + path with NO hash, so the auth service can append its
 * own #access_token…&type=recovery callback hash. (This URL must also
 * be allow-listed in the auth project's redirect URLs, otherwise the
 * service falls back to its configured site URL.) Pure — unit-tested. */
export function passwordResetRedirectUrl(origin: string, pathname: string): string {
  return `${origin}${pathname || '/'}`;
}

/** Validate a new password + confirmation. Returns an error message,
 * or null when acceptable. Pure — unit-tested. */
export function validateNewPassword(password: string, confirm: string): string | null {
  if (password.length < 6) return 'Password is too short. Please use at least 6 characters.';
  if (password !== confirm) return 'The two passwords do not match. Please type the same password twice.';
  return null;
}

/** Send a password-reset email. The caller must NOT reveal whether an
 * account exists for the address — show the same "if an account
 * exists…" message either way. A returned error means the email could
 * not be sent at all (e.g. rate limit), not that the account is
 * missing. */
export async function requestPasswordReset(email: string): Promise<{ error: string | null }> {
  if (!supabase) {
    return { error: 'Password reset is not available in demo mode — there is no real account to reset.' };
  }
  const trimmed = email.trim().toLowerCase();
  if (!trimmed) return { error: 'Enter your email address first.' };
  const { error } = await supabase.auth.resetPasswordForEmail(trimmed, {
    redirectTo: passwordResetRedirectUrl(window.location.origin, window.location.pathname),
  });
  return { error: error ? error.message : null };
}

/** Set a new password for the signed-in (recovery) session. */
export async function updatePassword(newPassword: string): Promise<{ error: string | null }> {
  if (!supabase) {
    return { error: 'Password reset is not available in demo mode — there is no real account to reset.' };
  }
  if (newPassword.length < 6) {
    return { error: 'Password is too short. Please use at least 6 characters.' };
  }
  const { error } = await supabase.auth.updateUser({ password: newPassword });
  return { error: error ? error.message : null };
}

export async function signIn(email: string, password: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real sign-in is not configured in demo mode.' };
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim().toLowerCase(), password });
  return { error: error ? error.message : null };
}

export async function signUp(
  email: string,
  password: string,
): Promise<{ error: string | null; needsConfirmation: boolean }> {
  if (!supabase) return { error: 'Real sign-up is not configured in demo mode.', needsConfirmation: false };
  const { data, error } = await supabase.auth.signUp({
    email: email.trim().toLowerCase(),
    password,
    // Confirmation links must land back on THIS app (hash-router
    // safe: origin + path, no hash), never a stale configured URL.
    options: {
      emailRedirectTo: passwordResetRedirectUrl(window.location.origin, window.location.pathname),
    },
  });
  if (error) return { error: error.message, needsConfirmation: false };
  // With "Confirm email" ON, sign-up returns no session until the user confirms.
  return { error: null, needsConfirmation: !data.session };
}

// Seller/account-scoped localStorage keys cleared on sign-out, so the
// next account on this browser never sees the previous seller's AI Home
// chat history, in-progress agent drafts, phone setups, or audit log.
// Non-sensitive prefs (e.g. aw_seller_currency) and demo-mode state
// (awsp_state_v1, which only exists when there is no real account) stay.
const SELLER_SCOPED_KEY_PREFIXES = [
  'aw-ai-home-chats:', // AI Home history, keyed by seller id
  'awsp_guided_draft_v1', // guided agent-build draft, keyed by seller id
  'awsp_form_draft_v1', // agent form draft, keyed by seller id
  'awsp_studio_draft_v1', // Agent Studio unsaved edits, keyed by agent id
  'awsp_brand_draft_v1', // seller branding draft
  'awsp_checkout_draft_v1', // checkout form draft
  'awsp_settings_draft_v1', // owner settings draft
  'aw-dashboard-nav-v1', // dashboard tab/studio restore state
  'aw-ai-home-active-v1', // AI Home active chat
  'aw_dismissed_announcements_v1', // per-seller announcement dismissals
  'aw-notifications-seen-v1', // notifications read-state
];
const SELLER_SCOPED_KEYS = ['aw_phone_setups', 'aw_owner_audit_log', 'aw-last-route-v1'];

export function clearSellerScopedLocalStorage(): void {
  try {
    const ls = window.localStorage;
    const doomed: string[] = [];
    for (let i = 0; i < ls.length; i += 1) {
      const key = ls.key(i);
      if (!key) continue;
      if (
        SELLER_SCOPED_KEYS.includes(key)
        || SELLER_SCOPED_KEY_PREFIXES.some((prefix) => key.startsWith(prefix))
      ) {
        doomed.push(key);
      }
    }
    doomed.forEach((key) => ls.removeItem(key));
  } catch {
    // Storage unavailable (private mode) — nothing persisted to clear.
  }
}

export async function signOut(): Promise<void> {
  if (!supabase) return; // demo mode: no real account, local data stays
  try {
    await supabase.auth.signOut();
  } finally {
    clearSellerScopedLocalStorage();
  }
}

/** True when the signed-in user is the platform owner (platform_admins). */
export async function isPlatformAdmin(): Promise<boolean> {
  if (!supabase) return false;
  const { data, error } = await supabase.rpc('is_platform_admin');
  if (!error) return data === true;
  // Fallback: read own platform_admins row directly.
  const session = await getSession();
  if (!session) return false;
  const { data: row } = await supabase
    .from('platform_admins')
    .select('user_id')
    .eq('user_id', session.user.id)
    .maybeSingle();
  return Boolean(row);
}

/**
 * Resolve the signed-in user's seller profile. Calls the
 * claim_seller_profile RPC first (links a sellers row added by the owner
 * to this auth user by matching email), then reads the row.
 * Returns null when no seller row exists for this account.
 */
export async function resolveSeller(): Promise<SellerRow | null> {
  if (!supabase) return null;
  const { data: sellerId, error } = await supabase.rpc('claim_seller_profile');
  if (error || !sellerId) return null;
  const { data: row } = await supabase
    .from('sellers')
    .select('*')
    .eq('id', sellerId as string)
    .maybeSingle();
  return (row as SellerRow | null) ?? null;
}

/** Resolve the signed-in user's client (business) profile, if any.
 * Claims the client row first: a client created by their seller has
 * user_id null until the client signs in with the contact email — the
 * claim RPC links the row by matching contact_email, exactly like the
 * seller claim. Without the claim, no client could ever reach a portal. */
export async function resolveClient(): Promise<ClientRow | null> {
  if (!supabase) return null;
  const session = await getSession();
  if (!session) return null;
  await supabase.rpc('claim_client_profile');
  const { data: row } = await supabase
    .from('clients')
    .select('*')
    .eq('user_id', session.user.id)
    .maybeSingle();
  return (row as ClientRow | null) ?? null;
}
