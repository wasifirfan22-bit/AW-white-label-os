import { useEffect, useRef, useState } from 'react';
import { COUNTRIES } from '../lib/config';
import {
  DEMO_PHONE_RATES,
  TOPUP_DENOMINATIONS_CENTS,
  balanceWarning,
  clientRateCents,
  clientRentCents,
  formatCents,
  formatRatePerMinute,
  lookupRate,
  minutesCovered,
  ownedNumberStatusLabel,
  topupStatusLabel,
  walletKindLabel,
  type PhoneRate,
  type SellerPhonePricing,
} from '../lib/phoneBilling';
import {
  createTopupRequest,
  loadAllPhoneRates,
  loadPhoneBilling,
  savePhoneRate,
  saveSellerPhonePricing,
  startCardTopup,
  type PhoneBillingState,
} from '../lib/phoneBillingData';
import type { Agent, Client } from '../lib/types';
import { getSellerId } from '../lib/data';
import {
  clearPhonePricingDraft,
  loadPhonePricingDraft,
  savePhonePricingDraft,
  type PhonePricingDraft,
} from '../lib/drafts';
import { phoneRateDraftsIssue, sellerPhonePricingIssue } from '../lib/ownerMoneyGuard';
import { DEMO_WALLET_BALANCE_CENTS, DEMO_WALLET_LEDGER } from '../lib/demoDashboard';

// Phone billing UI (DELTA #19): wallet balance, top-up, buy-a-number
// flow, usage history, seller markup. Honesty rules: the balance is
// the real DB value (demo shows $0.00), rates come from phone_rates
// (demo shows the seed defaults, labelled), the Buy button stays
// disabled "Setup pending" until a telephony provider is connected
// server-side, and no number/transaction is ever invented here.

interface PanelProps {
  realMode: boolean;
  // Public demo dashboard: show labelled sample balance/ledger.
  demoSample?: boolean;
  agents: Agent[];
  clients: Client[];
}

