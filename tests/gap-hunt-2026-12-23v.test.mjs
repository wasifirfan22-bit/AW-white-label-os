// Gap-hunt 2026-12-23v (sign-out failure ignored): auth.signOut()
// awaited supabase.auth.signOut({ scope }) and discarded the returned
// { error } (the auth service reports failure that way, it does not
// throw). On a failed 'global' sign-out (password-recovery exit) the
// client returns before removing the persisted session, and on older
// client versions the same applied to 'local' — so the stored session
// survived, no SIGNED_OUT fired, App set session null and went home,
// and a later token refresh / tab refocus / reload silently signed
// the user back in (shared-browser leak). manualSignOutRef also
// stayed true, swallowing the next genuine expiry notice.
// Fix: signOut returns { error }, retries 'local' after a failed
// 'global', purges the persisted auth session on any server failure,
// App guards the listener against resurrecting the signed-out
// account, resets manualSignOutRef, and shows an honest notice.
// Run: node tests/gap-hunt-2026-12-23v.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  isPersistedAuthSessionKey,
  persistedAuthSessionKeys,
  shouldIgnoreResurrectedSession,
  signOutServerFailureNotice,
} from '../src/lib/signOutGuard.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const auth = read('src/lib/auth.ts');
const app = read('src/App.tsx');

check('persisted-session key matcher: only sb-*-auth-token family', () => {
  assert.equal(isPersistedAuthSessionKey('sb-abcdefgh-auth-token'), true);
  assert.equal(isPersistedAuthSessionKey('sb-abcdefgh-auth-token-user'), true);
  assert.equal(isPersistedAuthSessionKey('sb-abcdefgh-auth-token-code-verifier'), true);
  // Seller drafts, demo state and prefs must never match.
  assert.equal(isPersistedAuthSessionKey('awsp_state_v1'), false);
  assert.equal(isPersistedAuthSessionKey('aw_seller_currency'), false);
  assert.equal(isPersistedAuthSessionKey('awsp_guided_draft_v1:seller-1'), false);
  assert.equal(isPersistedAuthSessionKey('sb-auth-token'), false);
  assert.equal(isPersistedAuthSessionKey('my-sb-x-auth-token'), false);
  assert.deepEqual(
    persistedAuthSessionKeys(['awsp_state_v1', 'sb-x-auth-token', 'aw-last-route-v1']),
    ['sb-x-auth-token'],
  );
});

check('resurrection guard: same account replay blocked, others pass', () => {
  // In-flight refresh / refocus replay of the signed-out account.
  assert.equal(shouldIgnoreResurrectedSession('TOKEN_REFRESHED', 'u1', 'u1'), true);
  assert.equal(shouldIgnoreResurrectedSession('SIGNED_IN', 'u1', 'u1'), true);
  assert.equal(shouldIgnoreResurrectedSession('INITIAL_SESSION', 'u1', 'u1'), true);
  // Explicit reset-email arrival and sign-out itself are never blocked.
  assert.equal(shouldIgnoreResurrectedSession('PASSWORD_RECOVERY', 'u1', 'u1'), false);
  assert.equal(shouldIgnoreResurrectedSession('SIGNED_OUT', null, 'u1'), false);
  // A different account signing in is not the resurrected session.
  assert.equal(shouldIgnoreResurrectedSession('SIGNED_IN', 'u2', 'u1'), false);
  // No guard set (normal use) blocks nothing.
  assert.equal(shouldIgnoreResurrectedSession('TOKEN_REFRESHED', 'u1', null), false);
  assert.equal(shouldIgnoreResurrectedSession('SIGNED_IN', null, 'u1'), false);
});

check('failure notices are honest about scope', () => {
  assert.match(signOutServerFailureNotice('local'), /signed out on this device/);
  assert.match(signOutServerFailureNotice('local'), /could not reach the server/);
  assert.match(signOutServerFailureNotice('global'), /sign you out everywhere/);
  assert.match(signOutServerFailureNotice('global'), /signed out on this device/);
});

check('auth.signOut: error read, local retry, purge, demo untouched', () => {
  assert.match(auth, /signOut\(scope: 'local' \| 'global' = 'global'\): Promise<\{ error: string \| null \}>/);
  assert.match(auth, /const \{ error \} = await supabase\.auth\.signOut\(\{ scope \}\);/);
  assert.match(auth, /if \(error\) serverError = error\.message;/);
  // Failed global still ends this browser via local-scope retry.
  assert.match(auth, /if \(serverError && scope === 'global'\)/);
  assert.match(auth, /await supabase\.auth\.signOut\(\{ scope: 'local' \}\);/);
  // Any server failure purges the persisted session so reload /
  // refocus / refresh cannot resurrect it.
  assert.match(auth, /if \(serverError\) clearPersistedAuthSession\(\);/);
  assert.match(auth, /persistedAuthSessionKeys\(keys\)\.forEach/);
  assert.match(auth, /return \{ error: serverError \};/);
  // Demo mode: no real account, local data stays, no error invented.
  assert.ok(auth.includes('if (!supabase) return { error: null }; // demo mode'));
  // Seller-scoped drafts still cleared on every path.
  assert.ok(auth.includes('} finally {\n    clearSellerScopedLocalStorage();'));
});

check('App: guard wired, notice surfaced, refs reset, sign-in clears', () => {
  assert.match(app, /shouldIgnoreResurrectedSession\(event, nextUser, signedOutUserRef\.current\)/);
  assert.match(app, /if \(event === 'PASSWORD_RECOVERY'\) signedOutUserRef\.current = null;/);
  // Both sign-out paths record the account and read the result.
  assert.equal((app.match(/signedOutUserRef\.current = session\?\.user\?\.id/g) ?? []).length, 2);
  assert.match(app, /const \{ error: signOutError \} = await signOut\('local'\);/);
  assert.match(app, /const \{ error: signOutError \} = await signOut\(\);\s*\n\s*setSession\(null\);/);
  assert.match(app, /signOutServerFailureNotice\('local'\)/);
  assert.match(app, /signOutServerFailureNotice\('global'\)/);
  // manualSignOutRef reset even when no SIGNED_OUT event fires.
  assert.equal((app.match(/manualSignOutRef\.current = false;/g) ?? []).length, 3);
  // Explicit sign-in / sign-up clears the guard.
  assert.equal((app.match(/signedOutUserRef\.current = null;/g) ?? []).length, 3);
});

console.log(`\n${passed} checks passed`);
