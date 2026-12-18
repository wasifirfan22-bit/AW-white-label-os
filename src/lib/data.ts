// Real-mode data access (Supabase). Used by Dashboard/AgentStudio when
// VITE_SUPABASE_URL + VITE_SUPABASE_ANON_KEY are present. RLS scopes every
// query to the signed-in seller via my_seller_id(); seller_id is also set
// explicitly on writes so rows always belong to the current seller.
// Demo mode never imports results from here into the UI — Dashboard only
// calls these functions when dataMode === 'supabase'.

import { supabase } from './supabase';
import { chatRowsToAgentRecord, chatRowsToRecord, MAX_CHAT_SESSIONS_LOADED, type ChatSessionRow } from './chatPersist';
import { resolveGeminiModel } from './gemini';
import { PLATFORM_NAME , defaultTimezone } from './config';
import { formatKnowledgeItems, normalizeChannel, parseKnowledgeItems } from './knowledge';
import {
  DEFAULT_DATA_FIELDS,
  DEFAULT_WIDGET,
  WIDGET_THEMES,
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
  let id = (first.data as string | null) ?? null;
  if (!id) {
    // First-login claim: link a pre-created seller row (by email) to this login.
    const claim = await sb.rpc('claim_seller_profile');
    if (!claim.error && claim.data) id = claim.data as string;
  }
  if (!id) {
    throw new Error('No active seller account was found for this login. Please contact the platform owner to activate your seller account.');
  }
  cachedSellerId = id;
  cachedSellerUid = uid;
  return id;
}

function formatAt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso.slice(0, 16).replace('T', ' ') : d.toLocaleString('en-GB');
}

function dateOnly(iso: string): string {
  return iso.slice(0, 10);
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
    id: r.id,
    businessName: r.business_name,
    type: (['salon', 'clinic', 'restaurant', 'gym', 'other'].includes(r.business_type) ? r.business_type : 'other') as BusinessType,
    phone: r.phone,
    city: r.city || '—',
    monthlyPrice: r.monthly_price_pkr ?? 0,
    contactName: r.contact_name || undefined,
    contactEmail: r.contact_email || undefined,
    contactPhone: r.contact_phone || undefined,
    reviewUrl: r.review_url || undefined,
    website: r.website || undefined,
    userId: r.user_id ?? null,
    status: (['pending', 'active', 'suspended'].includes(r.status ?? '') ? r.status : 'active') as Client['status'],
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
      if (typeof o.key === 'string' && typeof o.label === 'string') {
        fields.push({ key: o.key, label: o.label, enabled: o.enabled !== false, custom: o.custom === true });
      }
    }
  }
  return fields.length ? fields : structuredClone(DEFAULT_DATA_FIELDS);
}

function parseWidget(raw: unknown): WidgetSettings {
  const base = structuredClone(DEFAULT_WIDGET);
  if (!raw || typeof raw !== 'object') return base;
  const o = raw as Record<string, unknown>;
  const theme = WIDGET_THEMES.some((t) => t.name === o.theme) ? (o.theme as WidgetSettings['theme']) : base.theme;
  return {
    size: (['compact', 'normal', 'large', 'custom'].includes(String(o.size)) ? o.size : base.size) as WidgetSize,
    icon: (['dots', 'stack', 'bubbles', 'phone', 'doodle', 'upload'].includes(String(o.icon)) ? o.icon : base.icon) as WidgetIcon,
    avatarUrl: typeof o.avatarUrl === 'string' ? o.avatarUrl : '',
    shade: typeof o.shade === 'string' ? o.shade : base.shade,
    theme,
    customColor: typeof o.customColor === 'string' ? o.customColor : base.customColor,
    customWidth: typeof o.customWidth === 'number' && o.customWidth > 0 ? o.customWidth : base.customWidth,
    iconUrl: typeof o.iconUrl === 'string' ? o.iconUrl : base.iconUrl,
    position: o.position === 'left' ? 'left' : 'right',
    bot: o.bot && typeof o.bot === 'object' ? (o.bot as WidgetSettings['bot']) : undefined,
  };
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
        if (typeof a.id === 'string' && typeof a.name === 'string' && typeof a.message === 'string') {
          smsActions.push({ id: a.id, name: a.name, message: a.message });
        }
      }
    }
  }
  const transferActions: TransferAction[] = [];
  if (Array.isArray(o.transferActions)) {
    for (const item of o.transferActions) {
      if (item && typeof item === 'object') {
        const a = item as Record<string, unknown>;
        if (typeof a.id === 'string' && typeof a.name === 'string' && typeof a.phone === 'string') {
          transferActions.push({ id: a.id, name: a.name, phone: a.phone });
        }
      }
    }
  }
  return {
    website: typeof o.website === 'string' && o.website ? o.website : undefined,
    transferPhone: typeof o.transferPhone === 'string' && o.transferPhone ? o.transferPhone : undefined,
    smsActions: smsActions.length ? smsActions : undefined,
    smsEnabled: typeof o.smsEnabled === 'boolean' ? o.smsEnabled : undefined,
    transferActions: transferActions.length ? transferActions : undefined,
    integrationRequest: typeof o.integrationRequest === 'string' && o.integrationRequest ? o.integrationRequest : undefined,
  };
}