export function PhoneBillingPanel({ realMode, demoSample, agents, clients }: PanelProps) {
  const [billing, setBilling] = useState<PhoneBillingState | null>(null);
  const [loadError, setLoadError] = useState('');
  const [country, setCountry] = useState(COUNTRIES[0].name);
  const [agentId, setAgentId] = useState('');
  const [topupCents, setTopupCents] = useState<number>(TOPUP_DENOMINATIONS_CENTS[1]);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  // Pricing feedback renders at the pricing section (bottom of the
  // panel); the shared banner at the top was offscreen when saving.
  const [pricingMsg, setPricingMsg] = useState('');
  const [pricingErr, setPricingErr] = useState('');
  // Seller markup form (dollars in the inputs, cents in the DB).
  const [clientPerMinute, setClientPerMinute] = useState('');
  const [clientRent, setClientRent] = useState('');
  const [markup, setMarkup] = useState('');

  // Client-pricing draft (2026-12-23 gap-hunt): switching dashboard
  // tab unmounts this panel and half-typed pricing was lost. The
  // draft is keyed by seller id (resolved via getSellerId, the same
  // identity phoneBillingData saves under; no sellerId prop reaches
  // this panel) and stored under the tab-draft prefix that sign-out
  // clearing already covers, so it never leaks to the next account
  // on a shared browser. Until the seller id resolves there is NO
  // draft read/write — an unscoped draft is exactly the leak the
  // previous wave refused to ship.
  const [sellerKey, setSellerKey] = useState<string | null>(realMode ? null : 'demo');
  const [draftReadyKey, setDraftReadyKey] = useState<string | null>(null);
  // Last loaded/confirmed-saved pricing as input strings; null until
  // the first successful load. A draft is only kept while the fields
  // differ from this baseline, so saved pricing never resurrects as
  // a stale "unsaved" draft over a newer save from another device.
  const pricingBaselineRef = useRef<PhonePricingDraft | null>(null);
  const pricingTypedRef = useRef(false);
  const pricingDraftActiveRef = useRef(false);
  const prevSellerKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (!realMode) {
      setSellerKey('demo');
      return;
    }
    let live = true;
    getSellerId()
      .then((id) => { if (live && id) setSellerKey(id); })
      .catch(() => { /* no seller row: form still works, draft stays off */ });
    return () => { live = false; };
  }, [realMode]);

  // Restore this seller's unsaved pricing once their key is known.
  useEffect(() => {
    if (!sellerKey || draftReadyKey === sellerKey) return;
    if (prevSellerKeyRef.current && prevSellerKeyRef.current !== sellerKey) {
      // Account switched without unmounting: the previous seller's
      // typed values must never be restored over, or autosaved
      // under, the new seller's key.
      pricingTypedRef.current = false;
      pricingDraftActiveRef.current = false;
      pricingBaselineRef.current = null;
      setClientPerMinute('');
      setClientRent('');
      setMarkup('');
    }
    prevSellerKeyRef.current = sellerKey;
    const draft = loadPhonePricingDraft(sellerKey);
    // Typing that happened before the key resolved is newer than the
    // stored draft and wins; autosave then overwrites the draft.
    if (draft && !pricingTypedRef.current) {
      pricingDraftActiveRef.current = true;
      setClientPerMinute(draft.clientPerMinute);
      setClientRent(draft.clientRent);
      setMarkup(draft.markup);
    }
    setDraftReadyKey(sellerKey);
  }, [sellerKey, draftReadyKey]);

  // Autosave unsaved pricing edits. Runs only after restore for this
  // seller key, and only for values the seller typed or a restored
  // draft supplied — pristine/server values are never written as a
  // draft.
  useEffect(() => {
    if (!sellerKey || draftReadyKey !== sellerKey) return;
    if (!pricingTypedRef.current && !pricingDraftActiveRef.current) return;
    const current: PhonePricingDraft = { clientPerMinute, clientRent, markup };
    const allBlank = !clientPerMinute && !clientRent && !markup;
    // Demo has no server pricing to protect: blank = nothing unsaved.
    const base = pricingBaselineRef.current
      ?? (realMode ? null : { clientPerMinute: '', clientRent: '', markup: '' });
    if (!base && allBlank) {
      // Baseline not loaded yet: a blank form here is not proven to
      // be a clear-to-base-rate edit, and persisting it would let a
      // blank draft suppress the seller's real saved pricing on the
      // next visit. Leave any stored draft untouched.
      return;
    }
    const unchanged = base != null
      && current.clientPerMinute === base.clientPerMinute
      && current.clientRent === base.clientRent
      && current.markup === base.markup;
    savePhonePricingDraft(sellerKey, current, unchanged);
  }, [clientPerMinute, clientRent, markup, sellerKey, draftReadyKey, realMode]);

  const [reloadTick, setReloadTick] = useState(0);
  useEffect(() => {
    if (!realMode) return;
    let live = true;
    setLoadError('');
    loadPhoneBilling()
      .then((state) => {
        if (!live) return;
        setBilling(state);
        if (!state.unavailable) {
          const fields: PhonePricingDraft = {
            clientPerMinute: state.pricing?.clientPerMinuteCents != null
              ? (state.pricing.clientPerMinuteCents / 100).toFixed(2)
              : '',
            clientRent: state.pricing?.clientNumberRentCents != null
              ? (state.pricing.clientNumberRentCents / 100).toFixed(2)
              : '',
            markup: state.pricing?.markupPercent != null
              ? String(state.pricing.markupPercent)
              : '',
          };
          pricingBaselineRef.current = fields;
          // Unsaved work (typed or restored draft) is never
          // overwritten by the server load landing after it.
          if (!pricingTypedRef.current && !pricingDraftActiveRef.current) {
            setClientPerMinute(fields.clientPerMinute);
            setClientRent(fields.clientRent);
            setMarkup(fields.markup);
          }
        }
      })
      .catch((e) => {
        if (live) setLoadError(e instanceof Error ? e.message : 'Wallet could not be loaded.');
      });
    return () => { live = false; };
  }, [realMode, reloadTick]);

  const unavailable = realMode && (billing?.unavailable ?? false);
  // Before the first load lands (or after it failed) the balance is
  // UNKNOWN — showing $0.00 + "calls paused" was a false alarm, and
  // top-up/pricing buttons were live before storage state was known.
  const loading = realMode && !billing && !loadError;
  const balanceUnknown = realMode && !billing;
  const balanceCents = realMode ? (billing?.balanceCents ?? 0) : demoSample ? DEMO_WALLET_BALANCE_CENTS : 0;
  // Seed defaults only for demo / storage-unavailable. When storage
  // works but the owner has no active rate, showing seed prices let a
  // seller top up expecting a rent that is not configured.
  const rates: PhoneRate[] = realMode && billing && !billing.unavailable
    ? billing.rates
    : DEMO_PHONE_RATES;
  const usingDefaultRates = rates === DEMO_PHONE_RATES;
  const pricing: SellerPhonePricing | null = billing?.pricing ?? null;
  const dial = COUNTRIES.find((c) => c.name === country)?.dial ?? '+1';
  const inbound = lookupRate(rates, dial, 'inbound');
  const outbound = lookupRate(rates, dial, 'outbound');
  const sms = lookupRate(rates, dial, 'sms');
  const eligibleAgents = agents.filter((a) => a.agentType !== 'chat');
  const selectedAgent = eligibleAgents.find((a) => a.id === agentId) ?? eligibleAgents[0];
  const selectedClient = selectedAgent
    ? clients.find((c) => c.id === selectedAgent.clientId)
    : undefined;
  const warning = balanceWarning(balanceCents);

  async function refresh() {
    if (!realMode) return;
    try {
      setBilling(await loadPhoneBilling());
    } catch { /* keep the last honest state on screen */ }
  }

  async function cardTopup() {
    if (busyRef.current) return;
    busyRef.current = true;
    setMsg(''); setErr(''); setBusy(true);
    try {
      const result = await startCardTopup(topupCents);
      if (result.url) {
        window.location.href = result.url;
        return;
      }
      if (result.setupPending) {
        setMsg(
          `Card top-up is Setup pending — nothing was charged. Your ${formatCents(topupCents)} request is recorded as pending; pay by bank transfer, credited after verification.`,
        );
      } else {
        setErr(result.error ?? 'Card top-up could not be started.');
      }
      await refresh();
    } catch {
      // A network throw used to fail silently. The pending request
      // may already be recorded — refresh so it shows below.
      setErr('Card top-up could not be started — nothing was charged. Check your connection and try again; any recorded request appears below as pending.');
      await refresh();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function manualTopup() {
    if (busyRef.current) return;
    busyRef.current = true;
    setMsg(''); setErr(''); setBusy(true);
    try {
      const { request, error } = await createTopupRequest(topupCents, 'manual');
      if (error || !request) {
        setErr(error ?? 'Top-up request could not be recorded.');
        return;
      }
      setMsg(
        `Top-up request recorded (${formatCents(request.amountCents)}, pending). Pay by bank transfer and send support the receipt — credited after verification.`,
      );
      await refresh();
    } catch {
      setErr('Top-up request could not be recorded — check your connection and try again; any recorded request appears below as pending.');
      await refresh();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function savePricing() {
    if (busyRef.current) return;
    setPricingMsg(''); setPricingErr('');
    const toCents = (v: string): number | null => {
      if (!v.trim()) return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
    };
    const perMinute = toCents(clientPerMinute);
    const rent = toCents(clientRent);
    const markupNum = markup.trim() ? Number(markup) : null;
    const pricingIssue = sellerPhonePricingIssue(clientPerMinute, clientRent, markup);
    if (pricingIssue || Number.isNaN(perMinute) || Number.isNaN(rent)
      || (markupNum != null && Number.isNaN(markupNum))) {
      setPricingErr(pricingIssue ?? 'Enter valid amounts, or leave blank for the base rate.');
      return;
    }
    if (!realMode) {
      setPricingMsg('Demo mode: pricing is preview-only, not saved.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    try {
      const { error } = await saveSellerPhonePricing({
        clientPerMinuteCents: perMinute,
        clientNumberRentCents: rent,
        markupPercent: markupNum,
      });
      if (error) {
        setPricingErr(`Client pricing could not be saved: ${error}`);
        return;
      }
      // The upsert reports no error even if zero rows landed (e.g.
      // RLS filtered the write), so "saved" is only claimed after a
      // reload shows the submitted values. Until then the typed
      // pricing and its draft stay put for a retry.
      const state = await loadPhoneBilling().catch(() => null);
      if (state) setBilling(state);
      const saved = state?.pricing ?? null;
      const confirmed = state != null && !state.unavailable && saved != null
        && (saved.clientPerMinuteCents ?? null) === perMinute
        && (saved.clientNumberRentCents ?? null) === rent
        && (saved.markupPercent ?? null) === markupNum;
      if (!confirmed) {
        setPricingErr('Client pricing could not be confirmed as saved — your typed pricing is kept. Check your connection and save again.');
        return;
      }
      pricingBaselineRef.current = { clientPerMinute, clientRent, markup };
      pricingTypedRef.current = false;
      pricingDraftActiveRef.current = false;
      if (sellerKey) clearPhonePricingDraft(sellerKey);
      setPricingMsg('Client pricing saved. Your wallet is still debited at the base rate.');
    } catch {
      setPricingErr('Client pricing could not be saved — check your connection and try again.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="card wide">
      <h2>Phone wallet &amp; per-minute billing</h2>
      <p className="muted">
        Monthly number rent + per-minute calls/SMS, from your wallet. Calls pause at $0.00.
      </p>
      {unavailable && (
        <p className="err">
          Wallet storage unavailable (database update pending) — top-ups and pricing are paused so nothing is overwritten from an incomplete read.
        </p>
      )}
      {loadError && (
        <p className="err">
          Wallet could not be loaded: {loadError}{' '}
          <button type="button" className="btn small" onClick={() => setReloadTick((t) => t + 1)}>Retry</button>
        </p>
      )}
      {warning && !unavailable && !balanceUnknown && <p className="err">{warning}</p>}
      {err && <p className="err feedback-banner" role="alert">{err}</p>}
      {msg && <p className="ok feedback-banner" role="status">{msg}</p>}

      <div className="form-grid">
        <div>
          <div className="muted small">Wallet balance{realMode ? '' : demoSample ? ' (sample)' : ' (demo)'}</div>
          <div style={{ fontSize: 28, fontWeight: 700 }}>
            {loading ? 'Loading…' : balanceUnknown ? '—' : formatCents(balanceCents)}
          </div>
          {inbound && !balanceUnknown && !unavailable && (
            <div className="muted small">
              Covers about {minutesCovered(balanceCents, inbound.perMinuteCents)} inbound minutes
              at {formatRatePerMinute(inbound.perMinuteCents)}.
            </div>
          )}
        </div>
        <div>
          <div className="muted small">Rates for {country} ({dial}){usingDefaultRates && inbound ? ' — platform defaults' : ''}</div>
          {inbound ? (
            <ul className="list">
              <li>Number rent: <strong>{formatCents(inbound.numberRentCents)}/month</strong>
                {pricing && <> · you charge your client {formatCents(clientRentCents(inbound.numberRentCents, pricing))}/month</>}</li>
              <li>Inbound calls: <strong>{formatRatePerMinute(inbound.perMinuteCents)}</strong>
                {pricing && <> · client rate {formatRatePerMinute(clientRateCents(inbound.perMinuteCents, pricing))}</>}</li>
              {outbound && <li>Outbound calls: <strong>{formatRatePerMinute(outbound.perMinuteCents)}</strong></li>}
              {sms && <li>SMS: <strong>{formatCents(sms.perMinuteCents)} per message</strong></li>}
            </ul>
          ) : (
            <p className="muted">No rate is configured for this country yet — Setup pending.</p>
          )}
        </div>
      </div>

      <h3>Top up wallet</h3>
      <div className="cta-row" role="group" aria-label="Top-up amount">
        {TOPUP_DENOMINATIONS_CENTS.map((cents) => (
          <button
            key={cents}
            type="button"
            className={topupCents === cents ? 'btn primary' : 'btn'}
            disabled={busy}
            onClick={() => setTopupCents(cents)}
          >
            {formatCents(cents)}
          </button>
        ))}
      </div>
      {realMode ? (
        <div className="cta-row">
          <button type="button" className="btn primary" disabled={busy || unavailable || loading} onClick={() => void cardTopup()}>
            Top up {formatCents(topupCents)} by card
          </button>
          <button type="button" className="btn" disabled={busy || unavailable || loading} onClick={() => void manualTopup()}>
            Request manual top-up (bank transfer)
          </button>
        </div>
      ) : (
        <p className="muted">
          Demo mode: top-ups disabled{demoSample ? ' and the sample balance above is not real money' : ` and the balance stays ${formatCents(0)}`}.
          Live: card/bank top-up, credited after verification.
        </p>
      )}
      {billing && billing.topupRequests.length > 5 && (
        <p className="muted small">Latest 5 of {billing.topupRequests.length} top-up requests:</p>
      )}
      {billing && billing.topupRequests.length > 0 && (
        <ul className="list">
          {billing.topupRequests.slice(0, 5).map((r) => (
            <li key={r.id} className="client-row">
              <span>Top-up {formatCents(r.amountCents)} · {r.method} · {r.createdAt}</span>
              <span className="tag">{topupStatusLabel(r.status)}</span>
            </li>
          ))}
        </ul>
      )}

      <h3>Buy a phone number</h3>
      <div className="form-grid">
        <label>Country
          <select value={country} onChange={(e) => setCountry(e.target.value)} aria-label="Buy number country">
            {COUNTRIES.map((c) => <option key={c.name} value={c.name}>{c.name} ({c.dial})</option>)}
          </select>
        </label>
        <label>Agent / client
          <select
            value={selectedAgent?.id ?? ''}
            onChange={(e) => setAgentId(e.target.value)}
            aria-label="Buy number agent"
            disabled={eligibleAgents.length === 0}
          >
            {eligibleAgents.length === 0 && <option value="">No voice agent yet</option>}
            {eligibleAgents.map((a) => {
              const client = clients.find((c) => c.id === a.clientId);
              return <option key={a.id} value={a.id}>{a.name}{client ? ` — ${client.businessName}` : ''}</option>;
            })}
          </select>
        </label>
      </div>
      <p className="muted">
        {inbound
          ? <>{country} number: <strong>{formatCents(inbound.numberRentCents)}/month</strong> rent
            + <strong>{formatRatePerMinute(inbound.perMinuteCents)}</strong> inbound
            {outbound && <>, <strong>{formatRatePerMinute(outbound.perMinuteCents)}</strong> outbound</>},
            from your wallet{selectedAgent ? <> for {selectedAgent.name}{selectedClient ? ` (${selectedClient.businessName})` : ''}</> : ''}.
            First month charged at purchase.</>
          : 'No rate is configured for this country yet.'}
      </p>
      <button type="button" className="btn primary buy-number-btn" disabled title="Telephony provider is not connected yet">
        Buy number — Setup pending
      </button>
      <p className="muted small">
        Purchase opens when telephony connects. Nothing is bought or charged until then, and no request is recorded on this screen — to ask for a number setup, use the Phone Numbers tab.
      </p>

      {billing && billing.numbers.length > 0 && (
        <>
          <h3>Your numbers ({billing.numbers.length})</h3>
          <ul className="list">
            {billing.numbers.map((n) => (
              <li key={n.id} className="client-row">
                <div className="client-main">
                  <strong>{n.e164}</strong>{' '}
                  <span className="tag">{ownedNumberStatusLabel(n.billingStatus, n.status)}</span>
                  <div className="muted small">
                    {n.monthlyRentCents != null && <>Rent {formatCents(n.monthlyRentCents)}/month</>}
                    {n.clientRentCents != null && <> · client rent {formatCents(n.clientRentCents)}/month</>}
                    {n.nextRenewalAt && n.billingStatus !== 'released' && n.billingStatus !== 'inactive' && n.status !== 'released' && <> · renews {n.nextRenewalAt}</>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>Your client pricing (markup)</h3>
      <p className="muted">
        Your client prices. Wallet is debited at base rate; the difference is your margin. Blank = markup %, all blank = base rate.
      </p>
      <div className="form-grid">
        <label>Client price per minute ($)
          <input type="number" min="0" step="0.01" value={clientPerMinute}
            disabled={busy} onChange={(e) => { pricingTypedRef.current = true; setClientPerMinute(e.target.value); }} placeholder="e.g. 0.10" />
        </label>
        <label>Client number rent ($/month)
          <input type="number" min="0" step="0.5" value={clientRent}
            disabled={busy} onChange={(e) => { pricingTypedRef.current = true; setClientRent(e.target.value); }} placeholder="e.g. 10" />
        </label>
        <label>Or markup over base rate (%)
          <input type="number" min="0" max="1000" step="1" value={markup}
            disabled={busy} onChange={(e) => { pricingTypedRef.current = true; setMarkup(e.target.value); }} placeholder="e.g. 100" />
        </label>
      </div>
      {pricingErr && <p className="err feedback-banner" role="alert">{pricingErr}</p>}
      {pricingMsg && <p className="ok feedback-banner" role="status">{pricingMsg}</p>}
      <button type="button" className="btn" disabled={busy || unavailable || loading} onClick={() => void savePricing()}>
        Save client pricing
      </button>

      <h3>Usage &amp; wallet history</h3>
      {!realMode && demoSample ? (
        <ul className="list">
          {DEMO_WALLET_LEDGER.map((t) => (
            <li key={t.id} className="client-row">
              <div className="client-main">
                <strong>{t.label}</strong>
                <div className="muted small">{t.at} · balance after {formatCents(t.balanceAfterCents)}</div>
              </div>
              <span>{t.amountCents >= 0 ? '+' : ''}{formatCents(t.amountCents)}</span>
            </li>
          ))}
        </ul>
      ) : billing && billing.transactions.length > 0 ? (
        <ul className="list">
          {billing.transactions.map((t) => (
            <li key={t.id} className="client-row">
              <div className="client-main">
                <strong>{walletKindLabel(t.kind)}</strong>
                <div className="muted small">{t.createdAt} · balance after {formatCents(t.balanceAfterCents)}</div>
              </div>
              <span>{t.amountCents >= 0 ? '+' : ''}{formatCents(t.amountCents)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">
          {realMode
            ? 'No wallet activity yet.'
            : 'Demo mode: no transactions.'}
        </p>
      )}
    </div>
  );
}

// ---------- Owner: base rates editor ----------

interface RateDraft {
  countryCode: string;
  direction: PhoneRate['direction'];
  perMinute: string; // dollars
  rent: string; // dollars
  active: boolean;
}

function toDraft(r: PhoneRate): RateDraft {
  return {
    countryCode: r.countryCode,
    direction: r.direction,
    perMinute: (r.perMinuteCents / 100).toFixed(2),
    rent: (r.numberRentCents / 100).toFixed(2),
    active: r.active,
  };
}

export function OwnerPhoneRatesEditor({ realMode }: { realMode: boolean }) {
  const [drafts, setDrafts] = useState<RateDraft[]>(() => DEMO_PHONE_RATES.map(toDraft));
  const [unavailable, setUnavailable] = useState(false);
  // Until the saved rates land, the form shows seed defaults:
  // Save used to be live in that window and could overwrite the
  // owner's real rates with the demo seeds, and typed edits were
  // silently replaced when the load arrived.
  const [loadingRates, setLoadingRates] = useState(realMode);
  const [newCountry, setNewCountry] = useState('+44');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!realMode) { setLoadingRates(false); return; }
    let live = true;
    setLoadingRates(true);
    loadAllPhoneRates()
      .then(({ rates, unavailable: missing }) => {
        if (!live) return;
        setUnavailable(missing);
        if (rates.length > 0) setDrafts(rates.map(toDraft));
      })
      .catch(() => { if (live) setUnavailable(true); })
      .finally(() => { if (live) setLoadingRates(false); });
    return () => { live = false; };
  }, [realMode]);

  function patch(index: number, change: Partial<RateDraft>) {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...change } : d)));
  }

  function addCountry() {
    if (loadingRates) return;
    const code = newCountry.trim();
    if (!/^\+\d{1,5}$/.test(code)) {
      setErr('Enter a dial code like +44 or +971.');
      return;
    }
    if (drafts.some((d) => d.countryCode === code)) {
      setErr(`Rates for ${code} already exist — edit those rows.`);
      return;
    }
    setErr('');
    const base = drafts.filter((d) => d.countryCode === '*');
    const rows: RateDraft[] = (['inbound', 'outbound', 'sms'] as const).map((direction) => {
      const fallback = base.find((d) => d.direction === direction);
      return {
        countryCode: code,
        direction,
        perMinute: fallback?.perMinute ?? '0.05',
        rent: fallback?.rent ?? '5.00',
        active: true,
      };
    });
    setDrafts((prev) => [...prev, ...rows]);
    setNewCountry('');
    setMsg(`Rates for ${code} added below — review them, then Save phone rates.`);
  }

  async function saveAll() {
    if (busyRef.current || loadingRates) return;
    setMsg(''); setErr('');
    const draftsIssue = phoneRateDraftsIssue(drafts);
    if (draftsIssue) {
      setErr(draftsIssue);
      return;
    }
    const rates: PhoneRate[] = [];
    for (const d of drafts) {
      const perMinute = Number(d.perMinute);
      const rent = Number(d.rent);
      rates.push({
        countryCode: d.countryCode,
        direction: d.direction,
        perMinuteCents: Math.round(perMinute * 100),
        numberRentCents: Math.round(rent * 100),
        active: d.active,
      });
    }
    if (!realMode) {
      setMsg('Demo mode: rates are preview-only, not saved.');
      return;
    }
    busyRef.current = true;
    setBusy(true);
    let saved = 0;
    try {
      for (const rate of rates) {
        const { error } = await savePhoneRate(rate);
        if (error) {
          // Earlier rows in this loop DID save — say so, or the owner
          // re-checks every rate thinking none landed.
          setErr(`Rates partly saved (${saved} of ${rates.length}) before an error: ${error} Fix and save again to finish.`);
          return;
        }
        saved += 1;
      }
      setMsg('Phone rates saved.');
    } catch {
      setErr(`Rates partly saved (${saved} of ${rates.length}) before the connection failed. Check your connection and save again to finish.`);
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <h3>Phone billing base rates (USD)</h3>
      <p className="muted">
        Seller wallet charges: number rent + per-minute calls (per SMS). <strong>*</strong> = default; add a dial-code row (e.g. +44) per country.
      </p>
      {unavailable && (
        <p className="err">
          Rate storage unavailable (database update DELTA #19 pending) — showing seed defaults.
        </p>
      )}
      {loadingRates && <p className="muted">Loading saved rates…</p>}
      {drafts.map((d, i) => (
        <div className="form-grid" key={`${d.countryCode}-${d.direction}`}>
          <label>Country / direction
            <input value={`${d.countryCode === '*' ? '* (default)' : d.countryCode} · ${d.direction}`} readOnly />
          </label>
          <label>{d.direction === 'sms' ? 'Price per SMS ($)' : 'Price per minute ($)'}
            <input type="number" min="0" step="0.01" value={d.perMinute} disabled={busy || loadingRates}
              onChange={(e) => patch(i, { perMinute: e.target.value })} />
          </label>
          <label>Number rent ($/month)
            <input type="number" min="0" step="0.5" value={d.rent} disabled={busy || loadingRates}
              onChange={(e) => patch(i, { rent: e.target.value })} />
          </label>
          <label>Active
            <select value={d.active ? 'yes' : 'no'} disabled={busy || loadingRates} onChange={(e) => patch(i, { active: e.target.value === 'yes' })}>
              <option value="yes">Active</option>
              <option value="no">Inactive</option>
            </select>
          </label>
        </div>
      ))}
      <div className="cta-row">
        <input value={newCountry} disabled={busy || loadingRates} onChange={(e) => setNewCountry(e.target.value)}
          aria-label="New country dial code" placeholder="+44" style={{ maxWidth: 120 }} />
        <button type="button" className="btn" disabled={busy || loadingRates} onClick={addCountry}>Add country rates</button>
        <button type="button" className="btn primary" disabled={busy || unavailable || loadingRates} onClick={() => void saveAll()}>
          {busy ? 'Saving…' : 'Save phone rates'}
        </button>
      </div>
      {err && <p className="err feedback-banner" role="alert">{err}</p>}
      {msg && <p className="ok feedback-banner" role="status">{msg}</p>}
    </>
  );
}
