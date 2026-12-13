// Overnight wave 3: password reset + auth callback handling.
// Run: node tests/overnight-wave3-auth.test.mjs
//
// auth.ts cannot be imported directly in node (its './supabase' import
// is extensionless, Vite-style), so the pure helpers are extracted
// from the real source, type annotations stripped from their
// signatures, and executed as-is. Everything else is static source
// checks on auth.ts / App.tsx.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const auth = read('src/lib/auth.ts');
const app = read('src/App.tsx');

function extractPure(name) {
  const start = auth.indexOf(`export function ${name}(`);
  assert.notEqual(start, -1, `${name} not found in auth.ts`);
  const end = auth.indexOf('\n}\n', start);
  assert.notEqual(end, -1, `${name} body not terminated`);
  const src = auth
    .slice(start, end + 2)
    .replace(/^export function (\w+)\([^)]*\)[^{]*\{/, 'function $1(...args) { const [hash, second] = args; const origin = hash; const password = hash; const pathname = second; const confirm = second;');
  return src;
}
// The three helpers share one scope; argument names above cover each
// signature: parseAuthCallbackHash(hash),
// passwordResetRedirectUrl(origin, pathname),
// validateNewPassword(password, confirm).
const helpers = new Function(`
  ${extractPure('parseAuthCallbackHash')}
  ${extractPure('passwordResetRedirectUrl')}
  ${extractPure('validateNewPassword')}
  return { parseAuthCallbackHash, passwordResetRedirectUrl, validateNewPassword };
`)();
const { parseAuthCallbackHash, passwordResetRedirectUrl, validateNewPassword } = helpers;

// ---------- parseAuthCallbackHash ----------
check('recovery callback hash recognised', () => {
  assert.deepEqual(
    parseAuthCallbackHash('#access_token=abc&refresh_token=def&expires_in=3600&type=recovery'),
    { kind: 'recovery' },
  );
});

check('recovery without a token is an expired-link error, not a form', () => {
  const r = parseAuthCallbackHash('#type=recovery');
  assert.equal(r.kind, 'error');
  assert.match(r.description, /invalid or has expired/i);
});

check('expired-link error hash parsed (error_code + description decoded)', () => {
  const r = parseAuthCallbackHash(
    '#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired',
  );
  assert.equal(r.kind, 'error');
  assert.equal(r.error, 'access_denied');
  assert.equal(r.errorCode, 'otp_expired');
  assert.equal(r.description, 'Email link is invalid or has expired');
});

check('error_description alone still counts as an error callback', () => {
  assert.equal(parseAuthCallbackHash('#error_description=Something+went+wrong').kind, 'error');
});

check('confirmation (signup) callback is a plain session, not recovery', () => {
  assert.deepEqual(
    parseAuthCallbackHash('#access_token=abc&type=signup'),
    { kind: 'session', type: 'signup' },
  );
});

check('app hash routes are never mistaken for callbacks', () => {
  for (const h of ['#/owner', '#/pricing', '#/pay/abc123', '#/join/seller1', '#/checkout?ref=x']) {
    assert.equal(parseAuthCallbackHash(h), null, h);
  }
});

check('empty / unrelated hashes are not callbacks', () => {
  for (const h of ['', '#', '#section', '#access_token=abc']) {
    assert.equal(parseAuthCallbackHash(h), null, JSON.stringify(h));
  }
});

// ---------- passwordResetRedirectUrl ----------
check('redirect URL is origin + pathname with no hash', () => {
  assert.equal(
    passwordResetRedirectUrl('https://hub.example.com', '/'),
    'https://hub.example.com/',
  );
  assert.equal(
    passwordResetRedirectUrl('https://hub.example.com', '/app/index.html'),
    'https://hub.example.com/app/index.html',
  );
  assert.ok(!passwordResetRedirectUrl('https://hub.example.com', '/').includes('#'));
});

// ---------- validateNewPassword ----------
check('new password: minimum 6 characters', () => {
  assert.match(validateNewPassword('12345', '12345'), /at least 6/);
  assert.equal(validateNewPassword('123456', '123456'), null);
});

check('new password: confirmation must match', () => {
  assert.match(validateNewPassword('secret1', 'secret2'), /do not match/);
  assert.equal(validateNewPassword('secret1', 'secret1'), null);
});

// ---------- auth.ts helpers (static) ----------
check('requestPasswordReset uses resetPasswordForEmail with hash-free redirectTo', () => {
  assert.match(auth, /supabase\.auth\.resetPasswordForEmail\(trimmed, \{/);
  assert.match(auth, /redirectTo: passwordResetRedirectUrl\(window\.location\.origin, window\.location\.pathname\)/);
});

check('updatePassword uses updateUser and enforces min length', () => {
  assert.match(auth, /supabase\.auth\.updateUser\(\{ password: newPassword \}\)/);
  assert.match(auth, /newPassword\.length < 6/);
});

check('both helpers fail honestly in demo mode (no supabase)', () => {
  const demoGuards = auth.match(/Password reset is not available in demo mode/g) ?? [];
  assert.ok(demoGuards.length >= 2, `expected >=2 demo guards, got ${demoGuards.length}`);
});

check('onAuthChange passes the event through (PASSWORD_RECOVERY reachable)', () => {
  assert.match(auth, /onAuthStateChange\(\(event, session\) => cb\(session, event\)\)/);
});

// ---------- App.tsx wiring (static) ----------
check('initial callback hash is parsed before routing (no Page not found)', () => {
  assert.match(app, /const initialAuthCallback = parseAuthCallbackHash\(window\.location\.hash\)/);
  assert.match(app, /initialAuthCallback \? \{ kind: 'login' \} : screenFromHash\(\)/);
});

check('recovery mode starts from the callback hash and the PASSWORD_RECOVERY event', () => {
  assert.match(app, /useState\(initialAuthCallback\?\.kind === 'recovery'\)/);
  assert.match(app, /event === 'PASSWORD_RECOVERY'/);
});

check('recovery screen wins over every route; role routing paused in recovery', () => {
  assert.match(app, /if \(recoveryMode\) return renderRecovery\(\);/);
  assert.match(app, /if \(!isRealMode \|\| recoveryMode \|\| screen\.kind !== 'login'/);
});

check('Forgot password? button on the sign-in form (and demo login)', () => {
  const buttons = app.match(/Forgot password\?/g) ?? [];
  assert.ok(buttons.length >= 2, `expected >=2, got ${buttons.length}`);
  assert.match(app, /onClick=\{\(\) => void handleForgotPassword\(\)\}/);
});

check('forgot-password validates the email before sending', () => {
  assert.match(app, /Enter your email address above first/);
  assert.match(app, /\^\[\^\\s@\]\+@\[\^\\s@\]\+\\\.\[\^\\s@\]\+\$/);
});

check('sent message never reveals whether the account exists', () => {
  assert.match(app, /If an account exists for \$\{trimmed\}, a password reset link has been sent/);
  assert.doesNotMatch(app, /no account (exists|found) for/i);
  assert.doesNotMatch(app, /email (is )?not registered/i);
});

check('set-new-password screen: new + confirm fields, min 6, new-password autocomplete', () => {
  assert.match(app, /New password<input/);
  assert.match(app, /Confirm new password<input/);
  assert.ok((app.match(/autoComplete="new-password"/g) ?? []).length >= 2);
  assert.ok((app.match(/minLength=\{6\}/g) ?? []).length >= 2);
  assert.match(app, /validateNewPassword\(newPassword, confirmPassword\)/);
});

check('expired/invalid link: honest message + back to sign in', () => {
  assert.match(app, /This password reset link is invalid or has expired/);
  assert.match(app, /recoveryLinkErrorMessage\(initialAuthCallback\.description\)/);
  assert.match(app, /Back to sign in/);
});

check('recovery with no session shows the expired card, not a dead form', () => {
  assert.match(app, /Checking your reset link…/);
  assert.match(app, /if \(!session\) \{[\s\S]{0,900}invalid or has expired/);
});

check('success clears the hash, signs the recovery session out, returns to sign in', () => {
  assert.match(app, /Your password has been updated\. Sign in with your new password\./);
  assert.match(app, /async function exitRecovery/);
  // Wave 5: exit canonicalises to the real #/login route instead of a bare path.
  assert.match(app, /window\.history\.replaceState\(null, '', `\$\{window\.location\.pathname\}#\/login`\)/);
  assert.match(app, /await signOut\(\);\s*\n\s*setSession\(null\);/);
});

check('token hash is not cleared before the auth client consumes it', () => {
  // Only the error-hash branch clears on load; recovery keeps its hash.
  assert.match(app, /if \(initialAuthCallback\?\.kind === 'error'\) \{\s*\n\s*window\.history\.replaceState/);
  assert.doesNotMatch(app, /initialAuthCallback\?\.kind === 'recovery'\) \{\s*\n\s*window\.history\.replaceState/);
});

check('demo mode: recovery + forgot show honest unavailable, never crash', () => {
  assert.match(app, /if \(!isRealMode\) \{\s*\n\s*return \(\s*\n\s*<div className="login-wrap">[\s\S]{0,700}not available in demo mode/);
  assert.match(app, /handleForgotPassword\(\) \{\s*\n\s*setAuthError\(''\);\s*\n\s*setAuthNotice\(''\);\s*\n\s*if \(!isRealMode\)/);
});

check('no reference/founder name and no currency copy touched in the new code', () => {
  for (const src of [auth, app]) {
    assert.doesNotMatch(src, /afaq/i);
  }
  assert.doesNotMatch(auth, /PKR|jazzcash|easypaisa/i);
});

console.log(`\n${passed} tests passed`);
