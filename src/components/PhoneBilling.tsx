import { useEffect, useState } from 'react';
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
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');
  // Seller markup form (dollars in the inputs, cents in the DB).
  const [clientPerMinute, setClientPerMinute] = useState('');
  const [clientRent, setClientRent] = useState('');
  const [markup, setMarkup] = useState('');

  useEffect(() => {
    if (!realMode) return;
    let live = true;
    loadPhoneBilling()
      .then((state) => {
        if (!live) return;
        setBilling(state);
        if (state.pricing) {
          setClientPerMinute(
            state.pricing.clientPerMinuteCents != null
              ? (state.pricing.clientPerMinuteCents / 100).toFixed(2)
              : '',
          );
          setClientRent(
            state.pricing.clientNumberRentCents != null
              ? (state.pricing.clientNumberRentCents / 100).toFixed(2)
              : '',
          );
          setMarkup(state.pricing.markupPercent != null ? String(state.pricing.markupPercent) : '');
        }
      })
      .catch((e) => {
        if (live) setLoadError(e instanceof Error ? e.message : 'Wallet could not be loaded.');
      });
    return () => { live = false; };
  }, [realMode]);

  const unavailable = realMode && (billing?.unavailable ?? false);
  const balanceCents = realMode ? (billing?.balanceCents ?? 0) : demoSample ? DEMO_WALLET_BALANCE_CENTS : 0;
  const rates: PhoneRate[] = realMode && billing && billing.rates.length > 0
    ? billing.rates
    : DEMO_PHONE_RATES;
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
    setMsg(''); setErr(''); setBusy(true);
    try {
      const result = await startCardTopup(topupCents);
      if (result.url) {
        window.location.href = result.url;
        return;
      }
      if (result.setupPending) {
        setMsg(
          `Card top-up is Setup pending — card payments are not connected on the server yet, so nothing was charged and your balance is unchanged. Your ${formatCents(topupCents)} top-up request is recorded as pending; pay manually (bank transfer) and the balance is credited after verification.`,
        );
      } else {
        setErr(result.error ?? 'Card top-up could not be started.');
      }
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function manualTopup() {
    setMsg(''); setErr(''); setBusy(true);
    try {
      const { request, error } = await createTopupRequest(topupCents, 'manual');
      if (error || !request) {
        setErr(error ?? 'Top-up request could not be recorded.');
        return;
      }
      setMsg(
        `Manual top-up request recorded (${formatCents(request.amountCents)}, pending). Pay by bank transfer using the platform payment details, then message support with the receipt — your wallet is credited only after the payment is verified. Balance is unchanged until then.`,
      );
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  async function savePricing() {
    setMsg(''); setErr('');
    const toCents = (v: string): number | null => {
      if (!v.trim()) return null;
      const n = Number(v);
      return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : NaN;
    };
    const perMinute = toCents(clientPerMinute);
    const rent = toCents(clientRent);
    const markupNum = markup.trim() ? Number(markup) : null;
    if (Number.isNaN(perMinute) || Number.isNaN(rent)
      || (markupNum !== null && (!Number.isInteger(markupNum) || markupNum < 0 || markupNum > 1000))) {
      setErr('Enter valid non-negative amounts (markup is a whole percent, 0–1000), or leave a field blank to use the base rate.');
      return;
    }
    if (!realMode) {
      setMsg('Demo mode: client pricing is shown for preview only and is not saved. In your live account it saves to your seller pricing and applies to every call charge.');
      return;
    }
    setBusy(true);
    try {
      const { error } = await saveSellerPhonePricing({
        clientPerMinuteCents: perMinute,
        clientNumberRentCents: rent,
        markupPercent: markupNum,
      });
      if (error) {
        setErr(`Client pricing could not be saved: ${error}`);
        return;
      }
      setMsg('Client pricing saved. New call charges use these rates; your wallet is still debited at the platform base rate.');
      await refresh();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="card wide">
      <h2>Phone wallet &amp; per-minute billing</h2>
      <p className="muted">
        Buy a number once (monthly rent from your wallet), then pay per billed minute for calls
        and per SMS. Top up the wallet first — calls pause automatically at a $0.00 balance.
      </p>
      {unavailable && (
        <p className="err">
          Wallet storage is not available yet (database update pending), so balances and top-ups
          cannot be shown or recorded right now. Rates below are the platform defaults for preview.
        </p>
      )}
      {loadError && <p className="err">Wallet could not be loaded: {loadError}</p>}
      {warning && !unavailable && <p className="err">{warning}</p>}

      <div className="form-grid">
        <div>
          <div className="muted small">Wallet balance{realMode ? '' : demoSample ? ' (sample)' : ' (demo)'}</div>
          <div style={{ fontSize: 28, fontWeight: 700 }}>{formatCents(balanceCents)}</div>
          {inbound && (
            <div className="muted small">
              Covers about {minutesCovered(balanceCents, inbound.perMinuteCents)} inbound minutes
              at {formatRatePerMinute(inbound.perMinuteCents)}.
            </div>
          )}
        </div>
        <div>
          <div className="muted small">Rates for {country} ({dial}){realMode && billing && billing.rates.length > 0 ? '' : ' — platform defaults'}</div>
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
            onClick={() => setTopupCents(cents)}
          >
            {formatCents(cents)}
          </button>
        ))}
      </div>
      {realMode ? (
        <div className="cta-row">
          <button type="button" className="btn primary" disabled={busy || unavailable} onClick={() => void cardTopup()}>
            Top up {formatCents(topupCents)} by card
          </button>
          <button type="button" className="btn" disabled={busy || unavailable} onClick={() => void manualTopup()}>
            Request manual top-up (bank transfer)
          </button>
        </div>
      ) : (
        <p className="muted">
          Demo mode: top-ups are disabled{demoSample ? ' and the sample balance above is not real money' : ` and the balance stays ${formatCents(0)}`}. In your live
          account you top up by card or bank transfer and the wallet is credited after payment
          verification — never before.
        </p>
      )}
      {billing && billing.topupRequests.length > 0 && (
        <ul className="list">
          {billing.topupRequests.slice(0, 5).map((r) => (
            <li key={r.id} className="client-row">
              <span>Top-up {formatCents(r.amountCents)} · {r.method} · {r.createdAt}</span>
              <span className="tag">{r.status === 'paid' ? 'Paid' : r.status === 'cancelled' ? 'Cancelled' : 'Pending verification'}</span>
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
          ? <>A {country} number costs <strong>{formatCents(inbound.numberRentCents)}/month</strong> rent
            plus <strong>{formatRatePerMinute(inbound.perMinuteCents)}</strong> inbound
            {outbound && <>, <strong>{formatRatePerMinute(outbound.perMinuteCents)}</strong> outbound</>},
            debited from your wallet{selectedAgent ? <> for {selectedAgent.name}{selectedClient ? ` (${selectedClient.businessName})` : ''}</> : ''}.
            The first month&apos;s rent is charged when the number is bought.</>
          : 'No rate is configured for this country yet.'}
      </p>
      <button type="button" className="btn primary buy-number-btn" disabled title="Telephony provider is not connected yet">
        Buy number — Setup pending
      </button>
      <p className="muted small">
        Number purchase opens when the telephony provider is connected on the server. Until then
        no number is bought, reserved or charged — record a setup request below and it is
        completed when telephony goes live.
      </p>

      {billing && billing.numbers.length > 0 && (
        <>
          <h3>Your numbers ({billing.numbers.length})</h3>
          <ul className="list">
            {billing.numbers.map((n) => (
              <li key={n.id} className="client-row">
                <div className="client-main">
                  <strong>{n.e164}</strong>{' '}
                  <span className="tag">{n.billingStatus === 'active' ? 'Active' : n.billingStatus === 'past_due' ? 'Past due' : n.status}</span>
                  <div className="muted small">
                    {n.monthlyRentCents != null && <>Rent {formatCents(n.monthlyRentCents)}/month</>}
                    {n.clientRentCents != null && <> · client rent {formatCents(n.clientRentCents)}/month</>}
                    {n.nextRenewalAt && <> · renews {n.nextRenewalAt}</>}
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <h3>Your client pricing (markup)</h3>
      <p className="muted">
        What you charge your clients per minute and per number. Your wallet is debited at the
        platform base rate; the difference is your margin. Leave a field blank to use the markup
        percent, or leave all blank to charge the base rate.
      </p>
      <div className="form-grid">
        <label>Client price per minute ($)
          <input type="number" min="0" step="0.01" value={clientPerMinute}
            onChange={(e) => setClientPerMinute(e.target.value)} placeholder="e.g. 0.10" />
        </label>
        <label>Client number rent ($/month)
          <input type="number" min="0" step="0.5" value={clientRent}
            onChange={(e) => setClientRent(e.target.value)} placeholder="e.g. 10" />
        </label>
        <label>Or markup over base rate (%)
          <input type="number" min="0" max="1000" step="1" value={markup}
            onChange={(e) => setMarkup(e.target.value)} placeholder="e.g. 100" />
        </label>
      </div>
      <button type="button" className="btn" disabled={busy || unavailable} onClick={() => void savePricing()}>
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
            ? 'No wallet activity yet. Top-ups, number rent, call minutes and SMS charges will appear here with the balance after each entry.'
            : 'Demo mode: no transactions. Real top-ups, rent and per-minute charges appear here in your live account.'}
        </p>
      )}
      {err && <p className="err">{err}</p>}
      {msg && <p className="ok">{msg}</p>}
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
  const [newCountry, setNewCountry] = useState('+44');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [err, setErr] = useState('');

  useEffect(() => {
    if (!realMode) return;
    let live = true;
    loadAllPhoneRates()
      .then(({ rates, unavailable: missing }) => {
        if (!live) return;
        setUnavailable(missing);
        if (rates.length > 0) setDrafts(rates.map(toDraft));
      })
      .catch(() => { if (live) setUnavailable(true); });
    return () => { live = false; };
  }, [realMode]);

  function patch(index: number, change: Partial<RateDraft>) {
    setDrafts((prev) => prev.map((d, i) => (i === index ? { ...d, ...change } : d)));
  }

  function addCountry() {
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
  }

  async function saveAll() {
    setMsg(''); setErr('');
    const rates: PhoneRate[] = [];
    for (const d of drafts) {
      const perMinute = Number(d.perMinute);
      const rent = Number(d.rent);
      if (!Number.isFinite(perMinute) || perMinute < 0 || !Number.isFinite(rent) || rent < 0) {
        setErr(`Invalid amount on the ${d.countryCode} ${d.direction} row — amounts must be $0 or more.`);
        return;
      }
      rates.push({
        countryCode: d.countryCode,
        direction: d.direction,
        perMinuteCents: Math.round(perMinute * 100),
        numberRentCents: Math.round(rent * 100),
        active: d.active,
      });
    }
    if (!realMode) {
      setMsg('Demo mode: rates are preview-only here. In the live owner account they save to phone_rates and every seller wallet charge uses them.');
      return;
    }
    setBusy(true);
    try {
      for (const rate of rates) {
        const { error } = await savePhoneRate(rate);
        if (error) {
          setErr(`Rates could not be saved: ${error}`);
          return;
        }
      }
      setMsg('Phone rates saved. Seller dashboards and call/SMS charges now use these base rates.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h3>Phone billing base rates (USD)</h3>
      <p className="muted">
        What sellers pay from their wallet: monthly number rent plus per-minute call charges
        (per message for SMS). <strong>*</strong> is the default rate for every country; add a
        dial-code row (e.g. +44) to price a country differently. Sellers set their own client
        markup on top of these base rates.
      </p>
      {unavailable && (
        <p className="err">
          Rate storage is not available yet (database update DELTA #19 pending) — showing the
          seed defaults. Saving works once that update has run.
        </p>
      )}
      {drafts.map((d, i) => (
        <div className="form-grid" key={`${d.countryCode}-${d.direction}`}>
          <label>Country / direction
            <input value={`${d.countryCode === '*' ? '* (default)' : d.countryCode} · ${d.direction}`} readOnly />
          </label>
          <label>{d.direction === 'sms' ? 'Price per SMS ($)' : 'Price per minute ($)'}
            <input type="number" min="0" step="0.01" value={d.perMinute}
              onChange={(e) => patch(i, { perMinute: e.target.value })} />
          </label>
          <label>Number rent ($/month)
            <input type="number" min="0" step="0.5" value={d.rent}
              onChange={(e) => patch(i, { rent: e.target.value })} />
          </label>
          <label>Active
            <select value={d.active ? 'yes' : 'no'} onChange={(e) => patch(i, { active: e.target.value === 'yes' })}>
              <option value="yes">Active</option>
              <option value="no">Inactive</option>
            </select>
          </label>
        </div>
      ))}
      <div className="cta-row">
        <input value={newCountry} onChange={(e) => setNewCountry(e.target.value)}
          aria-label="New country dial code" placeholder="+44" style={{ maxWidth: 120 }} />
        <button type="button" className="btn" onClick={addCountry}>Add country rates</button>
        <button type="button" className="btn primary" disabled={busy} onClick={() => void saveAll()}>
          {busy ? 'Saving…' : 'Save phone rates'}
        </button>
      </div>
      {err && <p className="err">{err}</p>}
      {msg && <p className="ok">{msg}</p>}
    </>
  );
}
