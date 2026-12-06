import { useState } from 'react';
import type { AppState, PlatformSettings } from '../lib/types';
import { PLATFORM_NAME } from '../lib/config';

interface Props {
  state: AppState;
  onSaveSettings: (s: PlatformSettings) => void;
  onToggleSeller: (sellerId: string) => void;
  onBack: () => void;
}

export default function OwnerDashboard({ state, onSaveSettings, onToggleSeller, onBack }: Props) {
  const accent = state.brand.accent;
  const [fee, setFee] = useState(String(state.settings.yearlyFeePkr));
  const [foundingFee, setFoundingFee] = useState(
    state.settings.foundingFeePkr === null ? '' : String(state.settings.foundingFeePkr),
  );
  const [foundingLabel, setFoundingLabel] = useState(state.settings.foundingLabel);
  const [phonePrice, setPhonePrice] = useState(String(state.settings.phonePriceUsd));
  const [domainPrice, setDomainPrice] = useState(String(state.settings.domainPriceUsd));
  const [msg, setMsg] = useState('');

  function save() {
    onSaveSettings({
      yearlyFeePkr: Math.max(0, Number(fee) || 0),
      foundingFeePkr: foundingFee.trim() === '' ? null : Math.max(0, Number(foundingFee) || 0),
      foundingLabel: foundingLabel.trim() || 'Founding seller offer',
      phonePriceUsd: Math.max(0, Number(phonePrice) || 0),
      domainPriceUsd: Math.max(0, Number(domainPrice) || 0),
    });
    setMsg('Settings save ho gayi. Landing page par nayi fee abhi se dikhegi — landing khol kar check karein.');
  }

  const effectiveFee = state.settings.foundingFeePkr ?? state.settings.yearlyFeePkr;

  return (
    <div className="dash">
      <header className="dash-head">
        <div className="brand-row">
          <img src="/logo.svg" alt="logo" className="logo" />
          <div>
            <strong>Platform Owner — Wasif</strong>
            <div className="small light">{PLATFORM_NAME} · Owner dashboard (demo) · fee aur sellers yahan se control hote hain</div>
          </div>
        </div>
        <button className="btn light-btn" onClick={onBack}>Landing par wapas</button>
      </header>

      <div className="card wide">
        <h2>Platform Settings — seller fee</h2>
        <p className="fee-note">
          Wasif: ye fee tum apne hisaab se badal sakte ho — Afaq 99,900 le raha hai, hamari fee us se kam rakhi hai.
        </p>
        <div className="form-grid">
          <label>Seller yearly fee (PKR)
            <input type="number" min="0" value={fee} onChange={(e) => setFee(e.target.value)} />
          </label>
          <label>Founding / discount fee (PKR, khaali = koi discount nahi)
            <input type="number" min="0" value={foundingFee} onChange={(e) => setFoundingFee(e.target.value)} placeholder="Masalan 49900" />
          </label>
          <label>Founding offer ka label
            <input value={foundingLabel} onChange={(e) => setFoundingLabel(e.target.value)} />
          </label>
          <label>Phone number price ($/month)
            <input type="number" min="0" step="0.5" value={phonePrice} onChange={(e) => setPhonePrice(e.target.value)} />
          </label>
          <label>Custom domain price ($/month)
            <input type="number" min="0" step="0.5" value={domainPrice} onChange={(e) => setDomainPrice(e.target.value)} />
          </label>
        </div>
        <p className="muted">
          Landing par abhi ye dikh raha hai: <strong>PKR {effectiveFee.toLocaleString()}/year</strong>
          {state.settings.foundingFeePkr !== null && <> ({state.settings.foundingLabel}, asal fee PKR {state.settings.yearlyFeePkr.toLocaleString()})</>}
          {' '}· Phone ${state.settings.phonePriceUsd}/month · Domain ${state.settings.domainPriceUsd}/month
        </p>
        <button className="btn primary" onClick={save}>Settings save karein</button>
        {msg && <p className="ok">{msg}</p>}
        <p className="muted small">Demo mein settings isi browser mein save hoti hain. Supabase lagne par yehi settings platform_settings table se aayengi — landing hamesha wahi fee dikhayegi jo yahan set hai.</p>
      </div>

      <div className="card wide">
        <h2>Platform Leads ({state.platformLeads.length})</h2>
        <p className="muted">Ye leads landing page ke Live Demo Agent se aati hain — visitor naam aur WhatsApp number deta hai. Demo lead par "Demo" tag hai.</p>
        {state.platformLeads.length === 0 ? (
          <p className="muted">Abhi koi platform lead nahi. Landing par demo agent se naam+number dein to yahan nazar aayegi.</p>
        ) : (
          <ul className="list">
            {state.platformLeads.map((l) => (
              <li key={l.id} className="client-row">
                <div className="client-main">
                  <strong>{l.name}</strong> {l.demo && <span className="tag">Demo</span>}
                  <div className="muted small">{l.phone} · {l.at}</div>
                  <div className="small">{l.interest}</div>
                </div>
                <div className="row-actions">
                  <a className="btn small primary" href={`https://wa.me/${l.phone.replace(/^0/, '92').replace(/\D/g, '')}`} target="_blank" rel="noreferrer">WhatsApp karein</a>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="card wide">
        <h2>Sellers ({state.sellers.length})</h2>
        <ul className="list">
          {state.sellers.map((s) => (
            <li key={s.id} className="client-row">
              <div className="client-main">
                <strong>{s.name}</strong> {s.demo && <span className="tag">Demo</span>}{' '}
                <span className="tag">{s.status === 'active' ? 'Active' : 'Suspended'}</span>
                <div className="muted">{s.email} · joined {s.joinedAt} · clients: {s.clientCountDemo} (demo count)</div>
              </div>
              <button className="btn small" onClick={() => onToggleSeller(s.id)}>
                {s.status === 'active' ? 'Suspend karein' : 'Activate karein'}
              </button>
            </li>
          ))}
        </ul>
        <p className="muted small">Suspend karne se seller ka account band ho jata hai (Phase 2 mein asal login par asar hoga; demo mein status yahan save hota hai).</p>
      </div>
    </div>
  );
}
