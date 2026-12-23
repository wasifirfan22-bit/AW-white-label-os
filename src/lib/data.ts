// Real-mode data access (Supabase). Used by Dashboard/AgentStudio when
// VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are present. RLS scopes every
// query to the signed-in seller via my_seller_id(); seller_id is also set
// explicitly on writes so rows always belong to the current seller.
// Demo mode never imports results from here into the UI — Dashboard only
// calls these functions when dataMode === 'supabase'.

import { supabase } from './supabase';
import { normalizeWidgetSettings } from './agentStudioGuard';
import { chatRowsToAgentRecord, chatRowsToRecord, MAX_CHAT_SESSIONS_LOADED, type ChatSessionRow } from './chatPersist';
import { resolveGeminiModel } from './gemini';
import { PLATFORM_NAME , defaultTimezone } from './config';
import { formatKnowledgeItems, normalizeChannel, parseKnowledgeItems } from './knowledge';
import {
  DEFAULT_DATA_FIELDS,
  type Agent,
  type AgentStatus,
  type AgentType,
  type AppState,
  type Booking,
  type Brand,
  type BusinessType,
  type ChatMessage,
  type Client,
  type DataField,
  type DemoCall,
  type KnowledgeSource,
  type Lead,
  type PaymentRecord,
  type PaymentLink,
  type PhoneSetup,
  type PhoneSetupKind,
  type PhoneSetupStatus,
  type PlatformSettings,
  type Prospect,
  type ProspectStatus,
  type Referral,
  type SmsAction,
  type TransferAction,
  type SupportMessage,
  type VoiceProvider,
  type Webhook,
  type WidgetIcon,
  type WidgetSettings,
  type WidgetSize,
} from './types';

export interface KnowledgeEntryRecord {
  id: string;
  agentId: string;
  question: string;
  answer: string;
  channel: 'voice' | 'chat' | 'both';
}

export interface SubscriptionRecord {
  id: string;
  clientId: string;
  kind: 'seller_platform' | 'client_agent';
  amountPkr: number;
  periodStart: string;
  periodEnd: string;
  status: 'active' | 'expired' | 'cancelled';
}

export function isUuid(v: unknown): v is string {
  return typeof v === 'string'
    && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
}

export function newUuid(): string {
  const c = globalThis.crypto;
  if (c && typeof c.randomUUID === 'function') return c.randomUUID();
  // Fallback UUID v4 shape for older browsers.
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (ch) => {
    const r = Math.floor(Math.random() * 16);
    const v = ch === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

function requireSupabase() {
  if (!supabase) throw new Error('Supabase is not configured. Please set the Supabase environment variables and reload.');
  return supabase;
}

function fail(error: { message: string } | null): void {
  if (error) throw new Error(error.message);
}

// Cached seller id, KEYED BY AUTH UID: signing out and in as a different
// seller in the same browser must never reuse the previous seller's id
// (that leaked one account's workspace into another). The cache is also
// cleared on any auth change to a different / no user.
let cachedSellerId: string | null = null;
let cachedSellerUid: string | null = null;

export function clearCachedSellerId(): void {
  cachedSellerId = null;
  cachedSellerUid = null;
}

if (supabase) {
  supabase.auth.onAuthStateChange((_event, session) => {
    const uid = session?.user?.id ?? null;
    if (uid !== cachedSellerUid) clearCachedSellerId();
  });
}

export async function getSellerId(): Promise<string> {
  const sb = requireSupabase();
  const { data: sessionData } = await sb.auth.getSession();
  const uid = sessionData.session?.user?.id ?? null;
  if (!uid) {
    clearCachedSellerId();
    throw new Error('No active seller account was found for this login. Please contact the platform owner to activate your seller account.');
  }
  if (cachedSellerId && cachedSellerUid === uid) return cachedSellerId;
  clearCachedSellerId();
  const first = await sb.rpc('my_seller_id');
  fail(first.error);
  let id = typeof first.data === 'string' && first.data.trim() ? first.data.trim() : null;
  if (!id) {
    // First-login claim: link a pre-created seller row (by email) to this login.
    const claim = await sb.rpc('claim_seller_profile');
    if (!claim.error && typeof claim.data === 'string' && claim.data.trim()) id = claim.data.trim();
  }
  if (!id) {
    throw new Error('No active seller account was found for this login. Please contact the platform owner to activate your seller account.');
  }
  cachedSellerId = id;
  cachedSellerUid = uid;
  return id;
}

// Corrupt-row guards (gap-hunt 2026-12-23as): PostgREST can hand back
// null data / null entries / numeric strings / padded ids, and every
// list mapper used to cast straight through — one bad row crashed the
// whole workspace load or inflated counts. rowList drops non-object
// and duplicate-id rows (first copy wins); the field helpers below
// keep corrupt types out of the UI the way demoStoreGuard does.
type RowRec = Record<string, unknown>;
const isRow = (v: unknown): v is RowRec =>
  Boolean(v) && typeof v === 'object' && !Array.isArray(v);
function rowList<T extends { id: string }>(data: unknown): T[] {
  if (!Array.isArray(data)) return [];
  const seen = new Set<string>();
  const out: T[] = [];
  for (const row of data) {
    if (!isRow(row)) continue;
    const id = typeof row.id === 'string' ? row.id.trim() : '';
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({ ...(row as T), id });
  }
  return out;
}
const rowText = (v: unknown, fallback = ''): string =>
  typeof v === 'string' ? v : fallback;
const rowTrim = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim() ? v.trim() : undefined;
function rowNum(v: unknown, fallback: number): number {
  const n = typeof v === 'number' ? v
    : typeof v === 'string' && v.trim() ? Number(v) : Number.NaN;
  return Number.isFinite(n) ? n : fallback;
}
const rowMoney = (v: unknown, fallback = 0): number => {
  const n = rowNum(v, Number.NaN);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};
const rowCount = (v: unknown): number => Math.max(0, Math.trunc(rowNum(v, 0)));
/** Boolean column: "false"/0 must not read as enabled. */
function rowBool(v: unknown, fallback: boolean): boolean {
  if (typeof v === 'boolean') return v;
  if (v === 'false' || v === 0) return false;
  if (v === 'true' || v === 1) return true;
  return fallback;
}
const rowEnum = (v: unknown): string =>
  typeof v === 'string' ? v.trim().toLowerCase() : '';

function formatAt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 16).replace('T', ' ') : d.toLocaleString('en-GB');
}

function dateOnly(iso: string): string {
  return typeof iso === 'string' ? iso.slice(0, 10) : '';
}

// ---------- Row shapes (subset of columns the seller UI uses) ----------

interface ClientRow {
  id: string;
  business_name: string;
  business_type: string;
  phone: string;
  city: string | null;
  monthly_price_pkr: number;
  // DELTA #3d contact details (nullable; seller-collected).
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  // DELTA #6: Google review link the seller shares with the client.
  review_url: string | null;
  // DELTA #13: client business website. Optional because rows read from
  // a database where DELTA #13 has not run yet have no such column.
  website?: string | null;
  // DELTA #4 client claim: linked Auth user id, null until the client
  // signs in with the contact email.
  user_id: string | null;
  // DELTA #7: client self-signup status — 'pending' until the seller
  // approves the client in the Clients tab.
  status: string | null;
  created_at: string;
}

interface AgentRow {
  id: string;
  client_id: string;
  seller_id: string;
  name: string;
  greeting: string;
  voice: string;
  active: boolean;
  industry: string;
  agent_type: string;
  status: string;
  voice_goal: string;
  chatbot_goal: string;
  first_message: string;
  system_prompt: string;
  personality_default: boolean;
  timezone: string;
  language: string;
  llm_model: string;
  responsiveness: number;
  voice_provider: string;
  voice_name: string;
  data_fields: unknown;
  widget_settings: unknown;
  calls_count: number;
  chats_count: number;
  created_at: string;
}

interface KnowledgeRow {
  id: string;
  agent_id: string;
  question: string;
  answer: string;
  channel?: string | null;
}

interface SourceRow {
  id: string;
  agent_id: string;
  kind: string;
  title: string;
  content: string;
  url: string | null;
  enabled: boolean;
  channel?: string | null;
}

interface ProspectRow {
  id: string;
  business_name: string;
  email: string;
  whatsapp?: string | null;
  city?: string | null;
  industry: string;
  test_agent_id: string | null;
  status: string;
  created_at: string;
}

interface LeadRow {
  id: string;
  client_id: string;
  agent_id: string | null;
  name: string;
  phone: string;
  note: string | null;
  collected_data: unknown;
  created_at: string;
}

interface SupportRow {
  id: string;
  client_id: string;
  sender: string;
  body: string;
  created_at: string;
}

interface InvoiceRow {
  id: string;
  client_id: string | null;
  amount_pkr: number;
  method: string | null;
  status: string;
  created_at: string;
  // Optional columns (added by a later delta): present only once that
  // SQL has run. Reads/writes must tolerate their absence.
  link_id?: string | null;
  label?: string | null;
}

