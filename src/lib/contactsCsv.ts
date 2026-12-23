// Contacts CSV export/import (Studio Contacts + Leads export).
// Export cells are formula-injection guarded; import accepts a header
// row (name,phone,note in any order/case) or bare name,phone,note rows.

export interface ContactCsvRow {
  name: string;
  phone: string;
  note: string;
}

function csvCell(value: string): string {
  let v = String(value ?? '');
  // Leading spaces do not stop a spreadsheet reading a formula.
  // A value that itself starts with the guard apostrophe ("'=Ali")
  // gets a second one, or import's unguard would eat the real one.
  if (/^\s*[=+\-@\t\r]/.test(v) || /^'[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return `"${v.replace(/"/g, '""')}"`;
}

export function contactsToCsv(rows: ContactCsvRow[]): string {
  const lines = ['name,phone,note'];
  for (const r of rows) lines.push([csvCell(r.name), csvCell(r.phone), csvCell(r.note)].join(','));
  // UTF-8 BOM: without it Excel reads the file as ANSI and Urdu /
  // accented names come out garbled. Our own import strips it.
  return `\uFEFF${lines.join('\n')}`;
}

/** Split CSV text into rows of cells. Quoted cells may contain commas,
 *  escaped quotes ("") and newlines — our own export writes those, so
 *  import must read them back instead of splitting on lines first.
 *  A quote only starts a quoted cell at the start of a cell, so a name
 *  like Ali "Al" Khan keeps its quotes. */
function parseCsvRows(text: string, delimiter = ','): string[][] {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let quoted = false;
  let cellStarted = false;
  const endCell = () => { row.push(cur.trim()); cur = ''; cellStarted = false; };
  const endRow = () => { endCell(); if (row.some((c) => c)) rows.push(row); row = []; };
  for (let i = 0; i < src.length; i += 1) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"' && !cellStarted && !cur.trim()) {
      quoted = true; cur = ''; cellStarted = true;
    } else if (ch === delimiter) endCell();
    else if (ch === '\n') endRow();
    else if (ch === '\r') { if (src[i + 1] === '\n') i += 1; endRow(); }
    else { cur += ch; if (ch.trim()) cellStarted = true; }
  }
  if (quoted || cur || row.length > 0) endRow();
  return rows;
}

/** Undo the export formula guard ("'+92…" -> "+92…") on the way back in. */
function unguardCell(value: string): string {
  // One guard apostrophe, or two when the value itself began with
  // one ("''=Ali" is the guarded form of "'=Ali") — strip exactly one.
  return /^''?[=+\-@\t\r]/.test(value) ? value.slice(1) : value;
}

const HEADER_ALIASES: Record<string, string> = {
  name: 'name', 'full name': 'name', 'contact name': 'name',
  'customer name': 'name', 'client name': 'name',
  // Google Contacts splits the name; first+last are joined on import.
  'first name': 'firstName', 'last name': 'lastName',
  phone: 'phone', 'phone number': 'phone', mobile: 'phone',
  'mobile number': 'phone', 'contact number': 'phone', cell: 'phone',
  'cell phone': 'phone', whatsapp: 'phone', 'whatsapp number': 'phone',
  // Common local header spellings ("Phone No", "Mobile No", …) and
  // the Google Contacts phone column.
  'phone no': 'phone', 'mobile no': 'phone', 'cell no': 'phone',
  'contact no': 'phone', 'whatsapp no': 'phone', tel: 'phone',
  telephone: 'phone', 'telephone number': 'phone',
  'phone 1 value': 'phone', 'mobile phone': 'phone',
  note: 'note', notes: 'note', comment: 'note', comments: 'note',
  remark: 'note', remarks: 'note',
};

/** Header cells arrive as "Phone_Number", "phone-number", "PHONE  NO."
 *  — normalise separators/case before the alias lookup, or the whole
 *  file was read as bare rows and every contact skipped/mis-mapped. */
