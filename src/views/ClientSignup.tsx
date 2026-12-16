// Client self-signup (Batch 6, Step 3): a business joins from the seller's
// link #/join/<sellerId>. The business creates its own login, then the
// request goes to the seller as 'pending' — the client can sign in to the
// portal only after the seller approves it in the Clients tab. Nothing is
// active on signup alone, so no one can self-activate a free account.

import { useEffect, useState, type FormEvent } from 'react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { registerClient } from '../lib/data';
import type { BusinessType } from '../lib/types';
import { COUNTRIES } from '../lib/config';
import SellerBrandMark, { useSellerBrand } from '../components/SellerBrandMark';
import { brandFromLocalBrand, type SellerBrand } from '../lib/sellerBrand';
import type { Brand } from '../lib/types';

export function normalizeSignupPhone(phone: string, dial: string): string {
  const raw = phone.trim();
  if (!raw) return '';
  if (raw.startsWith('+')) return `+${raw.replace(/\D/g, '')}`;
  const digits = raw.replace(/\D/g, '').replace(/^0+/, '');
  const dialDigits = dial.replace(/\D/g, '');
  if (digits.startsWith(dialDigits) && digits.length > dialDigits.length + 6) return `+${digits}`;
  return `+${dialDigits}${digits}`;
}

