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
  return collected?.appointment || collected?.reservation || undefined;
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
  const appointment = appointmentFromCollected(args.collected);
  if (!appointment || !args.agentId) return null;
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
    name: args.name,
    phone: args.phone,
    service: args.collected?.service ?? '',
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

/** Every clock time in the text; distinct or ambiguous times reject. */
function extractTime(text: string): ExtractedTime {
  // A range ("between 4 and 5 pm", "4-5 pm", "shaam 4 se 5 baje") or a
  // choice ("shaam 4 ya 5 baje") is a window/option, not a start.
  if (/\bbetween\s+\d{1,2}(?::\d{2})?\s+and\s+\d{1,2}/i.test(text)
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
  let ambiguous = false;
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
  for (const m of text.matchAll(urduRe)) {
    for (let i = m.index; i < m.index + m[0].length; i += 1) masked[i] = ' ';
    const norm = (word?: string) => (word?.toLowerCase() === 'sham' ? 'shaam' : word?.toLowerCase());
    const lead = norm(m[1]);
    const trail = norm(m[5]);
    const fraction = m[2]?.toLowerCase();
    const hour12 = Number(m[3]);
    const minuteText = m[4];
    if (!lead && !trail) { ambiguous = true; continue; } // "4 baje": am or pm?
    if (lead && trail && lead !== trail) { ambiguous = true; continue; }
    if (fraction && minuteText) { ambiguous = true; continue; } // "saade 4:30 baje"
    const minute = fraction === 'saade' ? 30 : fraction === 'paune' ? 45
      : minuteText ? Number(minuteText) : 0;
    if (hour12 < 1 || hour12 > 12 || minute > 59) { ambiguous = true; continue; }
    const part = URDU_DAYPARTS[(lead ?? trail)!];
    let hour: number;
    if (fraction === 'paune' && hour12 === 12) {
      // "paune 12" is a quarter to twelve: 11:45 subah, 23:45 raat.
      hour = part.pm ? 23 : 11;
    } else {
      hour = (hour12 % 12) + (part.pm ? 12 : 0) - (fraction === 'paune' ? 1 : 0);
    }
    if (hour < part.minHour || hour > part.maxHour) { ambiguous = true; continue; }
    const time = { hour, minute, second: 0 };
    found.set(`${time.hour}:${time.minute}:${time.second}`, time);
    urduTime = true;
  }
  const rest = masked.join('');
  // A day part left over outside a baje time ("kal shaam 4 pm", "subah
  // kal 4 pm") is an unaccounted qualifier — it may agree or conflict
  // with the clock time, and either way it is not read, so reject.
  if (new RegExp(`\\b(?:${URDU_DAYPART_RE})\\b`, 'i').test(rest)) ambiguous = true;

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
 * Deterministic parse of a visitor's appointment words into a real
 * instant. Returns null — never a guess — unless the text carries
 * BOTH one unambiguous date and one unambiguous time:
 *
 * Dates: ISO (2026-12-20, optionally with T time and Z/offset);
 * "20 December 2026" / "December 20, 2026" (year optional: the next
 * occurrence of that month/day); numeric 20/12/2026 or 12/20/2026
 * only when one part is over 12 so the order is certain (04/05/2026
 * is rejected — day-first or month-first cannot be known); today /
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
  const text = appointment.trim();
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
    if (iso[7]) {
      const offset = iso[7].toUpperCase() === 'Z'
        ? 'Z'
        : iso[7].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2');
      const instant = new Date(
        `${iso[1]}-${iso[2]}-${iso[3]}T${iso[4]}:${iso[5]}:${iso[6] ?? '00'}${offset}`,
      );
      if (Number.isNaN(instant.getTime())) return null;
      return { appointmentAt: instant.toISOString(), timezone };
    }
    const instant = wallTimeToUtc(ymd, time, timezone);
    return instant ? { appointmentAt: instant.toISOString(), timezone } : null;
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
 * Calendar order: real appointment instants first, soonest first;
 * bookings with no exact date/time after them, in received order.
 * (The old order sorted the free text alphabetically — "Friday"
 * before "Tomorrow" regardless of the actual day.)
 */
export function sortBookings(
  bookings: Booking[],
  timezoneFor?: (booking: Booking) => string | undefined,
): Booking[] {
  const startMs = (b: Booking) => bookingStart(b, timezoneFor?.(b))?.getTime() ?? null;
  const receivedMs = (b: Booking) => {
    const ms = Date.parse(b.at);
    return Number.isNaN(ms) ? null : ms;
  };
  return [...bookings].sort((a, b) => {
    const aStart = startMs(a);
    const bStart = startMs(b);
    if (aStart !== null && bStart !== null && aStart !== bStart) return aStart - bStart;
    if ((aStart === null) !== (bStart === null)) return aStart === null ? 1 : -1;
    const aReceived = receivedMs(a);
    const bReceived = receivedMs(b);
    if (aReceived !== null && bReceived !== null && aReceived !== bReceived) {
      return aReceived - bReceived;
    }
    return a.appointment.localeCompare(b.appointment) || a.id.localeCompare(b.id);
  });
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
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** Null when the start is unusable — callers hide export, never guess. */
function resolveTimes(input: BookingCalendarInput): ResolvedTimes | null {
  const start = toValidDate(input.start);
  if (!start) return null;
  const end = toValidDate(input.end);
  if (end && end.getTime() > start.getTime()) return { start, end };
  const mins = typeof input.durationMin === 'number'
    && Number.isFinite(input.durationMin) && input.durationMin > 0
    ? input.durationMin
    : DEFAULT_BOOKING_DURATION_MIN;
  return { start, end: new Date(start.getTime() + mins * 60_000) };
}

function calendarTitle(input: BookingCalendarInput): string {
  if (input.title?.trim()) return input.title.trim();
  const service = input.service?.trim();
  const name = input.name?.trim();
  if (service && name) return `${service} — ${name}`;
  return service || (name ? `Appointment — ${name}` : 'Appointment');
}

function calendarDescription(input: BookingCalendarInput): string {
  if (input.description?.trim()) return input.description.trim();
  const lines: string[] = [];
  if (input.businessName?.trim()) lines.push(`Business: ${input.businessName.trim()}`);
  if (input.name?.trim()) lines.push(`Customer: ${input.name.trim()}`);
  if (input.phone?.trim()) lines.push(`Phone: ${input.phone.trim()}`);
  if (input.service?.trim()) lines.push(`Service: ${input.service.trim()}`);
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
  if (!start || !booking.id) return null;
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
  if (input.location?.trim()) lines.push(`LOCATION:${escapeIcsText(input.location.trim())}`);
  lines.push(`STATUS:${input.status === 'cancelled' ? 'CANCELLED' : 'CONFIRMED'}`);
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
  const times = resolveTimes(input);
  if (!times) return null;
  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: calendarTitle(input),
    dates: `${icsUtc(times.start)}/${icsUtc(times.end)}`,
  });
  const description = calendarDescription(input);
  if (description) params.set('details', description);
  if (input.location?.trim()) params.set('location', input.location.trim());
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}