function isMissingColumnError(error: { message: string } | null, columns: string[]): boolean {
  if (!error) return false;
  const m = error.message.toLowerCase();
  return columns.some((c) => m.includes(c)) &&
    (m.includes('column') || m.includes('schema cache') || m.includes('could not find'));
}

interface SubscriptionRow {
  id: string;
  client_id: string | null;
  kind: string;
  amount_pkr: number;
  period_start: string;
  period_end: string;
  status: string;
}

// ---------- Mappers ----------

function clientFromRow(r: ClientRow): Client {
  return {
    id: rowText(r.id).trim(),
    businessName: rowText(r.business_name).trim() || 'Business',
    type: (['salon', 'clinic', 'restaurant', 'gym', 'other'].includes(rowEnum(r.business_type)) ? rowEnum(r.business_type) : 'other') as BusinessType,
    phone: rowText(r.phone),
    city: rowTrim(r.city) || '—',
    monthlyPrice: rowMoney(r.monthly_price_pkr),
    contactName: rowTrim(r.contact_name),
    contactEmail: rowTrim(r.contact_email),
    contactPhone: rowTrim(r.contact_phone),
    reviewUrl: rowTrim(r.review_url),
    website: rowTrim(r.website),
    userId: rowTrim(r.user_id) ?? null,
    // Unknown status must not silently read as an approved client.
    status: (['pending', 'active', 'suspended'].includes(rowEnum(r.status)) ? rowEnum(r.status) : 'pending') as Client['status'],
    demo: false,
    createdAt: dateOnly(r.created_at),
  };
}

function parseDataFields(raw: unknown): DataField[] {
  if (!Array.isArray(raw) || raw.length === 0) return structuredClone(DEFAULT_DATA_FIELDS);
  const fields: DataField[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object') {
      const o = item as Record<string, unknown>;
      if (typeof o.key === 'string' && typeof o.label === 'string'
        && o.key.trim() && o.label.trim()
        && !fields.some((f) => f.key === (o.key as string).trim())) {
        fields.push({ key: (o.key as string).trim(), label: (o.label as string).trim(), enabled: rowBool(o.enabled, true), custom: rowBool(o.custom, false) });
      }
    }
  }
  return fields.length ? fields : structuredClone(DEFAULT_DATA_FIELDS);
}

function parseWidget(raw: unknown): WidgetSettings {
  // Shared normaliser (gap-hunt 2026-12-23y): the bot object used to
  // be cast unchecked, so corrupt field types (leadCapture "false",
  // non-string offline message/avatar) reached the builder/widget
  // as-is. Both mapper paths now sanitise identically.
  return normalizeWidgetSettings(raw);
}

// Agent fields with no agents-table column (build-form website, SMS &
// Transfer tab, integration request) persist inside the widget_settings
// jsonb under an `extras` key, next to the widget appearance keys and
// the `bot` key — the same pattern the Bot Builder fields already use.
// Before this (2026-12-12 wave-2 audit) they lived only in memory in
// real mode and reset on every reload. parseWidget deliberately does
// not surface `extras` on WidgetSettings; agentEditableFields writes it
// after spreading a.widget so a stale copy can never clobber the
// current values, and the widget/bot keys are written alongside it.
interface AgentExtras {
  website?: string;
  transferPhone?: string;
  smsActions?: SmsAction[];
  smsEnabled?: boolean;
  transferActions?: TransferAction[];
  integrationRequest?: string;
}

function parseAgentExtras(raw: unknown): AgentExtras {
  if (!raw || typeof raw !== 'object') return {};
  const extras = (raw as Record<string, unknown>).extras;
  if (!extras || typeof extras !== 'object') return {};
  const o = extras as Record<string, unknown>;
  const smsActions: SmsAction[] = [];
  if (Array.isArray(o.smsActions)) {
    for (const item of o.smsActions) {
      if (item && typeof item === 'object') {
        const a = item as Record<string, unknown>;
        if (typeof a.id === 'string' && typeof a.name === 'string' && typeof a.message === 'string'
          && a.id.trim() && a.name.trim() && a.message.trim()
          && !smsActions.some((x) => x.id === (a.id as string).trim())) {
          smsActions.push({ id: (a.id as string).trim(), name: (a.name as string).trim(), message: (a.message as string).trim() });
        }
      }
    }
  }
  const transferActions: TransferAction[] = [];
  if (Array.isArray(o.transferActions)) {
    for (const item of o.transferActions) {
      if (item && typeof item === 'object') {
        const a = item as Record<string, unknown>;
        if (typeof a.id === 'string' && typeof a.name === 'string' && typeof a.phone === 'string'
          && a.id.trim() && a.name.trim() && a.phone.trim()
          && !transferActions.some((x) => x.id === (a.id as string).trim())) {
          transferActions.push({ id: (a.id as string).trim(), name: (a.name as string).trim(), phone: (a.phone as string).trim() });
        }
      }
    }
  }
  return {
    website: rowTrim(o.website),
    transferPhone: rowTrim(o.transferPhone),
    smsActions: smsActions.length ? smsActions : undefined,
    smsEnabled: o.smsEnabled === undefined ? undefined : rowBool(o.smsEnabled, false),
    transferActions: transferActions.length ? transferActions : undefined,
    integrationRequest: rowTrim(o.integrationRequest),
  };
}

function agentFromRow(r: AgentRow, knowledge: string): Agent {
  const status = (['draft', 'active', 'paused'].includes(rowEnum(r.status)) ? rowEnum(r.status) : 'draft') as AgentStatus;
  const extras = parseAgentExtras(r.widget_settings);
  return {
    id: rowText(r.id).trim(),
    clientId: rowText(r.client_id).trim(),
    // CALL-COUNT FIX (2026-12-07, live test): this was missing, so
    // App.callDone's `if (agent?.sellerId)` guard never ran in real mode —
    // the increment RPC was never called and the count stayed 0 even after
    // reload. mapAgentRow (public path) already had it.
    sellerId: rowTrim(r.seller_id),
    name: rowText(r.name).trim() || 'Assistant',
    greeting: rowText(r.greeting),
    knowledge: rowText(knowledge),
    voice: rowText(r.voice),
    // Raw API keys are never stored in the database (only has_* flags).
    llmKey: '',
    voiceKey: '',
    active: status === 'active',
    demo: false,
    industry: rowTrim(r.industry) || 'Other',
    agentType: (['voice', 'chat', 'both'].includes(rowEnum(r.agent_type)) ? rowEnum(r.agent_type) : 'both') as AgentType,
    status,
    voiceGoal: rowText(r.voice_goal),
    chatbotGoal: rowText(r.chatbot_goal),
    firstMessage: typeof r.first_message === 'string' ? r.first_message : rowText(r.greeting),
    systemPrompt: rowText(r.system_prompt),
    personalityDefault: rowBool(r.personality_default, true),
    timezone: rowTrim(r.timezone) || defaultTimezone(),
    language: rowTrim(r.language) || 'English',
    llmModel: resolveGeminiModel(r.llm_model),
    responsiveness: Math.min(100, Math.max(0, rowNum(r.responsiveness, 50))),
    voiceProvider: (rowEnum(r.voice_provider) === 'elevenlabs' ? 'ElevenLabs' : 'OpenAI') as VoiceProvider,
    voiceName: rowTrim(r.voice_name) || 'Alloy',
    dataFields: parseDataFields(r.data_fields),
    widget: parseWidget(r.widget_settings),
    botLlmModel: parseWidget(r.widget_settings).bot?.llmModel,
    botPersonality: parseWidget(r.widget_settings).bot?.personality,
    botGoal: parseWidget(r.widget_settings).bot?.goal,
    botAdditionalInfo: parseWidget(r.widget_settings).bot?.additionalInfo,
    botWaitTime: parseWidget(r.widget_settings).bot?.waitTime,
    botAnswerStyle: parseWidget(r.widget_settings).bot?.answerStyle,
    botOfflineMessage: parseWidget(r.widget_settings).bot?.offlineMessage,
    botLeadCapture: parseWidget(r.widget_settings).bot?.leadCapture,
    website: extras.website,
    transferPhone: extras.transferPhone,
    smsActions: extras.smsActions,
    smsEnabled: extras.smsEnabled,
    transferActions: extras.transferActions,
    integrationRequest: extras.integrationRequest,
    callsCount: rowCount(r.calls_count),
    chatsCount: rowCount(r.chats_count),
    createdAt: typeof r.created_at === 'string' && r.created_at ? r.created_at.slice(0, 10) : undefined,
  };
}

