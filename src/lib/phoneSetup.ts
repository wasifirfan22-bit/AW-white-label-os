// Pure validation + labelling for phone-number setup requests
// (Phone Numbers tab). No imports, no I/O — unit-tested directly.
//
// Honesty rules baked in here:
// * A setup is a REQUEST. Nothing in this module claims a number is
//   working, reserved or connected.
// * "Connected" is rendered only for the DB status 'connected', which
//   only a verified live connection may set (the seller UI cannot).
// * A SIP password is never accepted, stored or returned — username only.

export type PhoneSetupKindLike = 'new' | 'forwarding' | 'sip';
export type PhoneSetupStatusLike =
  | 'setup_pending' | 'in_progress' | 'connected' | 'rejected' | 'cancelled';

export interface PhoneSetupInput {
  kind: PhoneSetupKindLike;
  agentId: string;
  /** Agent type of the selected agent, when known. Chat-only agents
   *  cannot answer phone calls, so they are rejected here and excluded
   *  from the picker in the UI. */
  agentType?: string;
  country: string;
  /** Dial code of the selected country, e.g. '+44'. When known, an
   *  existing/SIP number must start with it. */
  dialCode?: string;
  existingNumber?: string;
  sipHost?: string;
  sipUsername?: string;
}

export interface PhoneSetupLike {
  kind: string;
  agentId: string;
  country?: string;
  existingNumber?: string;
  status?: string;
}

export interface PhoneSetupValidation {
  ok: boolean;
  errors: string[];
  /** Normalised values to save (only meaningful when ok). */
  normalized: {
    existingNumber: string;
    sipHost: string;
    sipUsername: string;
  };
}

/** Strip spaces, brackets, dashes and dots; turn a leading 00 into +. */
export function normalizePhoneNumber(raw: string): string {
  const trimmed = (raw ?? '').trim();
  // "+44 (0)20 ..." is how UK numbers are commonly written: the (0)
  // is a trunk marker, not a dialled digit. Keeping it saved
  // +44020... — a number that cannot be connected.
  const compact = trimmed.replace(/\(0\)/g, '').replace(/[\s().-]/g, '');
  if (compact.startsWith('00')) return `+${compact.slice(2)}`;
  return compact;
}

export interface NumberValidation {
  ok: boolean;
  normalized: string;
  error: string;
}

/**
 * An existing/SIP number must be international format: a leading +,
 * then 7–15 digits (E.164 bounds), first digit non-zero. When the
 * selected country's dial code is known the number must start with it,
 * so a UK number cannot be saved under a US country selection.
 */
export function validateInternationalNumber(raw: string, dialCode?: string): NumberValidation {
  const normalized = normalizePhoneNumber(raw ?? '');
  if (!normalized) {
    return { ok: false, normalized, error: 'Enter the phone number in international format, e.g. +44 20 7946 0958.' };
  }
  if (/[A-Za-z]/.test(normalized)) {
    return { ok: false, normalized, error: 'The phone number must contain digits only (plus a leading +).' };
  }
  if (!normalized.startsWith('+')) {
    return {
      ok: false,
      normalized,
      error: 'Use international format with a leading + and country code, e.g. +44 20 7946 0958 — a local number starting with 0 cannot be connected.',
    };
  }
  const digits = normalized.slice(1);
  if (!/^[1-9]\d{6,14}$/.test(digits)) {
    return { ok: false, normalized, error: 'That does not look like a complete international number (7–15 digits after the +).' };
  }
  // Placeholder/example numbers must not save as a setup request:
  // the example in the messages above (+44 20 7946 0958, a reserved
  // fictional UK number), the reserved fictional NANP range
  // (+1 xxx 555 01xx), the Pakistani example (+92 300 1234567),
  // all-same-digit and straight-run sequences. A request recorded
  // against one of these can never be connected.
  if (/^(\d)\1+$/.test(digits)
    || digits === '442079460958'
    || /^1\d{3}55501\d{2}$/.test(digits)
    || (digits.startsWith('92') && /(?:1234567|7654321)$/.test(digits))
    || '123456789012345'.startsWith(digits)
    || '987654321098765'.startsWith(digits)) {
    return { ok: false, normalized, error: 'That number looks like an example placeholder — enter the real number that should ring the agent.' };
  }
  const dial = (dialCode ?? '').trim();
  if (dial && dial.startsWith('+')) {
    if (!normalized.startsWith(dial)) {
      return {
        ok: false,
        normalized,
        error: `This number does not start with ${dial}, the dial code for the selected country. Check the country selection or the number.`,
      };
    }
    if (normalized.length - dial.length < 5) {
      return { ok: false, normalized, error: 'That number looks too short for the selected country — check the digits after the country code.' };
    }
  }
  return { ok: true, normalized, error: '' };
}

const SIP_HOST_RE =
  /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+(:\d{1,5})?$/;

/** SIP host must be a hostname (labels + a dot), optionally with :port.
 *  No scheme, no path, no spaces, no password ever. */
export function normalizeSipHost(raw: string): string {
  return (raw ?? '').trim().toLowerCase().replace(/\/+$/, '');
}

