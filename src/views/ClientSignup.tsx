// Client self-signup (Batch 6, Step 3): a business joins from the seller's
// link #/join/<sellerId>. The business creates its own login, then the
// request goes to the seller as 'pending' — the client can sign in to the
// portal only after the seller approves it in the Clients tab. Nothing is
// active on signup alone, so no one can self-activate a free account.

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { registerClient } from '../lib/data';
import type { BusinessType } from '../lib/types';
import { COUNTRIES } from '../lib/config';
import SellerBrandMark, { useSellerBrand } from '../components/SellerBrandMark';
import { brandFromLocalBrand, type SellerBrand } from '../lib/sellerBrand';
import type { Brand } from '../lib/types';
import { normalizeWebsiteUrl } from '../lib/sellerFlowGuard';
import { passwordResetRedirectUrl, resendConfirmation, validateNewPassword } from '../lib/auth';
import { friendlyAuthMessage } from '../lib/authGuard';
import {
  checkoutNameIssue,
  isValidPublicEmail,
  isValidSignupPhone as isValidSignupPhoneGuard,
  normalizeSignupPhone as normalizeSignupPhoneGuard,
} from '../lib/publicFlowGuard';

export function normalizeSignupPhone(phone: string, dial: string): string {
  return normalizeSignupPhoneGuard(phone, dial);
}

export function isValidSignupPhone(phone: string, dial: string): boolean {
  return isValidSignupPhoneGuard(phone, dial);
}

interface SignupDraft {
  businessName: string; type: BusinessType; contactName: string;
  email: string; phone: string; country: string; city: string; website: string;
}

