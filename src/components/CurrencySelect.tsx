import { useId } from 'react';

/** Billing currency is locked to USD (Wasif, 2026-12-12) — shown, not chosen. */
export default function CurrencySelect({ label = 'Currency' }: {
  value?: string;
  onChange?: (code: string) => void;
  label?: string;
}) {
  const hintId = useId();
  return (
    <label>{label}
      <select value="USD" disabled aria-label={label} aria-describedby={hintId}>
        <option value="USD">USD — US Dollar ($)</option>
      </select>
      {/* A greyed-out select with no reason reads as broken; say why. */}
      <span id={hintId} className="muted small">Billing is in USD — no currency choice needed.</span>
    </label>
  );
}