function agentEditableFields(a: Agent) {
  // An explicitly cleared first message ('') must stay cleared: the old
  // `a.firstMessage || a.greeting` wrote the previous greeting back into
  // the greeting column, and agentFromRow's first_message fallback then
  // resurrected it on reload. Only an absent firstMessage (legacy/demo
  // partial) falls back to greeting. Both columns get the same value.
  const firstMessage = a.firstMessage ?? a.greeting;
  return {
    name: a.name,
    greeting: firstMessage,
    voice: `${a.voiceProvider} — ${a.voiceName}`,
    active: a.status === 'active',
    has_llm_key: Boolean(a.llmKey),
    has_voice_key: Boolean(a.voiceKey),
    industry: a.industry,
    agent_type: a.agentType,
    status: a.status,
    voice_goal: a.voiceGoal,
    chatbot_goal: a.chatbotGoal,
    first_message: firstMessage,
    system_prompt: a.systemPrompt,
    personality_default: a.personalityDefault,
    timezone: a.timezone,
    language: a.language,
    llm_model: a.llmModel,
    responsiveness: a.responsiveness,
    voice_provider: a.voiceProvider,
    voice_name: a.voiceName,
    data_fields: a.dataFields,
    widget_settings: {
      ...a.widget,
      bot: {
        llmModel: a.botLlmModel, personality: a.botPersonality, goal: a.botGoal,
        additionalInfo: a.botAdditionalInfo, waitTime: a.botWaitTime,
        answerStyle: a.botAnswerStyle, offlineMessage: a.botOfflineMessage,
        leadCapture: a.botLeadCapture,
      },
      // Written after the a.widget spread (like `bot` above) so the
      // current agent values always win; see parseAgentExtras.
      extras: {
        website: a.website,
        transferPhone: a.transferPhone,
        smsActions: a.smsActions,
        smsEnabled: a.smsEnabled,
        transferActions: a.transferActions,
        integrationRequest: a.integrationRequest,
      },
    },
  };
}

export function parseKnowledgeText(
  text: string,
): { question: string; answer: string; channel: 'voice' | 'chat' | 'both' }[] {
  if (typeof text !== 'string') return [];
  return parseKnowledgeItems(text).map((i) => ({
    question: i.question,
    answer: i.answer,
    channel: i.channel,
  }));
}

function knowledgeTextFromRows(rows: KnowledgeRow[]): string {
  return formatKnowledgeItems(
    rowList<KnowledgeRow>(rows).map((r) => ({
      question: rowText(r.question),
      answer: rowText(r.answer),
      channel: normalizeChannel(r.channel),
    })),
  );
}

// ---------- Clients ----------

export async function listClients(): Promise<Client[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('clients').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return rowList<ClientRow>(data).map(clientFromRow);
}

export async function createClient(client: Client): Promise<Client> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const base = {
    id: client.id,
    seller_id: sellerId,
    business_name: client.businessName,
    business_type: client.type,
    phone: client.phone,
    city: client.city === '—' ? null : client.city,
    monthly_price_pkr: client.monthlyPrice,
    contact_name: client.contactName?.trim() || null,
    contact_email: client.contactEmail?.trim() || null,
    contact_phone: client.contactPhone?.trim() || null,
    review_url: client.reviewUrl?.trim() || null,
    status: client.status ?? 'active',
  };
  // website is a DELTA #13 column: include it when set, and on a
  // database where that delta has not run yet retry without it instead
  // of failing the whole client save. The returned client then honestly
  // has no website (it was not stored) rather than pretending it saved.
  const website = client.website?.trim() || null;
  const payload: Record<string, unknown> = website ? { ...base, website } : base;
  const first = await sb
    .from('clients')
    .upsert(payload)
    .select()
    .single();
  if (!first.error) return clientFromRow(first.data as ClientRow);
  if (website && isMissingColumnError(first.error, ['website'])) {
    const retry = await sb.from('clients').upsert(base).select().single();
    fail(retry.error);
    return clientFromRow(retry.data as ClientRow);
  }
  fail(first.error);
  throw new Error('Client could not be saved. Please try again.');
}

export async function updateClientPrice(clientId: string, price: number): Promise<void> {
  const sb = requireSupabase();
  // .select('id'): a no-row update (deleted client / RLS) has no
  // error, so without this the UI claimed the price saved when the
  // old price came back on reload.
  const { data, error } = await sb.from('clients').update({ monthly_price_pkr: price }).eq('id', clientId).select('id');
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That client could not be found on the server — the price was not saved. Reload the workspace and try again.');
  }
}

// Partial client update for the Clients edit form. Contact fields map to
// the DELTA #3d columns; an empty string clears the stored value (null).
// website maps to the DELTA #13 column: on a database where that delta
// has not run yet, the rest of the update still saves and then this
// throws a plain error — the website was NOT stored, and the caller
// must not be told the whole edit saved.
export async function updateClient(
  clientId: string,
  patch: Partial<Omit<Client, 'id' | 'createdAt' | 'demo'>>,
): Promise<void> {
  const sb = requireSupabase();
  const row: Record<string, unknown> = {};
  if (patch.businessName !== undefined) row.business_name = patch.businessName;
  if (patch.type !== undefined) row.business_type = patch.type;
  if (patch.phone !== undefined) row.phone = patch.phone;
  if (patch.city !== undefined) row.city = patch.city === '—' || patch.city === '' ? null : patch.city;
  if (patch.monthlyPrice !== undefined) row.monthly_price_pkr = patch.monthlyPrice;
  if (patch.contactName !== undefined) row.contact_name = patch.contactName.trim() || null;
  if (patch.contactEmail !== undefined) row.contact_email = patch.contactEmail.trim() || null;
  if (patch.contactPhone !== undefined) row.contact_phone = patch.contactPhone.trim() || null;
  if (patch.reviewUrl !== undefined) row.review_url = patch.reviewUrl.trim() || null;
  if (patch.website !== undefined) row.website = patch.website.trim() || null;
  if (patch.status !== undefined) row.status = patch.status;
  if (Object.keys(row).length === 0) return;
  const { data, error } = await sb.from('clients').update(row).eq('id', clientId).select('id');
  if (!error) {
    // Zero rows (deleted client / RLS) is not a saved edit.
    if (!data || data.length === 0) {
      throw new Error('That client could not be found on the server — the changes were not saved. Reload the workspace and try again.');
    }
    return;
  }
  if ('website' in row && isMissingColumnError(error, ['website'])) {
    const { website: _website, ...rest } = row;
    if (Object.keys(rest).length > 0) {
      const retry = await sb.from('clients').update(rest).eq('id', clientId).select('id');
      fail(retry.error);
      if (!retry.data || retry.data.length === 0) {
        throw new Error('That client could not be found on the server — the changes were not saved. Reload the workspace and try again.');
      }
    }
    throw new Error(
      'The other client changes were saved, but the website was not: the database update for client websites (DELTA #13) has not been run yet.',
    );
  }
  fail(error);
}

export async function deleteAgent(agentId: string): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('agents').delete().eq('id', agentId).eq('seller_id', sellerId).select('id');
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That agent could not be found on the server — it was not deleted. Reload the workspace and try again.');
  }
}

export async function deleteClient(clientId: string): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('clients').delete().eq('id', clientId).eq('seller_id', sellerId).select('id');
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That client could not be found on the server — it was not deleted. Reload the workspace and try again.');
  }
}

export interface ClientSignupInput {
  sellerId: string;
  businessName: string;
  type: BusinessType;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  city: string;
  website?: string;
}

/**
 * Client self-signup (DELTA #7, Step 3): a business signs itself up from
 * the seller's join link. The SECURITY DEFINER RPC inserts the row with
 * status 'pending' — the seller must approve it before the client can sign
 * in to the portal. The Auth user id (from the sign-up just before this
 * call) is stored as user_id so the portal claim matches on first sign-in.
 */
export async function registerClient(input: ClientSignupInput): Promise<string> {
  const sb = requireSupabase();
  const { data, error } = await sb.rpc('register_client', {
    p_seller_id: input.sellerId,
    p_business_name: input.businessName,
    p_business_type: input.type,
    p_contact_name: input.contactName,
    p_contact_email: input.contactEmail,
    p_contact_phone: input.contactPhone || null,
    p_city: input.city || null,
    p_website: input.website || null,
  });
  fail(error);
  if (!data) throw new Error('Signup could not be saved. Please try again.');
  return data as string;
}

// ---------- Agents + knowledge ----------

export async function listKnowledge(agentId: string): Promise<KnowledgeEntryRecord[]> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('agent_knowledge').select('*').eq('agent_id', agentId).order('created_at', { ascending: true });
  fail(error);
  return rowList<KnowledgeRow>(data).map((r) => ({ id: r.id, agentId: rowText(r.agent_id).trim(), question: rowText(r.question), answer: rowText(r.answer), channel: normalizeChannel(r.channel) }));
}

