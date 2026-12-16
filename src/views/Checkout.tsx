import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { CheckoutMethod, PlatformSettings, PromoCode } from '../lib/types';
import { COMPANY_NAME, PLATFORM_NAME, SUPPORT_WHATSAPP, effectiveYearlyFee } from '../lib/config';
import { isRealMode } from '../lib/supabase';
import { loadCheckoutPaymentDetails, submitPaymentRequest, validatePromo } from '../lib/realData';
import { clearCheckoutDraft, loadCheckoutDraft, saveCheckoutDraft } from '../lib/drafts';
import { referralFromHash } from '../lib/clientShare';
import { applyPageSeo } from '../lib/marketing';

interface DemoSubmitInput {
  name: string;
  email: string;
  phone: string;
  promoCode: string | null;
  discountPercent: number | null;
  amountPkr: number;
  method: CheckoutMethod;
  receiptName: string;
  referrerSellerId?: string | null;
}

interface Props {
  settings: PlatformSettings;
  promoCodes: PromoCode[]; // demo mode validation list
  onSellerSignUp: (email: string) => void;
  onHome: () => void;
  onDemoSubmit: (input: DemoSubmitInput) => void;
}

interface AppliedPromo {
  code: string;
  percentOff: number;
}

const WA = `https://wa.me/${SUPPORT_WHATSAPP}?text=` + encodeURIComponent(`Hello, I need help with my ${PLATFORM_NAME} checkout.`);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const METHOD_LABELS: Record<CheckoutMethod, string> = {
  bank: 'Bank transfer (USD)',
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
};

function discountedFee(fee: number, percentOff: number): number {
  return Math.round((fee * (100 - percentOff)) / 100);
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = value;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1800);
  }
  return (
    <div className="co-copy-field">
      <div className="co-copy-text">
        <span className="co-copy-label">{label}</span>
        <strong>{value}</strong>
      </div>
      <button type="button" className="pill-btn outline small" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
    </div>
  );
}

