// Usage metering (Batch 6): per-client and total usage counted ONLY from
// real records — call rows (duration_sec), agent counters, and leads.
// Nothing is estimated. Call minutes come from the saved call rows;
// call/chat counts come from the agents' counters (the same counters the
// dashboard already shows), falling back to the saved rows when a counter
// is 0 but rows exist (e.g. public test-link calls).
import type { AppState } from './types';

export interface ClientUsage {
  clientId: string;
  businessName: string;
  callSec: number;
  callMin: number; // whole minutes, rounded up (a 61-second call = 2 min)
  calls: number;
  chats: number;
  leads: number;
}

export interface UsageSummary {
  totalCallSec: number;
  totalCallMin: number;
  totalCalls: number;
  totalChats: number;
  totalLeads: number;
  perClient: ClientUsage[];
}

export function formatMinutes(totalSec: number): string {
  const safe = safeNumber(totalSec);
  const min = Math.ceil(Math.max(0, safe) / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  // toLocaleString keeps absurd totals in plain digits, never
  // scientific notation ("2.7e+304 h") on a seller screen.
  const hours = h.toLocaleString('en-US', { maximumFractionDigits: 0 });
  return m === 0 ? `${hours} h` : `${hours} h ${m} min`;
}

/** A stored number, or a numeric string ("120" from a numeric column
 *  read as text used to meter as 0 minutes beside a counted call). */
function safeNumber(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string' && value.trim()) {
    const n = Number(value);
    return Number.isFinite(n) ? n : 0;
  }
  return 0;
}

/** Whole-count counter: fractional/negative/non-finite reads as its floor/0. */
function wholeCount(value: unknown): number {
  return Math.max(0, Math.floor(safeNumber(value)));
}

/** Rows as stored: drop null/junk entries and exact id duplicates —
 *  a duplicated call/agent/lead row used to double its minutes,
 *  counters and lead count in every total (clients already deduped).
 *  Rows without a usable id cannot be deduped and are kept. */
function cleanRows<T extends { id?: unknown }>(rows: unknown): T[] {
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  return rows.filter((row): row is T => {
    if (!row || typeof row !== 'object') return false;
    const id = (row as T).id;
    if (typeof id === 'string' && id.trim()) {
      if (seen.has(id)) return false;
      seen.add(id);
    }
    return true;
  });
}

/** The client a record belongs to; missing/corrupt ids share one
 *  unattributed bucket instead of one "Removed client" row per junk
 *  value (null and undefined used to split into two). */
function clientKey(value: unknown): string {
  return typeof value === 'string' && value.trim() ? value : '';
}

/** Saturating add: corrupt huge rows must not total to Infinity. */
function addSaturated(a: number, b: number): number {
  const sum = a + b;
  return Number.isFinite(sum) ? sum : Number.MAX_SAFE_INTEGER;
}

export function computeUsage(state: AppState): UsageSummary {
  const clients = cleanRows<AppState['clients'][number]>(state?.clients);
  const calls = cleanRows<AppState['calls'][number]>(state?.calls);
  const agents = cleanRows<AppState['agents'][number]>(state?.agents);
  const leads = cleanRows<AppState['leads'][number]>(state?.leads);
  const usageFor = (clientId: string, businessName: string): ClientUsage => {
    const rows = calls.filter((x) => clientKey(x.clientId) === clientId);
    const callSec = rows.reduce(
      (n, x) => addSaturated(n, Math.max(0, safeNumber(x.durationSec))), 0);
    // Counters are whole calls/chats — a fractional stored value
    // used to show "2.7 calls" in the totals.
    const agentCalls = agents
      .filter((a) => clientKey(a.clientId) === clientId)
      .reduce((n, a) => addSaturated(n, wholeCount(a.callsCount)), 0);
    const agentChats = agents
      .filter((a) => clientKey(a.clientId) === clientId)
      .reduce((n, a) => addSaturated(n, wholeCount(a.chatsCount)), 0);
    return {
      clientId,
      businessName: typeof businessName === 'string' ? businessName : '',
      callSec,
      callMin: Math.ceil(callSec / 60),
      // The counter and the saved rows describe the same calls; take the
      // larger so a call counted by only one side is still counted.
      calls: Math.max(agentCalls, rows.length),
      chats: agentChats,
      leads: leads.filter((l) => clientKey(l.clientId) === clientId).length,
    };
  };
  // A duplicated client row (same id twice) used to double-count
  // every call/chat/lead in the totals — first row wins (cleanRows).
  // A client row with no usable id cannot own records; its records
  // fall into the unattributed bucket below instead of vanishing.
  const perClient = clients
    .filter((c) => clientKey(c.id))
    .map((c) => usageFor(clientKey(c.id), c.businessName));
  // Records whose client was deleted stay in state (leads still list
  // in the Leads tab) — dropping them here made the usage totals
  // disagree with the lists. Keep them as a labelled row so the
  // totals and the per-client rows still tell one story.
  const knownIds = new Set(perClient.map((c) => c.clientId));
  const orphanIds = new Set<string>();
  for (const l of leads) if (!knownIds.has(clientKey(l.clientId))) orphanIds.add(clientKey(l.clientId));
  for (const x of calls) if (!knownIds.has(clientKey(x.clientId))) orphanIds.add(clientKey(x.clientId));
  for (const a of agents) if (!knownIds.has(clientKey(a.clientId))) orphanIds.add(clientKey(a.clientId));
  for (const id of orphanIds) perClient.push(usageFor(id, 'Removed client'));
  const totalCallSec = perClient.reduce((n, x) => addSaturated(n, x.callSec), 0);
  return {
    totalCallSec,
    // Total minutes = sum of the per-client whole minutes shown on
    // screen. Ceiling the aggregate seconds instead read 6 min total
    // while the per-client rows added to 8 (retest 2026-12-16) — the
    // total and its rows must tell one story.
    totalCallMin: perClient.reduce((n, x) => addSaturated(n, x.callMin), 0),
    totalCalls: perClient.reduce((n, x) => addSaturated(n, x.calls), 0),
    totalChats: perClient.reduce((n, x) => addSaturated(n, x.chats), 0),
    totalLeads: perClient.reduce((n, x) => addSaturated(n, x.leads), 0),
    perClient,
  };
}