function normalizeHeaderCell(cell: string): string {
  const cleaned = cell.toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ').trim();
  return HEADER_ALIASES[cleaned] ?? cleaned;
}

export function parseContactsCsv(text: string): { rows: ContactCsvRow[]; skipped: number } {
  let table = parseCsvRows(text);
  // Excel in many locales exports semicolon- or tab-delimited files
  // (still named .csv): every row landed in one cell and the whole
  // import skipped as invalid. Only reparse when the comma read
  // produced single-cell rows throughout, so a real comma file
  // whose notes contain semicolons is never reinterpreted.
  if (table.length > 0 && table.every((r) => r.length === 1)) {
    let best: string[][] | null = null;
    let bestMulti = 0;
    for (const delimiter of [';', '\t']) {
      const candidate = parseCsvRows(text, delimiter);
      const multi = candidate.filter((r) => r.length >= 2).length;
      if (multi > bestMulti) { best = candidate; bestMulti = multi; }
    }
    if (best) table = best;
  }
  const rows: ContactCsvRow[] = [];
  let skipped = 0;
  if (table.length === 0) return { rows, skipped };
  let nameIdx = 0;
  let firstNameIdx = -1;
  let lastNameIdx = -1;
  let phoneIdx = 1;
  let noteIdx = 2;
  let start = 0;
  const header = table[0].map(normalizeHeaderCell);
  // A header is either all known labels ("phone,note") or carries
  // both name+phone (extra columns allowed). A bare first row whose
  // contact is literally named "Name" ("Name,0300…,hi") is data —
  // treating it as a header silently dropped the whole file.
  const knownLabels = new Set(['name', 'phone', 'note', 'firstName', 'lastName']);
  const hasName = header.includes('name') || header.includes('firstName');
  const isHeader = (hasName && header.includes('phone'))
    || (header.some((c) => knownLabels.has(c)) && header.every((c) => !c || knownLabels.has(c)));
  if (isHeader) {
    // A header missing a column means that column is absent (-1):
    // falling back to column 0 copied the phone into the name.
    nameIdx = header.indexOf('name');
    firstNameIdx = header.indexOf('firstName');
    lastNameIdx = header.indexOf('lastName');
    phoneIdx = header.indexOf('phone');
    noteIdx = header.indexOf('note');
    start = 1;
  }
  for (let i = start; i < table.length; i += 1) {
    const cells = table[i];
    const splitName = [firstNameIdx, lastNameIdx]
      .filter((idx) => idx >= 0)
      .map((idx) => unguardCell((cells[idx] ?? '').trim()))
      .filter(Boolean)
      .join(' ');
    const name = (nameIdx >= 0 ? unguardCell((cells[nameIdx] ?? '').trim()) : '') || splitName;
    const phone = phoneIdx >= 0 ? unguardCell((cells[phoneIdx] ?? '').trim()) : '';
    // An unquoted note containing commas spills into extra cells when
    // note is the last column — keep the whole note, not just cell 3.
    const noteIsLast = start === 0 || noteIdx === header.length - 1;
    const note = noteIdx >= 0
      ? unguardCell((noteIsLast ? cells.slice(noteIdx).join(', ') : (cells[noteIdx] ?? '')).trim())
      : '';
    if (!name || phone.replace(/\D/g, '').length < 7) { skipped += 1; continue; }
    rows.push({ name, phone, note });
  }
  return { rows, skipped };
}

// ---------- phone dedupe (gap-hunt 2026-12-21) ----------
// Contacts used to dedupe on the exact phone string, so the same
// person written "+92 300 1234567", "0300-1234567" and "92 300
// 1234567" became three contacts. normalizePhoneKey collapses only
// clear equivalences — formatting, a leading +/00, and the Pakistani
// mobile trunk 0 <-> country code 92 — and never guesses another
// country's trunk rule, so different numbers stay different.