// Replaces the agent's knowledge rows with the parsed Q/A lines from the
// Studio knowledge text (plain fact lines are stored with an empty question).
// New rows are inserted before old rows are removed, so a failed save
// cannot wipe the existing knowledge.
export async function upsertKnowledge(agentId: string, clientId: string, knowledgeText: string): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const existing = await sb.from('agent_knowledge').select('id').eq('agent_id', agentId);
  fail(existing.error);
  const oldIds = rowList<{ id: string }>(existing.data).map((r) => r.id);
  const entries = parseKnowledgeText(knowledgeText);
  if (entries.length > 0) {
    const rows = entries.map((e) => ({
      agent_id: agentId, seller_id: sellerId, client_id: clientId,
      question: e.question, answer: e.answer, channel: e.channel,
    }));
    let ins = await sb.from('agent_knowledge').insert(rows);
    if (ins.error && isMissingColumnError(ins.error, ['channel'])) {
      // Pre-delta20 database: save without channel rather than losing
      // the knowledge; channels persist once delta20 has run.
      ins = await sb.from('agent_knowledge').insert(
        rows.map(({ channel: _channel, ...rest }) => rest),
      );
    }
    fail(ins.error);
  }
  if (oldIds.length > 0) {
    const del = await sb.from('agent_knowledge').delete().in('id', oldIds).select('id');
    fail(del.error);
    if (!del.data || del.data.length < oldIds.length) {
      // Old rows survived (RLS-hidden): the agent would reload with
      // duplicated knowledge, so say the save did not fully land.
      throw new Error('The old knowledge could not be fully replaced — reload the workspace to see what is saved now.');
    }
  }
}

export async function listAgents(): Promise<Agent[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const agentsRes = await sb.from('agents').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(agentsRes.error);
  const knowledgeRes = await sb.from('agent_knowledge').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(knowledgeRes.error);
  const byAgent = new Map<string, KnowledgeRow[]>();
  for (const row of rowList<KnowledgeRow>(knowledgeRes.data)) {
    const list = byAgent.get(row.agent_id) ?? [];
    list.push(row);
    byAgent.set(row.agent_id, list);
  }
  return rowList<AgentRow>(agentsRes.data).map((r) => {
    const rows = byAgent.get(r.id) ?? [];
    const agent = agentFromRow(r, knowledgeTextFromRows(rows));
    agent.knowledgeItems = rows.map((k) => ({
      id: k.id, question: rowText(k.question), answer: rowText(k.answer),
      channel: normalizeChannel(k.channel),
    }));
    return agent;
  });
}

export async function createAgent(agent: Agent): Promise<Agent> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb
    .from('agents')
    .insert({
      id: agent.id,
      seller_id: sellerId,
      client_id: agent.clientId,
      ...agentEditableFields(agent),
      calls_count: agent.callsCount ?? 0,
      chats_count: agent.chatsCount ?? 0,
    })
    .select()
    .single();
  fail(error);
  await upsertKnowledge(agent.id, agent.clientId, agent.knowledge);
  return agentFromRow(data as AgentRow, agent.knowledge);
}

export async function updateAgent(agent: Agent): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  // SECURITY (Batch 9): llmKey/voiceKey are always '' — keys are never
  // stored in the browser or the database. Only the has_*_key flags are
  // written, and they are always false in this batch (seller-key storage
  // is Phase 2, server-side only).
  const fields: Record<string, unknown> = { ...agentEditableFields(agent) };
  // Persist a client move too: agentEditableFields has no client_id, so
  // reassigning an agent silently kept the old client on reload (while
  // its knowledge rows were rewritten under the new client). Only a
  // real client uuid is sent, so placeholder agents keep saving.
  if (isUuid(agent.clientId)) fields.client_id = agent.clientId;
  if (!agent.llmKey) delete fields.has_llm_key;
  if (!agent.voiceKey) delete fields.has_voice_key;
  const upd = await sb.from('agents').update(fields).eq('id', agent.id).select('id');
  fail(upd.error);
  if (!upd.data || upd.data.length === 0) {
    // Row not present yet (for example a save raced the create) — insert it.
    const ins = await sb.from('agents').insert({
      id: agent.id,
      seller_id: sellerId,
      client_id: agent.clientId,
      ...agentEditableFields(agent),
      calls_count: agent.callsCount ?? 0,
      chats_count: agent.chatsCount ?? 0,
    });
    fail(ins.error);
  }
  await upsertKnowledge(agent.id, agent.clientId, agent.knowledge);
}

export async function updateAgentStatus(agentId: string, status: AgentStatus): Promise<void> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('agents').update({ status, active: status === 'active' }).eq('id', agentId).select('id');
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That agent could not be found on the server — the status was not saved. Reload the workspace and try again.');
  }
}

// ---------- Knowledge sources ----------

export async function listSources(): Promise<KnowledgeSource[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('knowledge_sources').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return rowList<SourceRow>(data).map((r) => ({
    id: r.id,
    agentId: rowText(r.agent_id).trim(),
    kind: (['text', 'url', 'file'].includes(rowEnum(r.kind)) ? rowEnum(r.kind) : 'text') as KnowledgeSource['kind'],
    title: rowText(r.title),
    content: rowText(r.content),
    url: rowText(r.url),
    enabled: rowBool(r.enabled, true),
    channel: normalizeChannel(r.channel),
    demo: false,
  }));
}

export async function upsertSource(source: KnowledgeSource): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const row = {
    id: source.id,
    agent_id: source.agentId,
    seller_id: sellerId,
    kind: source.kind,
    title: source.title,
    content: source.content,
    url: source.url || null,
    enabled: source.enabled,
    channel: source.channel ?? 'both',
  };
  let { data, error } = await sb.from('knowledge_sources').upsert(row).select('id');
  if (error && isMissingColumnError(error, ['channel'])) {
    const { channel: _channel, ...rest } = row;
    ({ data, error } = await sb.from('knowledge_sources').upsert(rest).select('id'));
  }
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That knowledge source could not be saved on the server. Reload the workspace and try again.');
  }
}

export async function deleteSource(sourceId: string): Promise<void> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('knowledge_sources').delete().eq('id', sourceId).select('id');
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That knowledge source could not be found on the server — it was not deleted. Reload the workspace and try again.');
  }
}

// ---------- Prospects ----------

function prospectFromRow(r: ProspectRow): Prospect {
  return {
    id: rowText(r.id).trim(),
    businessName: rowText(r.business_name).trim() || 'Business',
    email: rowTrim(r.email) ?? '',
    whatsapp: rowTrim(r.whatsapp),
    city: rowTrim(r.city),
    industry: rowTrim(r.industry) || 'Other',
    testAgentId: rowTrim(r.test_agent_id) ?? '',
    status: ((['New', 'Demo Sent', 'Replied', 'Closed', 'Lost'] as const)
      .find((v) => v.toLowerCase() === rowEnum(r.status)) ?? 'New') as ProspectStatus,
    demo: false,
    createdAt: dateOnly(r.created_at),
  };
}

export async function listProspects(): Promise<Prospect[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('prospects').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return rowList<ProspectRow>(data).map(prospectFromRow);
}

export async function createProspect(prospect: Prospect): Promise<Prospect> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const row: Record<string, unknown> = {
    id: prospect.id,
    seller_id: sellerId,
    business_name: prospect.businessName,
    email: prospect.email,
    whatsapp: prospect.whatsapp?.trim() || null,
    city: prospect.city?.trim() || null,
    industry: prospect.industry,
    test_agent_id: prospect.testAgentId || null,
    status: prospect.status,
  };
  let { data, error } = await sb.from('prospects').upsert(row).select().single();
  if (error && isMissingColumnError(error, ['whatsapp', 'city'])) {
    const { whatsapp: _whatsapp, city: _city, ...rest } = row;
    ({ data, error } = await sb.from('prospects').upsert(rest).select().single());
  }
  fail(error);
  return prospectFromRow(data as ProspectRow);
}

export async function updateProspect(prospectId: string, patch: Partial<Prospect>): Promise<void> {
  const sb = requireSupabase();
  const row: Record<string, unknown> = {};
  if (patch.businessName !== undefined) row.business_name = patch.businessName;
  if (patch.email !== undefined) row.email = patch.email;
  if (patch.whatsapp !== undefined) row.whatsapp = patch.whatsapp?.trim() || null;
  if (patch.city !== undefined) row.city = patch.city?.trim() || null;
  if (patch.industry !== undefined) row.industry = patch.industry;
  if (patch.testAgentId !== undefined) row.test_agent_id = patch.testAgentId || null;
  if (patch.status !== undefined) row.status = patch.status;
  if (Object.keys(row).length === 0) return;
  // .select('id'): an update that matches no row (deleted prospect,
  // or RLS hiding it) returns no error — without the row check the
  // UI claimed "status saved" for a write that never landed.
  let { data, error } = await sb.from('prospects').update(row).eq('id', prospectId).select('id');
  if (error && ('whatsapp' in row || 'city' in row) && isMissingColumnError(error, ['whatsapp', 'city'])) {
    const { whatsapp: _whatsapp, city: _city, ...rest } = row;
    if (Object.keys(rest).length === 0) {
      // Only the missing columns were being saved: dropping them
      // would silently save nothing while claiming success.
      throw new Error('That prospect detail needs a database update first — it was not saved.');
    }
    ({ data, error } = await sb.from('prospects').update(rest).eq('id', prospectId).select('id'));
  }
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That prospect could not be found on the server — the change was not saved. Reload the workspace and try again.');
  }
}