export default function ClientSignup({ sellerId, demoBrand }: { sellerId: string; demoBrand?: Brand }) {
  // White-label: this is the SELLER's signup link, so it carries the
  // seller's brand (DELTA #17b RPC). Platform fallback until the RPC
  // runs / no branding set / unknown or non-live seller. Demo mode
  // uses the seller's own in-browser brand instead.
  const remoteBrand = useSellerBrand(isSupabaseConfigured ? { sellerId } : null);
  const brand: SellerBrand = isSupabaseConfigured ? remoteBrand : brandFromLocalBrand(demoBrand);
  // Draft (never the password) survives the email-confirmation round
  // trip, so returning to finish registration keeps every field.
  const draftKey = `aw-client-signup-draft:${sellerId}`;
  const [savedDraft] = useState<Partial<SignupDraft> | null>(() => {
    try {
      const raw = window.localStorage.getItem(draftKey);
      return raw ? (JSON.parse(raw) as Partial<SignupDraft>) : null;
    } catch { return null; }
  });
  // Corrupt/hand-edited draft values must not crash .trim() on submit.
  const draftStr = (v: unknown) => (typeof v === 'string' ? v : '');
  const [businessName, setBusinessName] = useState(draftStr(savedDraft?.businessName));
  const [type, setType] = useState<BusinessType>(
    (['salon', 'clinic', 'restaurant', 'gym', 'other'] as BusinessType[]).includes(savedDraft?.type as BusinessType)
      ? savedDraft!.type! : 'other',
  );
  const [contactName, setContactName] = useState(draftStr(savedDraft?.contactName));
  const [email, setEmail] = useState(draftStr(savedDraft?.email));
  const [phone, setPhone] = useState(draftStr(savedDraft?.phone));
  const [country, setCountry] = useState(
    COUNTRIES.some((c) => c.name === savedDraft?.country) ? savedDraft!.country! : COUNTRIES[0].name,
  );
  const [city, setCity] = useState(draftStr(savedDraft?.city));
  const [website, setWebsite] = useState(draftStr(savedDraft?.website));
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  // Synchronous latch: two submits in the same tick (double-tap /
  // Enter + click) both read busy=false before React re-renders.
  const busyRef = useRef(false);
  const setBusyBoth = (v: boolean) => { busyRef.current = v; setBusy(v); };
  const [error, setError] = useState('');
  // Which field the error belongs to: focus moves there and the
  // field is aria-linked to the error text, instead of the client
  // hunting for the broken field (gap-hunt 2026-12-23av). The nonce
  // re-focuses even when the same field fails twice in a row, and
  // the effect runs after busy clears so a disabled input can take
  // focus (auth errors arrive while the form is busy).
  const [errorField, setErrorField] = useState('');
  const [errorNonce, setErrorNonce] = useState(0);
  const fieldRefs = useRef<Record<string, HTMLInputElement | null>>({});
  const failField = (field: string, message: string) => {
    setErrorField(field);
    setError(message);
    setErrorNonce((n) => n + 1);
  };
  const clearFieldError = (field: string) => {
    if (errorField === field) { setErrorField(''); setError(''); }
  };
  const fieldProps = (field: string) => ({
    ref: (el: HTMLInputElement | null) => { fieldRefs.current[field] = el; },
    'aria-invalid': errorField === field || undefined,
    'aria-describedby': errorField === field ? 'client-signup-error' : undefined,
  });
  // Progress/success information ("login created, confirm your
  // email", "confirmation link sent") is not an error: it used to
  // render in the red role="alert" error style, reading as failure.
  const [notice, setNotice] = useState('');
  const [done, setDone] = useState(false);
  // True once the Auth account exists but registration has not completed —
  // submitting again with the same email + password finishes registration
  // (sign-in, then register) instead of dead-ending on "already exists".
  const [recovering, setRecovering] = useState(false);
  // Only tell the client to confirm email when Supabase actually
  // required it (sign-up returned no session). When a session came
  // straight back, "check your inbox" sends them hunting for a
  // confirmation email that was never sent.
  const [needsEmailConfirm, setNeedsEmailConfirm] = useState(false);
  const [resentFor, setResentFor] = useState('');
  const resent = resentFor !== '' && resentFor === email.trim().toLowerCase();
  useEffect(() => {
    if (done) {
      try { window.localStorage.removeItem(draftKey); } catch { /* private mode */ }
      return;
    }
    const draft: SignupDraft = { businessName, type, contactName, email, phone, country, city, website };
    try { window.localStorage.setItem(draftKey, JSON.stringify(draft)); } catch { /* private mode */ }
  }, [draftKey, done, businessName, type, contactName, email, phone, country, city, website]);
  useEffect(() => {
    if (errorField && !busy) fieldRefs.current[errorField]?.focus();
  }, [errorNonce, errorField, busy]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busyRef.current) return;
    setError('');
    setErrorField('');
    setNotice('');
    // Junk names ("1", "!!!") must not become the pending client the
    // seller reviews — same letter rule as checkout, any script.
    if (businessName.trim().length < 2 || !/\p{L}/u.test(businessName)) {
      failField('businessName', 'Please enter your business name (at least 2 characters).');
      return;
    }
    const contactIssue = checkoutNameIssue(contactName);
    if (contactIssue) {
      failField('contactName', contactIssue);
      return;
    }
    if (city.trim() && !/\p{L}/u.test(city)) {
      failField('city', 'That city does not look right — check it, or leave it blank.');
      return;
    }
    if (!isValidPublicEmail(email)) {
      failField('email', 'Please enter a valid email address.');
      return;
    }
    const dial = COUNTRIES.find((c) => c.name === country)?.dial ?? '+1';
    if (!isValidSignupPhone(phone, dial)) {
      failField('phone', 'Please enter a valid phone / WhatsApp number for the selected country — for “Other”, include the full dial code starting with +.');
      return;
    }
    // Same rules as password reset: six spaces or a >72-char password
    // (silently truncated by the auth hash) must not become the login.
    const passwordIssue = validateNewPassword(password, password);
    if (passwordIssue) {
      failField('password', passwordIssue);
      return;
    }
    const websiteCheck = normalizeWebsiteUrl(website, 'Website');
    if (!websiteCheck.ok) {
      failField('website', websiteCheck.error);
      return;
    }
    if (!supabase) {
      setError('Signup is not available right now — the platform is not connected. Please contact the seller directly.');
      return;
    }
    const cleanEmail = email.trim().toLowerCase();
    const register = () => registerClient({
      sellerId,
      businessName: businessName.trim(),
      type,
      contactName: contactName.trim(),
      contactEmail: cleanEmail,
      contactPhone: normalizeSignupPhone(phone, COUNTRIES.find((c) => c.name === country)?.dial ?? '+1'),
      city: city.trim(),
      website: websiteCheck.value || undefined,
    });
    setBusyBoth(true);
    try {
      // Already signed in as this email (e.g. confirmed, then came back):
      // skip account creation and just complete the registration.
      const { data: sessionData } = await supabase.auth.getSession();
      const signedInEmail = sessionData.session?.user?.email?.toLowerCase();
      if (signedInEmail && signedInEmail === cleanEmail.toLowerCase()) {
        await register();
        setNeedsEmailConfirm(false);
        setDone(true);
        return;
      }

      // Confirmation links must land back on THIS app (origin + path,
      // no hash), never the auth project's configured site URL —
      // otherwise the client confirms on the wrong page and never
      // returns to finish registration.
      const signUp = await supabase.auth.signUp({
        email: cleanEmail,
        password,
        options: {
          emailRedirectTo: passwordResetRedirectUrl(window.location.origin, window.location.pathname),
        },
      });
      // Supabase may also return a user with no identities (and no error)
      // when the email is already registered — treat both as "exists".
      const alreadyExists = Boolean(
        (signUp.error && /already registered|already exists/i.test(signUp.error.message)) ||
        (signUp.data?.user && (signUp.data.user.identities?.length ?? 1) === 0),
      );
      if (signUp.error && !alreadyExists) {
        setError(friendlyAuthMessage(signUp.error.message));
        return;
      }
      if (alreadyExists) {
        // Recovery: the login exists but registration may never have
        // completed. Sign in with the password just entered, then register.
        const signIn = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
        if (signIn.error) {
          setRecovering(true);
          failField('password', 'An account with this email already exists, but that password did not sign you in (or the email is not confirmed yet — check your inbox for the confirmation link). Enter the correct password and submit again to finish your registration.');
          return;
        }
        await register();
        setNeedsEmailConfirm(false);
        setDone(true);
        return;
      }
      if (!signUp.data?.session) {
        // Email confirmation is on: there is no signed-in session yet,
        // and registration must run as the signed-in user (the contact
        // email has to match the login email). Confirm, then submit
        // again with the same email + password to finish.
        setRecovering(true);
        setNeedsEmailConfirm(true);
        setNotice('Your login was created. Confirm your email from the inbox link, then submit this form again with the same email and password to finish your registration.');
        return;
      }
      await register();
      setNeedsEmailConfirm(false);
      setDone(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Signup could not be saved. Please try again.';
      if (/already registered|duplicate/i.test(msg)) {
        failField('email', 'This business email is already registered with this seller. Please sign in instead — if your signup is still waiting, ask the seller to approve it.');
      } else {
        // The login may already be created even though registration failed;
        // the same form finishes it on the next submit (sign-in + register).
        setRecovering(true);
        setError(`${msg} If your login was already created, submit again with the same email and password to finish your registration.`);
      }
    } finally {
      setBusyBoth(false);
    }
  }

  return (
    <div className="login-wrap">
      <div className="card login">
        <SellerBrandMark brand={brand} />
        <p className="muted" style={{ textAlign: 'center', margin: 0 }}>
          Create your business account{brand.isSellerBrand ? ` with ${brand.name}` : ''}
        </p>
        {!isSupabaseConfigured ? (
          <p className="err">Client signup is available on the live platform — this preview is not connected, so signups cannot be saved here.</p>
        ) : done ? (
          <>
            <p className="ok">Request sent. The seller will review and approve your account.</p>
            <p className="muted">
              {needsEmailConfirm
                ? 'Next steps: (1) confirm your email — check your inbox for the confirmation link; (2) wait for the seller’s approval; (3) then sign in to your portal with this email and password.'
                : 'Next steps: (1) wait for the seller’s approval; (2) then sign in to your portal with this email and password.'}
              {' '}Your agents, calls and billing will appear there.
            </p>
            {/* The next step is sign-in (after approval) — sending the
                client "Back to home" to hunt for it was a dead end. */}
            <button className="btn primary" type="button" onClick={() => { window.location.hash = '#/login'; }}>
              Sign in
            </button>
            <button className="btn ghost" type="button" onClick={() => { window.location.hash = ''; window.location.reload(); }}>
              Back to home
            </button>
          </>
        ) : (
          <form onSubmit={submit}>
            <label>Business name<input value={businessName} onChange={(e) => { setBusinessName(e.target.value); clearFieldError('businessName'); }} {...fieldProps('businessName')} placeholder="e.g. Bright Services" required autoComplete="organization" maxLength={120}  disabled={busy} /></label>
            <label>Industry
              <select value={type} onChange={(e) => setType(e.target.value as BusinessType)} disabled={busy}>
                <option value="salon">Salon</option>
                <option value="clinic">Clinic</option>
                <option value="restaurant">Restaurant</option>
                <option value="gym">Gym</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label>Your name<input value={contactName} onChange={(e) => { setContactName(e.target.value); clearFieldError('contactName'); }} {...fieldProps('contactName')} placeholder="e.g. Sarah Smith" required autoComplete="name" maxLength={80}  disabled={busy} /></label>
            <label>Email<input type="email" inputMode="email" value={email} onChange={(e) => { setEmail(e.target.value); clearFieldError('email'); }} {...fieldProps('email')} placeholder="owner@business.com" required autoComplete="email" maxLength={254} autoCapitalize="none" autoCorrect="off" spellCheck={false}  disabled={busy} /></label>
            <label>Password<input type="password" value={password} onChange={(e) => { setPassword(e.target.value); clearFieldError('password'); }} {...fieldProps('password')} placeholder="At least 6 characters" required minLength={6} maxLength={128} autoComplete="new-password" autoCapitalize="none" autoCorrect="off" spellCheck={false}  disabled={busy} /></label>
            <label>Country (phone dial code)
              <select value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Country (phone dial code)" disabled={busy}>
                {COUNTRIES.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.dial})</option>)}
              </select>
            </label>
            <label>Phone / WhatsApp<input type="tel" inputMode="tel" value={phone} onChange={(e) => { setPhone(e.target.value); clearFieldError('phone'); }} {...fieldProps('phone')} placeholder="555 000 0000 (dial code added for you)" required autoComplete="tel" maxLength={32}  disabled={busy} /></label>
            <label>City (optional)<input value={city} onChange={(e) => { setCity(e.target.value); clearFieldError('city'); }} {...fieldProps('city')} placeholder="London / New York / Dubai" autoComplete="address-level2" maxLength={80}  disabled={busy} /></label>
            <label>Website (optional)<input type="text" inputMode="url" autoComplete="url" autoCapitalize="none" autoCorrect="off" spellCheck={false} maxLength={2048} value={website} onChange={(e) => { setWebsite(e.target.value); clearFieldError('website'); }} {...fieldProps('website')} placeholder="www.yourwebsite.com"  disabled={busy} /></label>
            {notice && <p className="ok" role="status">{notice}</p>}
            {error && <p className="err" role="alert" id="client-signup-error">{error}</p>}
            <button className="btn primary" type="submit" disabled={busy} style={{ background: brand.accent, borderColor: brand.accent }}>{busy ? 'Please wait…' : recovering ? 'Finish registration' : 'Request account'}</button>
            {(needsEmailConfirm || recovering) && (
              <button
                className="btn ghost"
                type="button"
                disabled={busy || resent}
                onClick={async () => {
                  if (busyRef.current) return;
                  if (!isValidPublicEmail(email)) {
                    failField('email', 'Enter your email address above first, then tap “Resend confirmation email”.');
                    return;
                  }
                  setBusyBoth(true);
                  let resendError: string | null;
                  try {
                    ({ error: resendError } = await resendConfirmation(email));
                  } catch {
                    resendError = 'The confirmation email could not be sent just now. Please try again.';
                  } finally {
                    setBusyBoth(false);
                  }
                  if (resendError) {
                    setError(friendlyAuthMessage(resendError));
                    return;
                  }
                  setResentFor(email.trim().toLowerCase());
                  setError('');
                  setNotice('A new confirmation link has been sent. Check your inbox (and spam folder), confirm, then submit this form again with the same email and password.');
                }}
              >
                {resent ? 'Confirmation email sent — check your inbox' : 'Resend confirmation email'}
              </button>
            )}
            <p className="muted small">Your account starts as pending. The seller approves it before you can sign in — no payment is taken here.</p>
            {/* Duplicate-email copy says "sign in instead"; without
                this the client had no route to do that. */}
            <button className="btn ghost" type="button" disabled={busy} onClick={() => { window.location.hash = '#/login'; }}>
              Already have an account? Sign in
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
