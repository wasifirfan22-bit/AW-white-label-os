// Booking helpers (Batch 6, Step 6): turn the appointment an agent
// collected (chat widget or test call) into a real booking row. Pure
// functions, so they are unit-tested in /tmp/b6_step6.test.ts.
//
// Structured appointment datetime (overnight Wave 6): the visitor's
// free-text appointment ("tomorrow at 4 pm") is also parsed — at the
// moment it is collected, never later — into an ISO instant +
// timezone (parseAppointmentDateTime below), persisted as
// bookings.appointment_at / appointment_timezone (delta17). The free
// text is always kept exactly as said. Anything ambiguous stays
// free-text only: a wrong structured time is worse than none.
//
// Calendar export (overnight Wave 5, batch C): buildBookingIcs /
// googleCalendarUrl produce an "add to calendar" file/link the seller
// opens themselves. This is NOT live calendar sync — no OAuth, nothing
// is written to anyone's calendar by the platform. Live sync stays
// Phase 2 and the UI must keep saying so.
import type { Booking } from './types';

/** The appointment the caller gave, if any — `appointment` first, then
 *  the older `reservation` field name. */
export function appointmentFromCollected(collected?: Record<string, string>): string | undefined {
  // A blank/whitespace or non-string value is no appointment at all —
  // it used to create a 'booked' row with an empty appointment text.
  for (const value of [collected?.appointment, collected?.reservation]) {
    if (typeof value === 'string' && value.trim()) return value;
  }
  return undefined;
}

/** Build a booking from collected data, or null when no appointment was
 *  given (then the lead stays a lead — no fake booking is created). */
export function buildBookingFromCollected(args: {
  leadId: string;
  clientId: string;
  agentId: string;
  name: string;
  phone: string;
  collected?: Record<string, string>;
  source: 'chat_widget' | 'test_call';
  /** The agent's IANA timezone — the visitor's date/time is read in it. */
  timezone?: string;
  /** Collection moment relative dates ("tomorrow") are read against. */
  now?: Date;
}): Omit<Booking, 'id' | 'demo' | 'at'> | null {
  const appointment = appointmentFromCollected(args?.collected);
  // Blank lead/client/agent ids created an orphan 'booked' row no
  // portal or calendar could ever attribute; an unknown source is
  // corrupt data, not a booking channel.
  const usableId = (v: unknown) => typeof v === 'string' && v.trim() !== '';
  if (!appointment || !usableId(args.leadId) || !usableId(args.clientId)
    || !usableId(args.agentId)
    || (args.source !== 'chat_widget' && args.source !== 'test_call')) return null;
  const parsed = parseAppointmentDateTime(appointment, {
    timezone: args.timezone,
    now: args.now,
  });
  // Past booking reject: a parsed instant that has already passed is
  // not a booking (the lead still saves; collection validation asks
  // for a future time before it gets here).
  if (parsed && new Date(parsed.appointmentAt).getTime() <= (args.now ?? new Date()).getTime()) {
    return null;
  }
  return {
    leadId: args.leadId,
    clientId: args.clientId,
    agentId: args.agentId,
    name: typeof args.name === 'string' ? args.name : '',
    phone: typeof args.phone === 'string' ? args.phone : '',
    service: typeof args.collected?.service === 'string' ? args.collected.service : '',
    appointment,
    appointmentAt: parsed?.appointmentAt ?? null,
    appointmentTimezone: parsed?.timezone ?? null,
    status: 'booked',
    source: args.source,
  };
}

// ---------- structured appointment datetime parser ----------

export interface ParsedAppointment {
  /** Start instant, ISO 8601 UTC (e.g. "2026-12-14T11:00:00.000Z"). */
  appointmentAt: string;
  /** IANA timezone the visitor's wall time was read in. */
  timezone: string;
}

export interface ParseAppointmentOptions {
  /** Moment relative dates are read against. Default: right now. */
  now?: Date;
  /**
   * IANA timezone to read the visitor's date/time in — callers pass the
   * agent's timezone. Missing/invalid falls back to this device's
   * timezone (then UTC); the timezone actually used is always returned
   * and stored, so the reading is never silently assumed later.
   */
  timezone?: string;
}

interface Ymd { year: number; month: number; day: number }
interface WallTime { hour: number; minute: number; second: number }

const MONTHS: Record<string, number> = {
  january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3,
  april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7,
  august: 8, aug: 8, september: 9, sep: 9, sept: 9, october: 10,
  oct: 10, november: 11, nov: 11, december: 12, dec: 12,
};
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const WEEKDAYS: Record<string, number> = {
  sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2,
  wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4,
  friday: 5, fri: 5, saturday: 6, sat: 6,
};
const WEEKDAY_RE = Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length).join('|');

/** The timezone if it is a real IANA name, else null. */
export function validTimezone(timezone?: string | null): string | null {
  const tz = timezone?.trim();
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
}

function resolveTimezone(timezone?: string): string {
  return validTimezone(timezone)
    ?? validTimezone(Intl.DateTimeFormat().resolvedOptions().timeZone)
    ?? 'UTC';
}

function isValidYmd({ year, month, day }: Ymd): boolean {
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1
    && d.getUTCDate() === day;
}

function addDays(ymd: Ymd, days: number): Ymd {
  const d = new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day + days));
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

function compareYmd(a: Ymd, b: Ymd): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

function weekdayOf(ymd: Ymd): number {
  return new Date(Date.UTC(ymd.year, ymd.month - 1, ymd.day)).getUTCDay();
}

/** Calendar date + wall time of an instant in a timezone. */
function zonedParts(date: Date, timezone: string): Ymd & WallTime {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: timezone,
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  return {
    year: get('year'), month: get('month'), day: get('day'),
    hour: get('hour') % 24, minute: get('minute'), second: get('second'),
  };
}

/**
 * Wall time in a timezone -> UTC instant, or null when that wall time
 * does not exist (spring-forward gap) or happens twice (fall-back
 * fold): both are ambiguous, so the booking stays free-text rather
 * than guessing which instant the visitor meant.
 */
function wallTimeToUtc(ymd: Ymd, time: WallTime, timezone: string): Date | null {
  const guess = Date.UTC(ymd.year, ymd.month - 1, ymd.day, time.hour, time.minute, time.second);
  const candidates = new Set<number>();
  for (const sample of [guess - 2 * 86_400_000, guess, guess + 2 * 86_400_000]) {
    const p = zonedParts(new Date(sample), timezone);
    const offset = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
      - Math.floor(sample / 1000) * 1000;
    const candidate = guess - offset;
    const back = zonedParts(new Date(candidate), timezone);
    if (back.year === ymd.year && back.month === ymd.month && back.day === ymd.day
      && back.hour === time.hour && back.minute === time.minute
      && back.second === time.second) {
      candidates.add(candidate);
    }
  }
  if (candidates.size !== 1) return null;
  return new Date([...candidates][0]);
}

interface ExtractedTime {
  time: WallTime | null;
  ambiguous: boolean;
  /** A valid Roman Urdu "baje" time was found (gates peer/hafta below). */
  urduTime: boolean;
}

