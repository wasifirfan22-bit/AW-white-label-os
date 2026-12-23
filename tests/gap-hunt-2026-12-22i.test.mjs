// Gap-hunt 2026-12-22i (auth / session / sign-in ease): a lost
// confirmation email was a dead end (no resend anywhere); raw auth
// errors (weak/common password, security-purpose rate limit, invalid
// email format, refresh-token expiry, network failure) reached the
// user untranslated; sign-out left the withdrawal payout-account
// draft, owner payout refs, AI Home prompt, owner nav and client
// signup contact draft for the next account on the browser; normal
// sign-out used the service-default global scope and killed the same
// account on other devices; an involuntary SIGNED_OUT / account
// switch left the previous seller's in-memory dashboard data up with
// no explanation; tokenless known email-link hashes landed on
// "Page not found"; all-whitespace / over-72-char new passwords
// passed; create-account used current-password autocomplete; no
// show-password or Caps Lock warning; client signup confirmation
// links had no redirect back to this app.
// Run: node tests/gap-hunt-2026-12-22i.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  AUTH_EMAIL_COOLDOWN_SECONDS, authEmailCooldownLeft, friendlyAuthMessage,
} from '../src/lib/authGuard.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const auth = read('src/lib/auth.ts');
const app = read('src/App.tsx');
const signup = read('src/views/ClientSignup.tsx');

