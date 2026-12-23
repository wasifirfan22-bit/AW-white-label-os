// Public payment-link page (#/pay/<token>). No sign-in: the visitor is the
// client paying their seller. The link is resolved from local state first
// (demo mode, or a link created in this browser) and then, in real mode,
// through the get_payment_link RPC (DELTA #5) — anonymous visitors never
// read the payment_links table directly.
//
// Flow (same as the reference system): seller creates a link for one client
// → client opens it → pays by JazzCash / Easypaisa / bank using the seller's
// details shown here → confirms with a reference. The payment shows in the
// seller's Payments tab as "Paid — verify", and the seller verifies it
// before it counts as a verified payment. Card payments plug in here in
// Phase 2 (gateway checkout instead of manual transfer).
import { useEffect, useRef, useState } from 'react';
import { isRealMode } from '../lib/supabase';
import { getPaymentLink, type PublicPaymentLink } from '../lib/realData';
import type { AppState, Brand, PaymentLink } from '../lib/types';
import { formatMoney, sellerCurrency } from '../lib/config';
import { startSafepayCheckout } from '../lib/sellerWalletData';
import { formatPkrMinor, formatUsdMinor } from '../lib/sellerWallet';
import SellerBrandMark from '../components/SellerBrandMark';
import { brandFromLocalBrand } from '../lib/sellerBrand';
import type { DemoPaySnapshot } from '../lib/demoLinks';
import { payDetailsReady, payLinkAmountLabel, payMethodKey as guardPayMethodKey, type PayMethodKey } from '../lib/paymentGuard';
import { payLinkStatusNotice } from '../lib/sellerFlowGuard';
import { copyTextWithFallback, payReferenceIssue } from '../lib/publicFlowGuard';

interface Props {
  token: string;
  state: AppState;
  // May be async: resolve true/void on success, false (or throw) on failure.
  onConfirmPaid: (token: string, reference: string) => Promise<boolean> | boolean | void;
  onHome: () => void;
  /** Sample snapshot link (#/demo-pay/…): no real payment can be taken. */
  demoSnapshot?: DemoPaySnapshot;
}

type Resolved =
  | { kind: 'local'; link: PaymentLink; brand: Brand }
  | { kind: 'remote'; link: PublicPaymentLink };

// Single source: lib/paymentGuard (create form + pay page agree).
export type { PayMethodKey };
export const payMethodKey = guardPayMethodKey;

export function payReferenceRequired(method: string): boolean {
  const k = payMethodKey(method);
  return k === 'bank' || k === 'jazzcash' || k === 'easypaisa';
}

function methodLabel(method: string): string {
  // Stored methods arrive as keys ('bank') and as labels
  // ('Bank transfer', demo snapshots) — resolve through the same
  // key normaliser so a label never renders as 'Other'.
  switch (payMethodKey(method)) {
    case 'safepay': return 'Card via Safepay (USD price, PKR charge)';
    case 'card': return 'Card (Stripe) — Setup pending';
    case 'paypal': return 'PayPal — Setup pending';
    case 'jazzcash': return 'JazzCash';
    case 'easypaisa': return 'Easypaisa';
    case 'bank': return 'Bank transfer';
    case 'cash': return 'Cash';
    default: return 'Other';
  }
}