// Roman Urdu day parts act as the am/pm marker for a "baje" time:
// subah (morning), dopahar (afternoon), shaam/sham (evening), raat
// (night). The resulting wall hour must also sit inside the day part's
// sane window, otherwise the phrase is rejected rather than guessed:
// subah 12 (midnight?), shaam 12, raat 12 (00:00 next day — messy),
// raat 1 (which side of midnight?), dopahar 11, shaam 10 all reject.
// Windows on the resulting hour: subah 1-11, dopahar 12-17,
// shaam 15-21, raat 19-23. So dopahar 12 = 12:00, shaam 4 = 16:00,
// raat 9 = 21:00, and "paune 12 raat" = 23:45 while "saade 12 raat"
// (00:30 next day) rejects.
const URDU_DAYPARTS: Record<string, { pm: boolean; minHour: number; maxHour: number }> = {
  subah: { pm: false, minHour: 1, maxHour: 11 },
  dopahar: { pm: true, minHour: 12, maxHour: 17 },
  shaam: { pm: true, minHour: 15, maxHour: 21 },
  raat: { pm: true, minHour: 19, maxHour: 23 },
};
const URDU_DAYPART_RE = 'subah|dopahar|shaam|sham|raat';

// Spelled clock times (gap-hunt 2026-12-23m): voice visitors say
// "four thirty pm" / "kal shaam chaar baje", not digits — those
// parsed to null and the field was re-asked forever. Only
// unambiguous forms read: English needs am/pm, Roman Urdu needs a
// day part, exactly like the digit forms. A bare "four thirty" or
// "chaar baje" still rejects — am/pm is never guessed.
const EN_HOUR_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
  eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const EN_MINUTE_WORDS: Record<string, number> = {
  five: 5, ten: 10, fifteen: 15, twenty: 20, 'twenty-five': 25,
  'twenty five': 25, thirty: 30, 'thirty-five': 35, 'thirty five': 35,
  forty: 40, 'forty-five': 45, 'forty five': 45, fifty: 50,
  'fifty-five': 55, 'fifty five': 55,
};
const URDU_HOUR_WORDS: Record<string, number> = {
  ek: 1, aik: 1, do: 2, teen: 3, chaar: 4, char: 4, paanch: 5,
  panch: 5, chhe: 6, chhay: 6, chay: 6, saat: 7, aath: 8, nau: 9,
  das: 10, gyarah: 11, gyara: 11, baarah: 12, bara: 12,
};
// English day parts act as the am/pm marker the same way
// (gap-hunt 2026-12-23o): "four in the evening", "eight at night",
// "seven in the morning" are exact times, not vague ones. Same
// sane-window rule as the Roman Urdu parts above — the resulting
// hour must sit inside the part's window, otherwise the phrase
// rejects instead of guessing: morning 1-11, afternoon 12-17,
// evening 15-21, night 19-23. So "twelve in the morning" (midnight
// or noon?), "twelve at night" (which day?), "ten in the evening"
// and "one at night" all re-ask, while "four in the morning" is
// plainly 04:00. A day part that conflicts with an am/pm marker
// ("four am in the evening") rejects too.
const EN_DAYPARTS: Record<string, { pm: boolean; minHour: number; maxHour: number }> = {
  morning: { pm: false, minHour: 1, maxHour: 11 },
  afternoon: { pm: true, minHour: 12, maxHour: 17 },
  evening: { pm: true, minHour: 15, maxHour: 21 },
  night: { pm: true, minHour: 19, maxHour: 23 },
};
// Trailing phrase: "in the morning/afternoon/evening" / "at night".
const EN_DAYPART_PHRASE = String.raw`(?:in\s+the\s+(morning|afternoon|evening)|at\s+(night))`;
const EN_HOUR_RE = Object.keys(EN_HOUR_WORDS).join('|');
const EN_MINUTE_RE = Object.keys(EN_MINUTE_WORDS)
  .sort((a, b) => b.length - a.length).join('|');
const URDU_HOUR_RE = Object.keys(URDU_HOUR_WORDS)
  .sort((a, b) => b.length - a.length).join('|');

