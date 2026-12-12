/** Billing currency is locked to USD (Wasif, 2026-12-12) — shown, not chosen. */
export default function CurrencySelect({ label = 'Currency' }: {
  value?: string;
  onChange?: (code: string) => void;
  label?: string;
}) {
  return (
    <label>{label}
      <select value="USD" disabled aria-label={label}>
        <option value="USD">USD — US Dollar ($)</option>
      </select>
    </label>
  );
}