// auth.ts cannot be imported in node (extensionless './supabase'), so
// its pure helpers are extracted and executed as-is (wave3 pattern).
function extractPure(name) {
  const start = auth.indexOf(`export function ${name}(`);
  assert.notEqual(start, -1, `${name} not found in auth.ts`);
  const end = auth.indexOf('\n}\n', start);
  assert.notEqual(end, -1, `${name} body not terminated`);
  return auth
    .slice(start, end + 2)
    .replace(
      /^export function (\w+)\([^)]*\)[^{]*\{/,
      'function $1(...args) { const [hash, second] = args; const password = hash; const confirm = second;',
    );
}
const { parseAuthCallbackHash, validateNewPassword } = new Function(`
  ${extractPure('parseAuthCallbackHash')}
  ${extractPure('validateNewPassword')}
  return { parseAuthCallbackHash, validateNewPassword };
`)();

check('friendly errors: weak/common password, rate limit, bad email, network', () => {
  assert.match(friendlyAuthMessage('Password is known to be weak and easy to guess.'), /too weak or too common/);
  assert.match(friendlyAuthMessage('weak_password'), /too weak/);
  assert.match(
    friendlyAuthMessage('For security purposes, you can only request this after 51 seconds.'),
    /Too many attempts/,
  );
  assert.match(friendlyAuthMessage('over_email_send_rate_limit'), /Too many attempts/);
  assert.match(friendlyAuthMessage('Unable to validate email address: invalid format'), /does not look valid/);
  assert.match(friendlyAuthMessage('Failed to fetch'), /check your internet connection/);
  assert.match(friendlyAuthMessage('Signups not allowed for this instance'), /not open right now/);
});

check('friendly errors: session/refresh expiry and confirm-email next step', () => {
  assert.match(friendlyAuthMessage('Invalid Refresh Token: Refresh Token Not Found'), /link has expired/);
  assert.match(friendlyAuthMessage('Email link is invalid or has expired'), /Forgot password/);
  assert.match(friendlyAuthMessage('Email not confirmed'), /Resend confirmation email/);
  assert.match(friendlyAuthMessage('Invalid login credentials'), /^Incorrect email or password\.$/);
  // Unknown failures pass through, never hidden.
  assert.equal(friendlyAuthMessage('Some new service error'), 'Some new service error');
});

check('auth email cooldown: 60s, counts down, bad timestamps never block', () => {
  const t0 = 1_700_000_000_000;
  assert.equal(AUTH_EMAIL_COOLDOWN_SECONDS, 60);
  assert.equal(authEmailCooldownLeft(null, t0), 0);
  assert.equal(authEmailCooldownLeft(t0, t0), 60);
  assert.equal(authEmailCooldownLeft(t0, t0 + 30_000), 30);
  assert.equal(authEmailCooldownLeft(t0, t0 + 59_500), 1);
  assert.equal(authEmailCooldownLeft(t0, t0 + 60_000), 0);
  assert.equal(authEmailCooldownLeft(t0, t0 + 600_000), 0);
  assert.equal(authEmailCooldownLeft(t0 + 5_000, t0), 0);
  assert.equal(authEmailCooldownLeft(Number.NaN, t0), 0);
});

check('tokenless known email-link hash is an expired-link error, not not-found', () => {
  for (const h of ['#type=signup', '#type=invite', '#type=magiclink', '#type=recovery']) {
    const r = parseAuthCallbackHash(h);
    assert.equal(r.kind, 'error', h);
    assert.match(r.description, /invalid or has expired/);
  }
  // Token without a type stays an unrelated hash (pinned behaviour).
  assert.equal(parseAuthCallbackHash('#access_token=abc'), null);
  assert.deepEqual(
    parseAuthCallbackHash('#access_token=abc&type=signup'),
    { kind: 'session', type: 'signup' },
  );
  // Unrelated / app hashes unchanged.
  assert.equal(parseAuthCallbackHash('#type=banana'), null);
  assert.equal(parseAuthCallbackHash('#/login'), null);
  assert.equal(parseAuthCallbackHash('#section'), null);
});

check('new password: whitespace-only and over-72 rejected, normal passes', () => {
  assert.match(validateNewPassword('      ', '      '), /only spaces/);
  assert.match(validateNewPassword('a'.repeat(73), 'a'.repeat(73)), /at most 72/);
  assert.equal(validateNewPassword('a'.repeat(72), 'a'.repeat(72)), null);
  assert.equal(validateNewPassword('secret 1', 'secret 1'), null);
  assert.match(validateNewPassword('12345', '12345'), /at least 6/);
  assert.match(validateNewPassword('secret1', 'secret2'), /do not match/);
});

check('resend confirmation exists in auth.ts and both sign-in surfaces', () => {
  assert.match(auth, /export async function resendConfirmation/);
  assert.match(auth, /supabase\.auth\.resend\(\{\s*\n\s*type: 'signup',/);
  assert.match(auth, /emailRedirectTo: passwordResetRedirectUrl\(window\.location\.origin, window\.location\.pathname\)/);
  assert.match(app, /handleResendConfirmation/);
  assert.match(app, /Resend confirmation email/);
  // Generic reply: never reveals whether the account exists.
  assert.match(app, /If an account exists for \$\{trimmed\} and still needs confirmation/);
  assert.match(signup, /resendConfirmation\(email\)/);
  assert.match(signup, /Resend confirmation email/);
});

check('forgot + resend share the cooldown and an in-flight latch', () => {
  assert.match(app, /authEmailCooldownLeft\(authEmailSentAt, Date\.now\(\)\)/);
  assert.ok((app.match(/setAuthEmailSentAt\(Date\.now\(\)\)/g) ?? []).length >= 2);
  assert.match(app, /disabled=\{authBusy \|\| authEmailCooldown > 0\}/);
  assert.ok((app.match(/authBusyRef\.current/g) ?? []).length >= 6);
});

check('sign-out clears payout/owner/prompt/signup drafts, keeps prefs', () => {
  const lists = auth.slice(
    auth.indexOf('SELLER_SCOPED_KEY_PREFIXES'),
    auth.indexOf('export function clearSellerScopedLocalStorage'),
  );
  for (const key of [
    'awsp_withdrawal_draft_v1',
    'awsp_owner_queue_draft_v1',
    'aw-ai-home-prompt:',
    'aw-client-signup-draft:',
    'aw-owner-nav-v1',
  ]) {
    assert.ok(lists.includes(`'${key}'`), `missing scoped key ${key}`);
  }
  assert.ok(!lists.includes('aw_seller_currency'));
  assert.ok(!lists.includes('awsp_state_v1'));
});

check('normal sign-out is local scope; recovery keeps global default', () => {
  assert.match(auth, /signOut\(scope: 'local' \| 'global' = 'global'\)/);
  assert.match(auth, /supabase\.auth\.signOut\(\{ scope \}\)/);
  assert.match(app, /await signOut\('local'\);/);
  assert.match(app, /await signOut\(\);\s*\n\s*setSession\(null\);/);
});

check('involuntary sign-out / account switch clears stale in-memory data', () => {
  assert.match(app, /event === 'SIGNED_OUT' \|\| \(prevUser && nextUser && prevUser !== nextUser\)/);
  assert.match(app, /You have been signed out \(your session ended\)/);
  assert.match(app, /manualSignOutRef\.current = true;/);
  // Manual sign-outs (button + recovery exit) suppress the notice.
  assert.ok((app.match(/manualSignOutRef\.current = true;/g) ?? []).length >= 2);
});

check('password fields: show/hide, Caps Lock, right autocomplete', () => {
  assert.match(app, /function PasswordField/);
  assert.match(app, /getModifierState\?\.\('CapsLock'\)/);
  assert.match(app, /Caps Lock is on/);
  assert.match(app, /passwordAutoComplete="new-password"/);
  assert.match(app, /autoCapitalize="none"/);
  assert.match(app, /showRecoveryPassword/);
});

check('client signup confirmation returns to this app, errors friendly', () => {
  assert.match(signup, /emailRedirectTo: passwordResetRedirectUrl\(window\.location\.origin, window\.location\.pathname\)/);
  assert.match(signup, /friendlyAuthMessage\(signUp\.error\.message\)/);
  assert.doesNotMatch(signup, /setError\(signUp\.error\.message\)/);
});

console.log(`\n${passed} tests passed`);