/** Every clock time in the text; distinct or ambiguous times reject. */
function extractTime(text: string): ExtractedTime {
  // A range ("between 4 and 5 pm", "4-5 pm", "shaam 4 se 5 baje") or a
  // choice ("shaam 4 ya 5 baje") is a window/option, not a start.
  if (new RegExp(`\\bbetween\\s+(?:\\d{1,2}(?::\\d{2})?|${EN_HOUR_RE})\\s+and\\s+(?:\\d{1,2}|${EN_HOUR_RE})`, 'i').test(text)
    || new RegExp(`\\b(?:${EN_HOUR_RE})\\s*(?:[-–—]|to|or)\\s*(?:${EN_HOUR_RE})(?:\\s*[ap]\\.?m\\.?\\b|\\s+${EN_DAYPART_PHRASE}\\b)`, 'i').test(text)
    || new RegExp(`\\b\\d{1,2}(?::\\d{2})?\\s*(?:[-–—]|to|or)\\s*\\d{1,2}(?::\\d{2})?\\s+${EN_DAYPART_PHRASE}\\b`, 'i').test(text)
    || /\b\d{1,2}(?::\d{2})?\s+or\s+\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?\b/i.test(text)
    || new RegExp(`\\b(?:${URDU_HOUR_RE})\\s+(?:se|ya)\\s+(?:(?:${URDU_DAYPART_RE})\\s+)?(?:(?:saade|paune)\\s+)?(?:\\d{1,2}|${URDU_HOUR_RE})\\s*baje\\b`, 'i').test(text)
    || /\b\d{1,2}(?::\d{2})?\s*[-–—]\s*\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?\b/i.test(text)
    || /\b\d{1,2}:\d{2}\s*[-–—]\s*\d{1,2}:\d{2}\b/.test(text)
    || new RegExp(
      `\\b(?:(?:saade|paune)\\s+)?\\d{1,2}(?:[:.]\\d{2})?\\s*(?:se|ya|[-–—])\\s*`
      + `(?:(?:${URDU_DAYPART_RE})\\s+(?:ke\\s+|ko\\s+)?)?`
      + `(?:(?:saade|paune)\\s+)?\\d{1,2}(?:[:.]\\d{2})?\\s*baje\\b`,
      'i',
    ).test(text)) {
    return { time: null, ambiguous: true, urduTime: false };
  }
  const found = new Map<string, WallTime>();
  // A day part immediately followed by am/pm ("four in the evening
  // am") is a malformed/conflicting marker — never read half of it.
  let ambiguous = new RegExp(`\\b${EN_DAYPART_PHRASE}\\s+[ap]\\.?m\\.?\\b`, 'i').test(text);
  let urduTime = false;

  // Roman Urdu "baje" times first, then mask their spans so the English
  // scan below does not re-read "4:30 baje shaam" as a bare (ambiguous)
  // "4:30". Forms: "[daypart] [ke/ko] [saade|paune] H[:MM] baje
  // [daypart]" — the day part may sit before or after, but one is
  // required: a bare "4 baje" is am-or-pm ambiguous and rejects.
  // "saade H baje" = H:30, "paune H baje" = (H-1):45.
  const urduRe = new RegExp(
    `\\b(?:(${URDU_DAYPART_RE})\\s+(?:ke\\s+|ko\\s+)?)?`
    + `(?:(saade|paune)\\s+)?(\\d{1,2})(?:[:.](\\d{2}))?\\s*baje\\b`
    + `(?:\\s+(${URDU_DAYPART_RE})\\b)?`,
    'gi',
  );
  const masked = text.split('');
  const handleUrdu = (
    index: number, length: number, leadRaw: string | undefined,
    trailRaw: string | undefined, fractionRaw: string | undefined,
    hour12: number, minuteText: string | undefined,
  ) => {
    for (let i = index; i < index + length; i += 1) masked[i] = ' ';
    const norm = (word?: string) => (word?.toLowerCase() === 'sham' ? 'shaam' : word?.toLowerCase());
    const lead = norm(leadRaw);
    const trail = norm(trailRaw);
    const fraction = fractionRaw?.toLowerCase();
    if (!lead && !trail) { ambiguous = true; return; } // "4 baje": am or pm?
    if (lead && trail && lead !== trail) { ambiguous = true; return; }
    if (fraction && minuteText) { ambiguous = true; return; } // "saade 4:30 baje"
    const minute = fraction === 'saade' ? 30 : fraction === 'paune' ? 45
      : minuteText ? Number(minuteText) : 0;
    if (hour12 < 1 || hour12 > 12 || minute > 59) { ambiguous = true; return; }
    const part = URDU_DAYPARTS[(lead ?? trail)!];
    let hour: number;
    if (fraction === 'paune' && hour12 === 12) {
      // "paune 12" is a quarter to twelve: 11:45 subah, 23:45 raat.
      hour = part.pm ? 23 : 11;
    } else {
      hour = (hour12 % 12) + (part.pm ? 12 : 0) - (fraction === 'paune' ? 1 : 0);
    }
    if (hour < part.minHour || hour > part.maxHour) { ambiguous = true; return; }
    const time = { hour, minute, second: 0 };
    found.set(`${time.hour}:${time.minute}:${time.second}`, time);
    urduTime = true;
  };
  for (const m of text.matchAll(urduRe)) {
    handleUrdu(m.index, m[0].length, m[1], m[5], m[2], Number(m[3]), m[4]);
  }
  // Spelled Roman Urdu hour: "kal shaam chaar baje", "saade chaar
  // baje shaam", "paune paanch baje shaam" — same day-part rule.
  const urduSpelledRe = new RegExp(
    `\\b(?:(${URDU_DAYPART_RE})\\s+(?:ke\\s+|ko\\s+)?)?`
    + `(?:(saade|paune)\\s+)?(${URDU_HOUR_RE})\\s*baje\\b`
    + `(?:\\s+(${URDU_DAYPART_RE})\\b)?`,
    'gi',
  );
  for (const m of text.matchAll(urduSpelledRe)) {
    handleUrdu(m.index, m[0].length, m[1], m[4], m[2],
      URDU_HOUR_WORDS[m[3].toLowerCase()], undefined);
  }
  let rest = masked.join('');
  // A day part left over outside a baje time ("kal shaam 4 pm", "subah
  // kal 4 pm") is an unaccounted qualifier — it may agree or conflict
  // with the clock time, and either way it is not read, so reject.
  if (new RegExp(`\\b(?:${URDU_DAYPART_RE})\\b`, 'i').test(rest)) ambiguous = true;

  // Spelled English times: "four pm", "four thirty pm", "four oh
  // five pm", "four o'clock pm", "half past four pm", "quarter to
  // five pm" — and the day-part forms (2026-12-23o) "four in the
  // evening", "eight at night", "seven in the morning", digit forms
  // included ("4:30 in the evening"). The marker is am/pm, a day
  // part, or both agreeing; a day part outside its window or
  // conflicting with am/pm ("four am in the evening") rejects.
  // Masked before the digit scan and the ambiguous-spelled check.
  const spelledMasked = rest.split('');
  const addSpelled = (index: number, length: number, hour: number, minute: number) => {
    for (let i = index; i < index + length; i += 1) spelledMasked[i] = ' ';
    const time = { hour, minute, second: 0 };
    found.set(`${time.hour}:${time.minute}:${time.second}`, time);
  };
  // Resolve am/pm and/or day part to a wall hour; null = reject.
  const markerHour = (
    hour12: number, ampm: string | undefined,
    daypart: string | undefined, quarterTo = false,
  ): number | null => {
    const part = daypart ? EN_DAYPARTS[daypart.toLowerCase()] : undefined;
    if (hour12 < 1 || hour12 > 12) {
      // A 24-hour digit time with a day part ("20:00 at night") is
      // exact already; the part must still agree with it.
      if (!ampm && part && !quarterTo && hour12 >= 13 && hour12 <= 23
        && hour12 >= part.minHour && hour12 <= part.maxHour) return hour12;
      return null;
    }
    const pm = ampm ? ampm.toLowerCase() === 'p' : part!.pm;
    let base = (hour12 % 12) + (pm ? 12 : 0);
    // "quarter to twelve in the morning" targets noon (11:45) and
    // "quarter to twelve at night" targets midnight (23:45) — the
    // day part, not am/pm, names which twelve.
    if (quarterTo && hour12 === 12 && !ampm && part) {
      base = part.maxHour >= 19 ? 24 : 12;
    }
    const hour = quarterTo ? (base + 23) % 24 : base;
    if (part && (hour < part.minHour || hour > part.maxHour)) return null;
    return hour;
  };
  const addMarked = (
    index: number, length: number, hour: number | null, minute: number,
  ) => {
    if (hour === null || minute > 59) {
      for (let i = index; i < index + length; i += 1) spelledMasked[i] = ' ';
      ambiguous = true;
      return;
    }
    addSpelled(index, length, hour, minute);
  };
  // "table for four in the evening" is a party size, not 4 pm.
  const partySizeAt = (index: number) => /\b(?:table|party|guests?|people|persons?)\b[^.,;]*\bfor\s*$/i
    .test(rest.slice(Math.max(0, index - 40), index));
  // Marker suffix: "pm", "pm in the evening", or "in the evening".
  const markerSuffix = String.raw`(?:\s*([ap])\.?m\.?\b(?:\s+${EN_DAYPART_PHRASE}\b)?|\s+${EN_DAYPART_PHRASE}\b)`;
  const halfQuarterRe = new RegExp(
    `\\b(half|quarter)\\s+(past|to)\\s+(${EN_HOUR_RE})${markerSuffix}`, 'gi');
  for (const m of rest.matchAll(halfQuarterRe)) {
    const hour12 = EN_HOUR_WORDS[m[3].toLowerCase()];
    const quarterTo = m[2].toLowerCase() === 'to';
    // "quarter to five pm" = 16:45; the marker names the target
    // hour, so "quarter to twelve pm" is 11:45, not 23:45.
    addMarked(m.index, m[0].length,
      markerHour(hour12, m[4], m[5] ?? m[6] ?? m[7] ?? m[8], quarterTo),
      quarterTo ? 45 : m[1].toLowerCase() === 'half' ? 30 : 15);
  }
  rest = spelledMasked.join('');
  const spelledRe = new RegExp(
    `\\b(${EN_HOUR_RE})(?:\\s+(?:(${EN_MINUTE_RE})|oh\\s+(one|two|three|four|five|six|seven|eight|nine)|o'clock))?${markerSuffix}`,
    'gi',
  );
  for (const m of rest.matchAll(spelledRe)) {
    if (partySizeAt(m.index)) continue;
    const hour12 = EN_HOUR_WORDS[m[1].toLowerCase()];
    const minute = m[2] ? EN_MINUTE_WORDS[m[2].toLowerCase().replace(/-/g, ' ')]
      ?? EN_MINUTE_WORDS[m[2].toLowerCase()]
      : m[3] ? EN_HOUR_WORDS[m[3].toLowerCase()] : 0;
    addMarked(m.index, m[0].length,
      markerHour(hour12, m[4], m[5] ?? m[6] ?? m[7] ?? m[8]), minute);
  }
  rest = spelledMasked.join('');
  // Digit time with a day part (am/pm optional, must agree):
  // "4 in the evening", "4:30 pm in the evening", "8 at night".
  const digitDaypartRe = new RegExp(
    `\\b(\\d{1,2})(?:[:.](\\d{2}))?(?:\\s*([ap])\\.?m\\.?\\b\\s+${EN_DAYPART_PHRASE}\\b|\\s+${EN_DAYPART_PHRASE}\\b)`,
    'gi',
  );
  for (const m of rest.matchAll(digitDaypartRe)) {
    if (partySizeAt(m.index)) continue;
    addMarked(m.index, m[0].length,
      markerHour(Number(m[1]), m[3], m[4] ?? m[5] ?? m[6] ?? m[7]),
      m[2] ? Number(m[2]) : 0);
  }
  rest = spelledMasked.join('');
  // Leading day part: "tomorrow evening at four", "in the evening
  // at four thirty", "night at eight". The day part must sit right
  // before "at <hour>" — a greeting ("good evening, tomorrow at
  // four") never becomes the marker.
  const leadingDaypartRe = new RegExp(
    `\\b(?:in\\s+the\\s+(morning|afternoon|evening)|at\\s+(night)|(morning|afternoon|evening|night))\\s+at\\s+`
    + `(?:(${EN_HOUR_RE})(?:\\s+(?:(${EN_MINUTE_RE})|oh\\s+(one|two|three|four|five|six|seven|eight|nine)|o'clock))?`
    + `|(\\d{1,2})(?:[:.](\\d{2}))?)(?:\\s*([ap])\\.?m\\.?\\b)?`,
    'gi',
  );
  for (const m of rest.matchAll(leadingDaypartRe)) {
    const daypart = m[1] ?? m[2] ?? m[3];
    const hour12 = m[4] ? EN_HOUR_WORDS[m[4].toLowerCase()] : Number(m[7]);
    const minute = m[5] ? EN_MINUTE_WORDS[m[5].toLowerCase().replace(/-/g, ' ')]
      ?? EN_MINUTE_WORDS[m[5].toLowerCase()]
      : m[6] ? EN_HOUR_WORDS[m[6].toLowerCase()]
        : m[8] ? Number(m[8]) : 0;
    addMarked(m.index, m[0].length, markerHour(hour12, m[9], daypart), minute);
  }
  rest = spelledMasked.join('');
  // Spelled time with no am/pm ("tomorrow four thirty", "at four",
  // "half past four") or an impossible minute ("four sixty pm") is
  // ambiguous — reject rather than guess, even beside a valid time.
  if (new RegExp(`\\b(?:${EN_HOUR_RE})\\s+(?:${EN_MINUTE_RE}|sixty|seventy|eighty|ninety)\\b(?!\\s*[ap]\\.?m\\.?\\b)`, 'i').test(rest)
    || new RegExp(`\\b(?:half|quarter)\\s+(?:past|to)\\s+(?:${EN_HOUR_RE})\\b(?!\\s*[ap]\\.?m\\.?\\b)`, 'i').test(rest)
    || new RegExp(`\\bat\\s+(?:${EN_HOUR_RE})\\b(?!\\s+(?:${EN_MINUTE_RE}|oh|o'clock|noon|midnight)\\b)(?!\\s*[ap]\\.?m\\.?\\b)`, 'i').test(rest)
    || new RegExp(`\\b(?:${EN_HOUR_RE})\\s+[a-z]+\\s+[ap]\\.?m\\.?\\b`, 'i').test(rest)) {
    ambiguous = true;
  }

  const re = /\b(?:(noon|midnight)|(\d{1,2})(?:[:.](\d{2}))?\s*([ap])\.?m\.?|(\d{1,2}):(\d{2})(?::(\d{2}))?)\b/gi;
  for (const m of rest.matchAll(re)) {
    let time: WallTime | null = null;
    if (m[1]) {
      time = { hour: m[1].toLowerCase() === 'noon' ? 12 : 0, minute: 0, second: 0 };
    } else if (m[4]) {
      const hour12 = Number(m[2]);
      const minute = m[3] ? Number(m[3]) : 0;
      if (hour12 < 1 || hour12 > 12 || minute > 59) { ambiguous = true; continue; }
      const pm = m[4].toLowerCase() === 'p';
      time = { hour: (hour12 % 12) + (pm ? 12 : 0), minute, second: 0 };
    } else {
      const hour = Number(m[5]);
      const minute = Number(m[6]);
      const second = m[7] ? Number(m[7]) : 0;
      if (hour > 23 || minute > 59 || second > 59) { ambiguous = true; continue; }
      // "9:30" with no am/pm could be morning or evening — only 00:xx
      // and 13:xx-23:xx are unambiguous 24-hour times.
      if (hour >= 1 && hour <= 12) { ambiguous = true; continue; }
      time = { hour, minute, second };
    }
    found.set(`${time.hour}:${time.minute}:${time.second}`, time);
  }
  if (ambiguous || found.size !== 1) return { time: null, ambiguous: true, urduTime };
  return { time: [...found.values()][0], ambiguous: false, urduTime };
}