function agentFromRow(r: AgentRow, knowledge: string): Agent {
  const status = (['draft', 'active', 'paused'].includes(r.status) ? r.status : 'draft') as AgentStatus;
  const extras = parseAgentExtras(r.widget_settings);
  return {
    id: r.id,
    clientId: r.client_id,
    // CALL-COUNT FIX (2026-12-07, live test): this was missing, so
    // App.callDone's `if (agent?.sellerId)` guard never ran in real mode —
    // the increment RPC was never called and the count stayed 0 even after
    // reload. mapAgentRow (public path) already had it.
    sellerId: r.seller_id,
    name: r.name,
    greeting: r.greeting,
    knowledge,
    voice: r.voice,
    // Raw API keys are never stored in the database (only has_* flags).
    llmKey: '',
    voiceKey: '',
    active: status === 'active',
    demo: false,
    industry: r.industry || 'Other',
    agentType: (['voice', 'chat', 'both'].includes(r.agent_type) ? r.agent_type : 'both') as AgentType,
    status,
    voiceGoal: r.voice_goal ?? '',
    chatbotGoal: r.chatbot_goal ?? '',
    firstMessage: r.first_message || r.greeting,
    systemPrompt: r.system_prompt ?? '',
    personalityDefault: r.personality_default !== false,
    timezone: r.timezone || defaultTimezone(),
    language: r.language || 'English',
    llmModel: resolveGeminiModel(r.llm_model),
    responsiveness: r.responsiveness ?? 50,
    voiceProvider: (r.voice_provider === 'ElevenLabs' ? 'ElevenLabs' : 'OpenAI') as VoiceProvider,
    voiceName: r.voice_name || 'Alloy',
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
    callsCount: r.calls_count ?? 0,
    chatsCount: r.chats_count ?? 0,
    createdAt: r.created_at ? r.created_at.slice(0, 10) : undefined,
  };
}