export default function Checkout({ settings: publicSettings, promoCodes, onSellerSignUp, onHome, onDemoSubmit }: Props) {
  const baseFee = effectiveYearlyFee(publicSettings);
  // Bank/payment details come from the narrow checkout RPC (delta20),
  // not public settings — merged over the public copy for this page.
  const [checkoutDetails, setCheckoutDetails] = useState<Partial<PlatformSettings> | null>(null);
  useEffect(() => {
    if (!isRealMode) return;
    let cancelled = false;
    loadCheckoutPaymentDetails().then((d) => { if (!cancelled && d) setCheckoutDetails(d); }).catch(() => { /* WhatsApp fallback copy */ });
    return () => { cancelled = true; };
  }, []);
  const settings: PlatformSettings = { ...publicSettings, ...(checkoutDetails ?? {}) };
  const supportEmail = settings.supportEmail?.trim() ? settings.supportEmail.trim() : null;
  // Affiliate (Step 7): a referral link (#/checkout?ref=<sellerId>) tags this
  // signup so the referrer is credited on verify. The ref is never shown
  // as a discount — it only records who referred the sale.
  const [referrerSellerId] = useState<string | null>(() => referralFromHash(window.location.hash));

  const availableMethods = useMemo<CheckoutMethod[]>(() => {
    const list: CheckoutMethod[] = [];
    if (settings.iban?.trim()) list.push('bank');
    if (settings.jazzcash?.trim()) list.push('jazzcash');
    if (settings.easypaisa?.trim()) list.push('easypaisa');
    return list;
  }, [settings]);

  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [savedDraft] = useState(loadCheckoutDraft);
  const [name, setName] = useState(savedDraft?.name ?? '');
  const [email, setEmail] = useState(savedDraft?.email ?? '');
  const [confirmEmail, setConfirmEmail] = useState(savedDraft?.confirmEmail ?? '');
  const [phone, setPhone] = useState(savedDraft?.phone ?? '');
  const [consent, setConsent] = useState(false);
  const [touched, setTouched] = useState({ name: false, email: false, confirmEmail: false, phone: false });

  const [promoInput, setPromoInput] = useState(savedDraft?.promoInput ?? '');
  const [appliedPromo, setAppliedPromo] = useState<AppliedPromo | null>(null);
  const [promoError, setPromoError] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);

  const [method, setMethod] = useState<CheckoutMethod | ''>('');
  const [receipt, setReceipt] = useState<File | null>(null);
  const [receiptError, setReceiptError] = useState('');
  const [submitError, setSubmitError] = useState('');
  const [submitNotice, setSubmitNotice] = useState('');
  const [submitting, setSubmitting] = useState(false);
  // Synchronous duplicate-submit latch: React state (and the disabled
  // button) only update after a re-render, so two fast clicks could both
  // enter submit() and create two payment requests. The ref flips
  // immediately; it is released only on a retryable failure/notice and
  // stays latched after success.
  const submittingRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    applyPageSeo({ title: 'Checkout — AW White Label Hub', description: 'Start your yearly white-label seller account. Pay by the methods shown at checkout; card and PayPal are Setup pending.' });
  }, []);

  const selectedMethod: CheckoutMethod | '' = method && availableMethods.includes(method) ? method : (availableMethods[0] ?? '');
  const total = appliedPromo ? discountedFee(baseFee, appliedPromo.percentOff) : baseFee;

  // Draft autosave: leaving checkout and returning keeps the form.
  useEffect(() => {
    if (step === 3) return;
    const t = window.setTimeout(() => saveCheckoutDraft({ name, email, confirmEmail, phone, promoInput }), 300);
    return () => window.clearTimeout(t);
  }, [name, email, confirmEmail, phone, promoInput, step]);

  const nameValid = name.trim().length > 0;
  const emailValid = EMAIL_RE.test(email.trim());
  const confirmEmailValid = confirmEmail.trim().toLowerCase() === email.trim().toLowerCase() && emailValid;
  const phoneValid = phone.replace(/\D/g, '').length >= 10;
  const step1Valid = nameValid && emailValid && confirmEmailValid && phoneValid && consent;
  const totalZero = total <= 0;
  const step2Valid = (totalZero || (Boolean(selectedMethod) && Boolean(receipt))) && !submitting;

  function demoValidate(code: string): number | null {
    const found = promoCodes.find((p) => p.active && p.code.trim().toUpperCase() === code.trim().toUpperCase());
    if (!found) return null;
    if (found.expiresAt && new Date(found.expiresAt).getTime() < Date.now()) return null;
    if (found.maxUses != null && (found.usedCount ?? 0) >= found.maxUses) return null;
    return found.percentOff;
  }

  async function liveValidate(code: string): Promise<{ percentOff: number | null; error: string | null }> {
    if (!isRealMode) return { percentOff: demoValidate(code), error: null };
    return validatePromo(code);
  }

  async function applyPromo() {
    const code = promoInput.trim().toUpperCase();
    setPromoError('');
    setSubmitNotice('');
    if (!code) {
      setPromoError('This promo code is not valid.');
      return;
    }
    setPromoBusy(true);
    const { percentOff, error } = await liveValidate(code);
    setPromoBusy(false);
    if (error) {
      setPromoError('We could not check that code just now. Please try again.');
      return;
    }
    if (percentOff === null) {
      setAppliedPromo(null);
      setPromoError('This promo code is not valid.');
      return;
    }
    setAppliedPromo({ code, percentOff });
  }

  // A promo code restored from a saved draft may be stale (expired,
  // used up, or changed by the owner since the draft was saved).
  // Re-validate it once on load: apply it only if still valid, else
  // clear it and say so — never show a discounted total we cannot honour.
  const draftPromoCheckedRef = useRef(false);
  useEffect(() => {
    if (draftPromoCheckedRef.current) return;
    const draftCode = (savedDraft?.promoInput ?? '').trim().toUpperCase();
    if (!draftCode) { draftPromoCheckedRef.current = true; return; }
    draftPromoCheckedRef.current = true;
    let cancelled = false;
    setPromoBusy(true);
    liveValidate(draftCode).then(({ percentOff, error }) => {
      if (cancelled) return;
      setPromoBusy(false);
      if (error) {
        setPromoError('We could not re-check your saved promo code. Tap Apply to check it again.');
        return;
      }
      if (percentOff === null) {
        setPromoInput('');
        setAppliedPromo(null);
        setPromoError('Your saved promo code is no longer valid, so it was removed. Your total is the full yearly fee.');
        return;
      }
      setAppliedPromo({ code: draftCode, percentOff });
    }).catch(() => { if (!cancelled) setPromoBusy(false); });
    return () => { cancelled = true; };
    // Runs once for the restored draft; liveValidate reads current mode.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function removePromo() {
    setAppliedPromo(null);
    setPromoInput('');
    setPromoError('');
  }

  function onReceiptChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0] ?? null;
    setReceiptError('');
    setSubmitError('');
    if (!file) {
      setReceipt(null);
      return;
    }
    const okType = file.type.startsWith('image/') || file.type === 'application/pdf' || /\.(jpe?g|png|webp|gif|pdf)$/i.test(file.name);
    if (!okType) {
      setReceipt(null);
      setReceiptError('Please upload an image or PDF receipt.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setReceipt(null);
      setReceiptError('Receipt file is too large. Please upload a file under 10 MB.');
      return;
    }
    setReceipt(file);
  }

  async function submit() {
    if ((!totalZero && (!selectedMethod || !receipt)) || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError('');
    setSubmitNotice('');

    // Re-validate the promo at submit time so owner edits apply immediately.
    let snapshotPromo = appliedPromo;
    let snapshotTotal = total;
    if (appliedPromo) {
      const { percentOff, error } = await liveValidate(appliedPromo.code);
      if (error) {
        submittingRef.current = false;
        setSubmitting(false);
        setSubmitError('We could not re-check your promo code just now. Please try again.');
        return;
      }
      if (percentOff === null) {
        setAppliedPromo(null);
        submittingRef.current = false;
        setSubmitting(false);
        setSubmitError('This promo code is no longer valid. Your total has been updated — please review and submit again.');
        return;
      }
      if (percentOff !== appliedPromo.percentOff) {
        const updated = { code: appliedPromo.code, percentOff };
        setAppliedPromo(updated);
        submittingRef.current = false;
        setSubmitting(false);
        setSubmitNotice(`Promo updated: your total is now $${discountedFee(baseFee, percentOff).toLocaleString()}. Please review and submit again.`);
        return;
      }
      snapshotPromo = appliedPromo;
      snapshotTotal = discountedFee(baseFee, percentOff);
    }

    if (isRealMode) {
      const { error } = await submitPaymentRequest({
        name,
        email,
        phone,
        promoCode: snapshotPromo ? snapshotPromo.code : null,
        discountPercent: snapshotPromo ? snapshotPromo.percentOff : null,
        amountPkr: snapshotTotal,
        method: selectedMethod || 'bank',
        file: receipt,
        referrerSellerId,
      });
      if (error) {
        submittingRef.current = false;
        setSubmitting(false);
        // Already-pending is not a failure to retry: the first request is
        // safely with us, so say that plainly instead of "try again".
        if (error.includes('already pending verification')) {
          setSubmitNotice(error);
        } else {
          setSubmitError(`We could not submit your payment request: ${error} Please try again, or message us on WhatsApp.`);
        }
        return;
      }
    } else {
      onDemoSubmit({
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
        promoCode: snapshotPromo ? snapshotPromo.code : null,
        discountPercent: snapshotPromo ? snapshotPromo.percentOff : null,
        amountPkr: snapshotTotal,
        method: selectedMethod || 'bank',
        receiptName: receipt?.name ?? '',
        referrerSellerId,
      });
    }
    // Success: submittingRef stays latched so this checkout can never
    // create a second payment request.
    clearCheckoutDraft();
    setStep(3);
  }

  const helpLine = (
    <p className="co-help">
      Need help?{' '}
      {supportEmail ? (
        <>
          <a href={`mailto:${supportEmail}`}>Email us</a>
          {' · '}
        </>
      ) : null}
      <a href={WA} target="_blank" rel="noreferrer">Message us on WhatsApp</a>
    </p>
  );

  return (
    <div className="checkout-page">
      <aside className="checkout-brand">
        <button type="button" className="brand-row brand-btn light" onClick={onHome} aria-label={`${PLATFORM_NAME} home`}>
          <img src="/logo.svg" alt={`${COMPANY_NAME} logo`} className="logo" />
          <strong>{PLATFORM_NAME}</strong>
        </button>
        <div className="checkout-brand-bottom">
          <h1>Build your AI agent business.</h1>
          <p>Your brand, your clients — worldwide. One yearly USD plan, unlimited agents and clients.</p>
        </div>
      </aside>

      <main className="checkout-form">
        {referrerSellerId && step !== 3 && (
          <p className="muted small">Referral link — your signup will be linked to that seller.</p>
        )}
        {step === 1 && (
          <>
            <p className="co-step">Step 1 of 2 · Account setup</p>
            <h2 className="co-title">Start your seller account</h2>

            <div className="co-summary" aria-label="Order summary">
              <div className="co-summary-row">
                <span>Annual plan — 1 year</span>
                {appliedPromo ? (
                  <span>
                    <s>${baseFee.toLocaleString()}</s>{' '}
                    <strong>${total.toLocaleString()}</strong>
                  </span>
                ) : (
                  <strong>${total.toLocaleString()} USD/year</strong>
                )}
              </div>
              {appliedPromo && (
                <div className="co-summary-row co-promo-applied">
                  <span>Promo applied: {appliedPromo.code} (−{appliedPromo.percentOff}%)</span>
                  <button type="button" className="co-text-btn" onClick={removePromo}>Remove</button>
                </div>
              )}
              <div className="co-summary-row co-summary-total">
                <span>Total to pay</span>
                <strong>${total.toLocaleString()} USD</strong>
              </div>
            </div>

            {availableMethods.length === 0 ? (
              <div className="co-summary" role="alert">
                <p><strong>{isRealMode && !checkoutDetails ? 'Checking payment options…' : 'Payment methods are not set up yet.'}</strong></p>
                <p className="muted">
                  Card (Stripe) and PayPal are Setup pending.
                  {isRealMode && !checkoutDetails
                    ? ' One moment while we load the available methods.'
                    : ' You can fill this form, but before paying please message us on WhatsApp for current payment details — do not send money to any other account.'}
                </p>
                {!(isRealMode && !checkoutDetails) && (
                  <a className="pill-btn outline" href={WA} target="_blank" rel="noreferrer">Ask on WhatsApp first</a>
                )}
              </div>
            ) : (
              <p className="muted small">
                Payment available at Step 2: {availableMethods.map((m) => METHOD_LABELS[m]).join(' · ')}.
                Card (Stripe) and PayPal: Setup pending.
              </p>
            )}

            <div className="co-promo-row">
              <input
                value={promoInput}
                onChange={(e) => {
                  setPromoInput(e.target.value);
                  setPromoError('');
                  // Editing the code after applying makes the applied
                  // discount stale — drop it until Apply re-validates.
                  if (appliedPromo && e.target.value.trim().toUpperCase() !== appliedPromo.code) {
                    setAppliedPromo(null);
                    setPromoError('Promo removed — tap Apply to check the new code.');
                  }
                }}
                placeholder="Promo code"
                aria-label="Promo code"
                autoComplete="off"
              />
              <button type="button" className="pill-btn outline" onClick={applyPromo} disabled={promoBusy}>
                {promoBusy ? 'Checking…' : 'Apply'}
              </button>
            </div>
            {appliedPromo && <p className="ok">Promo applied — your total is now ${total.toLocaleString()}.</p>}
            {promoError && <p className="err">{promoError}</p>}
            {!isRealMode && <p className="muted small">Demo mode: try promo code WELCOME10 (10% off, demo).</p>}

            <label className="co-field">Full name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, name: true }))}
                placeholder="Your name"
                autoComplete="name"
              />
            </label>
            {touched.name && !nameValid && <p className="err">Please enter your name.</p>}

            <label className="co-field">Email
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, email: true }))}
                placeholder="you@example.com"
                type="email"
                autoComplete="email"
              />
            </label>
            {touched.email && !emailValid && <p className="err">Please enter a valid email address.</p>}
            <p className="muted small">Use your signup email — your account is claimed with it after approval.</p>

            <label className="co-field">Confirm email
              <input
                value={confirmEmail}
                onChange={(e) => setConfirmEmail(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, confirmEmail: true }))}
                placeholder="you@example.com"
                type="email"
                autoComplete="email"
              />
            </label>
            {touched.confirmEmail && !confirmEmailValid && <p className="err">Emails do not match — please check both addresses.</p>}

            <label className="co-field">Phone / WhatsApp number
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, phone: true }))}
                placeholder="+1 555 000 0000 / +44 20 0000 0000"
                type="tel"
                autoComplete="tel"
              />
            </label>
            {touched.phone && !phoneValid && <p className="err">Please enter a valid phone number (at least 10 digits).</p>}

            <label className="co-consent">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>
                I agree to the{' '}
                <a href="#/terms" target="_blank" rel="noreferrer">Terms of Service</a>,{' '}
                <a href="#/privacy" target="_blank" rel="noreferrer">Privacy Policy</a> and{' '}
                <a href="#/refund-policy" target="_blank" rel="noreferrer">Refund Policy</a>,
                and understand my account is activated after payment verification.
              </span>
            </label>

            <button
              type="button"
              className="pill-btn black full"
              disabled={!step1Valid}
              onClick={() => { setSubmitError(''); setSubmitNotice(''); setStep(2); }}
            >
              Continue to payment
            </button>
            {!step1Valid && <p className="muted small">Complete all fields and tick the box to continue.</p>}
            {helpLine}
          </>
        )}

        {step === 2 && (
          <>
            <button type="button" className="co-text-btn co-back" onClick={() => setStep(1)}>← Back to Step 1</button>
            <p className="co-step">Step 2 of 2</p>
            <h2 className="co-title">Pay ${total.toLocaleString()}</h2>
            {totalZero ? (
              <p className="muted">Promo covers the full fee — nothing to pay. Submit and we will verify and activate your account.</p>
            ) : (
              <p className="muted">Pay in USD below, then upload your receipt. We verify and activate your account. Card (Stripe) and PayPal: Setup pending.</p>
            )}

            {totalZero ? (
              <>
                {submitNotice && <p className="ok">{submitNotice}</p>}
                {submitError && <p className="err">{submitError}</p>}
                <button type="button" className="pill-btn black full" disabled={!step2Valid} onClick={submit}>
                  {submitting ? 'Submitting…' : 'Submit — $0 with promo'}
                </button>
              </>
            ) : availableMethods.length === 0 ? (
              <div className="co-summary">
                <p><strong>Payment details are not set yet.</strong></p>
                <p className="muted">Message us on WhatsApp for payment details.</p>
                <a className="pill-btn black" href={WA} target="_blank" rel="noreferrer">Message on WhatsApp</a>
              </div>
            ) : (
              <>
                <div className="co-methods" aria-label="Setup pending">
                  <button type="button" className="co-method" disabled title="Setup pending">Card (Stripe) — Setup pending</button>
                  <button type="button" className="co-method" disabled title="Setup pending">PayPal — Setup pending</button>
                </div>
                <div className="co-methods" role="radiogroup" aria-label="Payment method">
                  {availableMethods.map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={selectedMethod === m}
                      className={selectedMethod === m ? 'co-method active' : 'co-method'}
                      onClick={() => setMethod(m)}
                    >
                      {METHOD_LABELS[m]}
                    </button>
                  ))}
                </div>

                <div className="co-pay-details">
                  {selectedMethod === 'bank' && (
                    <>
                      {settings.bankName?.trim() && <CopyField label="Bank" value={settings.bankName.trim()} />}
                      {settings.accountTitle?.trim() && <CopyField label="Account title" value={settings.accountTitle.trim()} />}
                      {settings.iban?.trim() && <CopyField label="IBAN" value={settings.iban.trim()} />}
                    </>
                  )}
                  {selectedMethod === 'jazzcash' && settings.jazzcash?.trim() && (
                    <CopyField label="JazzCash number" value={settings.jazzcash.trim()} />
                  )}
                  {selectedMethod === 'easypaisa' && settings.easypaisa?.trim() && (
                    <CopyField label="Easypaisa number" value={settings.easypaisa.trim()} />
                  )}
                  {(selectedMethod === 'jazzcash' || selectedMethod === 'easypaisa') ? (
                    <p className="muted small">
                      {METHOD_LABELS[selectedMethod]} settles in PKR: send the PKR equivalent of{' '}
                      <strong>${total.toLocaleString()} USD</strong>
                      {appliedPromo ? ` (promo ${appliedPromo.code} applied)` : ''} at the exchange
                      rate on the day you pay. If you are unsure of the exact PKR amount, message us
                      on WhatsApp before sending and we will confirm it — then upload the receipt
                      showing the amount sent.
                    </p>
                  ) : (
                    <p className="muted small">Send ${total.toLocaleString()} USD to the details above{appliedPromo ? ` (promo ${appliedPromo.code} applied)` : ''}, then upload the receipt below.</p>
                  )}
                </div>

                <div className="co-upload">
                  <p className="co-upload-label">Payment receipt (image or PDF, required)</p>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/*,.pdf"
                    onChange={onReceiptChange}
                    aria-label="Upload payment receipt"
                  />
                  {receipt && (
                    <p className="ok">
                      {receipt.name} ({Math.max(1, Math.round(receipt.size / 1024))} KB){' '}
                      <button
                        type="button"
                        className="co-text-btn"
                        onClick={() => { setReceipt(null); if (fileRef.current) fileRef.current.value = ''; }}
                      >
                        Remove
                      </button>
                    </p>
                  )}
                  {receiptError && <p className="err">{receiptError}</p>}
                </div>

                {submitNotice && <p className="ok">{submitNotice}</p>}
                {submitError && <p className="err">{submitError}</p>}
                <button type="button" className="pill-btn black full" disabled={!step2Valid} onClick={submit}>
                  {submitting ? 'Submitting…' : 'Submit payment request'}
                </button>
                {!receipt && <p className="muted small">Upload your receipt to submit.</p>}
              </>
            )}
            {helpLine}
          </>
        )}

        {step === 3 && (
          <div className="co-success">
            <span className="co-success-mark" aria-hidden="true">✓</span>
            <h2 className="co-title">Payment request received</h2>
            <p>
              We verify it and activate your account. After approval, sign up or sign in
              with the same email to claim it.
            </p>
            <div className="co-summary">
              <div className="co-summary-row"><span>Email</span><strong>{email.trim().toLowerCase()}</strong></div>
              <div className="co-summary-row"><span>Amount</span><strong>${total.toLocaleString()}</strong></div>
              <div className="co-summary-row"><span>Method</span><strong>{selectedMethod ? METHOD_LABELS[selectedMethod] : '—'}</strong></div>
              {appliedPromo && (
                <div className="co-summary-row"><span>Promo</span><strong>{appliedPromo.code} (−{appliedPromo.percentOff}%)</strong></div>
              )}
            </div>
            {!isRealMode && (
              <p className="muted small">Demo mode: saved in this browser only — no real payment sent.</p>
            )}
            <button type="button" className="pill-btn black full" onClick={() => onSellerSignUp(email.trim().toLowerCase())}>Sign up with this email</button>
            <button type="button" className="pill-btn outline full" onClick={onHome}>Back to home</button>
            {helpLine}
          </div>
        )}
      </main>
    </div>
  );
}