// ---------- Leads ----------

export async function updateLeadStatus(
  leadId: string,
  status: NonNullable<Lead['status']>,
): Promise<void> {
  const sb = requireSupabase();
  // .select('id'): a no-row update (deleted lead / RLS) has no error,
  // so without this the UI claimed the status saved when it did not.
  const { data, error } = await sb.from('leads').update({ status }).eq('id', leadId).select('id');
  if (error && isMissingColumnError(error, ['status'])) {
    throw new Error('Lead status needs delta20_security.sql run first — the status was not saved.');
  }
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That lead could not be found on the server — the status was not saved. Reload the workspace and try again.');
  }
}

export async function createLeadRow(lead: Lead): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const base: Record<string, unknown> = {
    id: lead.id,
    seller_id: sellerId,
    client_id: lead.clientId,
    agent_id: lead.agentId ?? null,
    name: lead.name,
    phone: lead.phone,
    note: lead.note || null,
    source: 'manual',
    collected_data: lead.collectedData ?? {},
  };
  // Persist a non-default status too: it used to be dropped here, so a
  // lead created as e.g. 'booked' reloaded as 'new'. 'new'/absent keeps
  // the DB default and works on a pre-delta20 database unchanged.
  const status = lead.status && lead.status !== 'new' ? lead.status : null;
  const { error } = await sb.from('leads').insert(status ? { ...base, status } : base);
  if (error && status && isMissingColumnError(error, ['status'])) {
    const retry = await sb.from('leads').insert(base);
    fail(retry.error);
    throw new Error('The lead was saved, but its status was not: lead status needs delta20_security.sql run first.');
  }
  fail(error);
}

export async function listLeads(): Promise<Lead[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('leads').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return rowList<LeadRow>(data).map((r) => {
    const collected: Record<string, string> = {};
    if (isRow(r.collected_data)) {
      for (const [k, v] of Object.entries(r.collected_data)) {
        // Nested objects/arrays used to display as "[object Object]".
        if (typeof v === 'string') collected[k] = v;
        else if (typeof v === 'number' || typeof v === 'boolean') collected[k] = String(v);
      }
    }
    return {
      id: r.id,
      clientId: rowText(r.client_id).trim(),
      agentId: rowTrim(r.agent_id),
      status: (['new', 'contacted', 'booked', 'closed', 'lost'].includes(
        rowEnum((r as LeadRow & { status?: unknown }).status),
      )
        ? rowEnum((r as LeadRow & { status?: unknown }).status)
        : 'new') as Lead['status'],
      name: rowText(r.name),
      phone: rowText(r.phone),
      note: rowText(r.note),
      collectedData: collected,
      at: rowText(r.created_at),
      demo: false,
    };
  });
}

// ---------- Support ----------

// ---------- Calls ----------
// The calls table already had transcript + duration_sec columns, but nothing
// ever read or wrote them in real mode: loadSellerData returned calls: []
// and callDone never inserted a row. So a finished test call vanished on
// reload and the Conversations tab was always empty in real mode.

interface CallRow {
  id: string;
  client_id: string;
  agent_id: string | null;
  caller_number: string | null;
  summary: string | null;
  transcript: unknown;
  duration_sec: number;
  recording_url?: string | null;
  created_at: string;
}

function callFromRow(r: CallRow): DemoCall {
  const transcript = Array.isArray(r.transcript)
    ? (r.transcript as Array<{ who: 'agent' | 'caller'; text: string }>).filter(
        (t) => t && (t.who === 'agent' || t.who === 'caller') && typeof t.text === 'string',
      )
    : undefined;
  return {
    id: rowText(r.id).trim(),
    clientId: rowText(r.client_id).trim(),
    agentId: rowTrim(r.agent_id),
    caller: rowTrim(r.caller_number) ?? '—',
    summary: rowText(r.summary),
    durationSec: rowMoney(r.duration_sec),
    at: rowText(r.created_at),
    demo: false,
    transcript,
    recordingUrl: rowTrim(r.recording_url) ?? null,
  };
}

export async function listCalls(): Promise<DemoCall[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('calls').select('*').eq('seller_id', sellerId).order('created_at', { ascending: false });
  fail(error);
  return rowList<CallRow>(data).map(callFromRow);
}

// ---------- Chats (DELTA #16) ----------
// Stored chat-session transcripts for the Conversations tab. Before
// DELTA #16 loadSellerData returned chats: {} and nothing ever wrote
// the chats table, so transcripts vanished on reload. Sessions are
// written by the insert_public_chat RPC (see chatPersist.ts); this
// loads the seller's latest sessions and flattens them by client.
// Safe by contract: the table and its seller read policy predate
// DELTA #16, so before that delta runs this simply finds no rows —
// and any read failure returns {} instead of crashing the whole
// workspace load (the error is logged, never hidden as saved data).
export async function listChatsSafe(): Promise<{
  byClient: Record<string, ChatMessage[]>;
  byAgent: Record<string, ChatMessage[]>;
}> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb
    .from('chats')
    .select('client_id, agent_id, messages, created_at')
    .eq('seller_id', sellerId)
    .order('created_at', { ascending: false })
    .limit(MAX_CHAT_SESSIONS_LOADED);
  if (error) {
    console.error('Chat transcripts could not be loaded:', error.message);
    return { byClient: {}, byAgent: {} };
  }
  const rows = (data ?? []) as ChatSessionRow[];
  return { byClient: chatRowsToRecord(rows), byAgent: chatRowsToAgentRecord(rows) };
}

// Persist a finished test call (seller-signed-in path). The transcript and
// real duration come from the TestCall result — never faked.
export async function createCallRow(call: DemoCall, agentId: string): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { error } = await sb.from('calls').insert({
    // Keep the caller's id when it is a real uuid, so the row the
    // Conversations tab shows after reload is the same record the
    // seller just saw (local uid() ids still get a DB-generated id).
    ...(isUuid(call.id) ? { id: call.id } : {}),
    seller_id: sellerId,
    client_id: call.clientId,
    agent_id: agentId,
    caller_number: call.caller,
    summary: call.summary,
    transcript: call.transcript ?? [],
    duration_sec: call.durationSec,
    outcome: 'test_call',
  });
  fail(error);
}

export async function listSupport(): Promise<SupportMessage[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('support_messages').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return rowList<SupportRow>(data).map((r) => ({
    id: r.id,
    clientId: rowText(r.client_id).trim(),
    from: rowEnum(r.sender) === 'seller' ? 'seller' : 'client',
    text: rowText(r.body),
    at: rowText(r.created_at),
  }));
}

export async function replySupport(clientId: string, text: string): Promise<SupportMessage> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb
    .from('support_messages')
    .insert({ seller_id: sellerId, client_id: clientId, sender: 'seller', body: text })
    .select()
    .single();
  fail(error);
  const r = data as SupportRow;
  return { id: r.id, clientId: r.client_id, from: 'seller', text: r.body, at: r.created_at };
}

// ---------- Branding + settings ----------

const MONO_SHADES = ['#111111', '#3f3f46', '#6b7280'];

export async function getBranding(): Promise<Brand> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('seller_branding').select('*').eq('seller_id', sellerId).maybeSingle();
  fail(error);
  if (!data) return { name: PLATFORM_NAME, accent: '#111111', logoUrl: '' };
  const row = data as { brand_name: string; accent_color: string; logo_url: string | null; pay_jazzcash: string | null; pay_easypaisa: string | null; pay_bank_name: string | null; pay_account_title: string | null; pay_account_number: string | null; custom_domain: string | null; domain_status: string | null; whatsapp_number: string | null; whatsapp_status: string | null; google_calendar_email: string | null };
  return {
    name: rowTrim(row.brand_name) || PLATFORM_NAME,
    accent: MONO_SHADES.includes(row.accent_color) ? row.accent_color : '#111111',
    logoUrl: rowTrim(row.logo_url) ?? '',
    payJazzcash: rowTrim(row.pay_jazzcash),
    payEasypaisa: rowTrim(row.pay_easypaisa),
    payBankName: rowTrim(row.pay_bank_name),
    payAccountTitle: rowTrim(row.pay_account_title),
    payAccountNumber: rowTrim(row.pay_account_number),
    customDomain: rowTrim(row.custom_domain),
    domainStatus: rowEnum(row.domain_status) === 'verified' ? 'verified' : 'pending',
    whatsappNumber: rowTrim(row.whatsapp_number),
    whatsappStatus:
      rowEnum(row.whatsapp_status) === 'connected' ? 'connected' : rowEnum(row.whatsapp_status) === 'pending' ? 'pending' : 'not_connected',
    googleCalendarEmail: rowTrim(row.google_calendar_email),
  };
}

