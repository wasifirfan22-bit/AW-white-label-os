// Built-in Dialer (Studio header / Agents list).
// Dials the agent's test call simulation for now — clearly labelled as a
// test call. Live phone calls are Setup pending until telephony provider keys are connected.

import { useRef, useState } from 'react';
import { useModalFocus } from '../lib/useModalFocus';
import { canDial, sanitizeDialNumber } from '../lib/callGuard';

interface Props {
  businessName: string;
  defaultNumber: string; // client phone; may be '—' when unknown
  onStartCall: (number: string) => void; // opens the test-call simulation for this dialled number
  onClose: () => void;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

export default function Dialer({ businessName, defaultNumber, onStartCall, onClose }: Props) {
  const [number, setNumber] = useState(() => sanitizeDialNumber(defaultNumber));
  // * / # are keypad symbols, not a phone number: "*******1234567"
  // used to enable Call for a USSD-style string.
  const canCall = canDial(number) && /^\+?\d+$/.test(number);
  // One start per dialer open: a double-click / held Enter must not fire
  // onStartCall twice before the parent unmounts this dialog.
  const startedRef = useRef(false);
  function startCall() {
    if (!canCall || startedRef.current) return;
    startedRef.current = true;
    onStartCall(number);
  }
  // Escape = Close, focus trapped inside, returned to the opener.
  const dialerRef = useModalFocus<HTMLDivElement>(true, onClose);

  return (
    <div className="dialer-overlay" role="dialog" aria-modal="true" aria-label={`Dialer — ${businessName}`} ref={dialerRef} tabIndex={-1}>
      <div className="dialer-card">
        <div className="client-row">
          {/* A long unbroken business name must wrap inside the
              360px card instead of pushing the close button out. */}
          <div style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
            <strong>Dialer</strong>
            <div className="muted small">{businessName} · Test call simulation</div>
          </div>
          <button className="btn small ghost" onClick={onClose} aria-label="Close dialer">✕</button>
        </div>
        <input
          className="dialer-display"
          style={{ width: '100%', minWidth: 0, boxSizing: 'border-box' }}
          value={number}
          onChange={(e) => setNumber(sanitizeDialNumber(e.target.value))}
          onKeyDown={(e) => { if (e.key === 'Enter' && canCall) startCall(); }}
          placeholder="Enter a number"
          aria-label="Number to call"
          data-modal-initial-focus
          inputMode="tel"
          autoComplete="tel"
        />
        <div className="dialer-keys">
          {KEYS.map((k) => (
            <button key={k} type="button" className="dialer-key" onClick={() => setNumber((n) => sanitizeDialNumber(n + k))} aria-label={`Dial ${k}`}>
              {k}
            </button>
          ))}
          <button
            type="button"
            className="dialer-key"
            style={{ gridColumn: '1 / -1', padding: '8px 0', fontSize: 15 }}
            disabled={number.startsWith('+')}
            onClick={() => setNumber((n) => sanitizeDialNumber(`+${n}`))}
            aria-label="Add country code plus"
          >
            + country code
          </button>
        </div>
        <div className="cta-row">
          <button
            type="button"
            className="btn primary big dialer-call"
            disabled={!canCall}
            onClick={startCall}
          >
            Call
          </button>
          <button type="button" className="btn" disabled={!number} onClick={() => setNumber((n) => n.slice(0, -1))}>
            ⌫ Delete
          </button>
        </div>
        {number && !canCall && (
          <p className="muted small">{/[*#]/.test(number)
            ? 'Remove the * / # symbols — enter a phone number to start the test call.'
            : 'Enter at least 7 digits to start the test call.'}</p>
        )}
        <p className="muted small">
          This starts the agent&apos;s test-call simulation — not a real phone call. Live calls
          are Setup pending until telephony provider keys are connected and a real number is assigned.
        </p>
      </div>
    </div>
  );
}
