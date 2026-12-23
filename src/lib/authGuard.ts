// Auth ease-of-use guards (gap-hunt 2026-12-22i): pure helpers shared
// by the sign-in / sign-up / recovery screens so raw auth-service
// errors never reach the user as confusing technical text, and auth
// emails (password reset / confirmation resend) cannot be re-sent in a
// burst that burns the service rate limit and locks the user out.

/** Turn a raw auth-service error into a plain next step. Unknown
 * messages pass through unchanged (never hide a real failure), but
 * the common ones a seller/client actually hits are translated. */
export function friendlyAuthMessage(message: string): string {
  // An error with an empty message must not render as a blank alert.
  if (!message || !message.trim()) {
    return 'Something went wrong. Please try again.';
  }
  const m = message.toLowerCase();
  if (m.includes('invalid login credentials') || m.includes('invalid credentials')) {
    return 'Incorrect email or password.';
  }
  if (m.includes('email not confirmed') || m.includes('email_not_confirmed')) {
    return 'Please confirm your email first — check your inbox for the confirmation link, then sign in. No email? Use “Resend confirmation email” below.';
  }
  if (
    m.includes('already registered')
    || m.includes('already been registered')
    || m.includes('already exists')
    || m.includes('user_already_exists')
  ) {
    return 'An account with this email already exists. Please sign in instead.';
  }
  // Before the weak-password branch: "New password should be
  // different from the old password" also contains "password should
  // be", and telling that user to pick a longer password sends them
  // round in circles with the same password.
  if (m.includes('different from the old') || m.includes('same as the old')) {
    return 'Your new password must be different from your old password.';
  }
  if (m.includes('password should contain')) {
    return 'That password does not meet the requirements. Please use a mix of lowercase and uppercase letters and numbers (at least 6 characters).';
  }
  if (
    m.includes('password should be')
    || m.includes('weak_password')
    || m.includes('password is too weak')
    || m.includes('known to be weak')
    || m.includes('easy to guess')
    || m.includes('requires a valid password')
    || m.includes('pwned')
  ) {
    return 'That password is too weak or too common. Please choose a longer password that is harder to guess (at least 6 characters).';
  }
  if (m.includes('error sending') && m.includes('email')) {
    return 'We could not send that email just now. Please wait a few minutes and try again; if it keeps failing, contact support.';
  }
  if (
    m.includes('session missing')
    || m.includes('session_missing')
    || m.includes('not authenticated')
    || m.includes('jwt expired')
    || m.includes('token has expired')
    || m.includes('refresh token')
    || m.includes('otp_expired')
    || m.includes('email link is invalid or has expired')
  ) {
    return 'This link has expired or is no longer valid. Go back to sign in and tap “Forgot password?” to get a new link.';
  }
  if (
    m.includes('rate limit')
    || m.includes('too many')
    || m.includes('over_email_send_rate_limit')
    || m.includes('over_request_rate_limit')
    || m.includes('you can only request this after')
    || m.includes('for security purposes')
  ) {
    return 'Too many attempts just now. Please wait a few minutes and try again.';
  }
  if (
    m.includes('unable to validate email')
    || m.includes('invalid format')
    || m.includes('email address is invalid')
    || (m.includes('is invalid') && m.includes('email address'))
    || m.includes('invalid email')
  ) {
    return 'That email address does not look valid. Please check it and try again.';
  }
  if (m.includes('signups not allowed') || m.includes('signup_disabled')) {
    return 'New sign-ups are not open right now. Please contact support, or sign in if you already have an account.';
  }
  if (
    m.includes('failed to fetch')
    || m.includes('network')
    || m.includes('load failed')
    || m.includes('fetch failed')
  ) {
    return 'We could not reach the sign-in service. Please check your internet connection and try again.';
  }
  return message;
}

/** Seconds a user must wait between auth emails (reset link /
 * confirmation resend). Re-tapping sooner only earns a rate-limit
 * error from the service and replaces the "email sent" message. */
export const AUTH_EMAIL_COOLDOWN_SECONDS = 60;

/** Whole seconds left in the cooldown, 0 when sending is allowed.
 * A missing/invalid/future timestamp never blocks sending. */
export function authEmailCooldownLeft(sentAtMs: number | null, nowMs: number): number {
  if (!sentAtMs || !Number.isFinite(sentAtMs) || !Number.isFinite(nowMs)) return 0;
  const elapsed = Math.floor((nowMs - sentAtMs) / 1000);
  if (elapsed < 0) return 0;
  return Math.max(0, AUTH_EMAIL_COOLDOWN_SECONDS - elapsed);
}