/** Canonical dedupe key for a phone number (not a display format). */
export function normalizePhoneKey(raw: string): string {
  // Drop a trailing extension ("… ext 89" / "x89") like waDigits
  // does — its digits are not part of the number, and keeping them
  // made the same contact dedupe as two different people.
  const text = String(raw ?? '').trim().replace(/(?:\bext\.?|\bx)\s*\d+\s*$/i, '').trim();
  const digits = text.replace(/\D/g, '');
  // Too short to be a real number: only an exact repeat dedupes.
  if (digits.length < 7) return `raw:${text.toLowerCase()}`;
  const international = text.startsWith('+') || digits.startsWith('00');
  let intl = digits.startsWith('00') ? digits.slice(2) : digits;
  // Pakistani mobile with the trunk 0 kept after the country code
  // ("+92 0300 1234567") is the same number without it.
  if (intl.startsWith('92') && /^03\d{9}$/.test(intl.slice(2))) {
    intl = `92${intl.slice(3)}`;
  }
  // Same trunk-0-after-country-code slip for other trunk-0 countries
  // this product sells into (UK 44, UAE 971, AU 61, NZ 64, IE 353,
  // ZA 27): "+44 07123…" is "+44 7123…". Countries whose numbers
  // legitimately keep the 0 after the code (e.g. Italy 39) are NOT
  // in this list.
  const trunk = intl.match(/^(971|353|44|61|64|27)0(\d{7,12})$/);
  if (trunk) intl = `${trunk[1]}${trunk[2]}`;
  if (international) return `+${intl}`;
  // Pakistani mobile in national form: 03XX-XXXXXXX (11 digits).
  if (/^03\d{9}$/.test(digits)) return `+92${digits.slice(1)}`;
  // Bare international digits ("92 300…", "44 20…", "1 555…") match
  // their +-prefixed form. National numbers of other countries keep
  // their own key — no trunk rule is guessed for them.
  return `+${intl}`;
}

/** True when `phone` is already among `existing` (format-insensitive). */
export function phoneAlreadyKnown(phone: string, existing: Iterable<string>): boolean {
  const key = normalizePhoneKey(phone);
  for (const other of existing) {
    if (normalizePhoneKey(other) === key) return true;
  }
  return false;
}

/**
 * One entry per phone number, format-insensitive. The latest row for
 * a number wins (as the old exact-string Map did), keeping the first
 * occurrence's position. Rows are returned as-is — nothing is merged
 * or deleted in the underlying data.
 */
export function dedupeContactsByPhone<T extends { phone: string }>(rows: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const row of rows) byKey.set(normalizePhoneKey(row.phone), row);
  return Array.from(byKey.values());
}

/**
 * Lead-list phone search: does the typed digit fragment match this
 * stored phone, ignoring formatting and the PK trunk/country code?
 * Partial prefixes work as typed: "0300", "92300" and "+92 300" all
 * find a lead stored as "+92 300 1234567" (the old full-number-only
 * canonicalisation matched none of those). A trunk-0 fragment for
 * other countries ("07123") also matches its international form
 * ("+44 7123…").
 */
export function phoneSearchMatches(phone: string, queryDigits: string): boolean {
  const q = String(queryDigits ?? '').replace(/\D/g, '');
  if (q.length < 3) return false;
  const stored = String(phone ?? '').replace(/\D/g, '');
  if (!stored) return false;
  if (stored.includes(q)) return true;
  // PK mobile canonical form: 3XX… (drop 0092 / 92 / trunk 0).
  const pkStored = stored.replace(/^(?:0092|92|0)(?=3\d{9}$)/, '');
  const pkQuery = q.replace(/^(?:0092|92|0)(?=3)/, '');
  if (pkQuery.length >= 3 && pkStored.includes(pkQuery)) return true;
  // Trunk-0 fragment ("07123") against an international stored form.
  if (q.startsWith('0') && q.length >= 5 && stored.includes(q.slice(1))) return true;
  return false;
}