interface DateCandidate {
  ymd: Ymd | null; // null = a date was mentioned but is invalid/ambiguous
  explicitYear: boolean;
  weekday?: number; // set when the candidate came from a weekday name
}

/**
 * True when the words around an ISO datetime name a different date
 * or time than the stamp itself. Consistent duplicates ("Friday
 * 2026-12-25T16:00Z" when the 25th is a Friday) pass; anything that
 * disagrees — or a second date that cannot be read at all — rejects,
 * same as the free-text path.
 */
function isoConflictsWithRest(
  rest: string,
  instant: Date,
  timezone: string,
  today: Ymd,
): boolean {
  const zoned = zonedParts(instant, timezone);
  const sameDay = (ymd: Ymd) => compareYmd(ymd, zoned) === 0;
  // A second clock time must be the same instant.
  const { time: restTime, urduTime } = extractTime(rest);
  if (restTime) {
    const restInstant = wallTimeToUtc(zoned, restTime, timezone);
    if (!restInstant || restInstant.getTime() !== instant.getTime()) return true;
  } else if (/\b\d{1,2}(?::\d{2})?\s*[ap]\.?m\.?\b|\b(?:noon|midnight)\b|\bbaje\b/i.test(rest)) {
    return true; // a time was mentioned but could not be read exactly
  }
  // Relative days.
  for (const m of rest.matchAll(/\b(day after tomorrow|tomorrow|today|yesterday|aaj|kal|parson)\b/gi)) {
    const word = m[1].toLowerCase();
    const offset = word === 'yesterday' ? -1
      : word === 'today' || word === 'aaj' ? 0
        : word === 'tomorrow' || word === 'kal' ? 1 : 2;
    if (!sameDay(addDays(today, offset))) return true;
  }
  for (const m of rest.matchAll(/\bin\s+(\d{1,3})\s+days?\b/gi)) {
    const offset = Number(m[1]);
    if (offset < 1 || offset > 366 || !sameDay(addDays(today, offset))) return true;
  }
  // Weekday names (English, plus Roman Urdu with the peer/hafta gate).
  const weekdayRe = new RegExp(`\\b(${WEEKDAY_RE})\\b`, 'gi');
  for (const m of rest.matchAll(weekdayRe)) {
    if (WEEKDAYS[m[1].toLowerCase()] !== weekdayOf(zoned)) return true;
  }
  const URDU_WEEKDAYS: Record<string, number> = {
    peer: 1, mangal: 2, budh: 3, jumerat: 4, jumma: 5, hafta: 6,
    itwaar: 0, itwar: 0,
  };
  for (const m of rest.matchAll(/\b(peer|mangal|budh|jumerat|jumma|hafta|itwaar|itwar)\b/gi)) {
    const word = m[1].toLowerCase();
    if ((word === 'peer' || word === 'hafta') && !urduTime) continue;
    if (URDU_WEEKDAYS[word] !== weekdayOf(zoned)) return true;
  }
  // Month-name dates.
  const monthPatterns = [
    new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\.?(?:\\s*,?\\s*(\\d{4}))?\\b`, 'gi'),
    new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?\\b`, 'gi'),
  ];
  for (const [patternIndex, re] of monthPatterns.entries()) {
    for (const m of rest.matchAll(re)) {
      const day = Number(patternIndex === 0 ? m[1] : m[2]);
      const month = MONTHS[(patternIndex === 0 ? m[2] : m[1]).toLowerCase()];
      if (day !== zoned.day || month !== zoned.month) return true;
      if (m[3] && Number(m[3]) !== zoned.year) return true;
    }
  }
  // Another ISO or numeric date.
  for (const m of rest.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) {
    if (!sameDay({ year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) })) return true;
  }
  for (const m of rest.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g)) {
    const first = Number(m[1]);
    const second = Number(m[2]);
    let ymd: Ymd | null = null;
    if (first > 12 && second >= 1 && second <= 12) ymd = { year: Number(m[3]), month: second, day: first };
    else if (second > 12 && first >= 1 && first <= 12) ymd = { year: Number(m[3]), month: first, day: second };
    if (!ymd || !sameDay(ymd)) return true;
  }
  return false;
}

