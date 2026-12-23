// Corrupt-type hardening for the demo store (gap-hunt 2026-12-23z).
//
// The demo state lives in localStorage as plain JSON and loadState
// used to cast it straight to AppState, filling only missing fields
// with `??`. A hand-edited / older-build / partially-written value
// therefore reached the UI with the wrong type: widget avatarUrl as
// a number, dataFields as a string (chatbot .filter crash), client
// businessName as an object (React render crash), collections as
// strings (`.map` crash), leadCapture/smsEnabled saved as the string
// "false" staying truthy, and a numeric llmModel throwing inside
// resolveGeminiModel — which the loadState catch turned into a
// whole-demo seed reset, silently losing every saved demo edit.
//
// Everything below normalises field by field, reusing the shared
// widget normaliser. Valid saved values pass through unchanged
// (unknown extra keys are preserved, as the old spread did); only
// corrupt types are replaced with the same defaults the seed /
// legacy fill used. A corrupt entry is dropped or repaired on its
// own — it never resets the rest of the demo.
import {
  botLeadCaptureField,
  normalizeWidgetSettings,
  safeCount,
  safeDurationSec,
} from './agentStudioGuard.ts';
import { defaultTimezone } from './config.ts';
import { resolveGeminiModel } from './gemini.ts';
import { generateSystemPrompt, industryTemplate } from './industries.ts';
import {
  DEFAULT_DATA_FIELDS,
  type Agent,
  type AppState,
  type Brand,
  type Client,
  type DataField,
  type PlatformSettings,
} from './types.ts';

type Rec = Record<string, unknown>;

const isRec = (v: unknown): v is Rec =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);

/** Text field: a real string passes, anything else is the fallback. */
const text = (v: unknown, fallback = ''): string =>
  typeof v === 'string' ? v : fallback;

/** Optional text: a real string passes, junk becomes undefined. */
const optText = (v: unknown): string | undefined =>
  typeof v === 'string' ? v : undefined;

/**
 * Boolean field. A real boolean wins; the "false"/0 and "true"/1
 * spellings a hand-edited store can carry are honoured instead of
 * reading as truthy; anything else is the fallback.
 */
function boolField(v: unknown, fallback: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 'false' || v === 0) return false;
  if (v === 'true' || v === 1) return true;
  return fallback;
}

/** Optional boolean: junk becomes undefined (field absent). */
function optBool(v: unknown): boolean | undefined {
  if (v === undefined) return undefined;
  if (typeof v === 'boolean' || v === 'false' || v === 'true' || v === 0 || v === 1) {
    return boolField(v, true);
  }
  return undefined;
}

/** Finite number from a number or numeric string; else the fallback. */
function numField(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v
    : typeof v === 'string' && v.trim() ? Number(v)
    : Number.NaN;
  return Number.isFinite(n) ? n : fallback;
}

