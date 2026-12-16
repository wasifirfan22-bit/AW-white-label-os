// Demo test / pay links that resolve in ANY browser (self-test
// 2026-12-16): a demo-created agent or $1 pay link lived only in the
// demo tab's memory, so opening its #/test/<id> or #/pay/<token> link
// in a new tab hit the real Supabase lookup and read "not found".
//
// Fix: demo links carry a small, capped, whitelisted snapshot in the
// hash itself — #/demo-test/<snapshot> and #/demo-pay/<snapshot>.
// The snapshot is SAMPLE data only: no system prompt, no API keys, no
// transfer number, no payment account details, no contact email/phone.
// Whoever opens it sees an honestly labelled sample page; nothing is
// written to Supabase and no real payment can be taken through it.
// Real seller links (#/test, #/pay) are untouched.

import type { Agent, Client, PaymentLink } from './types';

const MAX_SNAPSHOT_CHARS = 12000;
const MAX_KNOWLEDGE_CHARS = 6000;

function b64urlEncode(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecode(raw: string): string | null {
  if (!raw || raw.length > MAX_SNAPSHOT_CHARS || !/^[A-Za-z0-9_-]+$/.test(raw)) return null;
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(padded);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

function cap(v: unknown, n: number): string {
  return typeof v === 'string' ? v.slice(0, n) : '';
}

function appBase(): string {
  return `${window.location.origin}${window.location.pathname}`;
}

export interface DemoTestSnapshot {
  agent: Agent;
  client: Client;
}

/** Snapshot link for a demo agent; opens the sample test page anywhere. */
export function demoTestLinkFor(agent: Agent, client: Client | undefined): string {
  const payload = {
    v: 1,
    kind: 'demo-test',
    business: cap(client?.businessName, 120) || 'Sample business',
    type: client?.type ?? 'other',
    city: cap(client?.city, 80),
    agent: {
      name: cap(agent.name, 80) || 'Sample agent',
      greeting: cap(agent.firstMessage || agent.greeting, 300),
      knowledge: cap(agent.knowledge, MAX_KNOWLEDGE_CHARS),
      industry: cap(agent.industry, 60) || 'Other',
      agentType: agent.agentType,
      timezone: cap(agent.timezone, 60) || 'UTC',
      language: cap(agent.language, 40) || 'English',
      // Goals are instructions for the brain, kept short; the system
      // prompt itself is deliberately NOT carried in a shareable link.
      voiceGoal: cap(agent.voiceGoal, 400),
      chatbotGoal: cap(agent.chatbotGoal, 400),
      fields: (agent.dataFields ?? []).slice(0, 12).map((f) => ({
        key: cap(f.key, 40), label: cap(f.label, 60), enabled: Boolean(f.enabled),
      })),
      botLeadCapture: agent.botLeadCapture !== false,
      botWaitTime: cap(agent.botWaitTime, 20) || 'Instant',
      botOfflineMessage: cap(agent.botOfflineMessage, 200),
    },
  };
  return `${appBase()}#/demo-test/${b64urlEncode(JSON.stringify(payload))}`;
}

export function decodeDemoTestSnapshot(raw: string): DemoTestSnapshot | null {
  const text = b64urlDecode(raw);
  if (!text) return null;
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!p || p.v !== 1 || p.kind !== 'demo-test') return null;
  const a = (p.agent ?? {}) as Record<string, unknown>;
  const business = cap(p.business, 120);
  const name = cap(a.name, 80);
  if (!business || !name) return null;
  const type = ['salon', 'clinic', 'restaurant', 'gym', 'other'].includes(String(p.type))
    ? (p.type as Client['type']) : 'other';
  const agentType = ['voice', 'chat', 'both'].includes(String(a.agentType))
    ? (a.agentType as Agent['agentType']) : 'both';
  const fieldsRaw = Array.isArray(a.fields) ? a.fields.slice(0, 12) : [];
  const fields = fieldsRaw
    .map((f) => {
      const r = (f ?? {}) as Record<string, unknown>;
      return { key: cap(r.key, 40), label: cap(r.label, 60), enabled: Boolean(r.enabled) };
    })
    .filter((f) => f.key && f.label);
  const client: Client = {
    id: 'demo-snapshot-client',
    businessName: business,
    type,
    phone: '—',
    city: cap(p.city, 80) || '—',
    monthlyPrice: 0,
    demo: true,
    status: 'active',
    createdAt: '',
  };
  const greeting = cap(a.greeting, 300) || `Hello! Welcome to ${business}. How can I help you today?`;
  const agent: Agent = {
    id: 'demo-snapshot-agent',
    clientId: client.id,
    name,
    greeting,
    knowledge: cap(a.knowledge, MAX_KNOWLEDGE_CHARS),
    voice: 'Browser voice (sample)',
    llmKey: '',
    voiceKey: '',
    active: true,
    demo: true,
    industry: cap(a.industry, 60) || 'Other',
    agentType,
    status: 'active',
    voiceGoal: cap(a.voiceGoal, 400),
    chatbotGoal: cap(a.chatbotGoal, 400),
    firstMessage: greeting,
    // Never carried in the link; the brain builds its prompt from the
    // sample knowledge + goals at answer time.
    systemPrompt: '',
    personalityDefault: true,
    timezone: cap(a.timezone, 60) || 'UTC',
    language: cap(a.language, 40) || 'English',
    llmModel: 'gemini-3.5-flash-lite',
    responsiveness: 50,
    voiceProvider: 'OpenAI',
    voiceName: 'Alloy',
    dataFields: fields.length ? fields : [
      { key: 'name', label: 'Name', enabled: true },
      { key: 'appointment', label: 'Appointment Date & Time', enabled: true },
      { key: 'service', label: 'Service Requested', enabled: true },
      { key: 'phone', label: 'Phone Number', enabled: true },
    ],
    widget: {
      size: 'normal', icon: 'bubbles', avatarUrl: '', shade: '#111111',
      theme: 'Classic', customColor: '', customWidth: 360, iconUrl: '', position: 'right',
    },
    callsCount: 0,
    chatsCount: 0,
    botLeadCapture: a.botLeadCapture !== false,
    botWaitTime: cap(a.botWaitTime, 20) || 'Instant',
    botOfflineMessage: cap(a.botOfflineMessage, 200) || undefined,
  };
  return { agent, client };
}

export interface DemoPaySnapshot {
  businessName: string;
  label: string;
  amount: number;
  method: string;
  status: 'active' | 'paid' | 'cancelled';
}

/** Snapshot link for a demo pay link; sample page, no real payment. */
export function demoPayLinkFor(link: PaymentLink, businessName: string): string {
  const payload = {
    v: 1,
    kind: 'demo-pay',
    business: cap(businessName, 120) || 'Sample business',
    label: cap(link.label, 160) || 'Sample payment',
    amount: Number.isFinite(link.amountPkr) ? Math.max(0, link.amountPkr) : 0,
    method: cap(link.method, 30) || 'Bank',
    status: link.status,
  };
  return `${appBase()}#/demo-pay/${b64urlEncode(JSON.stringify(payload))}`;
}

export function decodeDemoPaySnapshot(raw: string): DemoPaySnapshot | null {
  const text = b64urlDecode(raw);
  if (!text) return null;
  let p: Record<string, unknown>;
  try {
    p = JSON.parse(text) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!p || p.v !== 1 || p.kind !== 'demo-pay') return null;
  const businessName = cap(p.business, 120);
  if (!businessName) return null;
  const amount = typeof p.amount === 'number' && Number.isFinite(p.amount)
    ? Math.min(1_000_000, Math.max(0, p.amount)) : 0;
  const status = p.status === 'paid' || p.status === 'cancelled' ? p.status : 'active';
  return {
    businessName,
    label: cap(p.label, 160) || 'Sample payment',
    amount,
    method: cap(p.method, 30) || 'Bank',
    status,
  };
}
