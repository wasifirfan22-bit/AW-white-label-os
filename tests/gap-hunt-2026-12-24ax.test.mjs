// Gap-hunt 2026-12-24ax (batch A: outreach / marketing / audit /
// authGuard / guidedRead / config). Probe-confirmed before the fix:
// - "New password should be different from the old password" matched
//   the weak-password branch first ("password should be"), so the
//   user was told to pick a longer password and retried the same one.
//   "already been registered", 'Email address "x" is invalid',
//   "Error sending confirmation email", "Signup requires a valid
//   password" and "Password should contain…" all reached the user
//   raw; an empty error message rendered as a blank alert.
// - Outreach drafts said "I help professional services businesses"
//   and, for the catch-all industry, "I help other businesses".
// - formatMoney(-1234.5) was "$-1,234.5" and a sub-cent calculator
//   loss rendered "$-0" (same shape in formatPkr).
// - A corrupt demo audit row showed "not-a-date · Owner" and an
//   unknown action rendered as raw snake_case.
// Run: node --test tests/gap-hunt-2026-12-24ax.test.mjs
import assert from 'node:assert/strict';
import { test } from 'node:test';

const { friendlyAuthMessage } = await import('../src/lib/authGuard.ts');
const { buildOutreachDraft } = await import('../src/lib/outreach.ts');
const { formatMoney, formatPkr, formatUsd } = await import('../src/lib/config.ts');
const audit = await import('../src/lib/audit.ts');

test('auth: different-from-old beats the weak-password branch', () => {
  assert.equal(
    friendlyAuthMessage('New password should be different from the old password.'),
    'Your new password must be different from your old password.',
  );
  assert.match(friendlyAuthMessage('Password should be at least 6 characters'), /too weak or too common/);
});

test('auth: real service variants get a plain next step, not raw text', () => {
  assert.match(
    friendlyAuthMessage('A user with this email address has already been registered'),
    /already exists\. Please sign in instead/,
  );
  assert.match(friendlyAuthMessage('Email address "x" is invalid'), /does not look valid/);
  assert.match(friendlyAuthMessage('Error sending confirmation email'), /could not send that email/);
  assert.match(friendlyAuthMessage('Error sending recovery email'), /could not send that email/);
  assert.match(friendlyAuthMessage('Signup requires a valid password'), /too weak or too common/);
  assert.match(
    friendlyAuthMessage('Password should contain at least one character of each: abcdefghijklmnopqrstuvwxyz, ABCDEFGHIJKLMNOPQRSTUVWXYZ, 0123456789.'),
    /mix of lowercase and uppercase letters and numbers/,
  );
  assert.equal(friendlyAuthMessage(''), 'Something went wrong. Please try again.');
  assert.equal(friendlyAuthMessage('   '), 'Something went wrong. Please try again.');
  // Unknown failures still pass through, never hidden.
  assert.equal(friendlyAuthMessage('Some new service error'), 'Some new service error');
});

test('outreach: plural / catch-all industries read naturally', () => {
  const line = (industry) => buildOutreachDraft({ businessName: 'Glow Studio', industry, city: 'London' }).body.split('\n')[2];
  assert.match(line('Professional Services'), /^I help professional services in London /);
  assert.match(line('Legal Services'), /^I help legal services in London /);
  assert.match(line('Salons'), /^I help salons in London /);
  assert.match(line('Other'), /^I help businesses like yours in London /);
  assert.match(line('Small Business'), /^I help small businesses in London /);
  assert.match(line('Fitness & Wellness'), /^I help fitness & wellness businesses in London /);
  assert.match(line('Salon & Beauty'), /^I help salon & beauty businesses in London /);
  assert.match(line('IT Services'), /^I help IT services in London /);
});

test('config: negative money signs sit before the currency, never $-0', () => {
  assert.equal(formatMoney(-1234.5), '-$1,234.5');
  assert.equal(formatUsd(Math.round(-0.4)), '$0');
  assert.equal(formatMoney(-0.004), '$0');
  assert.equal(formatMoney(1234.5), '$1,234.5');
  assert.equal(formatPkr(-69900), '-Rs 69,900');
  assert.equal(formatPkr(-0.4), '-Rs 0.4');
  assert.equal(formatPkr(69900), 'Rs 69,900');
  assert.equal(formatPkr(0), 'Rs 0');
});

test('audit: corrupt timestamp blanked, unknown action humanised', () => {
  const store = new Map();
  globalThis.localStorage = {
    getItem: (k) => store.get(k) ?? null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k),
  };
  store.set('aw_owner_audit_log', JSON.stringify([
    { id: '1', at: 'not-a-date', actor: '', action: 'verify_payment', targetType: 'seller', targetId: 's1', detail: 'x' },
    { id: '2', at: '2026-12-24T00:00:00.000Z', actor: 'owner', action: 'future_action_x', targetType: 'seller', targetId: 's2', detail: 'y' },
  ]));
  const loaded = audit.loadDemoAudit();
  assert.equal(loaded[0].at, '');
  assert.equal(loaded[1].at, '2026-12-24T00:00:00.000Z');
  assert.equal(audit.auditActionLabel('verify_payment'), 'Payment verified');
  assert.equal(audit.auditActionLabel('future_action_x'), 'Future action x');
});