/**
 * Deterministic parse of a visitor's appointment words into a real
 * instant. Returns null — never a guess — unless the text carries
 * BOTH one unambiguous date and one unambiguous time:
 *
 * Dates: ISO (2026-12-20, optionally with T time and Z/offset);
 * "20 December 2026" / "December 20, 2026" (year optional: the next
 * occurrence of that month/day); numeric 20/12/2026 or 12/20/2026
 * only when one part is over 12 so the order is certain (04/05/2026
 * is rejected — day-first or month-first cannot be known); the same
 * rule without a year ("25/12 4pm" = next 25 December; "05/06" stays
 * free-text); today /
 * tomorrow / day after tomorrow / in N days; a weekday name (the
 * nearest such day, today included, rolling a week if that time has
 * already passed today) and "next <weekday>" (the first such day
 * strictly after today). "Next week" with no weekday, a bare day
 * number ("on the 15th"), and conflicting dates reject.
 *
 * Times: 4 pm / 4:30pm / 16:00 / 09:30 is rejected (am or pm?) /
 * noon / midnight. A time range rejects. Date without time and time
 * without date reject — no default hour, no default day.
 *
 * Roman Urdu (overnight Wave 7): aaj / kal / parson (today / tomorrow
 * / day after tomorrow — in an appointment being booked kal is
 * tomorrow; an explicit past qualifier like "pichle kal" rejects),
 * weekdays peer/mangal/budh/jumerat/jumma/hafta/itwaar/itwar (same
 * nearest-occurrence rule as English weekdays), and "baje" times
 * whose am/pm comes from a day part: subah / dopahar / shaam|sham /
 * raat, before or after ("kal shaam 4 baje", "kal 4:30 baje shaam"),
 * plus "saade H baje" (H:30) and "paune H baje" ((H-1):45). A bare
 * "4 baje" with no day part rejects, as do day-part/hour combos
 * outside the sane windows (see URDU_DAYPARTS). "peer" is also an
 * English word and "hafta" also means week, so those two count as
 * weekdays only alongside a valid baje time; "agle hafta" (next
 * week) and "agle <weekday>" reject as vague. Mixed English/Urdu is
 * read by the same rules: consistent duplicates ("tomorrow kal shaam
 * 4 baje") accept, conflicting dates/times reject.
 *
 * The wall time is read in opts.timezone (the agent's timezone);
 * relative dates are read against opts.now in that timezone. A wall
 * time inside a DST gap/fold rejects.
 */
export function parseAppointmentDateTime(
  appointment: string,
  opts: ParseAppointmentOptions = {},
): ParsedAppointment | null {
  return parseAppointment(appointment, opts, false);
}

/** Internal: legacy rows may only be read when the year was explicit —
 *  a relative phrase in an old row referred to when it was said, which
 *  a later reader cannot reconstruct. */
