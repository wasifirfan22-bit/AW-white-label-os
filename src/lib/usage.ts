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
  const min = Math.ceil(Math.max(0, totalSec) / 60);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  const m = min % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}

export function computeUsage(state: AppState): UsageSummary {
  const perClient = state.clients.map((c) => {
    const rows = state.calls.filter((x) => x.clientId === c.id);
    const callSec = rows.reduce((n, x) => n + Math.max(0, x.durationSec || 0), 0);
    const agentCalls = state.agents
      .filter((a) => a.clientId === c.id)
      .reduce((n, a) => n + (a.callsCount || 0), 0);
    const agentChats = state.agents
      .filter((a) => a.clientId === c.id)
      .reduce((n, a) => n + (a.chatsCount || 0), 0);
    return {
      clientId: c.id,
      businessName: c.businessName,
      callSec,
      callMin: Math.ceil(callSec / 60),
      // The counter and the saved rows describe the same calls; take the
      // larger so a call counted by only one side is still counted.
      calls: Math.max(agentCalls, rows.length),
      chats: agentChats,
      leads: state.leads.filter((l) => l.clientId === c.id).length,
    };
  });
  const totalCallSec = perClient.reduce((n, x) => n + x.callSec, 0);
  return {
    totalCallSec,
    // Total minutes = sum of the per-client whole minutes shown on
    // screen. Ceiling the aggregate seconds instead read 6 min total
    // while the per-client rows added to 8 (retest 2026-12-16) — the
    // total and its rows must tell one story.
    totalCallMin: perClient.reduce((n, x) => n + x.callMin, 0),
    totalCalls: perClient.reduce((n, x) => n + x.calls, 0),
    totalChats: perClient.reduce((n, x) => n + x.chats, 0),
    totalLeads: perClient.reduce((n, x) => n + x.leads, 0),
    perClient,
  };
}