export async function saveBranding(brand: Brand): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('seller_branding').upsert({
    seller_id: sellerId,
    brand_name: brand.name?.trim() || PLATFORM_NAME,
    accent_color: brand.accent,
    logo_url: brand.logoUrl?.trim() || null,
    pay_jazzcash: brand.payJazzcash?.trim() || null,
    pay_easypaisa: brand.payEasypaisa?.trim() || null,
    pay_bank_name: brand.payBankName?.trim() || null,
    pay_account_title: brand.payAccountTitle?.trim() || null,
    pay_account_number: brand.payAccountNumber?.trim() || null,
    custom_domain: brand.customDomain?.trim() || null,
    domain_status: brand.customDomain?.trim() ? (brand.domainStatus ?? 'pending') : 'pending',
    whatsapp_number: brand.whatsappNumber?.trim() || null,
    whatsapp_status: brand.whatsappNumber?.trim() ? (brand.whatsappStatus ?? 'pending') : 'not_connected',
    google_calendar_email: brand.googleCalendarEmail?.trim() || null,
    updated_at: new Date().toISOString(),
  }).select('seller_id');
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('Your branding and payment details could not be saved on the server. Reload the workspace and try again.');
  }
}

export async function getPlatformSettings(): Promise<PlatformSettings> {
  const sb = requireSupabase();
  // DELTA #20 narrow public RPC (fee/landing/support only — a seller
  // session never needs the platform bank details). Pre-delta20
  // fallback reads the same safe columns from the table.
  type Row = {
    yearly_fee_pkr: number;
    founding_fee_pkr: number | null;
    founding_label: string;
    phone_price_usd: number | string;
    domain_price_usd: number | string;
    usd_pkr_rate?: number | string | null;
    support_email: string | null;
    landing_headline?: string | null;
    landing_features?: string | null;
    landing_faq?: string | null;
  };
  const rpc = await sb.rpc('get_public_platform_settings');
  let r: Row | null = !rpc.error && rpc.data ? (rpc.data as Row) : null;
  if (!r) {
    if (rpc.error && !/function .* does not exist|could not find the function|schema cache/i.test(rpc.error.message)) {
      fail(rpc.error);
    }
    const { data, error } = await sb
      .from('platform_settings')
      .select('yearly_fee_pkr, founding_fee_pkr, founding_label, phone_price_usd, domain_price_usd, support_email')
      .eq('id', 1)
      .single();
    fail(error);
    r = data as Row;
  }
  return {
    yearlyFeePkr: rowMoney(r.yearly_fee_pkr, 69900) || 69900,
    foundingFeePkr: r.founding_fee_pkr === null || r.founding_fee_pkr === undefined
      ? null : (rowMoney(r.founding_fee_pkr, Number.NaN) || null),
    foundingLabel: rowTrim(r.founding_label) || 'Founding seller offer',
    phonePriceUsd: rowMoney(r.phone_price_usd, 5),
    domainPriceUsd: rowMoney(r.domain_price_usd, 1),
    usdPkrRate: rowMoney(r.usd_pkr_rate, Number.NaN) || null,
    bankName: null,
    accountTitle: null,
    iban: null,
    jazzcash: null,
    easypaisa: null,
    supportEmail: rowTrim(r.support_email) ?? null,
    landingHeadline: typeof r.landing_headline === 'string' ? r.landing_headline : null,
    landingFeatures: typeof r.landing_features === 'string' ? r.landing_features : null,
    landingFaq: typeof r.landing_faq === 'string' ? r.landing_faq : null,
  };
}

// ---------- Invoices + subscriptions (Client Billing / Payments) ----------

function invoiceMethodToUi(raw: string | null): PaymentRecord['method'] {
  const m = rowEnum(raw);
  // 'safepay' is what invoiceMethodToDb writes — without this branch a
  // Safepay payment record reloaded as 'Other' (2026-12-22g audit).
  if (m === 'safepay') return 'Safepay';
  if (m === 'card') return 'Card';
  if (m === 'paypal') return 'PayPal';
  if (m === 'jazzcash') return 'JazzCash';
  if (m === 'easypaisa') return 'Easypaisa';
  if (m === 'bank') return 'Bank';
  if (m === 'cash') return 'Cash';
  return 'Other';
}

function invoiceMethodToDb(m: PaymentRecord['method']): string | null {
  if (m === 'Safepay') return 'safepay';
  if (m === 'Card') return 'card';
  if (m === 'JazzCash') return 'jazzcash';
  if (m === 'Easypaisa') return 'easypaisa';
  if (m === 'Bank') return 'bank';
  if (m === 'Cash') return 'cash';
  // PayPal has no DB method value yet (Phase 2 gateway) — stored as null.
  return null;
}

export async function listInvoices(): Promise<PaymentRecord[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('invoices').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  // Label/link come from the row when those columns exist; older
  // databases without them fall back to a date-derived label and no
  // link id (the Payments tab then uses its label+amount guard).
  return rowList<InvoiceRow>(data).map((r) => ({
    id: r.id,
    clientId: rowTrim(r.client_id) ?? '',
    label: rowTrim(r.label) ?? `Invoice — ${dateOnly(r.created_at)}`,
    amount: rowMoney(r.amount_pkr),
    method: invoiceMethodToUi(r.method),
    provider: rowEnum(r.method) === 'safepay' ? 'safepay' : null,
    status: rowEnum(r.status) === 'paid' ? 'Paid' : 'Pending',
    at: dateOnly(r.created_at),
    linkId: rowTrim(r.link_id),
    demo: false,
  }));
}

export async function createInvoice(record: PaymentRecord): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const base = {
    id: record.id,
    seller_id: sellerId,
    client_id: record.clientId || null,
    amount_pkr: record.amount,
    method: invoiceMethodToDb(record.method),
    status: record.status === 'Paid' ? 'paid' : 'pending',
  };
  // Persist link_id + label when those columns exist (double-verify
  // guard + seller label survive reload). On a database where that
  // delta has not run yet, retry without them instead of failing.
  const withExtras = {
    ...base,
    ...(record.linkId ? { link_id: record.linkId } : {}),
    ...(record.label ? { label: record.label } : {}),
  };
  const first = await sb.from('invoices').upsert(withExtras).select('id');
  if (!first.error) {
    if (!first.data || first.data.length === 0) {
      throw new Error('That payment record could not be saved on the server. Reload the workspace and try again.');
    }
    return;
  }
  if (isMissingColumnError(first.error, ['link_id', 'label'])) {
    const retry = await sb.from('invoices').upsert(base).select('id');
    fail(retry.error);
    if (!retry.data || retry.data.length === 0) {
      throw new Error('That payment record could not be saved on the server. Reload the workspace and try again.');
    }
    return;
  }
  fail(first.error);
}

// ---------- Payment links (seller creates a direct pay link per client) ----------

interface PaymentLinkRow {
  id: string;
  token: string;
  seller_id: string | null;
  client_id: string | null;
  label: string;
  amount_pkr: number;
  method: string | null;
  status: string;
  reference: string | null;
  paid_at: string | null;
  created_at: string;
  currency?: string | null;
  provider?: string | null;
  amount_usd_minor?: number | string | null;
  fx_rate_pkr_per_usd?: number | string | null;
  amount_pkr_minor?: number | string | null;
}

function paymentLinkMethodToUi(raw: string | null, provider?: string | null): PaymentLink['method'] {
  const m = rowEnum(raw);
  if (rowEnum(provider) === 'safepay' || m === 'safepay') return 'Safepay';
  if (m === 'card') return 'Card';
  if (m === 'paypal') return 'PayPal';
  if (m === 'jazzcash') return 'JazzCash';
  if (m === 'easypaisa') return 'Easypaisa';
  if (m === 'bank') return 'Bank';
  if (m === 'cash') return 'Cash';
  return 'Other';
}

function paymentLinkMethodToDb(m: PaymentLink['method']): string | null {
  if (m === 'Safepay') return 'safepay';
  if (m === 'Card') return 'card';
  if (m === 'JazzCash') return 'jazzcash';
  if (m === 'Easypaisa') return 'easypaisa';
  if (m === 'Bank') return 'bank';
  if (m === 'Cash') return 'cash';
  // PayPal has no DB method value yet (Phase 2 gateway) — stored as null.
  return null;
}

function paymentLinkRowToUi(r: PaymentLinkRow): PaymentLink {
  return {
    id: r.id,
    token: rowText(r.token).trim(),
    sellerId: rowTrim(r.seller_id) ?? '',
    clientId: rowTrim(r.client_id) ?? '',
    label: rowText(r.label),
    amountPkr: rowMoney(r.amount_pkr),
    currency: rowTrim(r.currency)?.toUpperCase() || 'USD',
    provider: rowEnum(r.provider) === 'safepay' ? 'safepay' : null,
    amountUsdMinor: rowMoney(r.amount_usd_minor, Number.NaN) || null,
    fxRatePkrPerUsd: rowMoney(r.fx_rate_pkr_per_usd, Number.NaN) || null,
    amountPkrMinor: rowMoney(r.amount_pkr_minor, Number.NaN) || null,
    method: paymentLinkMethodToUi(r.method, r.provider),
    // An unknown/corrupt status must never read as a payable link.
    status: (['active', 'claimed', 'paid', 'cancelled', 'refunded', 'disputed'].includes(rowEnum(r.status)) ? rowEnum(r.status) : 'cancelled') as PaymentLink['status'],
    reference: rowTrim(r.reference),
    paidAt: rowTrim(r.paid_at),
    createdAt: dateOnly(r.created_at),
    demo: false,
  };
}