function parseAppointment(
  appointment: string,
  opts: ParseAppointmentOptions,
  requireExplicitYear: boolean,
): ParsedAppointment | null {
  if (typeof appointment !== 'string') return null;
  // Urdu-script day/time words read as their Roman Urdu equivalents
  // (gap-hunt 2026-12-23i): validateField's own Urdu example
  // "کل شام 4 بجے" was rejected by this parser, so an Urdu-script
  // visitor could never satisfy the appointment field. Urdu digits
  // fold to ASCII the same way.
  const URDU_WORDS: Record<string, string> = {
    'آج': 'aaj', 'کل': 'kal', 'پرسوں': 'parson',
    'صبح': 'subah', 'دوپہر': 'dopahar', 'شام': 'shaam', 'رات': 'raat',
    'بجے': 'baje',
    'پیر': 'peer', 'منگل': 'mangal', 'بدھ': 'budh', 'جمعرات': 'jumerat',
    'جمعہ': 'jumma', 'ہفتہ': 'hafta', 'اتوار': 'itwaar',
    // Spelled hours (2026-12-23m): "کل شام چار بجے".
    'ایک': 'ek', 'دو': 'do', 'تین': 'teen', 'چار': 'chaar',
    'پانچ': 'paanch', 'چھ': 'chhe', 'سات': 'saat', 'آٹھ': 'aath',
    'نو': 'nau', 'دس': 'das', 'گیارہ': 'gyarah', 'بارہ': 'baarah',
    'ساڑھے': 'saade', 'پونے': 'paune',
  };
  const text = appointment.trim()
    .replace(/[۰-۹]/g, (d) => String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)))
    // Longest first so دوپہر (dopahar) wins over دو (do, two).
    .replace(new RegExp(Object.keys(URDU_WORDS)
      .sort((a, b) => b.length - a.length).join('|'), 'g'),
    (w) => URDU_WORDS[w] ?? w);
  if (!text) return null;
  const now = opts.now ?? new Date();
  if (Number.isNaN(now.getTime())) return null;
  const timezone = resolveTimezone(opts.timezone);
  const today = zonedParts(now, timezone);

  // ISO datetime first: it carries its own time (and maybe offset).
  const iso = text.match(
    /\b(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2}))?(Z|[+-]\d{2}:?\d{2})?\b/i,
  );
  if (iso) {
    const ymd = { year: Number(iso[1]), month: Number(iso[2]), day: Number(iso[3]) };
    const time = { hour: Number(iso[4]), minute: Number(iso[5]), second: iso[6] ? Number(iso[6]) : 0 };
    if (!isValidYmd(ymd) || time.hour > 23 || time.minute > 59 || time.second > 59) return null;
    let instant: Date | null;
    if (iso[7]) {
      const offset = iso[7].toUpperCase() === 'Z'
        ? 'Z'
        : iso[7].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
      instant = new Date(
        `${iso[1]}-${iso[2]}-${iso[3]}T${iso[4]}:${iso[5]}:${iso[6] ?? '00'}${offset}`,
      );
      if (Number.isNaN(instant.getTime())) return null;
    } else {
      instant = wallTimeToUtc(ymd, time, timezone);
      if (!instant) return null;
    }
    // The ISO stamp must not silently win over conflicting words
    // around it ("tomorrow 2026-12-28T16:00Z", "...T16:00Z or 5 pm"):
    // a second date/time in the text has to agree with it, exactly
    // like conflicting dates/times reject in the free-text path.
    const isoAt = iso.index ?? 0;
    const rest = `${text.slice(0, isoAt)} ${text.slice(isoAt + iso[0].length)}`;
    if (isoConflictsWithRest(rest, instant, timezone, today)) return null;
    return { appointmentAt: instant.toISOString(), timezone };
  }

  const { time, urduTime } = extractTime(text);
  if (!time) return null;
  if (/\bnext week\b|\bweek after next\b/i.test(text)) return null;
  // Roman Urdu vague/past qualifiers: "agle hafta" is next week (no
  // exact day), "agle peer" is next-vs-coming Monday ambiguous,
  // "hafta baad/bhar" is a week later, and "pichle kal/parson" puts
  // kal in the past — none of these may be read as an exact date.
  if (/\b(?:agle|agla|agli)\s+(?:hafta|hafte|peer|mangal|budh|jumerat|jumma|itwaar|itwar)\b/i.test(text)
    || /\bhafta\s+(?:baad|bad|bhar)\b/i.test(text)
    || /\b(?:pichla|pichle|pichli|guzra|guzre|guzri)\s+(?:kal|parson)\b/i.test(text)) {
    return null;
  }

  const candidates: DateCandidate[] = [];

  // ISO date (time elsewhere in the text).
  for (const m of text.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) {
    const ymd = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
    candidates.push({ ymd: isValidYmd(ymd) ? ymd : null, explicitYear: true });
  }
  // Month-name dates, either order, year optional.
  const monthPatterns = [
    new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_RE})\\.?(?:\\s*,?\\s*(\\d{4}))?\\b`, 'gi'),
    new RegExp(`\\b(${MONTH_RE})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?\\b`, 'gi'),
  ];
  monthPatterns.forEach((re, patternIndex) => {
    for (const m of text.matchAll(re)) {
      const day = Number(patternIndex === 0 ? m[1] : m[2]);
      const month = MONTHS[(patternIndex === 0 ? m[2] : m[1]).toLowerCase()];
      const yearText = m[3];
      if (yearText) {
        const ymd = { year: Number(yearText), month, day };
        candidates.push({ ymd: isValidYmd(ymd) ? ymd : null, explicitYear: true });
      } else {
        // Next occurrence of this month/day (Feb 29 scans forward).
        let ymd: Ymd | null = null;
        for (let year = today.year; year <= today.year + 4 && !ymd; year += 1) {
          const candidate = { year, month, day };
          if (isValidYmd(candidate) && compareYmd(candidate, today) >= 0) ymd = candidate;
        }
        candidates.push({ ymd, explicitYear: false });
      }
    }
  });
  // Numeric dates: only when the order is certain (one part over 12),
  // or year-first. A 4-digit year is required — "20/12/26" is a guess.
  for (const m of text.matchAll(/\b(\d{4})[/.](\d{1,2})[/.](\d{1,2})\b/g)) {
    const ymd = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
    candidates.push({ ymd: isValidYmd(ymd) ? ymd : null, explicitYear: true });
  }
  for (const m of text.matchAll(/\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/g)) {
    const first = Number(m[1]);
    const second = Number(m[2]);
    const year = Number(m[3]);
    let ymd: Ymd | null = null;
    if (first > 12 && second >= 1 && second <= 12) ymd = { year, month: second, day: first };
    else if (second > 12 && first >= 1 && first <= 12) ymd = { year, month: first, day: second };
    // Both parts <= 12: day-first or month-first is unknowable.
    candidates.push({ ymd: ymd && isValidYmd(ymd) ? ymd : null, explicitYear: true });
  }
  // Numeric day/month with no year ("25/12 4pm", "12/25 shaam 4 baje",
  // gap-hunt 2026-12-22ac): only when one part is over 12 so the order
  // is certain — "05/06" stays free-text, never guessed. The next
  // occurrence of that month/day, same rule as month-name dates.
  // Slash/hyphen only: a dot form ("25.12") collides with dot times
  // ("4.30 pm"), so it is not read. The lookahead keeps this from
  // eating the front of a year form ("20/12/26" stays rejected).
  for (const m of text.matchAll(/(?<![\d/-])(\d{1,2})([/-])(\d{1,2})\b(?![/-]\d)/g)) {
    const first = Number(m[1]);
    const second = Number(m[3]);
    let day = 0;
    let month = 0;
    if (first > 12 && second >= 1 && second <= 12) { day = first; month = second; }
    else if (second > 12 && first >= 1 && first <= 12) { month = first; day = second; }
    if (!day) {
      // Slash form with both parts <= 12 (or an impossible month):
      // ambiguous/invalid — a mentioned date that cannot be read
      // poisons the parse, like the explicit-year form, instead of
      // being silently dropped. An ambiguous hyphen pair is usually a
      // range ("2-3 guests"), not a date, so it is ignored.
      if (m[2] === '/') candidates.push({ ymd: null, explicitYear: false });
      continue;
    }
    let ymd: Ymd | null = null;
    for (let year = today.year; year <= today.year + 4 && !ymd; year += 1) {
      const candidate = { year, month, day };
      if (isValidYmd(candidate) && compareYmd(candidate, today) >= 0) ymd = candidate;
    }
    candidates.push({ ymd, explicitYear: false });
  }
  // Relative days. Roman Urdu aaj/kal/parson read the same way: in an
  // appointment being booked, kal is tomorrow (a past qualifier was
  // rejected above), so it always lands on a future date like
  // "tomorrow"; aaj earlier today stays structured, like "today".
  for (const m of text.matchAll(/\b(day after tomorrow|tomorrow|today|yesterday|aaj|kal|parson)\b/gi)) {
    const word = m[1].toLowerCase();
    const offset = word === 'yesterday' ? -1
      : word === 'today' || word === 'aaj' ? 0
        : word === 'tomorrow' || word === 'kal' ? 1 : 2;
    candidates.push({ ymd: addDays(today, offset), explicitYear: false });
  }
  for (const m of text.matchAll(/\bin\s+(\d{1,3})\s+days?\b/gi)) {
    const offset = Number(m[1]);
    candidates.push({
      ymd: offset >= 1 && offset <= 366 ? addDays(today, offset) : null,
      explicitYear: false,
    });
  }
  // Weekday names: nearest such day (today included, rolling a week
  // if that time already passed today); "next <weekday>" is the first
  // such day strictly after today.
  const pushWeekday = (target: number, qualifier?: string) => {
    let delta = (target - weekdayOf(today) + 7) % 7;
    if (qualifier === 'next' && delta === 0) delta = 7;
    let ymd = addDays(today, delta);
    if (qualifier !== 'next' && delta === 0) {
      // "Friday 8 pm" said on Friday after 8 pm means next Friday.
      const instant = wallTimeToUtc(ymd, time, timezone);
      if (instant && instant.getTime() <= now.getTime()) ymd = addDays(ymd, 7);
    }
    candidates.push({ ymd, explicitYear: false, weekday: target });
  };
  const weekdayRe = new RegExp(`\\b(this|next)?\\s*(${WEEKDAY_RE})\\b`, 'gi');
  for (const m of text.matchAll(weekdayRe)) {
    pushWeekday(WEEKDAYS[m[2].toLowerCase()], m[1]?.toLowerCase());
  }
  // Roman Urdu weekdays, same nearest-occurrence rule. "peer" is also
  // an English word and "hafta" also means week, so those two count
  // only alongside a valid baje time ("peer shaam 4 baje", never
  // "peer review Friday 4 pm" or "hafta 4 pm"); "is hafta" is this
  // week, not Saturday.
  const URDU_WEEKDAYS: Record<string, number> = {
    peer: 1, mangal: 2, budh: 3, jumerat: 4, jumma: 5, hafta: 6,
    itwaar: 0, itwar: 0,
  };
  for (const m of text.matchAll(/\b(peer|mangal|budh|jumerat|jumma|hafta|itwaar|itwar)\b/gi)) {
    const word = m[1].toLowerCase();
    if ((word === 'peer' || word === 'hafta') && !urduTime) continue;
    if (word === 'hafta' && /\b(?:is|iss)\s+$/i.test(text.slice(0, m.index))) continue;
    pushWeekday(URDU_WEEKDAYS[word]);
  }

  if (candidates.length === 0) return null;
  if (candidates.some((c) => c.ymd === null)) return null;
  if (requireExplicitYear && candidates.some((c) => !c.explicitYear && c.weekday === undefined)) {
    return null;
  }
  // A weekday name alongside an explicit date ("Friday 20 December
  // 2026") is a consistency check, not a second date.
  const dated = candidates.filter((c) => c.weekday === undefined);
  const weekdayOnly = candidates.filter((c) => c.weekday !== undefined);
  let ymd: Ymd;
  if (dated.length > 0) {
    if (requireExplicitYear && dated.some((c) => !c.explicitYear)) return null;
    const distinct = new Set(dated.map((c) => `${c.ymd!.year}-${c.ymd!.month}-${c.ymd!.day}`));
    if (distinct.size !== 1) return null;
    ymd = dated[0].ymd!;
    if (weekdayOnly.some((c) => c.weekday !== weekdayOf(ymd))) return null;
  } else {
    if (requireExplicitYear) return null;
    const distinct = new Set(weekdayOnly.map((c) => `${c.ymd!.year}-${c.ymd!.month}-${c.ymd!.day}`));
    if (distinct.size !== 1) return null;
    ymd = weekdayOnly[0].ymd!;
  }

  const instant = wallTimeToUtc(ymd, time, timezone);
  return instant ? { appointmentAt: instant.toISOString(), timezone } : null;
}

/** The booking's real start instant: the structured appointmentAt
 *  when captured, else a legacy explicit-year reading of the free
 *  text (relative legacy phrases are never re-read — see above). */
export function bookingStart(booking: Booking, timezone?: string): Date | null {
  if (!booking || typeof booking !== 'object') return null;
  const structured = toValidDate(booking.appointmentAt ?? null);
  if (structured) return structured;
  const parsed = parseAppointment(
    booking.appointment,
    { timezone: timezone ?? booking.appointmentTimezone ?? undefined },
    true,
  );
  return parsed ? new Date(parsed.appointmentAt) : null;
}

/**
 * Human label for the Calendar tab, e.g. "Sun 14 Dec 2026, 4:00 pm
 * (Asia/Karachi)" — the wall time the visitor meant, in the timezone
 * it was read in. Null when no exact date/time is known; the caller
 * then shows the visitor's words as-is and says so.
 */
export function formatBookingAppointment(booking: Booking, timezone?: string): string | null {
  if (!booking || typeof booking !== 'object') return null;
  const start = bookingStart(booking, timezone);
  if (!start) return null;
  const tz = validTimezone(booking.appointmentTimezone)
    ?? validTimezone(timezone)
    ?? resolveTimezone(undefined);
  const label = new Intl.DateTimeFormat('en-GB', {
    timeZone: tz,
    weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
    hour: 'numeric', minute: '2-digit', hour12: true,
  }).format(start);
  return `${label} (${tz})`;
}

/**
 * Calendar order: upcoming appointments first (soonest first), then
 * bookings with no exact date/time (free text only, received order —
 * they still need the seller's attention), then past appointments
 * (most recent first), then cancelled bookings last. A cancelled
 * booking is not upcoming however future its date is — it used to sit
 * in "Upcoming" (or "No exact date/time") looking like an appointment
 * still to honour. Past bookings used to sit at the very top
 * because the old order was one ascending sort. `now` is injectable
 * for tests; an appointment exactly at `now` counts as upcoming.
 */
export function sortBookings(
  bookings: Booking[],
  timezoneFor?: (booking: Booking) => string | undefined,
  now: Date = new Date(),
): Booking[] {
  const { upcoming, undated, past, cancelled } = groupBookings(bookings, timezoneFor, now);
  return [...upcoming, ...undated, ...past, ...cancelled];
}

export interface BookingGroups {
  /** Exact start at/after now, soonest first. */
  upcoming: Booking[];
  /** No exact date/time captured (free text only), received order. */
  undated: Booking[];
  /** Exact start before now, most recent first. */
  past: Booking[];
  /** Cancelled, whatever their date — most recent start/received first. */
  cancelled: Booking[];
}

/** Split bookings into the Calendar tab's labelled sections. */
export function groupBookings(
  bookings: Booking[],
  timezoneFor?: (booking: Booking) => string | undefined,
  now: Date = new Date(),
): BookingGroups {
  // A corrupt `now` NaN-compared every future booking into "past".
  const nowMs = (now instanceof Date && !Number.isNaN(now.getTime()) ? now : new Date()).getTime();
  const startMs = (b: Booking) => bookingStart(b, timezoneFor?.(b))?.getTime() ?? null;
  const receivedMs = (b: Booking) => {
    const ms = Date.parse(b.at);
    return Number.isNaN(ms) ? null : ms;
  };
  const byReceivedThenName = (a: Booking, b: Booking) => {
    const aReceived = receivedMs(a);
    const bReceived = receivedMs(b);
    if (aReceived !== null && bReceived !== null && aReceived !== bReceived) {
      return aReceived - bReceived;
    }
    // Corrupt rows (null appointment/id) must sort, not crash the tab.
    return String(a.appointment ?? '').localeCompare(String(b.appointment ?? ''))
      || String(a.id ?? '').localeCompare(String(b.id ?? ''));
  };
  const upcoming: Booking[] = [];
  const undated: Booking[] = [];
  const past: Booking[] = [];
  const cancelled: Booking[] = [];
  for (const b of Array.isArray(bookings) ? bookings : []) {
    if (!b || typeof b !== 'object') continue; // corrupt row: skip, never crash the tab
    // Cancelled first: its date no longer means anything is happening,
    // so it must not claim Upcoming / needs-attention space.
    if (b.status === 'cancelled') { cancelled.push(b); continue; }
    const start = startMs(b);
    if (start === null) undated.push(b);
    else if (start >= nowMs) upcoming.push(b);
    else past.push(b);
  }
  upcoming.sort((a, b) => (startMs(a)! - startMs(b)!) || byReceivedThenName(a, b));
  past.sort((a, b) => (startMs(b)! - startMs(a)!) || byReceivedThenName(a, b));
  undated.sort(byReceivedThenName);
  // Most recent first: exact start when known, else when it arrived —
  // the cancellation the seller just made is the one they may reopen.
  const cancelledMs = (b: Booking) => startMs(b) ?? receivedMs(b) ?? 0;
  cancelled.sort((a, b) => (cancelledMs(b) - cancelledMs(a)) || byReceivedThenName(a, b));
  return { upcoming, undated, past, cancelled };
}

// ---------- calendar export (.ics + Google Calendar template link) ----------

/** Default appointment length when no usable end time is given. */
export const DEFAULT_BOOKING_DURATION_MIN = 30;

export interface BookingCalendarInput {
  /** Booking id — becomes the stable iCalendar UID. Required. */
  id: string;
  /** Explicit event title; defaults to "<service> — <name>". */
  title?: string;
  name?: string;
  phone?: string;
  service?: string;
  businessName?: string;
  description?: string;
  location?: string;
  status?: 'booked' | 'confirmed' | 'cancelled';
  /** Start instant: Date or a date string Date can parse (ISO preferred). */
  start: string | Date;
  /** End instant; missing/invalid/not-after-start falls back to duration. */
  end?: string | Date | null;
  /** Minutes; used when end is unusable. Default 30. */
  durationMin?: number;
}

interface ResolvedTimes { start: Date; end: Date }

function toValidDate(value: string | Date | null | undefined): Date | null {
  if (value == null) return null;
  // Only a date string or Date: new Date(true) is 1970 and a bare
  // number an epoch nobody recorded — both exported as real starts.
  if (!(value instanceof Date) && typeof value !== 'string') return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Null when the start is unusable — callers hide export, never guess. */
function resolveTimes(input: BookingCalendarInput): ResolvedTimes | null {
  const start = toValidDate(input.start);
  if (!start) return null;
  // ICS/Google basic format is a 4-digit year — a start outside
  // 0001-9999 would emit a malformed DTSTART, so offer no export.
  const startYear = start.getUTCFullYear();
  if (startYear < 1 || startYear > 9999) return null;
  const end = toValidDate(input.end);
  if (end && end.getTime() > start.getTime() && end.getUTCFullYear() <= 9999) {
    return { start, end };
  }
  const mins = typeof input.durationMin === 'number'
    && Number.isFinite(input.durationMin) && input.durationMin > 0
    ? input.durationMin
    : DEFAULT_BOOKING_DURATION_MIN;
  const fallbackEnd = new Date(start.getTime() + mins * 60_000);
  // An absurd duration overflows Date (DTEND:NaN...) — fall back to
  // the default length instead of emitting a broken file/link.
  if (Number.isNaN(fallbackEnd.getTime()) || fallbackEnd.getUTCFullYear() > 9999) {
    return { start, end: new Date(start.getTime() + DEFAULT_BOOKING_DURATION_MIN * 60_000) };
  }
  return { start, end: fallbackEnd };
}

const calText = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

function calendarTitle(input: BookingCalendarInput): string {
  if (calText(input.title)) return calText(input.title);
  const service = calText(input.service);
  const name = calText(input.name);
  if (service && name) return `${service} — ${name}`;
  return service || (name ? `Appointment — ${name}` : 'Appointment');
}

function calendarDescription(input: BookingCalendarInput): string {
  if (calText(input.description)) return calText(input.description);
  const lines: string[] = [];
  if (calText(input.businessName)) lines.push(`Business: ${calText(input.businessName)}`);
  if (calText(input.name)) lines.push(`Customer: ${calText(input.name)}`);
  if (calText(input.phone)) lines.push(`Phone: ${calText(input.phone)}`);
  if (calText(input.service)) lines.push(`Service: ${calText(input.service)}`);
  return lines.join('\n');
}

/**
 * Conservative parse of a booking's free-text appointment ("as the caller
 * said it", e.g. "Tomorrow at 4 PM") into a start instant, for legacy
 * rows saved before structured capture. Only an explicit-year date with
 * an unambiguous time is accepted — relative phrases return null rather
 * than guessing a day (they referred to when they were said), so the UI
 * simply offers no calendar export for them. New bookings carry
 * appointmentAt instead; see bookingStart.
 */
export function parseAppointmentStart(
  appointment: string,
  opts: ParseAppointmentOptions = {},
): Date | null {
  const parsed = parseAppointment(appointment, opts, true);
  return parsed ? new Date(parsed.appointmentAt) : null;
}

/**
 * Glue for the Calendar tab: a Booking -> export input, or null when no
 * exact date/time is known (hide the export buttons then). Prefers the
 * structured appointmentAt; legacy free text only counts when it carried
 * an explicit year. `timezone` is the agent's timezone, used to read a
 * legacy wall time.
 */
export function bookingCalendarInput(
  booking: Booking,
  businessName?: string,
  timezone?: string,
): BookingCalendarInput | null {
  const start = bookingStart(booking, timezone);
  if (!start || typeof booking?.id !== 'string' || !booking.id.trim()) return null;
  return {
    id: booking.id,
    name: booking.name,
    phone: booking.phone,
    service: booking.service,
    businessName,
    status: booking.status,
    start,
  };
}

/** RFC 5545 TEXT escaping: backslash, semicolon, comma, newlines. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');
}

/** UTC basic format: 20261213T160000Z */
function icsUtc(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`
    + `T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}

/** Fold a content line to <=75 octets per RFC 5545 (continuation = CRLF + space). */
function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let current = '';
  let currentBytes = 0;
  let limit = 75;
  for (const ch of line) {
    const bytes = encoder.encode(ch).length;
    if (currentBytes + bytes > limit) {
      parts.push(current);
      current = ch;
      currentBytes = bytes;
      limit = 74; // continuation lines carry a leading space
    } else {
      current += ch;
      currentBytes += bytes;
    }
  }
  if (current) parts.push(current);
  return parts.join('\r\n ');
}

/**
 * Build an RFC 5545 .ics string for one booking, or null when the id is
 * missing or the start date is invalid (documented null, never a throw,
 * so the UI can just hide the download). UID is stable per booking id,
 * so re-importing the same booking updates instead of duplicating.
 * Times are emitted in UTC. opts.now pins DTSTAMP (tests / determinism).
 */
export function buildBookingIcs(
  input: BookingCalendarInput,
  opts: { now?: Date } = {},
): string | null {
  if (!input?.id?.trim()) return null;
  const times = resolveTimes(input);
  if (!times) return null;
  const uid = `aw-booking-${input.id.trim().replace(/[^A-Za-z0-9._-]/g, '-')}@awtech.solutions`;
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//AW Tech Solutions//White Label Hub//EN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    `UID:${uid}`,
    `DTSTAMP:${icsUtc(opts.now && !Number.isNaN(opts.now.getTime()) ? opts.now : new Date())}`,
    `DTSTART:${icsUtc(times.start)}`,
    `DTEND:${icsUtc(times.end)}`,
    `SUMMARY:${escapeIcsText(calendarTitle(input))}`,
  ];
  const description = calendarDescription(input);
  if (description) lines.push(`DESCRIPTION:${escapeIcsText(description)}`);
  if (calText(input.location)) lines.push(`LOCATION:${escapeIcsText(calText(input.location))}`);
  // Only a known status is claimed: a corrupt/unknown status used to
  // export as STATUS:CONFIRMED, confirming a booking nobody confirmed.
  if (input.status === 'cancelled') lines.push('STATUS:CANCELLED');
  else if (input.status === undefined || input.status === 'booked' || input.status === 'confirmed') lines.push('STATUS:CONFIRMED');
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(foldIcsLine).join('\r\n') + '\r\n';
}

/**
 * Google Calendar "add event" template link, or null on missing id /
 * invalid start (same contract as buildBookingIcs). Opening it lets the
 * seller save the event into their own calendar — it is not live sync
 * and needs no OAuth.
 */
export function googleCalendarUrl(input: BookingCalendarInput): string | null {
  if (!input?.id?.trim()) return null;
  // A cancelled booking must not become a normal Google Calendar
  // event (the template link has no cancelled status, unlike the
  // .ics STATUS:CANCELLED) — offer no link for it.
  if (input.status === 'cancelled') return null;
  if (input.status !== undefined && input.status !== 'booked' && input.status !== 'confirmed') return null;
  const times = resolveTimes(input);
  if (!times) return null;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: calendarTitle(input),
    dates: `${icsUtc(times.start)}/${icsUtc(times.end)}`,
  });
  const description = calendarDescription(input);
  if (description) params.set('details', description);
  if (calText(input.location)) params.set('location', calText(input.location));
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
