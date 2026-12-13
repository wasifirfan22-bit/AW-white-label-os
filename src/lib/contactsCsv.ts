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
  if (/^[=+\-@\t\r]/.test(v)) v = `'${v}`;
  return `"${v.replace(/"/g, '""')}"`;
}

export function contactsToCsv(rows: ContactCsvRow[]): string {
  const lines = ['name,phone,note'];
  for (const r of rows) lines.push([csvCell(r.name), csvCell(r.phone), csvCell(r.note)].join(','));
  return lines.join('\n');
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"' && line[i + 1] === '"') { cur += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else cur += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { cells.push(cur.trim()); cur = ''; }
    else cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

export function parseContactsCsv(text: string): { rows: ContactCsvRow[]; skipped: number } {
  const lines = String(text ?? '').split(/\r?\n/).filter((l) => l.trim());
  const rows: ContactCsvRow[] = [];
  let skipped = 0;
  if (lines.length === 0) return { rows, skipped };
  let nameIdx = 0;
  let phoneIdx = 1;
  let noteIdx = 2;
  let start = 0;
  const header = parseCsvLine(lines[0]).map((c) => c.toLowerCase());
  if (header.includes('name') || header.includes('phone')) {
    nameIdx = Math.max(0, header.indexOf('name'));
    phoneIdx = Math.max(0, header.indexOf('phone'));
    noteIdx = header.indexOf('note');
    start = 1;
  }
  for (let i = start; i < lines.length; i += 1) {
    const cells = parseCsvLine(lines[i]);
    const name = (cells[nameIdx] ?? '').trim();
    const phone = (cells[phoneIdx] ?? '').trim();
    const note = noteIdx >= 0 ? (cells[noteIdx] ?? '').trim() : '';
    if (!name || phone.replace(/\D/g, '').length < 7) { skipped += 1; continue; }
    rows.push({ name, phone, note });
  }
  return { rows, skipped };
}