export default function PayPage({ token, state, onConfirmPaid, onHome, demoSnapshot }: Props) {
  const [resolved, setResolved] = useState<Resolved | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reference, setReference] = useState('');
  const [done, setDone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [confirmError, setConfirmError] = useState('');
  const [copyMsg, setCopyMsg] = useState('');
  const [copyFailed, setCopyFailed] = useState(false);
  async function copyDetail(label: string, value: string) {
    const ok = await copyTextWithFallback(value);
    setCopyFailed(!ok);
    setCopyMsg(ok ? `${label} copied.` : `Copy failed — please type the ${label.toLowerCase()} exactly as shown.`);
  }

  const confirmLatchRef = useRef(false);
  async function handleConfirmPaid() {
    if (confirmLatchRef.current || submitting) return;
    const referenceIssue = payReferenceIssue(reference, referenceRequired);
    if (referenceIssue) {
      setConfirmError(referenceIssue);
      return;
    }
    confirmLatchRef.current = true;
    setSubmitting(true);
    setConfirmError('');
    try {
      const ok = await onConfirmPaid(token, reference.trim());
      if (ok === false) {
        confirmLatchRef.current = false;
        setConfirmError('Your payment confirmation could not be recorded. Please check your connection and tap “I Have Paid” again — do not pay twice.');
        return;
      }
      setDone(true);
    } catch {
      confirmLatchRef.current = false;
      setConfirmError('Your payment confirmation could not be recorded. Please check your connection and tap “I Have Paid” again — do not pay twice.');
    } finally {
      setSubmitting(false);
    }
  }

  const tokenRef = useRef(token);
  useEffect(() => {
    if (demoSnapshot) {
      if (tokenRef.current !== token) {
        tokenRef.current = token;
        setDone(false);
        setReference('');
      }
      return;
    }
    if (tokenRef.current !== token) {
      // A different pay link must never inherit the previous link's
      // resolved details, reference, or "paid" state.
      tokenRef.current = token;
      setResolved(null);
      setReference('');
      setDone(false);
      setSubmitting(false);
      confirmLatchRef.current = false;
      setConfirmError('');
      setLoadError('');
      setCopyMsg('');
      setCopyFailed(false);
      setSafepayError('');
      setSafepayBusy(false);
    }
    const local = state.paymentLinks.find((l) => l.token === token);
    if (local) {
      // A local copy can arrive while the remote load is in flight
      // (seller state finishing loading): clear the spinner/error,
      // or "Loading your payment link…" stays above the pay details.
      setResolved({ kind: 'local', link: local, brand: state.brand });
      setLoading(false);
      setLoadError('');
      return;
    }
    if (!isRealMode) {
      setResolved(null);
      return;
    }
    // Real mode: the link lives in Supabase, not in this browser's state.
    let cancelled = false;
    setLoading(true);
    getPaymentLink(token)
      .then(({ link, error }) => {
        if (cancelled) return;
        if (error) setLoadError(error);
        else if (link) setResolved({ kind: 'remote', link });
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) {
          setLoadError('Could not load this payment link.');
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [token, state.paymentLinks, state.brand]);

  const label = resolved?.kind === 'local' ? resolved.link.label : resolved?.link.label ?? '';
  const amount = resolved?.kind === 'local' ? resolved.link.amountPkr : resolved?.link.amountPkr ?? 0;
  const method = methodLabel(resolved?.kind === 'local' ? resolved.link.method : resolved?.link.method ?? '');
  const status = resolved?.kind === 'local' ? resolved.link.status : resolved?.link.status ?? '';
  const businessName =
    resolved?.kind === 'local'
      ? state.clients.find((c) => c.id === resolved.link.clientId)?.businessName ?? state.brand.name
      : resolved?.link.businessName ?? '';
  const pay =
    resolved?.kind === 'local'
      ? {
          jazzcash: resolved.brand.payJazzcash ?? null,
          easypaisa: resolved.brand.payEasypaisa ?? null,
          bankName: resolved.brand.payBankName ?? null,
          accountTitle: resolved.brand.payAccountTitle ?? null,
          accountNumber: resolved.brand.payAccountNumber ?? null,
        }
      : resolved
        ? {
            jazzcash: resolved.link.payJazzcash,
            easypaisa: resolved.link.payEasypaisa,
            bankName: resolved.link.payBankName,
            accountTitle: resolved.link.payAccountTitle,
            accountNumber: resolved.link.payAccountNumber,
          }
        : null;
  const rawMethod = resolved?.kind === 'local' ? resolved.link.method : resolved?.link.method ?? '';
  const methodKey = payMethodKey(rawMethod);
  const referenceRequired = payReferenceRequired(rawMethod);
  const gatewayPending = methodKey === 'card' || methodKey === 'paypal';
  const isSafepay = methodKey === 'safepay' || (resolved?.kind === 'remote' && resolved.link.provider === 'safepay') || (resolved?.kind === 'local' && resolved.link.provider === 'safepay');
  const [safepayBusy, setSafepayBusy] = useState(false);
  const [safepayError, setSafepayError] = useState('');
  // Bank needs the account number itself — a bank name alone gives
  // the client nowhere to send money (gap-hunt 2026-12-21).
  const hasPayDetails = payDetailsReady(rawMethod, pay && {
    payJazzcash: pay.jazzcash,
    payEasypaisa: pay.easypaisa,
    payBankName: pay.bankName,
    payAccountTitle: pay.accountTitle,
    payAccountNumber: pay.accountNumber,
  });
  // White-label header: the seller who sent this link (remote: brand
  // resolved from the token, DELTA #17b; local/demo: this browser's
  // seller brand). Platform fallback when no branding is set.
  const safepayUsdMinor = resolved?.kind === 'local'
    ? resolved.link.amountUsdMinor ?? null
    : resolved?.link.amountUsdMinor ?? null;
  const safepayPkrMinor = resolved?.kind === 'local'
    ? resolved.link.amountPkrMinor ?? null
    : resolved?.link.amountPkrMinor ?? null;
  const safepayRate = resolved?.kind === 'local'
    ? resolved.link.fxRatePkrPerUsd ?? null
    : resolved?.link.fxRatePkrPerUsd ?? null;
  const safepaySnapshotReady = safepayUsdMinor !== null && safepayPkrMinor !== null && safepayRate !== null;
  const sellerBrand = resolved?.kind === 'local'
    ? brandFromLocalBrand(resolved.brand)
    : resolved?.link.sellerBrand;

  return (
    <div className="page-center">
      <div className="card wide">
        <p className="muted small">{demoSnapshot ? 'SAMPLE PAYMENT LINK — DEMO ONLY' : 'SECURE PAYMENT LINK'}</p>
        {demoSnapshot && (
          <>
            <h2>{demoSnapshot.businessName}</h2>
            <p className="muted">{demoSnapshot.label} (Sample)</p>
            <p className="big-amount">{formatMoney(demoSnapshot.amount, sellerCurrency())}</p>
            <p className="muted">Pay by {methodLabel(demoSnapshot.method.toLowerCase())}</p>
            <p className="muted">
              This is a sample link from the public demo dashboard. No real payment can be taken
              here and no bank details are shown. A real seller account creates live payment
              links like this one for clients.
            </p>
            {demoSnapshot.status === 'active' && !done && (
              <div className="cta-row">
                <button className="btn primary big" onClick={() => setDone(true)}>I Have Paid (sample)</button>
              </div>
            )}
            {demoSnapshot.status !== 'active' && !done && (
              <p className="muted">Sample link status: {demoSnapshot.status}.</p>
            )}
            {done && <p className="ok">Sample confirmation recorded in this browser only — no money moved and nothing was sent to a seller.</p>}
            <div className="cta-row">
              <button className="btn" onClick={onHome}>Back to home</button>
            </div>
          </>
        )}
        {!demoSnapshot && loading && !resolved && <p className="muted" role="status">Loading your payment link…</p>}
        {!demoSnapshot && !loading && !resolved && (
          <>
            <h2>Payment link not found</h2>
            <p className="muted">
              This link is invalid or has expired. Please ask your seller to send a new payment link.
            </p>
            {loadError && <p className="err" role="alert">{loadError}</p>}
            <div className="cta-row">
              <button className="btn" onClick={onHome}>Back to home</button>
            </div>
          </>
        )}
        {!demoSnapshot && resolved && (
          <>
            {sellerBrand && <SellerBrandMark brand={sellerBrand} size="small" align="left" />}
            <h2>{businessName}</h2>
            <p className="muted">{label}</p>
            <p className="big-amount">{payLinkAmountLabel({ method: rawMethod, amountPkr: amount, amountUsdMinor: safepayUsdMinor, amountPkrMinor: safepayPkrMinor })}</p>
            {isSafepay && safepaySnapshotReady && (
              <p className="muted">
                Safepay will charge <strong>{formatPkrMinor(safepayPkrMinor ?? 0)}</strong> by card
                {' '}(USD price converted at Rs {(safepayRate ?? 0).toLocaleString('en-US', { maximumFractionDigits: 2 })}/$1, locked on this link).
                Your card issuer may show the PKR amount.
              </p>
            )}
            <p className="muted">Pay by {method}</p>
            {!done && payLinkStatusNotice(status) && (
              <p className={payLinkStatusNotice(status)!.tone} role={payLinkStatusNotice(status)!.tone === 'err' ? 'alert' : 'status'}>
                {payLinkStatusNotice(status)!.text}
              </p>
            )}
            {status === 'active' && !done && (
              <>
                <h3>How to pay</h3>
                {isSafepay ? (
                  <>
                    <p className="muted">
                      Pay securely by card through Safepay hosted checkout. The price is{' '}
                      <strong>{safepayUsdMinor !== null ? formatUsdMinor(safepayUsdMinor) : 'USD'}</strong>;
                      Safepay charges <strong>{safepayPkrMinor !== null ? formatPkrMinor(safepayPkrMinor) : 'the PKR equivalent'}</strong>.
                      Your payment settles in PKR to the platform provider first and is credited to your
                      seller&apos;s USD Wallet after Safepay confirms it by webhook — the redirect
                      back alone is not confirmation.
                    </p>
                    {!safepaySnapshotReady && (
                      <p className="err">Safepay USD checkout is Setup pending for this link — please ask your seller for a manual bank transfer / JazzCash / Easypaisa link instead.</p>
                    )}
                    {safepayError && <p className="err" role="alert">{safepayError}</p>}
                    <div className="cta-row">
                      <button type="button" className="btn primary big" disabled={safepayBusy || !safepaySnapshotReady} onClick={async () => {
                        setSafepayBusy(true); setSafepayError('');
                        try {
                          const url = await startSafepayCheckout(token);
                          window.location.href = url;
                        } catch {
                          setSafepayError('Safepay card checkout is Setup pending — please ask your seller for a bank transfer / JazzCash / Easypaisa link instead. Do not pay through any other page.');
                          setSafepayBusy(false);
                        }
                      }}>{safepayBusy ? 'Opening Safepay…' : safepayPkrMinor !== null ? `Pay ${formatPkrMinor(safepayPkrMinor)} by card (Safepay)` : 'Safepay Setup pending'}</button>
                    </div>
                  </>
                ) : gatewayPending ? (
                  <p className="muted">
                    {methodKey === 'card' ? 'Card (Stripe)' : 'PayPal'} checkout is Setup pending for this link — please ask your seller for a bank transfer / JazzCash / Easypaisa link instead. Do not pay through any other page.
                  </p>
                ) : hasPayDetails ? (
                  <ul className="list">
                    {methodKey === 'bank' && (
                      <li>
                        <strong>Bank transfer{pay?.bankName ? ` (${pay.bankName})` : ''}:</strong>{' '}
                        {pay?.accountTitle ? `${pay.accountTitle} — ` : ''}{pay?.accountNumber ?? ''}{' '}
                        {pay?.accountNumber && (
                          <button type="button" className="btn small" onClick={() => void copyDetail('Account number', pay.accountNumber ?? '')}>Copy account number</button>
                        )}
                      </li>
                    )}
                    {methodKey === 'jazzcash' && (
                      <li><strong>JazzCash (Pakistan):</strong> {pay?.jazzcash}{' '}
                        {pay?.jazzcash && (
                          <button type="button" className="btn small" onClick={() => void copyDetail('JazzCash number', pay.jazzcash ?? '')}>Copy number</button>
                        )}
                      </li>
                    )}
                    {methodKey === 'easypaisa' && (
                      <li><strong>Easypaisa (Pakistan):</strong> {pay?.easypaisa}{' '}
                        {pay?.easypaisa && (
                          <button type="button" className="btn small" onClick={() => void copyDetail('Easypaisa number', pay.easypaisa ?? '')}>Copy number</button>
                        )}
                      </li>
                    )}
                    {methodKey === 'cash' && <li>Pay the amount in cash to your seller, then confirm below.</li>}
                  </ul>
                ) : (
                  <p className="muted">
                    The seller has not added {methodLabel(rawMethod)} payment details yet — please contact them for the payment details before paying.
                  </p>
                )}
                {copyMsg && <p className={copyFailed ? 'err' : 'ok'} role={copyFailed ? 'alert' : 'status'}>{copyMsg}</p>}
                {!gatewayPending && !isSafepay && (
                <label className="block">Payment reference{referenceRequired ? ' (required)' : ' (optional)'}
                  <input
                    value={reference}
                    onChange={(e) => { setReference(e.target.value); setConfirmError(''); }}
                    placeholder="e.g. bank transfer reference"
                    aria-label="Payment reference"
                    aria-invalid={Boolean(confirmError)}
                    aria-describedby={confirmError ? 'pay-reference-error' : undefined}
                    autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false}
                    required={referenceRequired}
                  />
                </label>
                )}
                {!isSafepay && <div className="cta-row">
                  <button
                    className="btn primary big"
                    disabled={!hasPayDetails || gatewayPending || submitting || (referenceRequired && !reference.trim())}
                    onClick={handleConfirmPaid}
                    style={sellerBrand ? { background: sellerBrand.accent, borderColor: sellerBrand.accent } : undefined}
                  >
                    {submitting ? 'Recording…' : 'I Have Paid'}
                  </button>
                </div>}
                {confirmError && <p className="err" role="alert" id="pay-reference-error">{confirmError}</p>}
                {!isSafepay && <p className="muted small">
                  Pay the amount above, then tap “I Have Paid”. Your seller verifies the payment before
                  it is marked as received.
                </p>}
              </>
            )}
            {done && (
              <p className="ok" role="status">
                Thank you — your payment confirmation was recorded. Your seller will verify it shortly.
                {reference.trim() && <> Your payment reference: <strong>{reference.trim()}</strong> — quote it if your seller asks.</>}
              </p>
            )}
            <div className="cta-row">
              <button className="btn" onClick={onHome}>Back to home</button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
