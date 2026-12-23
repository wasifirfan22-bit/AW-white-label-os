import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react';
import type { CheckoutMethod, PlatformSettings, PromoCode } from '../lib/types';
import { COMPANY_NAME, PLATFORM_NAME, SUPPORT_WHATSAPP, effectiveYearlyFee, formatPkr, yearlyFeeIsFallback } from '../lib/config';
import { isRealMode } from '../lib/supabase';
import { loadCheckoutPaymentDetails, submitPaymentRequest, validatePromo } from '../lib/realData';
import { clearCheckoutDraft, loadCheckoutDraft, saveCheckoutDraft } from '../lib/drafts';
import { referralFromHash } from '../lib/clientShare';
import { applyPageSeo } from '../lib/marketing';
import { checkoutPayInstruction, checkoutPhoneValid, checkoutSendInstruction } from '../lib/sellerFlowGuard';
import { checkoutMethodsNote, checkoutNameIssue, checkoutSuccessCopy, copyTextWithFallback, isValidPublicEmail, receiptFileIssue, sanePromoPercent } from '../lib/publicFlowGuard';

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
const METHOD_LABELS: Record<CheckoutMethod, string> = {
  bank: 'Bank transfer (PKR)',
  jazzcash: 'JazzCash',
  easypaisa: 'Easypaisa',
};

function discountedFee(fee: number, percentOff: number): number {
  return Math.round((fee * (100 - percentOff)) / 100);
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const timerRef = useRef<number | null>(null);
  useEffect(() => () => { if (timerRef.current) window.clearTimeout(timerRef.current); }, []);
  async function copy() {
    // Shared helper: the local copy let an execCommand throw escape
    // as an unhandled rejection with no "Copy failed" feedback.
    const ok = await copyTextWithFallback(value);
    setCopied(ok);
    setCopyFailed(!ok);
    if (timerRef.current) window.clearTimeout(timerRef.current);
    timerRef.current = window.setTimeout(() => { setCopied(false); setCopyFailed(false); }, 2500);
  }
  return (
    <div className="co-copy-field">
      <div className="co-copy-text">
        <span className="co-copy-label">{label}</span>
        <strong>{value}</strong>
      </div>
      <button type="button" className="pill-btn outline small" onClick={copy} aria-label={`Copy ${label}`}>{copied ? 'Copied' : copyFailed ? 'Copy failed — type it' : 'Copy'}</button>
    </div>
  );
}