/** Money/price: finite and non-negative, else the fallback. */
const moneyField = (v: unknown, fallback: number): number => {
  const n = numField(v, Number.NaN);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

/** Nullable number: null stays null, corrupt becomes null (unset). */
function nullableNum(v: unknown, positive: boolean): number | null {
  const n = numField(v, Number.NaN);
  if (!Number.isFinite(n)) return null;
  return positive ? (n > 0 ? n : null) : n;
}

const enumField = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  allowed.includes(v as T) ? (v as T) : fallback;

const optEnum = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined =>
  allowed.includes(v as T) ? (v as T) : undefined;

/** Object entries of a stored collection; non-array is the fallback.
 *  Blank-id rows are dropped and duplicate ids keep the first copy
 *  (gap-hunt 2026-12-23as: duplicates inflated every dashboard count
 *  and blank-id ghosts could never be opened, edited or deleted);
 *  id/foreign keys are trimmed so a padded id still joins its parent. */
const ID_KEYS = ['id', 'clientId', 'agentId', 'sellerId', 'leadId', 'linkId', 'testAgentId'] as const;
function rows<T>(v: unknown, fallback: T[], fix: (row: Rec) => T): T[] {
  if (!Array.isArray(v)) return fallback;
  const seen = new Set<string>();
  const out: T[] = [];
  for (const fixed of v.filter(isRec).map(fix)) {
    const row = fixed as Rec;
    for (const k of ID_KEYS) {
      if (typeof row[k] === 'string') row[k] = (row[k] as string).trim();
    }
    const id = typeof row.id === 'string' ? row.id : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(fixed);
  }
  return out;
}

/** First copy wins for a keyed list (clients/agents/fields). */
function dedupeBy<T>(list: T[], key: (item: T) => string): T[] {
  const seen = new Set<string>();
  return list.filter((item) => {
    const k = key(item);
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

const CHANNELS = ['voice', 'chat', 'both'] as const;

/** Data-collection fields, same shape parseDataFields gives real mode. */
export function normalizeDemoDataFields(raw: unknown): DataField[] {
  if (!Array.isArray(raw) || raw.length === 0) return structuredClone(DEFAULT_DATA_FIELDS);
  const fields: DataField[] = [];
  for (const item of raw) {
    if (!isRec(item)) continue;
    if (typeof item.key !== 'string' || typeof item.label !== 'string') continue;
    if (!item.key.trim() || !item.label.trim()) continue;
    if (fields.some((f) => f.key === (item.key as string).trim())) continue;
    fields.push({
      key: (item.key as string).trim(),
      label: (item.label as string).trim(),
      // "false" must disable, not read as truthy; missing stays on,
      // matching the real-mode parser.
      enabled: boolField(item.enabled, true),
      ...(typeof item.custom === 'boolean' ? { custom: item.custom } : {}),
    });
  }
  return fields.length ? fields : structuredClone(DEFAULT_DATA_FIELDS);
}

function actionRows<T extends { id: string; name: string }>(
  raw: unknown,
  bodyKey: 'phone' | 'message',
): (T & Record<string, string>)[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  return raw
    .filter(isRec)
    .filter((r) => typeof r.id === 'string' && typeof r.name === 'string' && typeof r[bodyKey] === 'string')
    .map((r) => ({ id: (r.id as string).trim(), name: (r.name as string).trim(), [bodyKey]: (r[bodyKey] as string).trim() }))
    .filter((r) => r.id && r.name && r[bodyKey] && !seen.has(r.id) && (seen.add(r.id), true)) as (T & Record<string, string>)[];
}

/**
 * One stored demo agent, repaired field by field. Null when the
 * entry has no usable identity (not an object, or id/clientId not
 * strings) — that entry alone is dropped, the rest of the demo
 * survives. Also fills the Phase 1.1 fields older builds lacked,
 * exactly as normalizeAgent always did.
 */
export function normalizeDemoAgent(raw: unknown, businessName: string): Agent | null {
  if (!isRec(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
  if (typeof raw.clientId !== 'string' || !raw.clientId.trim()) return null;
  const industry = text(raw.industry).trim() || 'Other';
  const t = industryTemplate(industry);
  const voiceGoal = text(raw.voiceGoal, t.voiceGoal);
  const chatbotGoal = text(raw.chatbotGoal, t.chatbotGoal);
  const name = text(raw.name).trim() || 'Assistant';
  const greeting = text(raw.greeting);
  const knowledge = text(raw.knowledge);
  const status = enumField(raw.status, ['draft', 'active', 'paused'] as const,
    boolField(raw.active, true) ? 'active' : 'paused');
  const language = text(raw.language).trim() || 'English';
  const responsiveness = Math.min(100, Math.max(0, numField(raw.responsiveness, 50)));
  return {
    ...raw,
    id: raw.id.trim(),
    clientId: raw.clientId.trim(),
    sellerId: optText(raw.sellerId)?.trim() || undefined,
    name,
    greeting,
    knowledge,
    voice: text(raw.voice).trim() || 'Female — English (demo)',
    // SECURITY (Batch 9): scrub any API key saved by an older build
    // out of this browser's stored state — keys never live here.
    llmKey: '',
    voiceKey: '',
    active: status === 'active',
    demo: boolField(raw.demo, true),
    industry,
    agentType: enumField(raw.agentType, ['voice', 'chat', 'both'] as const, 'both'),
    status,
    voiceGoal,
    chatbotGoal,
    firstMessage: text(raw.firstMessage, greeting),
    systemPrompt: typeof raw.systemPrompt === 'string'
      ? raw.systemPrompt
      : generateSystemPrompt({ businessName, agentName: name, industry, voiceGoal, chatbotGoal, knowledge }),
    personalityDefault: boolField(raw.personalityDefault, true),
    timezone: text(raw.timezone).trim() ? (raw.timezone as string) : defaultTimezone(),
    language: language === 'English+Urdu mix' || !language ? 'English' : language,
    llmModel: resolveGeminiModel(optText(raw.llmModel)),
    responsiveness,
    voiceProvider: enumField(raw.voiceProvider, ['OpenAI', 'ElevenLabs'] as const, 'OpenAI'),
    voiceName: text(raw.voiceName).trim() || 'Alloy',
    dataFields: normalizeDemoDataFields(raw.dataFields),
    widget: normalizeWidgetSettings(raw.widget),
    callsCount: safeCount(raw.callsCount),
    chatsCount: safeCount(raw.chatsCount),
    website: optText(raw.website),
    createdAt: optText(raw.createdAt),
    transferPhone: optText(raw.transferPhone),
    smsEnabled: optBool(raw.smsEnabled),
    transferActions: actionRows(raw.transferActions, 'phone'),
    smsActions: actionRows(raw.smsActions, 'message'),
    botLlmModel: optText(raw.botLlmModel),
    botPersonality: optText(raw.botPersonality),
    botGoal: optText(raw.botGoal),
    botAdditionalInfo: optText(raw.botAdditionalInfo),
    botWaitTime: optText(raw.botWaitTime),
    botAnswerStyle: optText(raw.botAnswerStyle),
    botOfflineMessage: optText(raw.botOfflineMessage),
    botLeadCapture: raw.botLeadCapture === undefined
      ? undefined
      : botLeadCaptureField(raw.botLeadCapture),
    integrationRequest: optText(raw.integrationRequest),
    knowledgeItems: Array.isArray(raw.knowledgeItems)
      ? dedupeBy(
          raw.knowledgeItems.filter(isRec)
            .map((item) => ({
              ...(typeof item.id === 'string' && item.id.trim() ? { id: item.id.trim() } : {}),
              question: text(item.question),
              answer: text(item.answer),
              channel: enumField(item.channel, CHANNELS, 'both'),
            }))
            .filter((item) => item.question.trim() || item.answer.trim()),
          (item) => ('id' in item ? item.id as string : `${item.question}\u0000${item.answer}`),
        )
      : undefined,
  } as Agent;
}

/** One stored demo client; null when it has no usable id. */
export function normalizeDemoClient(raw: unknown): Client | null {
  if (!isRec(raw)) return null;
  if (typeof raw.id !== 'string' || !raw.id.trim()) return null;
  return {
    ...raw,
    id: raw.id.trim(),
    businessName: text(raw.businessName).trim() || 'Business',
    type: enumField(raw.type, ['salon', 'clinic', 'restaurant', 'gym', 'other'] as const, 'other'),
    phone: text(raw.phone),
    contactName: optText(raw.contactName)?.trim() || undefined,
    contactEmail: optText(raw.contactEmail)?.trim() || undefined,
    contactPhone: optText(raw.contactPhone)?.trim() || undefined,
    userId: typeof raw.userId === 'string' || raw.userId === null ? raw.userId : undefined,
    website: optText(raw.website),
    reviewUrl: optText(raw.reviewUrl),
    city: text(raw.city),
    monthlyPrice: moneyField(raw.monthlyPrice, 0),
    demo: boolField(raw.demo, true),
    status: optEnum(raw.status, ['pending', 'active', 'suspended'] as const),
    createdAt: text(raw.createdAt),
  } as Client;
}

const MONO_ACCENTS = ['#111111', '#3f3f46', '#6b7280'];

/** Stored demo brand over the seed brand, field by field. */
export function normalizeDemoBrand(raw: unknown, seed: Brand): Brand {
  if (!isRec(raw)) return seed;
  return {
    ...seed,
    ...raw,
    name: text(raw.name, seed.name),
    // Preserve the seller's saved mono accent shade (real mode does
    // via getBranding); anything else reads as the default shade.
    accent: MONO_ACCENTS.includes(text(raw.accent)) ? (raw.accent as string) : '#111111',
    logoUrl: text(raw.logoUrl),
    currency: optText(raw.currency),
    payJazzcash: optText(raw.payJazzcash),
    payEasypaisa: optText(raw.payEasypaisa),
    payBankName: optText(raw.payBankName),
    payAccountTitle: optText(raw.payAccountTitle),
    payAccountNumber: optText(raw.payAccountNumber),
    customDomain: optText(raw.customDomain),
    domainStatus: optEnum(raw.domainStatus, ['pending', 'verified'] as const),
    whatsappNumber: optText(raw.whatsappNumber),
    whatsappStatus: optEnum(raw.whatsappStatus, ['not_connected', 'pending', 'connected'] as const),
    googleCalendarEmail: optText(raw.googleCalendarEmail),
  } as Brand;
}

/** Nullable text setting: missing keeps the seed, corrupt is unset. */
function nullableText(raw: Rec, key: string, seedValue: string | null): string | null {
  if (!(key in raw)) return seedValue;
  return typeof raw[key] === 'string' ? raw[key] : null;
}

/** Stored demo platform settings over the seed settings. */
export function normalizeDemoSettings(raw: unknown, seed: PlatformSettings): PlatformSettings {
  if (!isRec(raw)) return seed;
  const affiliate = numField(raw.affiliateCommissionPercent, Number.NaN);
  return {
    ...seed,
    ...raw,
    yearlyFeePkr: moneyField(raw.yearlyFeePkr, seed.yearlyFeePkr) || seed.yearlyFeePkr,
    foundingFeePkr: 'foundingFeePkr' in raw ? nullableNum(raw.foundingFeePkr, true) : seed.foundingFeePkr,
    foundingLabel: text(raw.foundingLabel, seed.foundingLabel),
    phonePriceUsd: moneyField(raw.phonePriceUsd, seed.phonePriceUsd),
    domainPriceUsd: moneyField(raw.domainPriceUsd, seed.domainPriceUsd),
    // A corrupt rate is honestly unset (Setup pending), never a
    // negative/string rate flowing into checkout maths.
    usdPkrRate: 'usdPkrRate' in raw ? nullableNum(raw.usdPkrRate, true) : seed.usdPkrRate,
    bankName: nullableText(raw, 'bankName', seed.bankName),
    accountTitle: nullableText(raw, 'accountTitle', seed.accountTitle),
    iban: nullableText(raw, 'iban', seed.iban),
    jazzcash: nullableText(raw, 'jazzcash', seed.jazzcash),
    easypaisa: nullableText(raw, 'easypaisa', seed.easypaisa),
    supportEmail: nullableText(raw, 'supportEmail', seed.supportEmail),
    affiliateCommissionPercent: Number.isFinite(affiliate)
      ? Math.min(100, Math.max(0, affiliate))
      : undefined,
    landingHeadline: 'landingHeadline' in raw ? nullableText(raw, 'landingHeadline', null) : undefined,
    landingFeatures: 'landingFeatures' in raw ? nullableText(raw, 'landingFeatures', null) : undefined,
    landingFaq: 'landingFaq' in raw ? nullableText(raw, 'landingFaq', null) : undefined,
  } as PlatformSettings;
}

/** Chat threads: record of message arrays, corrupt messages dropped. */
function normalizeChats(raw: unknown): AppState['chats'] {
  if (!isRec(raw)) return {};
  const out: AppState['chats'] = {};
  for (const [rawKey, value] of Object.entries(raw)) {
    const key = rawKey.trim();
    if (!key || !Array.isArray(value)) continue;
    const messages = value.filter(isRec)
      .filter((m) => typeof m.text === 'string')
      .map((m) => ({
        role: enumField(m.role, ['user', 'agent'] as const, 'agent'),
        text: m.text as string,
        at: text(m.at),
      }));
    out[key] = out[key] ? [...out[key], ...messages] : messages;
  }
  return out;
}

const PAY_METHODS = ['Card', 'Safepay', 'PayPal', 'Bank', 'Cash', 'JazzCash', 'Easypaisa', 'Other'] as const;

/**
 * Whole stored demo state over the seed. Null when the stored value
 * is not a demo state at all (not an object, or clients/agents not
 * arrays) — the caller falls back to the seed, as before. Every
 * collection that is present but corrupt falls back to its seed /
 * empty default instead of reaching the UI as a string/object.
 */
export function normalizeDemoState(raw: unknown, seed: AppState): AppState | null {
  if (!isRec(raw)) return null;
  if (!Array.isArray(raw.clients) || !Array.isArray(raw.agents)) return null;
  const clients = dedupeBy(
    raw.clients.map(normalizeDemoClient).filter((c): c is Client => c !== null),
    (c) => c.id,
  );
  const agents = dedupeBy(
    raw.agents
      .map((a) => normalizeDemoAgent(
        a,
        clients.find((c) => isRec(a) && typeof a.clientId === 'string' && c.id === a.clientId.trim())?.businessName ?? 'Business',
      ))
      .filter((a): a is Agent => a !== null),
    (a) => a.id,
  );
  return {
    ...seed,
    ...raw,
    brand: normalizeDemoBrand(raw.brand, seed.brand),
    settings: normalizeDemoSettings(raw.settings, seed.settings),
    sellers: rows(raw.sellers, seed.sellers, (r) => ({
      ...r,
      id: text(r.id), name: text(r.name), email: text(r.email),
      phone: optText(r.phone),
      status: enumField(r.status, ['active', 'suspended'] as const, 'active'),
      clientCountDemo: safeCount(r.clientCountDemo),
      joinedAt: text(r.joinedAt),
      paidAt: typeof r.paidAt === 'string' || r.paidAt === null ? r.paidAt : undefined,
      expiresAt: typeof r.expiresAt === 'string' || r.expiresAt === null ? r.expiresAt : undefined,
      demo: boolField(r.demo, true),
    })),
    platformLeads: rows(raw.platformLeads, seed.platformLeads, (r) => ({
      ...r, id: text(r.id), name: text(r.name), phone: text(r.phone),
      interest: text(r.interest), at: text(r.at), demo: boolField(r.demo, true),
    })),
    promoCodes: rows(raw.promoCodes, seed.promoCodes, (r) => ({
      ...r, id: text(r.id), code: text(r.code),
      percentOff: Math.min(100, Math.max(0, numField(r.percentOff, 0))),
      active: boolField(r.active, true),
      expiresAt: typeof r.expiresAt === 'string' || r.expiresAt === null ? r.expiresAt : undefined,
      maxUses: 'maxUses' in r ? nullableNum(r.maxUses, true) : undefined,
      usedCount: 'usedCount' in r ? safeCount(r.usedCount) : undefined,
      createdAt: text(r.createdAt), demo: boolField(r.demo, true),
    })),
    paymentRequests: rows(raw.paymentRequests, seed.paymentRequests, (r) => ({
      ...r, id: text(r.id), name: text(r.name), email: text(r.email), phone: text(r.phone),
      promoCode: typeof r.promoCode === 'string' ? r.promoCode : null,
      discountPercent: 'discountPercent' in r ? nullableNum(r.discountPercent, false) : null,
      amountPkr: moneyField(r.amountPkr, 0),
      currency: optText(r.currency),
      method: enumField(r.method, ['bank', 'jazzcash', 'easypaisa'] as const, 'bank'),
      receiptPath: typeof r.receiptPath === 'string' ? r.receiptPath : null,
      status: enumField(r.status, ['pending', 'verified', 'rejected'] as const, 'pending'),
      note: typeof r.note === 'string' ? r.note : null,
      whatsappNotifiedAt: typeof r.whatsappNotifiedAt === 'string' ? r.whatsappNotifiedAt : null,
      referrerSellerId: typeof r.referrerSellerId === 'string' || r.referrerSellerId === null ? r.referrerSellerId : undefined,
      at: text(r.at), demo: boolField(r.demo, true),
    })),
    clients,
    agents,
    knowledgeSources: rows(raw.knowledgeSources, seed.knowledgeSources, (r) => ({
      ...r, id: text(r.id), agentId: text(r.agentId),
      kind: enumField(r.kind, ['text', 'url', 'file'] as const, 'text'),
      title: text(r.title), content: text(r.content), url: text(r.url),
      enabled: boolField(r.enabled, true),
      channel: optEnum(r.channel, CHANNELS),
      demo: boolField(r.demo, true),
    })),
    prospects: rows(raw.prospects, seed.prospects, (r) => ({
      ...r, id: text(r.id), businessName: text(r.businessName), email: text(r.email),
      whatsapp: optText(r.whatsapp), city: optText(r.city),
      industry: text(r.industry), testAgentId: text(r.testAgentId),
      status: enumField(r.status, ['New', 'Demo Sent', 'Replied', 'Closed', 'Lost'] as const, 'New'),
      demo: boolField(r.demo, true), createdAt: text(r.createdAt),
    })),
    payments: rows(raw.payments, seed.payments, (r) => ({
      ...r, id: text(r.id), clientId: text(r.clientId), label: text(r.label),
      amount: moneyField(r.amount, 0),
      method: enumField(r.method, PAY_METHODS, 'Other'),
      provider: r.provider === 'safepay' || r.provider === null ? r.provider : undefined,
      status: enumField(r.status, ['Paid', 'Pending'] as const, 'Pending'),
      at: text(r.at), linkId: optText(r.linkId), demo: boolField(r.demo, true),
    })),
    paymentLinks: rows(raw.paymentLinks, seed.paymentLinks, (r) => ({
      ...r, id: text(r.id), token: text(r.token), sellerId: text(r.sellerId),
      clientId: text(r.clientId), label: text(r.label),
      amountPkr: moneyField(r.amountPkr, 0),
      currency: optText(r.currency),
      method: enumField(r.method, PAY_METHODS, 'Other'),
      provider: r.provider === 'safepay' || r.provider === null ? r.provider : undefined,
      amountUsdMinor: 'amountUsdMinor' in r ? nullableNum(r.amountUsdMinor, false) : undefined,
      fxRatePkrPerUsd: 'fxRatePkrPerUsd' in r ? nullableNum(r.fxRatePkrPerUsd, true) : undefined,
      amountPkrMinor: 'amountPkrMinor' in r ? nullableNum(r.amountPkrMinor, false) : undefined,
      // An unknown status must never read as a sendable/payable link.
      status: enumField(r.status,
        ['active', 'claimed', 'paid', 'cancelled', 'refunded', 'disputed'] as const, 'cancelled'),
      reference: optText(r.reference), paidAt: optText(r.paidAt),
      createdAt: text(r.createdAt), demo: boolField(r.demo, true),
    })),
    bookings: rows(raw.bookings, [], (r) => ({
      ...r, id: text(r.id), leadId: optText(r.leadId), clientId: text(r.clientId),
      agentId: optText(r.agentId), name: text(r.name), phone: text(r.phone),
      service: optText(r.service), appointment: text(r.appointment),
      appointmentAt: typeof r.appointmentAt === 'string' || r.appointmentAt === null
        ? r.appointmentAt : undefined,
      appointmentTimezone: typeof r.appointmentTimezone === 'string' || r.appointmentTimezone === null
        ? r.appointmentTimezone : undefined,
      status: enumField(r.status, ['booked', 'confirmed', 'cancelled'] as const, 'booked'),
      source: enumField(r.source, ['chat_widget', 'test_call'] as const, 'chat_widget'),
      at: text(r.at), demo: boolField(r.demo, true),
    })),
    phoneSetups: rows(raw.phoneSetups, [], (r) => ({
      ...r, id: text(r.id), sellerId: optText(r.sellerId), clientId: optText(r.clientId),
      agentId: text(r.agentId),
      kind: enumField(r.kind, ['new', 'forwarding', 'sip'] as const, 'new'),
      country: text(r.country),
      existingNumber: optText(r.existingNumber),
      sipHost: optText(r.sipHost), sipUsername: optText(r.sipUsername),
      // Unknown status stays honestly pending, never "connected".
      status: enumField(r.status,
        ['setup_pending', 'in_progress', 'connected', 'rejected', 'cancelled'] as const,
        'setup_pending'),
      createdAt: text(r.createdAt), demo: boolField(r.demo, true),
    })),
    phoneSetupsUnavailable: typeof raw.phoneSetupsUnavailable === 'boolean'
      ? raw.phoneSetupsUnavailable : undefined,
    webhooks: rows(raw.webhooks, [], (r) => ({
      ...r, id: text(r.id), url: text(r.url),
      events: Array.isArray(r.events)
        ? r.events.filter((e) => ['call_ended', 'lead_captured', 'booking_created', 'payment_paid'].includes(e as string))
        : [],
      active: boolField(r.active, true),
      demo: boolField(r.demo, true), createdAt: text(r.createdAt),
    })),
    referrals: rows(raw.referrals, [], (r) => ({
      ...r, id: text(r.id), referredEmail: text(r.referredEmail),
      referredName: optText(r.referredName),
      status: enumField(r.status, ['signed_up', 'paid'] as const, 'signed_up'),
      commissionPkr: moneyField(r.commissionPkr, 0),
      at: text(r.at), demo: boolField(r.demo, true),
    })),
    chats: normalizeChats(raw.chats),
    chatsByAgent: raw.chatsByAgent === undefined ? undefined : normalizeChats(raw.chatsByAgent),
    calls: rows(raw.calls, seed.calls, (r) => ({
      ...r, id: text(r.id), clientId: text(r.clientId), agentId: optText(r.agentId),
      caller: text(r.caller), summary: text(r.summary),
      durationSec: safeDurationSec(r.durationSec),
      at: text(r.at), demo: boolField(r.demo, true),
      transcript: Array.isArray(r.transcript)
        ? r.transcript.filter(isRec)
            .filter((m) => typeof m.text === 'string')
            .map((m) => ({
              who: enumField(m.who, ['agent', 'caller'] as const, 'agent'),
              text: m.text as string,
            }))
        : undefined,
      recordingUrl: typeof r.recordingUrl === 'string' || r.recordingUrl === null
        ? r.recordingUrl : undefined,
    })),
    leads: rows(raw.leads, seed.leads, (r) => ({
      ...r, id: text(r.id), clientId: text(r.clientId), agentId: optText(r.agentId),
      status: optEnum(r.status, ['new', 'contacted', 'booked', 'closed', 'lost'] as const),
      name: text(r.name), phone: text(r.phone), note: text(r.note),
      collectedData: isRec(r.collectedData)
        ? Object.fromEntries(
            Object.entries(r.collectedData).filter(([, v]) => typeof v === 'string'),
          ) as Record<string, string>
        : undefined,
      at: text(r.at), demo: boolField(r.demo, true),
    })),
    support: rows(raw.support, seed.support, (r) => ({
      ...r, id: text(r.id), clientId: text(r.clientId),
      from: enumField(r.from, ['client', 'seller'] as const, 'client'),
      text: text(r.text), at: text(r.at),
    })),
  } as AppState;
}
