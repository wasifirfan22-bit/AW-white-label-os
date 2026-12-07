import type { Session } from '@supabase/supabase-js';
import { supabase, type ClientRow, type SellerRow } from './supabase';

export type { Session };

/** Current Supabase session, or null when signed out / demo mode. */
export async function getSession(): Promise<Session | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session;
}

/** Subscribe to auth changes. Returns an unsubscribe function. */
export function onAuthChange(cb: (session: Session | null) => void): () => void {
  if (!supabase) return () => {};
  const { data } = supabase.auth.onAuthStateChange((_event, session) => cb(session));
  return () => data.subscription.unsubscribe();
}

export async function signIn(email: string, password: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real sign-in is not configured in demo mode.' };
  const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
  return { error: error ? error.message : null };
}

export async function signUp(
  email: string,
  password: string,
): Promise<{ error: string | null; needsConfirmation: boolean }> {
  if (!supabase) return { error: 'Real sign-up is not configured in demo mode.', needsConfirmation: false };
  const { data, error } = await supabase.auth.signUp({ email: email.trim(), password });
  if (error) return { error: error.message, needsConfirmation: false };
  // With "Confirm email" ON, sign-up returns no session until the user confirms.
  return { error: null, needsConfirmation: !data.session };
}

export async function signOut(): Promise<void> {
  if (!supabase) return;
  await supabase.auth.signOut();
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
