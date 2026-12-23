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
import { botLeadCaptureField } from './agentStudioGuard.ts';
import { linkUsdAmount } from './paymentGuard.ts';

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
  // Trim first: a whitespace-only business/agent name used to pass
  // the truthy checks and render "Meet   " / "Hello! Welcome to    ."
  // instead of the sample fallback (or a not-found link).
  return typeof v === 'string' ? v.trim().slice(0, n) : '';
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
        key: cap(f?.key, 40), label: cap(f?.label, 60), enabled: Boolean(f?.enabled),
      })),
      botLeadCapture: agent.botLeadCapture !== false,
      botWaitTime: cap(agent.botWaitTime, 20) || 'Instant',
      botOfflineMessage: cap(agent.botOfflineMessage, 200),
      // Bot Builder edits the brain actually uses (chatbot.ts prompt):
      // without these the shared sample chat answered with default
      // personality/style and missed the seller's extra business info.
      botGoal: cap(agent.botGoal, 400),
      botPersonality: cap(agent.botPersonality, 400),
      botAdditionalInfo: cap(agent.botAdditionalInfo, 1000),
      botAnswerStyle: cap(agent.botAnswerStyle, 120),
      // Widget appearance (small enums/hex only — avatar/icon data
      // URLs stay out of the link): the prospect must see the widget
      // the seller configured, not a default right-corner one.
      widget: {
        size: agent.widget?.size ?? 'normal',
        icon: agent.widget?.icon ?? 'bubbles',
        shade: cap(agent.widget?.shade, 9),
        theme: agent.widget?.theme ?? 'Classic',
        customColor: cap(agent.widget?.customColor, 9),
        customWidth: agent.widget?.customWidth ?? 360,
        position: agent.widget?.position ?? 'right',
      },
    },
  };
  // The decoder rejects snapshots over MAX_SNAPSHOT_CHARS, but the
  // per-field caps alone can exceed it — 6,000 chars of Urdu knowledge
  // (multi-byte) or every Bot Builder field maxed produced a link that
  // opened as "not found". Trim the longest free-text fields (knowledge
  // first) until the encoded snapshot fits, so the link always opens;
  // a shorter sample knowledge beats a dead link.
  const trimmable = ['knowledge', 'botAdditionalInfo', 'botGoal', 'botPersonality', 'voiceGoal', 'chatbotGoal', 'greeting'] as const;
  let encoded = b64urlEncode(JSON.stringify(payload));
  for (let guard = 0; encoded.length > MAX_SNAPSHOT_CHARS && guard < 40; guard += 1) {
    const key = trimmable.reduce((longest, k) =>
      payload.agent[k].length > payload.agent[longest].length ? k : longest, trimmable[0]);
    const current = payload.agent[key];
    if (!current) break;
    const keep = Math.max(0, Math.floor(current.length * (MAX_SNAPSHOT_CHARS / encoded.length) * 0.98));
    payload.agent[key] = current.slice(0, keep < current.length ? keep : current.length - 1);
    encoded = b64urlEncode(JSON.stringify(payload));
  }
  return `${appBase()}#/demo-test/${encoded}`;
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
  const seenFieldKeys = new Set<string>();
  const fields = fieldsRaw
    .map((f) => {
      const r = (f ?? {}) as Record<string, unknown>;
      // enabled: "false" (hand-edited link) is a truthy string — the
      // field the seller turned off came back on in the sample.
      return { key: cap(r.key, 40), label: cap(r.label, 60), enabled: botLeadCaptureField(r.enabled) };
    })
    // Duplicate keys (hand-edited/legacy link) made the brain ask for
    // the same field twice and overwrite the first answer. Case
    // variants ("Name" / "name") are the same field to the brain.
    .filter((f) => {
      const k = f.key.toLowerCase();
      return f.key && f.label && !seenFieldKeys.has(k) && seenFieldKeys.add(k);
    });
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
  // Whitelist the carried widget appearance; anything unknown (old or
  // hand-edited links) falls back to the previous default widget.
  const w = (a.widget ?? {}) as Record<string, unknown>;
  const hex = (v: unknown, fallback: string) =>
    typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v.trim()) ? v.trim() : fallback;
  const widget = {
    size: (['compact', 'normal', 'large', 'custom'].includes(String(w.size)) ? w.size : 'normal') as Agent['widget']['size'],
    icon: (['dots', 'stack', 'bubbles', 'phone', 'doodle'].includes(String(w.icon)) ? w.icon : 'bubbles') as Agent['widget']['icon'],
    avatarUrl: '',
    shade: hex(w.shade, '#111111'),
    theme: (['Classic', 'Dark Night', 'Ocean', 'Sunset', 'Forest', 'Royal', 'Rose', 'Neon', 'Custom'].includes(String(w.theme)) ? w.theme : 'Classic') as Agent['widget']['theme'],
    customColor: hex(w.customColor, ''),
    customWidth: typeof w.customWidth === 'number' && Number.isFinite(w.customWidth)
      ? Math.min(480, Math.max(280, Math.round(w.customWidth))) : 360,
    iconUrl: '',
    position: (w.position === 'left' ? 'left' : 'right') as Agent['widget']['position'],
  };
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
    widget,
    callsCount: 0,
    chatsCount: 0,
    // Same spelling rules as the studio: "false"/"False"/0 mean OFF.
    botLeadCapture: botLeadCaptureField(a.botLeadCapture),
    botWaitTime: cap(a.botWaitTime, 20) || 'Instant',
    botOfflineMessage: cap(a.botOfflineMessage, 200) || undefined,
    botGoal: cap(a.botGoal, 400) || undefined,
    botPersonality: cap(a.botPersonality, 400) || undefined,
    botAdditionalInfo: cap(a.botAdditionalInfo, 1000) || undefined,
    botAnswerStyle: cap(a.botAnswerStyle, 120) || undefined,
  };
  return { agent, client };
}

export interface DemoPaySnapshot {
  businessName: string;
  label: string;
  amount: number;
  method: string;
  status: 'active' | 'claimed' | 'paid' | 'cancelled' | 'refunded' | 'disputed';
}

/** Snapshot link for a demo pay link; sample page, no real payment. */
export function demoPayLinkFor(link: PaymentLink, businessName: string): string {
  const payload = {
    v: 1,
    kind: 'demo-pay',
    business: cap(businessName, 120) || 'Sample business',
    label: cap(link.label, 160) || 'Sample payment',
    // USD amount: a Safepay link's amountPkr is its PKR charge, so
    // use the USD snapshot (0 = not recorded, never $PKR on the sample).
    amount: (() => { const usd = linkUsdAmount(link); return usd !== null && Number.isFinite(usd) ? Math.max(0, usd) : 0; })(),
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
  // Preserve every real status: a claimed/refunded/disputed sample
  // must not reopen as an active pay page (PayPage shows non-active
  // sample status honestly). Unknown values stay 'active' only for
  // old/hand-edited links with no recognisable status.
  const status = (['claimed', 'paid', 'cancelled', 'refunded', 'disputed'].includes(String(p.status))
    ? p.status : 'active') as DemoPaySnapshot['status'];
  return {
    businessName,
    label: cap(p.label, 160) || 'Sample payment',
    amount,
    method: cap(p.method, 30) || 'Bank',
    status,
  };
}
