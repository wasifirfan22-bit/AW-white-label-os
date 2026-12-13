// Built-in Dialer (Studio header / Agents list).
// Dials the agent's test call simulation for now — clearly labelled as a
// test call. Live phone calls are Setup pending until telephony provider keys are connected.

import { useState } from 'react';

interface Props {
  businessName: string;
  defaultNumber: string; // client phone; may be '—' when unknown
  onStartCall: () => void; // opens the test-call simulation
  onClose: () => void;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];

function digitsOf(v: string): string {
  return v.replace(/[^0-9*#]/g, '');
}

export default function Dialer({ businessName, defaultNumber, onStartCall, onClose }: Props) {
  const [number, setNumber] = useState(() => digitsOf(defaultNumber));
  const canCall = number.replace(/[^0-9]/g, '').length >= 7;

  return (
    <div className="dialer-overlay" role="dialog" aria-label={`Dialer — ${businessName}`}>
      <div className="dialer-card">
        <div className="client-row">
          <div>
            <strong>Dialer</strong>
            <div className="muted small">{businessName} · Test call simulation</div>
          </div>
          <button className="btn small ghost" onClick={onClose} aria-label="Close dialer">✕</button>
        </div>
        <div className="dialer-display" aria-label="Number to call">{number || 'Enter a number'}</div>
        <div className="dialer-keys">
          {KEYS.map((k) => (
            <button key={k} type="button" className="dialer-key" onClick={() => setNumber((n) => (n.length < 15 ? n + k : n))} aria-label={`Dial ${k}`}>
              {k}
            </button>
          ))}
        </div>
        <div className="cta-row">
          <button
            type="button"
            className="btn primary big dialer-call"
            disabled={!canCall}
            onClick={onStartCall}
          >
            Call
          </button>
          <button type="button" className="btn" disabled={!number} onClick={() => setNumber((n) => n.slice(0, -1))}>
            ⌫ Delete
          </button>
        </div>
        <p className="muted small">
          This starts the agent&apos;s test-call simulation — not a real phone call. Live calls
          are Setup pending until telephony provider keys are connected and a real number is assigned.
        </p>
      </div>
    </div>
  );
}
