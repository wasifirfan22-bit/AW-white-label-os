// Sign-out failure guards (gap-hunt 2026-12-23v): the auth service
// reports sign-out failure in a returned { error }, it does not throw.
// When that error was ignored, a failed server sign-out could leave
// the persisted session in this browser, and the auth listener (token
// refresh / tab refocus / reload) quietly signed the user back in —
// on a shared computer that is a session leak. These pure helpers let
// auth.ts purge the persisted session and App.tsx refuse to resurrect
// a session the user explicitly signed out of on this browser.

/** True for the auth client's persisted-session storage keys
 * (sb-<project>-auth-token, plus its -user / -code-verifier siblings).
 * Nothing else in localStorage may match: seller drafts and demo
 * state are cleared by their own lists, never by this one. */
export function isPersistedAuthSessionKey(key: string): boolean {
  return /^sb-.+-auth-token(-user|-code-verifier)?$/.test(key);
}

/** The subset of storage keys that hold the persisted auth session. */
export function persistedAuthSessionKeys(keys: string[]): string[] {
  return keys.filter(isPersistedAuthSessionKey);
}

/** True when an auth event would resurrect the very session the user
 * explicitly signed out of on this browser (e.g. a token refresh that
 * was already in flight, or a tab-refocus SIGNED_IN replaying the old
 * session after a failed server sign-out). A different account, and
 * PASSWORD_RECOVERY (the user explicitly arrived from a reset-email
 * link), are never blocked; an explicit sign-in clears the guard. */
export function shouldIgnoreResurrectedSession(
  event: string,
  nextUserId: string | null,
  signedOutUserId: string | null,
): boolean {
  if (!signedOutUserId || !nextUserId || nextUserId !== signedOutUserId) return false;
  return event !== 'PASSWORD_RECOVERY' && event !== 'SIGNED_OUT';
}

/** Honest message when the server side of sign-out could not be
 * confirmed. This browser is signed out either way (the persisted
 * session is purged locally); what may remain is only server-side. */
export function signOutServerFailureNotice(scope: 'local' | 'global'): string {
  if (scope === 'global') {
    return 'You are signed out on this device, but we could not reach the server to sign you out everywhere. If other devices must be signed out too, sign in again and sign out once more when your connection is back.';
  }
  return 'You are signed out on this device, but we could not reach the server to confirm it. You are still signed out here, including on a shared computer.';
}
