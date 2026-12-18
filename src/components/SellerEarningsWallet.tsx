import { useEffect, useMemo, useState } from 'react';
import { isRealMode } from '../lib/supabase';
import {
  DEMO_WALLET_TRANSACTIONS, DEMO_WITHDRAWALS, allocateWithdrawal, applyWithdrawalDecision,
  computeWalletBalances, formatPkrMinor, formatUsdMinor, validateWithdrawal,
  type WalletTransaction, type WithdrawalRequest,
} from '../lib/sellerWallet';
import { decideWithdrawal, loadOwnerWalletQueue, loadSellerWallet, releaseWalletTransaction, requestWithdrawal } from '../lib/sellerWalletData';

// Premium seller Wallet (USD-first). US/UK clients are priced in USD;
// Safepay charges and settles PKR to AW at the owner rate snapshot on
// each link, so every USD balance shows its PKR settled equivalent
// underneath — USD cash is never claimed to be held. Separate from the
// USD phone wallet (prepaid call balance).

function statusLabel(s: WalletTransaction['status']): string {
  if (s === 'pending_settlement') return 'Pending settlement';
  if (s === 'available') return 'Available';
  if (s === 'duplicate_review') return 'Duplicate — owner review';
  return 'Reversed';
}

export default function SellerEarningsWallet({ sampleMode = false }: { sampleMode?: boolean }) {
  // Public demo (#/demo) runs in a real-mode build (Supabase env is
  // present) but must NEVER query real wallet tables: anon has no grant
  // there by design, and sample data is the whole point of the demo.
  const realWallet = isRealMode && !sampleMode;
  const [transactions, setTransactions] = useState<WalletTransaction[]>(realWallet ? [] : DEMO_WALLET_TRANSACTIONS);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>(realWallet ? [] : DEMO_WITHDRAWALS);
  const [loading, setLoading] = useState(realWallet);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState<WithdrawalRequest['payoutMethod']>('bank');
  const [title, setTitle] = useState('');
  const [account, setAccount] = useState('');
  const [submitting, setSubmitting] = useState(false);

  async function reload() {
    if (!realWallet) return;
    setLoading(true);
    try {
      const data = await loadSellerWallet();
      setTransactions(data.transactions);
      setWithdrawals(data.withdrawals);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Wallet could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void reload(); }, []);

  const balances = useMemo(() => computeWalletBalances(transactions, withdrawals), [transactions, withdrawals]);
  const amountUsdMinor = Math.round(Number(amount) * 100);
  const previewAllocations = useMemo(
    () => (Number.isFinite(amountUsdMinor) && amountUsdMinor > 0
      ? allocateWithdrawal(transactions, withdrawals, amountUsdMinor)
      : null),
    [transactions, withdrawals, amountUsdMinor],
  );
  const previewPkrMinor = previewAllocations?.reduce((s, a) => s + a.pkrMinor, 0) ?? null;

  async function submitWithdrawal() {
    const problem = validateWithdrawal(balances, amountUsdMinor, title, account);
    if (problem) { setError(problem); return; }
    const allocations = allocateWithdrawal(transactions, withdrawals, amountUsdMinor);
    if (!allocations) { setError('Amount is more than your available USD balance.'); return; }
    setSubmitting(true); setError(''); setMsg('');
    try {
      if (realWallet) {
        await requestWithdrawal({ amountUsdMinor, payoutMethod: method, payoutTitle: title.trim(), payoutAccount: account.trim() });
        await reload();
      } else {
        setWithdrawals((prev) => [{
          id: `demo-withdrawal-${Date.now()}`, sellerId: 'demo-seller',
          amountUsdMinor,
          amountPkrMinor: allocations.reduce((s, a) => s + a.pkrMinor, 0),
          allocations,
          payoutMethod: method, payoutTitle: title.trim(), payoutAccount: account.trim(),
          status: 'processing', requestedAt: new Date().toISOString(),
        }, ...prev]);
      }
      setAmount(''); setTitle(''); setAccount('');
      setMsg('Withdrawal request sent — status Processing. The USD amount and its exact PKR payout are locked until the owner pays it or rejects the request.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Withdrawal request failed.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <section className="wallet-premium" aria-label="Seller earnings wallet">
      <div className="wallet-hero">
        <div className="wallet-hero-top">
          <span className="wallet-title">Wallet</span>
          <span className="wallet-badge">{realWallet ? 'Safepay · USD' : 'Sample data · Safepay USD'}</span>
        </div>
        <p className="wallet-balance-label">Available balance</p>
        <p className="wallet-balance">{formatUsdMinor(balances.availableUsdMinor)}</p>
        <p className="wallet-balance-sub">
          {formatPkrMinor(balances.availablePkrMinor)} settled in PKR · withdrawable
        </p>
        <div className="wallet-stats">
          <div className="wallet-stat">
            <span>Pending</span>
            <strong>{formatUsdMinor(balances.pendingUsdMinor)}</strong>
            <small>{formatPkrMinor(balances.pendingPkrMinor)} settling</small>
          </div>
          <div className="wallet-stat">
            <span>Available</span>
            <strong>{formatUsdMinor(balances.availableUsdMinor)}</strong>
            <small>{formatPkrMinor(balances.availablePkrMinor)} settled</small>
          </div>
          <div className="wallet-stat">
            <span>Withdrawn</span>
            <strong>{formatUsdMinor(balances.withdrawnUsdMinor)}</strong>
            <small>{formatPkrMinor(balances.withdrawnPkrMinor)} paid out</small>
          </div>
        </div>
        <p className="wallet-hero-note">
          Total received from clients: <strong>{formatUsdMinor(balances.totalReceivedUsdMinor)}</strong>
          {' '}({formatPkrMinor(balances.totalReceivedPkrMinor)} charged by Safepay)
          {balances.processingUsdMinor > 0 && (
            <> · Processing (locked): <strong>{formatUsdMinor(balances.processingUsdMinor)}</strong>
            {' '}→ {formatPkrMinor(balances.processingPkrMinor)} payout</>
          )}
        </p>
      </div>

      <div className="wallet-body">
        <p className="muted">
          Your US/UK clients pay the USD price on your Safepay link. Safepay charges and settles
          PKR to AW at the owner USD/PKR rate locked on that link, and your wallet credits the USD
          value of the actual PKR received. This is separate from your USD phone wallet.
          Safepay card checkout is <strong>Setup pending</strong> until the owner rate, production
          approval and keys are connected — manual JazzCash / Easypaisa / bank links keep working.
          {!realWallet && <> <strong>Sample/demo data shown — not real money.</strong></>}
        </p>
        {loading && <p className="muted">Loading wallet…</p>}
        {error && <p className="err" role="alert">{error}</p>}
        {msg && <p className="ok">{msg}</p>}

        <h3>Request withdrawal</h3>
        <div className="form-grid">
          <label>Amount (USD $)
            <input type="number" min="0.01" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="e.g. 200.00" />
          </label>
          <label>Payout method
            <select value={method} onChange={(e) => setMethod(e.target.value as WithdrawalRequest['payoutMethod'])}>
              <option value="bank">Bank transfer (IBAN)</option>
              <option value="jazzcash">JazzCash</option>
              <option value="easypaisa">Easypaisa</option>
            </select>
          </label>
          <label>Account title
            <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Account holder name" />
          </label>
          <label>{method === 'bank' ? 'IBAN' : 'Mobile wallet number'}
            <input value={account} onChange={(e) => setAccount(e.target.value)} placeholder={method === 'bank' ? 'PK00 XXXX 0000 0000 0000 0000' : '03xx xxxxxxx'} />
          </label>
        </div>
        {previewPkrMinor !== null && (
          <p className="wallet-payout-preview">
            You request <strong>{formatUsdMinor(amountUsdMinor)}</strong> → owner sends exactly{' '}
            <strong>{formatPkrMinor(previewPkrMinor)}</strong> to your payout account.
          </p>
        )}
        <div className="cta-row">
          <button type="button" className="btn primary" disabled={submitting} onClick={() => void submitWithdrawal()}>
            {submitting ? 'Sending…' : 'Request withdrawal'}
          </button>
        </div>
        <p className="muted small">The owner sends the PKR payout manually to these details, then marks the request Paid with a reference. If rejected, the USD amount returns to Available.</p>

        <h3>Received from clients</h3>
        {transactions.length === 0 ? <p className="muted">No Safepay card payments received yet.</p> : (
          <ul className="list wallet-history">
            {transactions.map((t) => (
              <li key={t.id}>
                <div className="wallet-history-main">
                  <strong>{formatUsdMinor(t.usdNetMinor ?? t.usdGrossMinor)}</strong>
                  <span>{t.clientName ?? 'Client'} · {t.paymentLinkLabel ?? 'Payment link'}</span>
                  <span className="tag">{statusLabel(t.status)}</span>
                </div>
                <div className="muted small">
                  USD price {formatUsdMinor(t.usdGrossMinor)} · Safepay charged {formatPkrMinor(t.pkrGrossMinor)}
                  {' '}at Rs {t.fxRatePkrPerUsd.toLocaleString('en-US')}/$1
                  {t.pkrFeeMinor !== null ? ` · Gateway fee ${formatPkrMinor(t.pkrFeeMinor)}` : ' · Gateway fee not reported yet'}
                  {t.pkrNetMinor !== null ? ` · PKR settled ${formatPkrMinor(t.pkrNetMinor)}` : ''}
                  {' '}· {t.receivedAt.slice(0, 10)} · Safepay ref {t.providerReference}
                </div>
              </li>
            ))}
          </ul>
        )}

        <h3>Withdrawal history</h3>
        {withdrawals.length === 0 ? <p className="muted">No withdrawal requests yet.</p> : (
          <ul className="list wallet-history">
            {withdrawals.map((w) => (
              <li key={w.id}>
                <div className="wallet-history-main">
                  <strong>{formatUsdMinor(w.amountUsdMinor)}</strong>
                  <span>→ {formatPkrMinor(w.amountPkrMinor)} payout</span>
                  <span className="tag">
                    {w.status === 'processing' ? 'Processing' : w.status === 'paid' ? 'Paid / delivered' : 'Rejected — returned to Available'}
                  </span>
                </div>
                <div className="muted small">
                  {w.payoutMethod} · {w.payoutTitle} · {w.payoutAccount} · {w.requestedAt.slice(0, 10)}
                  {w.ownerReference ? ` · Reference ${w.ownerReference}` : ''}
                  {w.ownerNote ? ` · ${w.ownerNote}` : ''}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

export function OwnerWithdrawQueue({ sampleMode = false }: { sampleMode?: boolean }) {
  const realWallet = isRealMode && !sampleMode;
  const [transactions, setTransactions] = useState<WalletTransaction[]>(realWallet ? [] : DEMO_WALLET_TRANSACTIONS);
  const [withdrawals, setWithdrawals] = useState<WithdrawalRequest[]>(realWallet ? [] : DEMO_WITHDRAWALS);
  const [loading, setLoading] = useState(realWallet);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [refs, setRefs] = useState<Record<string, string>>({});
  const [nets, setNets] = useState<Record<string, string>>({});

  async function reload() {
    if (!realWallet) return;
    setLoading(true);
    try {
      const data = await loadOwnerWalletQueue();
      setTransactions(data.transactions);
      setWithdrawals(data.withdrawals);
      setError('');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Withdraw queue could not be loaded.');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { void reload(); }, []);

  async function decide(w: WithdrawalRequest, decision: 'paid' | 'rejected') {
    const reference = (refs[w.id] ?? '').trim();
    if (decision === 'paid' && !reference) { setError('Enter the bank/wallet reference before marking Paid.'); return; }
    setError(''); setMsg('');
    try {
      if (realWallet) {
        await decideWithdrawal(w.id, decision, reference, '');
        await reload();
      } else {
        setWithdrawals((prev) => applyWithdrawalDecision(prev, w.id, decision, reference));
      }
      setMsg(decision === 'paid' ? 'Marked Paid / delivered with reference.' : 'Rejected — USD amount returned to seller Available balance.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Decision failed.');
    }
  }

  async function release(t: WalletTransaction) {
    const netText = (nets[t.id] ?? (t.pkrNetMinor !== null ? String(t.pkrNetMinor / 100) : '')).trim();
    const pkrNetMinor = netText === '' ? null : Math.round(Number(netText) * 100);
    if (pkrNetMinor === null || !Number.isInteger(pkrNetMinor) || pkrNetMinor <= 0 || pkrNetMinor > t.pkrGrossMinor) {
      setError('Enter the actual PKR amount Safepay settled (above Rs 0, not more than the PKR charged). The USD credit is derived from it — it is never guessed.');
      return;
    }
    const pkrFeeMinor = t.pkrGrossMinor - pkrNetMinor;
    setError(''); setMsg('');
    try {
      if (realWallet) {
        await releaseWalletTransaction(t.id, pkrFeeMinor, pkrNetMinor);
        await reload();
      } else {
        setTransactions((prev) => prev.map((x) => (x.id === t.id
          ? {
              ...x, status: 'available', pkrFeeMinor, pkrNetMinor,
              usdNetMinor: Math.floor(pkrNetMinor / x.fxRatePkrPerUsd),
              availableAt: new Date().toISOString(),
            }
          : x)));
      }
      setMsg('Settlement released — USD credit is now Available in the seller wallet.');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Release failed.');
    }
  }

  const pending = transactions.filter((t) => t.status === 'pending_settlement');
  const processing = withdrawals.filter((w) => w.status === 'processing');

  return (
    <div className="card wide" aria-label="Owner withdraw queue">
      <h2>Seller Withdrawals — Processing Queue</h2>
      <p className="muted">
        Safepay client card payments are USD-priced, charged and settled in PKR to AW first, and
        show in each seller&apos;s USD Wallet. Confirm the actual PKR settlement to release the USD
        credit. Send withdrawal PKR payouts manually from your bank/wallet, enter the reference,
        then mark Paid. Reject returns the USD amount to the seller&apos;s Available balance.
        {!realWallet && <> <strong>Sample/demo data shown below — not real money.</strong></>}
      </p>
      {loading && <p className="muted">Loading queue…</p>}
      {error && <p className="err" role="alert">{error}</p>}
      {msg && <p className="ok">{msg}</p>}

      <h3>Pending settlement ({pending.length})</h3>
      {pending.length === 0 ? <p className="muted">No Safepay payments waiting for settlement release.</p> : (
        <ul className="list">
          {pending.map((t) => (
            <li key={t.id}>
              <strong>{formatUsdMinor(t.usdGrossMinor)}</strong> · {t.clientName ?? 'Client'} · {t.paymentLinkLabel ?? 'Payment link'}
              <div className="muted small">
                Safepay charged {formatPkrMinor(t.pkrGrossMinor)} at Rs {t.fxRatePkrPerUsd.toLocaleString('en-US')}/$1
                {t.pkrFeeMinor !== null ? ` · Gateway fee ${formatPkrMinor(t.pkrFeeMinor)}` : ''}
                {t.pkrNetMinor !== null ? ` · Reported net ${formatPkrMinor(t.pkrNetMinor)}` : ''}
                {' '}· Safepay ref {t.providerReference}
              </div>
              <div className="form-grid">
                <label>Actual PKR settled / net received (required)
                  <input
                    type="number" min="0.01" step="0.01"
                    value={nets[t.id] ?? (t.pkrNetMinor !== null ? String(t.pkrNetMinor / 100) : '')}
                    onChange={(e) => setNets((p) => ({ ...p, [t.id]: e.target.value }))}
                    placeholder="From Safepay settlement"
                  />
                </label>
              </div>
              <div className="cta-row">
                <button type="button" className="btn small primary" onClick={() => void release(t)}>Confirm settled — make Available</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h3>Processing withdrawals ({processing.length})</h3>
      {processing.length === 0 ? <p className="muted">No withdrawal requests processing.</p> : (
        <ul className="list">
          {processing.map((w) => (
            <li key={w.id}>
              <strong>{formatUsdMinor(w.amountUsdMinor)}</strong> → send exactly <strong>{formatPkrMinor(w.amountPkrMinor)}</strong>
              {' '}· {w.sellerName ?? 'Seller'} {w.sellerEmail ? `(${w.sellerEmail})` : ''} · Processing
              <div className="muted small">{w.payoutMethod} · {w.payoutTitle} · {w.payoutAccount} · requested {w.requestedAt.slice(0, 10)}</div>
              <div className="form-grid">
                <label>Payment reference (required to mark Paid)
                  <input value={refs[w.id] ?? ''} onChange={(e) => setRefs((p) => ({ ...p, [w.id]: e.target.value }))} placeholder="Bank / wallet transaction reference" />
                </label>
              </div>
              <div className="cta-row">
                <button type="button" className="btn small primary" onClick={() => void decide(w, 'paid')}>Mark Paid / delivered</button>
                <button type="button" className="btn small" onClick={() => void decide(w, 'rejected')}>Reject — return to Available</button>
              </div>
            </li>
          ))}
        </ul>
      )}

      <h3>Withdrawal history</h3>
      {withdrawals.filter((w) => w.status !== 'processing').length === 0 ? <p className="muted">No completed withdrawals yet.</p> : (
        <ul className="list">
          {withdrawals.filter((w) => w.status !== 'processing').map((w) => (
            <li key={w.id}>
              <strong>{formatUsdMinor(w.amountUsdMinor)}</strong> → {formatPkrMinor(w.amountPkrMinor)} · {w.sellerName ?? 'Seller'} · {w.status === 'paid' ? 'Paid / delivered' : 'Rejected'}
              <div className="muted small">{w.payoutMethod} · {w.payoutTitle} · {w.payoutAccount}{w.ownerReference ? ` · Reference ${w.ownerReference}` : ''}</div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