function agentEditableFields(a: Agent) {
  return {
    name: a.name,
    greeting: a.firstMessage || a.greeting,
    voice: `${a.voiceProvider} — ${a.voiceName}`,
    active: a.status === 'active',
    has_llm_key: Boolean(a.llmKey),
    has_voice_key: Boolean(a.voiceKey),
    industry: a.industry,
    agent_type: a.agentType,
    status: a.status,
    voice_goal: a.voiceGoal,
    chatbot_goal: a.chatbotGoal,
    first_message: a.firstMessage,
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
  return parseKnowledgeItems(text).map((i) => ({
    question: i.question,
    answer: i.answer,
    channel: i.channel,
  }));
}

function knowledgeTextFromRows(rows: KnowledgeRow[]): string {
  return formatKnowledgeItems(
    rows.map((r) => ({
      question: r.question,
      answer: r.answer,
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
  return (data as ClientRow[]).map(clientFromRow);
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
  const { error } = await sb.from('clients').update({ monthly_price_pkr: price }).eq('id', clientId);
  fail(error);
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
  const { error } = await sb.from('clients').update(row).eq('id', clientId);
  if (!error) return;
  if ('website' in row && isMissingColumnError(error, ['website'])) {
    const { website: _website, ...rest } = row;
    if (Object.keys(rest).length > 0) {
      const retry = await sb.from('clients').update(rest).eq('id', clientId);
      fail(retry.error);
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
  const { error } = await sb.from('agents').delete().eq('id', agentId).eq('seller_id', sellerId);
  fail(error);
}

export async function deleteClient(clientId: string): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { error } = await sb.from('clients').delete().eq('id', clientId).eq('seller_id', sellerId);
  fail(error);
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
  return (data as KnowledgeRow[]).map((r) => ({ id: r.id, agentId: r.agent_id, question: r.question, answer: r.answer, channel: normalizeChannel(r.channel) }));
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
  const oldIds = (existing.data as { id: string }[]).map((r) => r.id);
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
    const del = await sb.from('agent_knowledge').delete().in('id', oldIds);
    fail(del.error);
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
  for (const row of knowledgeRes.data as KnowledgeRow[]) {
    const list = byAgent.get(row.agent_id) ?? [];
    list.push(row);
    byAgent.set(row.agent_id, list);
  }
  return (agentsRes.data as AgentRow[]).map((r) => {
    const rows = byAgent.get(r.id) ?? [];
    const agent = agentFromRow(r, knowledgeTextFromRows(rows));
    agent.knowledgeItems = rows.map((k) => ({
      id: k.id, question: k.question, answer: k.answer,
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
  const { error } = await sb.from('agents').update({ status, active: status === 'active' }).eq('id', agentId);
  fail(error);
}

// ---------- Knowledge sources ----------

export async function listSources(): Promise<KnowledgeSource[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('knowledge_sources').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return (data as SourceRow[]).map((r) => ({
    id: r.id,
    agentId: r.agent_id,
    kind: (['text', 'url', 'file'].includes(r.kind) ? r.kind : 'text') as KnowledgeSource['kind'],
    title: r.title,
    content: r.content ?? '',
    url: r.url ?? '',
    enabled: r.enabled !== false,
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
  let { error } = await sb.from('knowledge_sources').upsert(row);
  if (error && isMissingColumnError(error, ['channel'])) {
    const { channel: _channel, ...rest } = row;
    ({ error } = await sb.from('knowledge_sources').upsert(rest));
  }
  fail(error);
}

export async function deleteSource(sourceId: string): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from('knowledge_sources').delete().eq('id', sourceId);
  fail(error);
}

// ---------- Prospects ----------

function prospectFromRow(r: ProspectRow): Prospect {
  return {
    id: r.id,
    businessName: r.business_name,
    email: r.email,
    whatsapp: r.whatsapp ?? undefined,
    city: r.city ?? undefined,
    industry: r.industry || 'Other',
    testAgentId: r.test_agent_id ?? '',
    status: (['New', 'Demo Sent', 'Replied', 'Closed', 'Lost'].includes(r.status) ? r.status : 'New') as ProspectStatus,
    demo: false,
    createdAt: dateOnly(r.created_at),
  };
}

export async function listProspects(): Promise<Prospect[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('prospects').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return (data as ProspectRow[]).map(prospectFromRow);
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
  let { error } = await sb.from('prospects').update(row).eq('id', prospectId);
  if (error && ('whatsapp' in row || 'city' in row) && isMissingColumnError(error, ['whatsapp', 'city'])) {
    const { whatsapp: _whatsapp, city: _city, ...rest } = row;
    if (Object.keys(rest).length > 0) {
      ({ error } = await sb.from('prospects').update(rest).eq('id', prospectId));
    } else {
      error = null;
    }
  }
  fail(error);
}

// ---------- Leads ----------

export async function updateLeadStatus(
  leadId: string,
  status: NonNullable<Lead['status']>,
): Promise<void> {
  const sb = requireSupabase();
  const { error } = await sb.from('leads').update({ status }).eq('id', leadId);
  if (error && isMissingColumnError(error, ['status'])) {
    throw new Error('Lead status needs delta20_security.sql run first — the status was not saved.');
  }
  fail(error);
}

export async function createLeadRow(lead: Lead): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { error } = await sb.from('leads').insert({
    id: lead.id,
    seller_id: sellerId,
    client_id: lead.clientId,
    agent_id: lead.agentId ?? null,
    name: lead.name,
    phone: lead.phone,
    note: lead.note || null,
    source: 'manual',
    collected_data: lead.collectedData ?? {},
  });
  fail(error);
}

export async function listLeads(): Promise<Lead[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('leads').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return (data as LeadRow[]).map((r) => {
    const collected: Record<string, string> = {};
    if (r.collected_data && typeof r.collected_data === 'object') {
      for (const [k, v] of Object.entries(r.collected_data as Record<string, unknown>)) {
        collected[k] = v === null || v === undefined ? '' : String(v);
      }
    }
    return {
      id: r.id,
      clientId: r.client_id,
      agentId: r.agent_id ?? undefined,
      status: (['new', 'contacted', 'booked', 'closed', 'lost'].includes(
        (r as LeadRow & { status?: string }).status ?? '',
      )
        ? (r as LeadRow & { status?: string }).status
        : 'new') as Lead['status'],
      name: r.name,
      phone: r.phone,
      note: r.note ?? '',
      collectedData: collected,
      at: r.created_at,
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
    id: r.id,
    clientId: r.client_id,
    agentId: r.agent_id ?? undefined,
    caller: r.caller_number ?? '—',
    summary: r.summary ?? '',
    durationSec: r.duration_sec ?? 0,
    at: r.created_at,
    demo: false,
    transcript,
    recordingUrl: r.recording_url ?? null,
  };
}

export async function listCalls(): Promise<DemoCall[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('calls').select('*').eq('seller_id', sellerId).order('created_at', { ascending: false });
  fail(error);
  return (data as CallRow[]).map(callFromRow);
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
  return (data as SupportRow[]).map((r) => ({
    id: r.id,
    clientId: r.client_id,
    from: r.sender === 'seller' ? 'seller' : 'client',
    text: r.body,
    at: r.created_at,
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
    name: row.brand_name || PLATFORM_NAME,
    accent: MONO_SHADES.includes(row.accent_color) ? row.accent_color : '#111111',
    logoUrl: row.logo_url ?? '',
    payJazzcash: row.pay_jazzcash ?? undefined,
    payEasypaisa: row.pay_easypaisa ?? undefined,
    payBankName: row.pay_bank_name ?? undefined,
    payAccountTitle: row.pay_account_title ?? undefined,
    payAccountNumber: row.pay_account_number ?? undefined,
    customDomain: row.custom_domain ?? undefined,
    domainStatus: row.domain_status === 'verified' ? 'verified' : 'pending',
    whatsappNumber: row.whatsapp_number ?? undefined,
    whatsappStatus:
      row.whatsapp_status === 'connected' ? 'connected' : row.whatsapp_status === 'pending' ? 'pending' : 'not_connected',
    googleCalendarEmail: row.google_calendar_email ?? undefined,
  };
}

export async function saveBranding(brand: Brand): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { error } = await sb.from('seller_branding').upsert({
    seller_id: sellerId,
    brand_name: brand.name,
    accent_color: brand.accent,
    logo_url: brand.logoUrl || null,
    pay_jazzcash: brand.payJazzcash || null,
    pay_easypaisa: brand.payEasypaisa || null,
    pay_bank_name: brand.payBankName || null,
    pay_account_title: brand.payAccountTitle || null,
    pay_account_number: brand.payAccountNumber || null,
    custom_domain: brand.customDomain?.trim() || null,
    domain_status: brand.customDomain?.trim() ? (brand.domainStatus ?? 'pending') : 'pending',
    whatsapp_number: brand.whatsappNumber?.trim() || null,
    whatsapp_status: brand.whatsappNumber?.trim() ? (brand.whatsappStatus ?? 'pending') : 'not_connected',
    google_calendar_email: brand.googleCalendarEmail?.trim() || null,
    updated_at: new Date().toISOString(),
  });
  fail(error);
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
    yearlyFeePkr: Number(r.yearly_fee_pkr) || 69900,
    foundingFeePkr: r.founding_fee_pkr,
    foundingLabel: r.founding_label || 'Founding seller offer',
    phonePriceUsd: Number.isFinite(Number(r.phone_price_usd)) ? Number(r.phone_price_usd) : 5,
    domainPriceUsd: Number.isFinite(Number(r.domain_price_usd)) ? Number(r.domain_price_usd) : 1,
    usdPkrRate: r.usd_pkr_rate === null || r.usd_pkr_rate === undefined || !Number.isFinite(Number(r.usd_pkr_rate))
      ? null : Number(r.usd_pkr_rate),
    bankName: null,
    accountTitle: null,
    iban: null,
    jazzcash: null,
    easypaisa: null,
    supportEmail: r.support_email ?? null,
    landingHeadline: r.landing_headline ?? null,
    landingFeatures: r.landing_features ?? null,
    landingFaq: r.landing_faq ?? null,
  };
}

// ---------- Invoices + subscriptions (Client Billing / Payments) ----------

function invoiceMethodToUi(m: string | null): PaymentRecord['method'] {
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
  return (data as InvoiceRow[]).map((r) => ({
    id: r.id,
    clientId: r.client_id ?? '',
    label: r.label?.trim() ? r.label : `Invoice — ${dateOnly(r.created_at)}`,
    amount: r.amount_pkr ?? 0,
    method: invoiceMethodToUi(r.method),
    status: r.status === 'paid' ? 'Paid' : 'Pending',
    at: dateOnly(r.created_at),
    linkId: r.link_id ?? undefined,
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
  const first = await sb.from('invoices').upsert(withExtras);
  if (!first.error) return;
  if (isMissingColumnError(first.error, ['link_id', 'label'])) {
    const retry = await sb.from('invoices').upsert(base);
    fail(retry.error);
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

function paymentLinkMethodToUi(m: string | null, provider?: string | null): PaymentLink['method'] {
  if (provider === 'safepay' || m === 'safepay') return 'Safepay';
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
    token: r.token,
    sellerId: r.seller_id ?? '',
    clientId: r.client_id ?? '',
    label: r.label,
    amountPkr: r.amount_pkr ?? 0,
    currency: r.currency ?? 'USD',
    provider: r.provider === 'safepay' ? 'safepay' : null,
    amountUsdMinor: r.amount_usd_minor === null || r.amount_usd_minor === undefined ? null : Number(r.amount_usd_minor),
    fxRatePkrPerUsd: r.fx_rate_pkr_per_usd === null || r.fx_rate_pkr_per_usd === undefined ? null : Number(r.fx_rate_pkr_per_usd),
    amountPkrMinor: r.amount_pkr_minor === null || r.amount_pkr_minor === undefined ? null : Number(r.amount_pkr_minor),
    method: paymentLinkMethodToUi(r.method, r.provider),
    status: (['active', 'claimed', 'paid', 'cancelled', 'refunded', 'disputed'].includes(r.status) ? r.status : 'active') as PaymentLink['status'],
    reference: r.reference ?? undefined,
    paidAt: r.paid_at ?? undefined,
    createdAt: dateOnly(r.created_at),
    demo: false,
  };
}

export async function listPaymentLinks(): Promise<PaymentLink[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('payment_links').select('*').eq('seller_id', sellerId).order('created_at', { ascending: false });
  fail(error);
  return (data as PaymentLinkRow[]).map(paymentLinkRowToUi);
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
  const { error } = await sb.from('payment_links').update({
    status: link.status,
    reference: link.reference ?? null,
    paid_at: link.paidAt ? new Date(link.paidAt).toISOString() : null,
  }).eq('id', link.id);
  fail(error);
}

export async function listSubscriptions(): Promise<SubscriptionRecord[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('subscriptions').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return (data as SubscriptionRow[]).map((r) => ({
    id: r.id,
    clientId: r.client_id ?? '',
    kind: r.kind === 'seller_platform' ? 'seller_platform' : 'client_agent',
    amountPkr: r.amount_pkr ?? 0,
    periodStart: r.period_start,
    periodEnd: r.period_end,
    status: (['active', 'expired', 'cancelled'].includes(r.status) ? r.status : 'active') as SubscriptionRecord['status'],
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
    id: r.id,
    sellerId: r.seller_id,
    clientId: r.client_id ?? undefined,
    agentId: r.agent_id ?? '',
    kind: (['new', 'forwarding', 'sip'].includes(r.kind) ? r.kind : 'new') as PhoneSetupKind,
    country: r.country ?? '',
    existingNumber: r.existing_number ?? undefined,
    sipHost: r.sip_host ?? undefined,
    sipUsername: r.sip_username ?? undefined,
    status: (['setup_pending', 'in_progress', 'connected', 'rejected', 'cancelled'].includes(r.status)
      ? r.status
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
  return (data as PhoneSetupRow[]).map(phoneSetupFromRow);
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
  return { phoneSetups: ((data ?? []) as PhoneSetupRow[]).map(phoneSetupFromRow), unavailable: false };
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
  const { error } = await sb
    .from('phone_setup_requests')
    .delete()
    .eq('id', id)
    .eq('seller_id', sellerId);
  fail(error);
}

// Payment links for one client, for the client portal. RLS allows the
// linked client to read their own links (payment_links_client_read) and
// the owning seller/admin to read theirs, so this works for both the
// client portal and the seller preview without a seller id. Any read
// failure returns [] — the portal still opens, just without links.
export async function listClientPaymentLinks(clientId: string): Promise<PaymentLink[]> {
  if (!supabase || !clientId) return [];
  const { data, error } = await supabase
    .from('payment_links')
    .select('*')
    .eq('client_id', clientId)
    .order('created_at', { ascending: false });
  if (error || !data) return [];
  return (data as PaymentLinkRow[]).map(paymentLinkRowToUi);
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
  const appointmentAt = r.appointment_at && !Number.isNaN(Date.parse(r.appointment_at))
    ? new Date(r.appointment_at).toISOString()
    : null;
  return {
    id: r.id,
    clientId: r.client_id,
    agentId: r.agent_id ?? '',
    leadId: r.lead_id ?? undefined,
    name: r.name,
    phone: r.phone ?? '',
    service: r.service,
    appointment: r.appointment,
    appointmentAt,
    appointmentTimezone: appointmentAt ? r.appointment_timezone ?? null : null,
    status: (['booked', 'confirmed', 'cancelled'].includes(r.status) ? r.status : 'booked') as Booking['status'],
    source: (r.source === 'test_call' ? 'test_call' : 'chat_widget') as Booking['source'],
    at: r.created_at,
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
  return (data as BookingRow[]).map(bookingFromRow);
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
  const { error } = await sb.from('bookings').update({ status }).eq('id', id).eq('seller_id', sellerId);
  fail(error);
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
    id: r.id,
    url: r.url,
    events: (r.events || []).filter((e) => ['call_ended', 'lead_captured', 'booking_created', 'payment_paid'].includes(e)) as Webhook['events'],
    active: r.active,
    demo: false,
    createdAt: r.created_at,
  };
}

export async function listWebhooks(): Promise<Webhook[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('webhooks').select('*').eq('seller_id', sellerId).order('created_at', { ascending: true });
  fail(error);
  return (data as WebhookRow[]).map(webhookFromRow);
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
  const { error } = await sb.from('webhooks').update(row).eq('id', id).eq('seller_id', sellerId);
  fail(error);
}

export async function deleteWebhook(id: string): Promise<void> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { error } = await sb.from('webhooks').delete().eq('id', id).eq('seller_id', sellerId);
  fail(error);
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
    id: r.id,
    referredEmail: r.referred_email,
    status: (r.status === 'paid' ? 'paid' : 'signed_up') as Referral['status'],
    commissionPkr: r.commission_pkr ?? 0,
    at: r.created_at,
    demo: false,
  };
}

export async function listReferrals(): Promise<Referral[]> {
  const sb = requireSupabase();
  const sellerId = await getSellerId();
  const { data, error } = await sb.from('referrals').select('*').eq('referrer_seller_id', sellerId).order('created_at', { ascending: false });
  fail(error);
  return (data as ReferralRow[]).map(referralFromRow);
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