export async function listPaymentLinks(): Promise<PaymentLink[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('payment_links').select('*').eq('seller_id', sellerId).order('created_at', { ascending: false });
  fail(error);
  return rowList<PaymentLinkRow>(data).map(paymentLinkRowToUi);
}

export async function createPaymentLink(link: PaymentLink): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const row: Record<string, unknown> = {
    id: link.id,
    token: link.token,
    seller_id: sellerId,
    client_id: link.clientId || null,
    label: link.label,
    amount_pkr: link.amountPkr,
    method: paymentLinkMethodToDb(link.method),
    status: 'active',
  };
  // Currency/provider/snapshot columns arrive with delta23. Only Safepay
  // links send them, so existing manual USD links keep working before
  // that SQL runs. The delta23 trigger re-derives fx_rate/amount_pkr_minor
  // from the owner rate server-side — client values are a preview only,
  // and creation fails honest Setup pending when the owner rate is unset.
  if (link.method === 'Safepay') {
    row.currency = 'USD';
    row.provider = 'safepay';
    row.amount_usd_minor = link.amountUsdMinor ?? null;
    row.fx_rate_pkr_per_usd = link.fxRatePkrPerUsd ?? null;
    row.amount_pkr_minor = link.amountPkrMinor ?? null;
  }
  const { error } = await sb.from('payment_links').insert(row);
  fail(error);
}

export async function updatePaymentLink(link: PaymentLink): Promise<void> {
  const sb = requireSupabase();
  const { data, error } = await sb.from('payment_links').update({
    status: link.status,
    reference: link.reference ?? null,
    paid_at: link.paidAt && !Number.isNaN(Date.parse(link.paidAt))
      ? new Date(link.paidAt).toISOString() : null,
  }).eq('id', link.id).select('id');
  fail(error);
  if (!data || data.length === 0) {
    // Without this, verifying a deleted/RLS-hidden link still wrote
    // a Paid invoice for a link that never changed on the server.
    throw new Error('That payment link could not be found on the server — it was not updated. Reload the workspace and try again.');
  }
}

export async function listSubscriptions(): Promise<SubscriptionRecord[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('subscriptions').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return rowList<SubscriptionRow>(data).map((r) => ({
    id: r.id,
    clientId: rowTrim(r.client_id) ?? '',
    kind: rowEnum(r.kind) === 'seller_platform' ? 'seller_platform' : 'client_agent',
    amountPkr: rowMoney(r.amount_pkr),
    periodStart: rowText(r.period_start),
    periodEnd: rowText(r.period_end),
    status: (['active', 'expired', 'cancelled'].includes(rowEnum(r.status)) ? rowEnum(r.status) : 'cancelled') as SubscriptionRecord['status'],
  }));
}


// ---------- Phone number setup requests (DELTA #10/#12) ----------
// One row per request to connect a number to an agent. The seller UI can
// insert/select/delete only: status is NEVER sent by the client, so the
// DB default 'setup_pending' applies, and DELTA #12 revokes UPDATE from
// authenticated so a seller cannot promote their own request to
// 'connected'. Only a verified live connection (server/owner side) may
// set that status. A SIP password is never accepted or stored.

interface PhoneSetupRow {
  id: string;
  seller_id: string;
  client_id: string | null;
  agent_id: string | null;
  kind: string;
  country: string | null;
  existing_number: string | null;
  sip_host: string | null;
  sip_username?: string | null;
  status: string;
  created_at: string;
}

function phoneSetupFromRow(r: PhoneSetupRow): PhoneSetup {
  return {
    id: rowText(r.id).trim(),
    sellerId: rowTrim(r.seller_id),
    clientId: rowTrim(r.client_id),
    agentId: rowTrim(r.agent_id) ?? '',
    kind: (['new', 'forwarding', 'sip'].includes(rowEnum(r.kind)) ? rowEnum(r.kind) : 'new') as PhoneSetupKind,
    country: rowTrim(r.country) ?? '',
    existingNumber: rowTrim(r.existing_number),
    sipHost: rowTrim(r.sip_host),
    sipUsername: rowTrim(r.sip_username),
    status: (['setup_pending', 'in_progress', 'connected', 'rejected', 'cancelled'].includes(rowEnum(r.status))
      ? rowEnum(r.status)
      : 'setup_pending') as PhoneSetupStatus,
    createdAt: dateOnly(r.created_at),
    demo: false,
  };
}

function isMissingTableError(error: { message: string; code?: string } | null, table: string): boolean {
  if (!error) return false;
  if (error.code === '42P01' || error.code === 'PGRST205') return true;
  const m = error.message.toLowerCase();
  return m.includes(table) && (m.includes('does not exist') || m.includes('schema cache') || m.includes('could not find'));
}

export async function listPhoneSetups(): Promise<PhoneSetup[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb
    .from('phone_setup_requests')
    .select('*')
    .eq('seller_id', sellerId)
    .order('created_at', { ascending: false });
  fail(error);
  return rowList<PhoneSetupRow>(data).map(phoneSetupFromRow);
}

/** Load phone setups without ever crashing the workspace: when DELTA
 *  #10/#12 has not run yet the table is missing, so report
 *  unavailable=true and let the dashboard show an honest note. */
export async function listPhoneSetupsSafe(): Promise<{ phoneSetups: PhoneSetup[]; unavailable: boolean }> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb
    .from('phone_setup_requests')
    .select('*')
    .eq('seller_id', sellerId)
    .order('created_at', { ascending: false });
  if (error) {
    if (isMissingTableError(error, 'phone_setup_requests')) {
      return { phoneSetups: [], unavailable: true };
    }
    fail(error);
  }
  return { phoneSetups: rowList<PhoneSetupRow>(data).map(phoneSetupFromRow), unavailable: false };
}

export async function createPhoneSetup(setup: PhoneSetup): Promise<PhoneSetup> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const base = {
    id: setup.id,
    seller_id: sellerId,
    client_id: setup.clientId || null,
    agent_id: setup.agentId || null,
    kind: setup.kind,
    country: setup.country || null,
    existing_number: setup.existingNumber?.trim() || null,
    sip_host: setup.sipHost?.trim() || null,
    // status deliberately omitted — DB default 'setup_pending' applies.
  };
  const withUsername = setup.sipUsername?.trim()
    ? { ...base, sip_username: setup.sipUsername.trim() }
    : base;
  const first = await sb.from('phone_setup_requests').insert(withUsername).select().single();
  if (!first.error) return phoneSetupFromRow(first.data as PhoneSetupRow);
  // DELTA #12 (sip_username column) not run yet: save the request without
  // the username rather than losing it. The returned row has no
  // sipUsername, so the UI can warn that the username was not stored.
  if (isMissingColumnError(first.error, ['sip_username'])) {
    const retry = await sb.from('phone_setup_requests').insert(base).select().single();
    fail(retry.error);
    return phoneSetupFromRow(retry.data as PhoneSetupRow);
  }
  fail(first.error);
  throw new Error('Phone setup request could not be saved.');
}

export async function deletePhoneSetup(id: string): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb
    .from('phone_setup_requests')
    .delete()
    .eq('id', id)
    .eq('seller_id', sellerId)
    .select('id');
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That phone setup request could not be found on the server — it was not deleted. Reload the workspace and try again.');
  }
}

// Payment links for one client, for the client portal. RLS allows the
// linked client to read their own links (payment_links_client_read) and
// the owning seller/admin to read theirs, so this works for both the
// client portal and the seller preview without a seller id. A read
// failure is reported as failed=true (raw error to the console only)
// so the portal can say "could not be loaded" instead of pretending
// the client has no payment links; the portal still opens either way.
// No Supabase / no client id is demo/local mode, not a failure.
export async function listClientPaymentLinks(
  clientId: string,
): Promise<{ links: PaymentLink[]; failed: boolean }> {
  if (!supabase || !clientId) return { links: [], failed: false };
  try {
    const { data, error } = await supabase
      .from('payment_links')
      .select('*')
      .eq('client_id', clientId)
      .order('created_at', { ascending: false });
    if (error || !data) {
      console.error('Portal payment links load failed:', error ?? 'no data returned');
      return { links: [], failed: true };
    }
    return { links: rowList<PaymentLinkRow>(data).map(paymentLinkRowToUi), failed: false };
  } catch (e) {
    console.error('Portal payment links load failed:', e);
    return { links: [], failed: true };
  }
}

