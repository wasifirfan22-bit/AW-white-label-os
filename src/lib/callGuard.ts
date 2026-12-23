// Pure helpers for the test-call voice surface (TestCall + Dialer).
// Kept side-effect free so the lifecycle rules are unit-testable.

// Agent Studio offers English/Spanish/French/German/Arabic/Urdu/Hindi.
// Recognition and TTS must follow the agent's configured language —
// forcing en-US made non-English agents unintelligible on a test call.
const SPEECH_LANGS: Record<string, string> = {
  english: 'en-US',
  spanish: 'es-ES',
  french: 'fr-FR',
  german: 'de-DE',
  arabic: 'ar-SA',
  urdu: 'ur-PK',
  hindi: 'hi-IN',
};

/**
 * BCP-47 tag for recognition/TTS. Script in the spoken text wins over the
 * configured language: an English agent replying in Urdu script (the brain
 * mirrors the caller) must be read by an Urdu voice, not spelled out by an
 * English one. Urdu-specific letters (ٹ ڈ ڑ ے ھ) distinguish Urdu from
 * Arabic; plain Arabic script falls back to Arabic unless the agent is
 * configured for Urdu.
 */
export function speechLangFor(agentLanguage: string | undefined, text?: string): string {
  if (text) {
    if (/[\u0679\u0688\u0691\u06D2\u06BE]/.test(text)) return 'ur-PK';
    if (/[\u0600-\u06FF]/.test(text)) {
      return /urdu/i.test(agentLanguage || '') ? 'ur-PK' : 'ar-SA';
    }
    if (/[\u0900-\u097F]/.test(text)) return 'hi-IN';
  }
  const key = (typeof agentLanguage === 'string' ? agentLanguage : '').trim().toLowerCase();
  if (SPEECH_LANGS[key]) return SPEECH_LANGS[key];
  // Tolerate labels like "Urdu (Pakistan)" / "English+Urdu mix".
  for (const [name, tag] of Object.entries(SPEECH_LANGS)) {
    if (key.includes(name)) return tag;
  }
  return 'en-US';
}

/**
 * Sanitise dialer input: one optional leading +, then digits, star or hash, capped
 * at 15 dialled characters (ITU E.164 max) plus the +. Pasted numbers
 * like "+92 300-1234567" keep their country-code marker instead of
 * silently losing it.
 */
export function sanitizeDialNumber(value: string): string {
  const trimmed = (typeof value === 'string' ? value : '').trim();
  const plus = trimmed.startsWith('+') ? '+' : '';
  const rest = trimmed.replace(/[^0-9*#]/g, '').slice(0, 15);
  return plus + rest;
}

export function canDial(value: string): boolean {
  return (typeof value === 'string' ? value : '').replace(/[^0-9]/g, '').length >= 7;
}

/**
 * The number the seller dialled in the Dialer, safe to show on the
 * test-call screen: sanitised, and '' unless it is a dialable number
 * (so a missing/short value never renders as a fake dialled number).
 * Display only — it is the number dialled in a browser simulation, not
 * a caller, and must never be stored as a call record's caller number.
 */
export function dialledNumberLabel(value: string | undefined): string {
  if (!value || typeof value !== 'string') return '';
  const clean = sanitizeDialNumber(value);
  return canDial(clean) ? clean : '';
}