export function isValidSipHost(raw: string): boolean {
  const host = normalizeSipHost(raw);
  if (!host || host.length > 253) return false;
  if (/[\s/@]/.test(host)) return false;
  if (!SIP_HOST_RE.test(host)) return false;
  const portMatch = host.match(/:(\d{1,5})$/);
  if (portMatch) {
    const port = Number(portMatch[1]);
    if (port < 1 || port > 65535) return false;
  }
  // Final label (TLD) must contain a letter — rejects bare IPv4-ish input
  // being dressed up as a provider domain, and all-numeric hosts.
  const hostname = host.replace(/:\d{1,5}$/, '');
  const tld = hostname.split('.').pop() ?? '';
  return /[a-z]/.test(tld);
}

/** Same kind + agent + number (or kind + agent + country for a new
 *  number) already requested and not cancelled/rejected = duplicate. */
export function isDuplicatePhoneSetup(
  input: PhoneSetupInput,
  normalizedNumber: string,
  existing: PhoneSetupLike[],
): boolean {
  return existing.some((s) => {
    if (s.status === 'cancelled' || s.status === 'rejected') return false;
    if (s.kind !== input.kind || s.agentId !== input.agentId) return false;
    if (input.kind === 'new') {
      return (s.country ?? '').trim().toLowerCase() === input.country.trim().toLowerCase();
    }
    return normalizePhoneNumber(s.existingNumber ?? '') === normalizedNumber && normalizedNumber !== '';
  });
}

export function validatePhoneSetup(
  input: PhoneSetupInput,
  existing: PhoneSetupLike[] = [],
): PhoneSetupValidation {
  const errors: string[] = [];
  const normalized = { existingNumber: '', sipHost: '', sipUsername: '' };

  // Runtime junk kind (hand-edited row / stale caller) used to skip
  // every number/host check below and save as a valid request.
  if (input.kind !== 'new' && input.kind !== 'forwarding' && input.kind !== 'sip') {
    errors.push('Choose how this number should be set up — a new number, forwarding, or SIP.');
  }

  if (!input.agentId) {
    errors.push('Choose an agent first — a number request must belong to an agent. Create a voice or voice + chatbot agent if none is listed.');
  } else if (input.agentType === 'chat') {
    errors.push('That agent is chatbot-only and cannot answer phone calls. Choose a voice or voice + chatbot agent.');
  }
  if (!input.country.trim()) {
    errors.push('Choose a country.');
  }

  if (input.kind === 'forwarding' || input.kind === 'sip') {
    const num = validateInternationalNumber(input.existingNumber ?? '', input.dialCode);
    normalized.existingNumber = num.normalized;
    if (!num.ok) errors.push(num.error);
  }

  if (input.kind === 'sip') {
    normalized.sipHost = normalizeSipHost(input.sipHost ?? '');
    if (!isValidSipHost(input.sipHost ?? '')) {
      errors.push('Enter a valid SIP host / domain, e.g. sip.yourprovider.com (no https://, no spaces).');
    }
    normalized.sipUsername = (input.sipUsername ?? '').trim();
    if (!normalized.sipUsername) {
      errors.push('Enter the SIP username — it is saved with the request so the trunk can be set up. Never enter a SIP password here.');
    } else if (/[\s:/\\<>"'`\u0000-\u001f\u007f]/.test(normalized.sipUsername) || normalized.sipUsername.length > 128) {
      // A colon means "user:password" was pasted — a SIP password is
      // never accepted or stored here, so reject instead of saving
      // it. Control characters / markup brackets are never part of
      // a real SIP username either and only corrupt the saved row.
      errors.push('The SIP username must be a single value with no spaces, colon or slash (max 128 characters) — username only, never the password.');
    }
  }

  if (errors.length === 0 && isDuplicatePhoneSetup(input, normalized.existingNumber, existing)) {
    errors.push(
      input.kind === 'new'
        ? 'A new-number request for this agent and country is already recorded — no need to request it again.'
        : 'This number is already recorded for this agent with the same setup type — no need to save it again.',
    );
  }

  return { ok: errors.length === 0, errors, normalized };
}

/** Only the DB status 'connected' may render as Connected. */
export function phoneSetupStatusLabel(status: string | undefined): string {
  switch (status) {
    case 'connected':
      return 'Connected';
    case 'in_progress':
      return 'Setup in progress';
    case 'rejected':
      return 'Rejected';
    case 'cancelled':
      return 'Cancelled';
    default:
      return 'Setup pending';
  }
}

export function phoneSetupKindLabel(kind: string): string {
  switch (kind) {
    case 'new':
      return 'New number request';
    case 'forwarding':
      return 'Existing number (forwarding)';
    case 'sip':
      return 'SIP / BYON';
    default:
      return 'Number setup';
  }
}

export interface PhoneSetupSummaryInput extends PhoneSetupLike {
  sipHost?: string;
  sipUsername?: string;
}

/** One structured line for a saved setup row. The agent name is looked
 *  up live by the caller so renames/deletes show honestly. */
export function phoneSetupSummary(setup: PhoneSetupSummaryInput, agentName: string): string {
  const parts = [phoneSetupKindLabel(setup.kind)];
  if (setup.country) parts.push(setup.country);
  if (setup.existingNumber) parts.push(setup.existingNumber);
  if (setup.sipHost) parts.push(`via ${setup.sipHost}`);
  if (setup.sipUsername) parts.push(`user ${setup.sipUsername}`);
  parts.push(`→ ${agentName || 'agent removed'}`);
  parts.push(phoneSetupStatusLabel(setup.status));
  return parts.join(' · ');
}