// ---------- Aggregate load for the seller workspace ----------

// ---------- Bookings (DELTA #7, Step 5) ----------
// A booking is a real appointment slot the agent created for a client
// (chat widget or test call). Google Calendar write is Phase 2 — until
// then the booking lives here and the Calendar tab shows it.

export interface BookingRow {
  id: string;
  seller_id: string;
  client_id: string;
  agent_id: string | null;
  lead_id: string | null;
  name: string;
  phone: string | null;
  service: string;
  appointment: string;
  // Structured start (delta17): absent until that SQL has run, null on
  // rows whose free text carried no unambiguous date/time.
  appointment_at?: string | null;
  appointment_timezone?: string | null;
  status: string;
  source: string;
  created_at: string;
}

export function bookingFromRow(r: BookingRow): Booking {
  const row = (isRow(r) ? r : {}) as BookingRow;
  // Reject impossible datetimes (2027-02-31) instead of letting
  // Date.parse roll the appointment into March.
  const rawAt = typeof row.appointment_at === 'string' ? row.appointment_at.trim() : '';
  const isoParts = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(rawAt);
  const parsed = rawAt ? new Date(rawAt) : null;
  const impossible = isoParts !== null && parsed !== null && !Number.isNaN(parsed.getTime())
    && (parsed.getUTCFullYear() !== Number(isoParts[1])
      || parsed.getUTCMonth() + 1 !== Number(isoParts[2])
      || parsed.getUTCDate() !== Number(isoParts[3]));
  const appointmentAt = parsed && !Number.isNaN(parsed.getTime()) && !impossible
    ? parsed.toISOString()
    : null;
  return {
    id: rowText(row.id).trim(),
    clientId: rowText(row.client_id).trim(),
    agentId: rowTrim(row.agent_id) ?? '',
    leadId: rowTrim(row.lead_id),
    name: rowText(row.name),
    phone: rowText(row.phone),
    service: rowText(row.service),
    appointment: rowText(row.appointment),
    appointmentAt,
    appointmentTimezone: appointmentAt ? rowTrim(row.appointment_timezone) ?? null : null,
    status: (['booked', 'confirmed', 'cancelled'].includes(rowEnum(row.status)) ? rowEnum(row.status) : 'booked') as Booking['status'],
    source: (rowEnum(row.source) === 'test_call' ? 'test_call' : 'chat_widget') as Booking['source'],
    at: rowText(row.created_at),
    demo: false,
  };
}

export async function listBookings(): Promise<Booking[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  // Received order from the database; the Calendar tab sorts by the
  // real appointment instant (sortBookings). Ordering by
  // appointment_at here would break the whole load before delta17 runs.
  const { data, error } = await sb.from('bookings').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return rowList<BookingRow>(data).map(bookingFromRow);
}

export async function createBooking(booking: Booking): Promise<Booking> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const row = {
    id: isUuid(booking.id) ? booking.id : newUuid(),
    seller_id: sellerId,
    client_id: booking.clientId,
    agent_id: isUuid(booking.agentId) ? booking.agentId : null,
    // Only a real DB lead uuid may ride along; a local/demo lead id
    // would fail the uuid/FK column and lose the whole booking.
    lead_id: isUuid(booking.leadId) ? booking.leadId : null,
    name: booking.name,
    phone: booking.phone || null,
    service: booking.service ?? '',
    appointment: booking.appointment,
    status: booking.status,
    source: booking.source,
  };
  const structured = booking.appointmentAt && booking.appointmentTimezone
    ? {
      appointment_at: booking.appointmentAt,
      appointment_timezone: booking.appointmentTimezone,
    }
    : {};
  let { data, error } = await sb
    .from('bookings')
    .insert({ ...row, ...structured })
    .select('*')
    .single();
  if (error && booking.appointmentAt
    && isMissingColumnError(error, ['appointment_at', 'appointment_timezone'])) {
    // delta17 not run yet: save the booking free-text-only rather than
    // losing it; the structured instant starts persisting once the SQL
    // has run. The returned row honestly shows appointmentAt null.
    console.warn('Booking saved without structured datetime — run delta17_bookings.sql:', error.message);
    ({ data, error } = await sb.from('bookings').insert(row).select('*').single());
  }
  fail(error);
  return bookingFromRow(data as BookingRow);
}

export async function updateBookingStatus(id: string, status: Booking['status']): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('bookings').update({ status }).eq('id', id).eq('seller_id', sellerId).select('id');
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That booking could not be found on the server — the status was not saved. Reload the workspace and try again.');
  }
}

// ---------- Webhooks (DELTA #7, Step 9) ----------
// The seller's own n8n/HTTP endpoint. Events fire server-side in Phase 2;
// until then the URL + chosen events are stored and the Settings tab can
// send a real test ping and report the honest result.

interface WebhookRow {
  id: string;
  seller_id: string;
  url: string;
  events: string[];
  active: boolean;
  created_at: string;
}

function webhookFromRow(r: WebhookRow): Webhook {
  return {
    id: rowText(r.id).trim(),
    url: rowText(r.url).trim(),
    events: (Array.isArray(r.events) ? r.events : [])
      .filter((e) => ['call_ended', 'lead_captured', 'booking_created', 'payment_paid'].includes(rowEnum(e))) as Webhook['events'],
    active: rowBool(r.active, true),
    demo: false,
    createdAt: rowText(r.created_at),
  };
}

export async function listWebhooks(): Promise<Webhook[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('webhooks').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return rowList<WebhookRow>(data).map(webhookFromRow);
}

export async function createWebhook(webhook: Webhook): Promise<Webhook> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb
    .from('webhooks')
    .insert({ id: webhook.id, seller_id: sellerId, url: webhook.url, events: webhook.events, active: webhook.active })
    .select('*')
    .single();
  fail(error);
  return webhookFromRow(data as WebhookRow);
}

export async function updateWebhook(id: string, patch: Partial<Webhook>): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const row: Record<string, unknown> = {};
  if (patch.url !== undefined) row.url = patch.url;
  if (patch.events !== undefined) row.events = patch.events;
  if (patch.active !== undefined) row.active = patch.active;
  if (Object.keys(row).length === 0) return;
  const { data, error } = await sb.from('webhooks').update(row).eq('id', id).eq('seller_id', sellerId).select('id');
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That webhook could not be found on the server — the change was not saved. Reload the workspace and try again.');
  }
}

export async function deleteWebhook(id: string): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('webhooks').delete().eq('id', id).eq('seller_id', sellerId).select('id');
  fail(error);
  if (!data || data.length === 0) {
    throw new Error('That webhook could not be found on the server — it was not deleted. Reload the workspace and try again.');
  }
}

// ---------- Referrals (DELTA #7, Step 7) ----------
// Affiliate: a seller refers another seller. The row is written at
// checkout (ref= param) and the commission stays 0 until the owner sets a
// rate — the UI never shows money as earned before that.

interface ReferralRow {
  id: string;
  referrer_seller_id: string;
  referred_email: string;
  referred_seller_id: string | null;
  status: string;
  commission_pkr: number;
  created_at: string;
}

function referralFromRow(r: ReferralRow): Referral {
  return {
    id: rowText(r.id).trim(),
    referredEmail: rowTrim(r.referred_email) ?? '',
    status: (rowEnum(r.status) === 'paid' ? 'paid' : 'signed_up') as Referral['status'],
    commissionPkr: rowMoney(r.commission_pkr),
    at: rowText(r.created_at),
    demo: false,
  };
}

export async function listReferrals(): Promise<Referral[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('referrals').select('*').eq('referrer_seller_id', sellerId).order('created_at', { ascending: false });
  fail(error);
  return rowList<ReferralRow>(data).map(referralFromRow);
}

export async function loadSellerData(): Promise<{ state: AppState; subscriptions: SubscriptionRecord[] }> {
  await getSellerId();
  const [clients, agents, knowledgeSources, prospects, leads, support, payments, paymentLinks, calls, chats, brand, settings, subscriptions, bookings, webhooks, referrals, phone] = await Promise.all([
    listClients(),
    listAgents(),
    listSources(),
    listProspects(),
    listLeads(),
    listSupport(),
    listInvoices(),
    listPaymentLinks(),
    listCalls(),
    listChatsSafe(),
    getBranding(),
    getPlatformSettings(),
    listSubscriptions(),
    listBookings(),
    listWebhooks(),
    listReferrals(),
    listPhoneSetupsSafe(),
  ]);
  return {
    state: {
      brand,
      settings,
      sellers: [],
      platformLeads: [],
      promoCodes: [],
      paymentRequests: [],
      clients,
      agents,
      knowledgeSources,
      prospects,
      payments,
      paymentLinks,
      chats: chats.byClient,
      chatsByAgent: chats.byAgent,
      calls,
      leads,
      support,
      bookings,
      phoneSetups: phone.phoneSetups,
      phoneSetupsUnavailable: phone.unavailable,
      webhooks,
      referrals,
    },
    subscriptions,
  };
}