export default function Checkout({ settings: publicSettings, promoCodes, onSellerSignUp, onHome, onDemoSubmit }: Props) {
  const baseFee = effectiveYearlyFee(publicSettings);
  // Every public page labels the seed fallback fee "indicative" —
  // checkout, the page where the seller actually pays, did not, so
  // the fallback read as the owner's set price. Label it here too.
  const feeIndicative = yearlyFeeIsFallback(publicSettings);
  // Bank/payment details come from the narrow checkout RPC (delta20),
  // not public settings — merged over the public copy for this page.
  const [checkoutDetails, setCheckoutDetails] = useState<Partial<PlatformSettings> | null>(null);
  // Loading / loaded / failed are different states: a failed load used to
  // leave checkoutDetails null forever, so the page said "Checking payment
  // options…" for good and hid the WhatsApp fallback. Failed now says so
  // and offers a retry.
  const [detailsStatus, setDetailsStatus] = useState<'loading' | 'loaded' | 'failed'>(isRealMode ? 'loading' : 'loaded');
  const [detailsRetry, setDetailsRetry] = useState(0);
  useEffect(() => {
    if (!isRealMode) return;
    let cancelled = false;
    setDetailsStatus('loading');
    loadCheckoutPaymentDetails()
      .then((d) => {
        if (cancelled) return;
        if (d) { setCheckoutDetails(d); setDetailsStatus('loaded'); }
        else setDetailsStatus('failed');
      })
      .catch(() => { if (!cancelled) setDetailsStatus('failed'); });
    return () => { cancelled = true; };
  }, [detailsRetry]);
  const detailsLoading = isRealMode && detailsStatus === 'loading';
  const detailsFailed = isRealMode && detailsStatus === 'failed';
  const settings: PlatformSettings = { ...publicSettings, ...(checkoutDetails ?? {}) };
  const supportEmail = settings.supportEmail?.trim() ? settings.supportEmail.trim() : null;
  // Affiliate (Step 7): a referral link (#/checkout?ref=<sellerId>) tags this
  // signup so the referrer is credited on verify. The ref is never shown
  // as a discount — it only records who referred the sale.
  const [referrerSellerId] = useState<string | null>(() => {
    const ref = referralFromHash(window.location.hash);
    // A junk/oversized ref must not ride into the payment request
    // insert and risk failing the whole submission after the seller
    // has already paid — real seller ids are short id-shaped strings.
    return ref && /^[A-Za-z0-9_-]{1,64}$/.test(ref) ? ref : null;
  });

  const availableMethods = useMemo<CheckoutMethod[]>(() => {
    const list: CheckoutMethod[] = [];
    if (settings.iban?.trim()) list.push('bank');
    if (settings.jazzcash?.trim()) list.push('jazzcash');
    if (settings.easypaisa?.trim()) list.push('easypaisa');
    return list;
  }, [settings]);

  const [savedDraft] = useState(loadCheckoutDraft);
  // Return to the step the seller left (gap-hunt 2026-12-24ba) —
  // but only when the restored Step 1 is genuinely complete with
  // consent ticked, so a hand-edited draft can never skip Step 1.
  const restoredStep2 = savedDraft?.step === 2 && savedDraft.consent === true
    && checkoutNameIssue(savedDraft.name) === null
    && isValidPublicEmail(savedDraft.email)
    && savedDraft.confirmEmail.trim().toLowerCase() === savedDraft.email.trim().toLowerCase()
    && checkoutPhoneValid(savedDraft.phone);
  const [step, setStep] = useState<1 | 2 | 3>(restoredStep2 ? 2 : 1);
  const [name, setName] = useState(savedDraft?.name ?? '');
  const [email, setEmail] = useState(savedDraft?.email ?? '');
  const [confirmEmail, setConfirmEmail] = useState(savedDraft?.confirmEmail ?? '');
  const [phone, setPhone] = useState(savedDraft?.phone ?? '');
  const [consent, setConsent] = useState(savedDraft?.consent === true);
  const [touched, setTouched] = useState({ name: false, email: false, confirmEmail: false, phone: false });

  const [promoInput, setPromoInput] = useState(savedDraft?.promoInput ?? '');
  const [appliedPromo, setAppliedPromo] = useState<AppliedPromo | null>(null);
  const [promoError, setPromoError] = useState('');
  const [promoBusy, setPromoBusy] = useState(false);

  const [method, setMethod] = useState<CheckoutMethod | ''>(savedDraft?.method ?? '');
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
    applyPageSeo({ title: 'Checkout — AW White Label Hub', description: 'Start your yearly white-label seller account. Pay the PKR fee by bank transfer to the IBAN shown, upload your payment screenshot, and activation follows owner verification.' });
  }, []);

  // Step changes unmount the clicked button, dropping keyboard /
  // screen-reader focus to the page top. Move focus to the new
  // step heading (not on first mount, to avoid a scroll jump).
  const stepHeadingRef = useRef<HTMLHeadingElement>(null);
  const firstStepRef = useRef(true);
  useEffect(() => {
    if (firstStepRef.current) { firstStepRef.current = false; return; }
    stepHeadingRef.current?.focus();
  }, [step]);

  const selectedMethod: CheckoutMethod | '' = method && availableMethods.includes(method) ? method : (availableMethods[0] ?? '');
  const total = appliedPromo ? discountedFee(baseFee, appliedPromo.percentOff) : baseFee;

  // Draft autosave: leaving checkout and returning keeps the form,
  // the step, the consent tick and the chosen method. The 300ms
  // debounce alone lost the last edits when the seller left fast,
  // so unmount/pagehide flush synchronously — except after success
  // (step 3), where the draft was cleared and must stay cleared.
  const draftRef = useRef({ name, email, confirmEmail, phone, promoInput, step, consent, method });
  draftRef.current = { name, email, confirmEmail, phone, promoInput, step, consent, method };
  useEffect(() => {
    if (step === 3) return;
    const t = window.setTimeout(() => {
      const d = draftRef.current;
      saveCheckoutDraft({
        name: d.name, email: d.email, confirmEmail: d.confirmEmail, phone: d.phone,
        promoInput: d.promoInput, step: d.step === 2 ? 2 : 1,
        consent: d.consent, method: d.method || undefined,
      });
    }, 300);
    return () => window.clearTimeout(t);
  }, [name, email, confirmEmail, phone, promoInput, step, consent, method]);
  useEffect(() => {
    const flush = () => {
      const d = draftRef.current;
      if (d.step === 3) return;
      saveCheckoutDraft({
        name: d.name, email: d.email, confirmEmail: d.confirmEmail, phone: d.phone,
        promoInput: d.promoInput, step: d.step === 2 ? 2 : 1,
        consent: d.consent, method: d.method || undefined,
      });
    };
    window.addEventListener('pagehide', flush);
    return () => {
      window.removeEventListener('pagehide', flush);
      flush();
    };
  }, []);

  const nameIssue = checkoutNameIssue(name);
  const nameValid = nameIssue === null;
  const emailValid = isValidPublicEmail(email);
  const confirmEmailValid = confirmEmail.trim().toLowerCase() === email.trim().toLowerCase() && emailValid;
  const phoneValid = checkoutPhoneValid(phone);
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

  // Promo validation sequence: Enter in the input bypasses the busy
  // button, and editing the code mid-check used to let the slower
  // earlier response apply a discount for a code no longer in the
  // box. Only the latest check may change the applied promo.
  const promoSeqRef = useRef(0);

  async function applyPromo() {
    const code = promoInput.trim().toUpperCase();
    setPromoError('');
    setSubmitNotice('');
    if (!code) {
      setPromoError('This promo code is not valid.');
      return;
    }
    const seq = ++promoSeqRef.current;
    setPromoBusy(true);
    let result: { percentOff: number | null; error: string | null };
    try {
      result = await liveValidate(code);
    } catch {
      // A thrown check (network) used to strand promoBusy=true, so
      // Apply stayed disabled on "Checking…" with no error shown.
      if (seq === promoSeqRef.current) {
        setPromoBusy(false);
        setPromoError('We could not check that code just now. Please try again.');
      }
      return;
    }
    if (seq !== promoSeqRef.current) return;
    setPromoBusy(false);
    const { percentOff: rawPercent, error } = result;
    if (error) {
      setPromoError('We could not check that code just now. Please try again.');
      return;
    }
    const percentOff = sanePromoPercent(rawPercent);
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
    const seq = ++promoSeqRef.current;
    setPromoBusy(true);
    liveValidate(draftCode).then(({ percentOff: rawPercent, error }) => {
      if (cancelled || seq !== promoSeqRef.current) return;
      setPromoBusy(false);
      if (error) {
        setPromoError('We could not re-check your saved promo code. Tap Apply to check it again.');
        return;
      }
      const percentOff = sanePromoPercent(rawPercent);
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
    promoSeqRef.current += 1;
    setPromoBusy(false);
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
    const issue = receiptFileIssue(file);
    if (issue) {
      setReceipt(null);
      setReceiptError(issue);
      // Clear the input so picking the same file again (after
      // fixing/renaming it) fires onChange instead of doing nothing.
      e.target.value = '';
      return;
    }
    setReceipt(file);
  }

  async function submit() {
    if (submittingRef.current) return;
    // Step 2 can now be restored from a draft: never submit unless
    // Step 1 (fields + consent) is still complete.
    if (!step1Valid) {
      setSubmitError('Please go back to Step 1 and complete your details and tick the agreement box before submitting.');
      return;
    }
    if (!totalZero && (!selectedMethod || !receipt)) return;
    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError('');
    setSubmitNotice('');
    try {
      await submitInner();
    } catch {
      // A thrown request (network/upload) used to leave the latch set
      // and the button on "Submitting…" forever, with no error and no
      // way to retry short of reloading (and losing the receipt pick).
      submittingRef.current = false;
      setSubmitting(false);
      setSubmitError('We could not submit your payment request — please check your connection and try again, or message us on WhatsApp.');
    }
  }

  async function submitInner() {

    // Re-validate the promo at submit time so owner edits apply immediately.
    let snapshotPromo = appliedPromo;
    let snapshotTotal = total;
    if (appliedPromo) {
      const { percentOff: rawPercent, error } = await liveValidate(appliedPromo.code);
      const percentOff = error ? null : sanePromoPercent(rawPercent);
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
        setSubmitNotice(`Promo updated: your total is now ${formatPkr(discountedFee(baseFee, percentOff))}. Please review and submit again.`);
        return;
      }
      snapshotPromo = appliedPromo;
      snapshotTotal = discountedFee(baseFee, percentOff);
    }

    if (isRealMode) {
      const { error } = await submitPaymentRequest({
        // Same normalisation as the demo branch: the account is
        // claimed by exact email, so stored spaces/case must not
        // differ from what the seller signs up with.
        name: name.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim(),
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
          <p>Your brand, your clients — worldwide. One yearly PKR plan, unlimited agents and clients.</p>
        </div>
      </aside>

      <main className="checkout-form">
        {referrerSellerId && step !== 3 && (
          <p className="muted small">Referral link — your signup will be linked to that seller.</p>
        )}
        {step === 1 && (
          <>
            <p className="co-step">Step 1 of 2 · Account setup</p>
            <h2 className="co-title" ref={stepHeadingRef} tabIndex={-1}>Start your seller account</h2>

            <div className="co-summary" aria-label="Order summary">
              <div className="co-summary-row">
                <span>Annual plan — 1 year</span>
                {appliedPromo ? (
                  <span>
                    <s>{formatPkr(baseFee)}</s>{' '}
                    <strong>{formatPkr(total)}</strong>
                  </span>
                ) : (
                  <strong>{formatPkr(total)}/year</strong>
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
                <strong>{formatPkr(total)}</strong>
              </div>
              {feeIndicative && (
                <p className="muted small">Indicative fee — the final yearly fee is confirmed by the owner before your account is activated. If it differs, we contact you before activating; do not pay more than the amount shown here without that confirmation.</p>
              )}
            </div>

            {availableMethods.length === 0 ? (
              <div className="co-summary" role="alert">
                <p><strong>{detailsLoading ? 'Checking payment options…' : detailsFailed ? 'Payment options could not be loaded.' : 'Payment methods are not set up yet.'}</strong></p>
                <p className="muted">
                  Seller subscription payment is by bank transfer in Pakistani rupees.
                  {detailsLoading
                    ? ' One moment while we load the available methods.'
                    : detailsFailed
                      ? ' This is a loading problem, not a payment instruction — tap Try again, or message us on WhatsApp. Do not send money to any account until the details load here.'
                      : ' You can fill this form, but before paying please message us on WhatsApp for current payment details — do not send money to any other account.'}
                </p>
                {detailsFailed && (
                  <button type="button" className="pill-btn outline" onClick={() => setDetailsRetry((n) => n + 1)}>Try again</button>
                )}
                {!detailsLoading && (
                  <a className="pill-btn outline" href={WA} target="_blank" rel="noreferrer">Ask on WhatsApp first</a>
                )}
              </div>
            ) : (
              <p className="muted small">
                Payment available at Step 2: {availableMethods.map((m) => METHOD_LABELS[m]).join(' · ')}. {checkoutMethodsNote(availableMethods)} Your account activates only after owner verification.
              </p>
            )}

            <div className="co-promo-row">
              <input
                value={promoInput}
                onChange={(e) => {
                  setPromoInput(e.target.value);
                  setPromoError('');
                  // Any edit invalidates an in-flight check — even when
                  // no promo is applied yet, the slower response must
                  // not apply a discount for a code no longer in the box.
                  promoSeqRef.current += 1;
                  setPromoBusy(false);
                  // Editing the code after applying makes the applied
                  // discount stale — drop it until Apply re-validates.
                  if (appliedPromo && e.target.value.trim().toUpperCase() !== appliedPromo.code) {
                    promoSeqRef.current += 1;
                    setAppliedPromo(null);
                    setPromoError('Promo removed — tap Apply to check the new code.');
                  }
                }}
                placeholder="Promo code"
                aria-label="Promo code"
                autoComplete="off"
                autoCapitalize="characters"
                autoCorrect="off"
                spellCheck={false}
                maxLength={32}
                onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void applyPromo(); } }}
              />
              <button type="button" className="pill-btn outline" onClick={applyPromo} disabled={promoBusy}>
                {promoBusy ? 'Checking…' : 'Apply'}
              </button>
            </div>
            {appliedPromo && <p className="ok" role="status">Promo applied — your total is now {formatPkr(total)}.</p>}
            {promoError && <p className="err" role="alert">{promoError}</p>}
            {!isRealMode && <p className="muted small">Demo mode: try promo code WELCOME10 (10% off, demo).</p>}

            <label className="co-field">Full name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, name: true }))}
                placeholder="Your name"
                autoComplete="name"
                maxLength={80}
                aria-invalid={touched.name && !nameValid}
                aria-describedby={touched.name && nameIssue ? 'co-name-error' : undefined}
              />
            </label>
            {touched.name && nameIssue && <p className="err" role="alert" id="co-name-error">{nameIssue}</p>}

            <label className="co-field">Email
              <input
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, email: true }))}
                placeholder="you@example.com"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={254}
                aria-invalid={touched.email && !emailValid}
                aria-describedby={touched.email && !emailValid ? 'co-email-error' : undefined}
              />
            </label>
            {touched.email && !emailValid && <p className="err" role="alert" id="co-email-error">Please enter a valid email address.</p>}
            <p className="muted small">Use your signup email — your account is claimed with it after approval.</p>

            <label className="co-field">Confirm email
              <input
                value={confirmEmail}
                onChange={(e) => setConfirmEmail(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, confirmEmail: true }))}
                placeholder="you@example.com"
                type="email"
                inputMode="email"
                autoComplete="email"
                autoCapitalize="none"
                autoCorrect="off"
                spellCheck={false}
                maxLength={254}
                aria-invalid={touched.confirmEmail && !confirmEmailValid}
                aria-describedby={touched.confirmEmail && !confirmEmailValid ? 'co-confirm-error' : undefined}
              />
            </label>
            {touched.confirmEmail && !confirmEmailValid && <p className="err" role="alert" id="co-confirm-error">Emails do not match — please check both addresses.</p>}

            <label className="co-field">Phone / WhatsApp number
              <input
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                onBlur={() => setTouched((t) => ({ ...t, phone: true }))}
                placeholder="+1 555 000 0000 / +44 20 0000 0000"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                maxLength={32}
                aria-invalid={touched.phone && !phoneValid}
                aria-describedby={touched.phone && !phoneValid ? 'co-phone-error' : undefined}
              />
            </label>
            {touched.phone && !phoneValid && <p className="err" role="alert" id="co-phone-error">Please enter your real phone / WhatsApp number with dial code (10–15 digits).</p>}

            <label className="co-consent">
              <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
              <span>
                I agree to the{' '}
                <a href="#/terms" target="_blank" rel="noreferrer">Terms of Service</a>,{' '}
                <a href="#/privacy" target="_blank" rel="noreferrer">Privacy Policy</a> and{' '}
                <a href="#/refund-policy" target="_blank" rel="noreferrer">Refund Policy</a>,
                and understand my account stays pending and is activated only after the owner verifies my payment screenshot and bank transfer.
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
            <button type="button" className="co-text-btn co-back" disabled={submitting} onClick={() => setStep(1)}>← Back to Step 1</button>
            <p className="co-step">Step 2 of 2</p>
            <h2 className="co-title" ref={stepHeadingRef} tabIndex={-1}>Pay {formatPkr(total)}{feeIndicative && !totalZero ? ' (indicative)' : ''}</h2>
            {feeIndicative && !totalZero && (
              <p className="muted small">This is the indicative yearly fee — the owner confirms the final fee before activation and contacts you first if it differs.</p>
            )}
            {totalZero ? (
              <p className="muted">Promo covers the full fee — nothing to pay. Submit and we will verify and activate your account.</p>
            ) : (
              <p className="muted">{availableMethods.length === 0 ? `Pay ${formatPkr(total)} using the payment details below, then upload your payment screenshot. Your request stays pending until the owner verifies the payment; only then is your seller account activated.` : checkoutPayInstruction(selectedMethod || 'bank', formatPkr(total))}</p>
            )}

            {totalZero ? (
              <>
                {submitNotice && <p className="ok" role="status">{submitNotice}</p>}
                {submitError && <p className="err" role="alert">{submitError}</p>}
                <button type="button" className="pill-btn black full" disabled={!step2Valid} onClick={submit}>
                  {submitting ? 'Submitting…' : 'Submit — Rs 0 with promo'}
                </button>
              </>
            ) : availableMethods.length === 0 ? (
              <div className="co-summary">
                <p><strong>{detailsLoading ? 'Checking payment options…' : detailsFailed ? 'Payment options could not be loaded.' : 'Payment details are not set yet.'}</strong></p>
                <p className="muted">{detailsLoading ? 'One moment while we load the available methods.' : detailsFailed ? 'Tap Try again to reload them, or message us on WhatsApp. Do not send money until the details load here.' : 'Message us on WhatsApp for payment details.'}</p>
                {detailsFailed && (
                  <button type="button" className="pill-btn outline" onClick={() => setDetailsRetry((n) => n + 1)}>Try again</button>
                )}
                {!detailsLoading && (
                  <a className="pill-btn black" href={WA} target="_blank" rel="noreferrer">Message on WhatsApp</a>
                )}
              </div>
            ) : (
              <>
                <div className="co-methods" role="radiogroup" aria-label="Payment method">
                  {availableMethods.map((m) => (
                    <button
                      key={m}
                      type="button"
                      role="radio"
                      aria-checked={selectedMethod === m}
                      className={selectedMethod === m ? 'co-method active' : 'co-method'}
                      disabled={submitting}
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
                  <p className="muted small">
                    {checkoutSendInstruction(selectedMethod || 'bank', formatPkr(total), appliedPromo?.code)}
                  </p>
                </div>

                <div className="co-upload">
                  <p className="co-upload-label">Payment screenshot / receipt (image or PDF, required)</p>
                  <input
                    ref={fileRef}
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif,image/heic,image/heif,image/avif,image/bmp,.pdf"
                    onChange={onReceiptChange}
                    disabled={submitting}
                    aria-label="Upload payment screenshot or receipt"
                  />
                  {receipt && (
                    <p className="ok">
                      {receipt.name} ({Math.max(1, Math.round(receipt.size / 1024))} KB){' '}
                      <button
                        type="button"
                        className="co-text-btn"
                        disabled={submitting}
                        onClick={() => { setReceipt(null); if (fileRef.current) fileRef.current.value = ''; }}
                      >
                        Remove
                      </button>
                    </p>
                  )}
                  {receiptError && <p className="err" role="alert">{receiptError}</p>}
                </div>

                {submitNotice && <p className="ok" role="status">{submitNotice}</p>}
                {submitError && <p className="err" role="alert">{submitError}</p>}
                <button type="button" className="pill-btn black full" disabled={!step2Valid} onClick={submit}>
                  {submitting ? 'Submitting…' : 'Submit payment request'}
                </button>
                {!receipt && <p className="muted small">Upload your payment screenshot to submit. Without it, the request cannot be verified.</p>}
              </>
            )}
            {helpLine}
          </>
        )}

        {step === 3 && (
          <div className="co-success">
            <span className="co-success-mark" aria-hidden="true">✓</span>
            <h2 className="co-title" ref={stepHeadingRef} tabIndex={-1}>Payment request received — pending verification</h2>
            <p>{checkoutSuccessCopy(selectedMethod || 'bank', totalZero)}</p>
            <div className="co-summary">
              <div className="co-summary-row"><span>Email</span><strong style={{ overflowWrap: 'anywhere', textAlign: 'right' }}>{email.trim().toLowerCase()}</strong></div>
              <div className="co-summary-row"><span>Amount</span><strong>{formatPkr(total)}</strong></div>
              <div className="co-summary-row"><span>Status</span><strong>Pending owner verification</strong></div>
              <div className="co-summary-row"><span>Method</span><strong>{totalZero ? 'Promo — nothing to pay' : selectedMethod ? METHOD_LABELS[selectedMethod] : '—'}</strong></div>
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