export function isValidSignupPhone(phone: string, dial: string): boolean {
  if (/[A-Za-z]/.test(phone)) return false;
  const normalized = normalizeSignupPhone(phone, dial);
  return /^\+[1-9]\d{6,14}$/.test(normalized);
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
  const [businessName, setBusinessName] = useState(savedDraft?.businessName ?? '');
  const [type, setType] = useState<BusinessType>(savedDraft?.type ?? 'other');
  const [contactName, setContactName] = useState(savedDraft?.contactName ?? '');
  const [email, setEmail] = useState(savedDraft?.email ?? '');
  const [phone, setPhone] = useState(savedDraft?.phone ?? '');
  const [country, setCountry] = useState(
    COUNTRIES.some((c) => c.name === savedDraft?.country) ? savedDraft!.country! : COUNTRIES[0].name,
  );
  const [city, setCity] = useState(savedDraft?.city ?? '');
  const [website, setWebsite] = useState(savedDraft?.website ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  // True once the Auth account exists but registration has not completed —
  // submitting again with the same email + password finishes registration
  // (sign-in, then register) instead of dead-ending on "already exists".
  const [recovering, setRecovering] = useState(false);
  useEffect(() => {
    if (done) {
      try { window.localStorage.removeItem(draftKey); } catch { /* private mode */ }
      return;
    }
    const draft: SignupDraft = { businessName, type, contactName, email, phone, country, city, website };
    try { window.localStorage.setItem(draftKey, JSON.stringify(draft)); } catch { /* private mode */ }
  }, [draftKey, done, businessName, type, contactName, email, phone, country, city, website]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError('');
    if (!businessName.trim() || !contactName.trim()) {
      setError('Business name and your name are required.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }
    const dial = COUNTRIES.find((c) => c.name === country)?.dial ?? '+1';
    if (!isValidSignupPhone(phone, dial)) {
      setError('Please enter a valid phone / WhatsApp number for the selected country.');
      return;
    }
    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (!supabase) {
      setError('Signup is not available right now — the platform is not connected. Please contact the seller directly.');
      return;
    }
    const cleanEmail = email.trim();
    const register = () => registerClient({
      sellerId,
      businessName: businessName.trim(),
      type,
      contactName: contactName.trim(),
      contactEmail: cleanEmail,
      contactPhone: normalizeSignupPhone(phone, COUNTRIES.find((c) => c.name === country)?.dial ?? '+1'),
      city: city.trim(),
      website: website.trim() || undefined,
    });
    setBusy(true);
    try {
      // Already signed in as this email (e.g. confirmed, then came back):
      // skip account creation and just complete the registration.
      const { data: sessionData } = await supabase.auth.getSession();
      const signedInEmail = sessionData.session?.user?.email?.toLowerCase();
      if (signedInEmail && signedInEmail === cleanEmail.toLowerCase()) {
        await register();
        setDone(true);
        return;
      }

      const signUp = await supabase.auth.signUp({ email: cleanEmail, password });
      // Supabase may also return a user with no identities (and no error)
      // when the email is already registered — treat both as "exists".
      const alreadyExists = Boolean(
        (signUp.error && /already registered|already exists/i.test(signUp.error.message)) ||
        (signUp.data?.user && (signUp.data.user.identities?.length ?? 1) === 0),
      );
      if (signUp.error && !alreadyExists) {
        setError(signUp.error.message);
        return;
      }
      if (alreadyExists) {
        // Recovery: the login exists but registration may never have
        // completed. Sign in with the password just entered, then register.
        const signIn = await supabase.auth.signInWithPassword({ email: cleanEmail, password });
        if (signIn.error) {
          setRecovering(true);
          setError('An account with this email already exists, but that password did not sign you in (or the email is not confirmed yet — check your inbox for the confirmation link). Enter the correct password and submit again to finish your registration.');
          return;
        }
        await register();
        setDone(true);
        return;
      }
      if (!signUp.data?.session) {
        // Email confirmation is on: there is no signed-in session yet,
        // and registration must run as the signed-in user (the contact
        // email has to match the login email). Confirm, then submit
        // again with the same email + password to finish.
        setRecovering(true);
        setError('Your login was created. Confirm your email from the inbox link, then submit this form again with the same email and password to finish your registration.');
        return;
      }
      await register();
      setDone(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Signup could not be saved. Please try again.';
      if (/already registered|duplicate/i.test(msg)) {
        setError('This business email is already registered with this seller. Please sign in instead — if your signup is still waiting, ask the seller to approve it.');
      } else {
        // The login may already be created even though registration failed;
        // the same form finishes it on the next submit (sign-in + register).
        setRecovering(true);
        setError(`${msg} If your login was already created, submit again with the same email and password to finish your registration.`);
      }
    } finally {
      setBusy(false);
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
              Next steps: (1) confirm your email — check your inbox for the confirmation link;
              (2) wait for the seller&apos;s approval; (3) then sign in to your portal with this
              email and password. Your agents, calls and billing will appear there.
            </p>
            <button className="btn primary" type="button" onClick={() => { window.location.hash = ''; window.location.reload(); }}>
              Back to home
            </button>
          </>
        ) : (
          <form onSubmit={submit}>
            <label>Business name<input value={businessName} onChange={(e) => setBusinessName(e.target.value)} placeholder="e.g. Bright Services" required /></label>
            <label>Industry
              <select value={type} onChange={(e) => setType(e.target.value as BusinessType)}>
                <option value="salon">Salon</option>
                <option value="clinic">Clinic</option>
                <option value="restaurant">Restaurant</option>
                <option value="gym">Gym</option>
                <option value="other">Other</option>
              </select>
            </label>
            <label>Your name<input value={contactName} onChange={(e) => setContactName(e.target.value)} placeholder="e.g. Sarah Smith" required /></label>
            <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="owner@business.com" required autoComplete="email" /></label>
            <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="At least 6 characters" required autoComplete="new-password" /></label>
            <label>Country (phone dial code)
              <select value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Country (phone dial code)">
                {COUNTRIES.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.dial})</option>)}
              </select>
            </label>
            <label>Phone / WhatsApp<input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="555 000 0000 (dial code added for you)" required autoComplete="tel" /></label>
            <label>City<input value={city} onChange={(e) => setCity(e.target.value)} placeholder="London / New York / Dubai" /></label>
            <label>Website (optional)<input type="url" value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://yourwebsite.com" /></label>
            {error && <p className="err">{error}</p>}
            <button className="btn primary" type="submit" disabled={busy} style={{ background: brand.accent, borderColor: brand.accent }}>{busy ? 'Please wait…' : recovering ? 'Finish registration' : 'Request account'}</button>
            <p className="muted small">Your account starts as pending. The seller approves it before you can sign in — no payment is taken here.</p>
          </form>
        )}
      </div>
    </div>
  );
}
