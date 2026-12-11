import { CURRENCIES } from '../lib/config';

/** Currency picker used wherever money is entered or billed. */
export default function CurrencySelect({ value, onChange, label = 'Currency' }: {
  value: string;
  onChange: (code: string) => void;
  label?: string;
}) {
  return (
    <label>{label}
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
        {CURRENCIES.map((c) => (
          <option key={c.code} value={c.code}>{c.code} — {c.label} ({c.symbol.trim()})</option>
        ))}
      </select>
    </label>
  );
}
