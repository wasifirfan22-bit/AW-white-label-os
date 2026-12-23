import {
  supabase,
  type AgentKnowledgeRow,
  type AgentRow,
  type ClientRow,
  type KnowledgeSourceRow,
  type LeadRow,
  type PaymentRequestRow,
  type PlatformLeadRow,
  type PlatformSettingsRow,
  type PromoCodeRow,
  type SellerRow,
  type SupportMessageRow,
} from './supabase';
import { normalizeWidgetSettings } from './agentStudioGuard';
import { resolveGeminiModel } from './gemini';
import { defaultTimezone } from './config';
import { escapeIlikePattern } from './text';
export { escapeIlikePattern } from './text';
import { bookingFromRow, isUuid, newUuid, type BookingRow } from './data';
import { formatKnowledgeItems, normalizeChannel } from './knowledge';
import { addYear, expiryStatus } from './expiry';
import { type AuditAction, type AuditEntry, newAuditEntry } from './audit';
import {
  DEFAULT_DATA_FIELDS,
  type Agent,
  type Booking,
  type BusinessType,
  type CheckoutMethod,
  type Client,
  type DataField,
  type KnowledgeSource,
  type Lead,
  type PaymentRequest,
  type PlatformSettings,
  type PromoCode,
  type SmsAction,
  type TransferAction,
  type SupportMessage,
  type WidgetSettings,
} from './types';
import {
  awFallbackBrand,
  isMissingSellerBrandRpcError,
  sellerBrandLoadResultFromRpc,
  sellerBrandLookupKey,
  type SellerBrand,
  type SellerBrandLoadResult,
  type SellerBrandLookup,
} from './sellerBrand';

// ---- Row → app-type mappers ----

function parseDataFields(raw: unknown): DataField[] {
  if (!Array.isArray(raw)) return structuredClone(DEFAULT_DATA_FIELDS);
  const fields: DataField[] = [];
  for (const item of raw) {
    if (item && typeof item === 'object') {
      const f = item as Record<string, unknown>;
      if (typeof f.key === 'string' && typeof f.label === 'string') {
        // Match data.ts parseDataFields: a field with no enabled flag is
        // enabled — the same agent must not show different data fields
        // in the dashboard vs the portal/public path (2026-12-22g).
        fields.push({ key: f.key, label: f.label, enabled: f.enabled !== false, custom: f.custom === true });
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
// jsonb under an `extras` key — written by agentEditableFields in
// data.ts, read back here and in data.ts's agentFromRow so both the
// seller path and this public/portal path survive reload. parseWidget
// above deliberately does not surface `extras` on WidgetSettings.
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

export function mapAgentRow(row: AgentRow, knowledge: string): Agent {
  const extras = parseAgentExtras(row.widget_settings);
  return {
    id: row.id,
    clientId: row.client_id,
    sellerId: row.seller_id,
    name: row.name,
    greeting: row.greeting,
    knowledge,
    voice: row.voice,
    llmKey: '',
    voiceKey: '',
    // Derive from status like agentFromRow/normalizeAgent: a legacy row
    // whose active flag disagrees with status must not show ON in the
    // portal while the dashboard shows Paused (2026-12-22g).
    active: row.status === 'active',
    demo: false,
    industry: row.industry || 'Other',
    agentType: row.agent_type,
    status: row.status,
    voiceGoal: row.voice_goal,
    chatbotGoal: row.chatbot_goal,
    firstMessage: row.first_message || row.greeting,
    systemPrompt: row.system_prompt,
    personalityDefault: row.personality_default !== false,
    timezone: row.timezone || defaultTimezone(),
    language: row.language || 'English',
    llmModel: resolveGeminiModel(row.llm_model),
    responsiveness: row.responsiveness ?? 50,
    voiceProvider: row.voice_provider === 'ElevenLabs' ? 'ElevenLabs' : 'OpenAI',
    voiceName: row.voice_name || 'Alloy',
    dataFields: parseDataFields(row.data_fields),
    widget: parseWidget(row.widget_settings),
    botLlmModel: parseWidget(row.widget_settings).bot?.llmModel,
    botPersonality: parseWidget(row.widget_settings).bot?.personality,
    botGoal: parseWidget(row.widget_settings).bot?.goal,
    botAdditionalInfo: parseWidget(row.widget_settings).bot?.additionalInfo,
    botWaitTime: parseWidget(row.widget_settings).bot?.waitTime,
    botAnswerStyle: parseWidget(row.widget_settings).bot?.answerStyle,
    botOfflineMessage: parseWidget(row.widget_settings).bot?.offlineMessage,
    botLeadCapture: parseWidget(row.widget_settings).bot?.leadCapture,
    website: extras.website,
    transferPhone: extras.transferPhone,
    smsActions: extras.smsActions,
    smsEnabled: extras.smsEnabled,
    transferActions: extras.transferActions,
    integrationRequest: extras.integrationRequest,
    callsCount: row.calls_count ?? 0,
    chatsCount: row.chats_count ?? 0,
    createdAt: row.created_at ? row.created_at.slice(0, 10) : undefined,
  };
}

export function mapClientRow(row: ClientRow): Client {
  const type: BusinessType =
    row.business_type === 'salon' || row.business_type === 'clinic' || row.business_type === 'restaurant' || row.business_type === 'gym'
      ? row.business_type
      : 'other';
  return {
    id: row.id,
    businessName: row.business_name,
    type,
    phone: row.phone,
    contactName: row.contact_name || undefined,
    contactEmail: row.contact_email || undefined,
    contactPhone: row.contact_phone || undefined,
    // Saved by createClient/updateClient (DELTA #6) and read back by
    // clientFromRow, but dropped here — the portal bundle's client
    // lost its Google review link (2026-12-22g). ClientRow predates
    // the column, same cast pattern as website below.
    reviewUrl: (row as ClientRow & { review_url?: string | null }).review_url || undefined,
    // DELTA #13 column; absent (undefined) on a database where that
    // delta has not run yet, and on explicit-column selects that do
    // not ask for it. ClientRow in supabase.ts predates the column.
    website: (row as ClientRow & { website?: string | null }).website || undefined,
    userId: row.user_id ?? null,
    // Client self-signup status (pending/active/suspended): read by
    // clientFromRow, dropped here, so a pending/suspended client
    // looked status-less in the portal bundle (2026-12-22g).
    status: (['pending', 'active', 'suspended'].includes(row.status ?? '')
      ? row.status
      : 'active') as Client['status'],
    city: row.city || '—',
    monthlyPrice: row.monthly_price_pkr ?? 0,
    demo: false,
    createdAt: row.created_at.slice(0, 10),
  };
}

export function mapLeadRow(row: LeadRow): Lead {
  const collected: Record<string, string> = {};
  if (row.collected_data && typeof row.collected_data === 'object') {
    // Match listLeads: null/undefined collected values are '' — String()
    // turned them into the literal text "null"/"undefined" in the
    // portal (2026-12-22g).
    for (const [k, v] of Object.entries(row.collected_data)) {
      collected[k] = v === null || v === undefined ? '' : String(v);
    }
  }
  const leadStatus = (row as LeadRow & { status?: string }).status;
  return {
    id: row.id,
    clientId: row.client_id,
    agentId: row.agent_id ?? undefined,
    // Lead status (delta20) read by listLeads, dropped here — portal
    // leads always looked status-less/'new' (2026-12-22g).
    status: (['new', 'contacted', 'booked', 'closed', 'lost'].includes(leadStatus ?? '')
      ? leadStatus
      : 'new') as Lead['status'],
    name: row.name,
    phone: row.phone,
    note: row.note ?? '',
    collectedData: Object.keys(collected).length ? collected : undefined,
    at: row.created_at,
    demo: false,
  };
}

export function mapSupportRow(row: SupportMessageRow): SupportMessage {
  return {
    id: row.id,
    clientId: row.client_id,
    from: row.sender,
    text: row.body,
    at: row.created_at,
  };
}

type SettingsJson = Partial<PlatformSettingsRow> & {
  affiliate_commission_percent?: number | null;
  landing_headline?: string | null;
  landing_features?: string | null;
  landing_faq?: string | null;
};

function mapSettingsRow(row: SettingsJson): PlatformSettings {
  return {
    yearlyFeePkr: Number(row.yearly_fee_pkr) || 69900,
    foundingFeePkr:
      row.founding_fee_pkr === null || row.founding_fee_pkr === undefined
        ? null
        : Number(row.founding_fee_pkr),
    foundingLabel: row.founding_label || 'Founding seller offer',
    phonePriceUsd: Number(row.phone_price_usd) || 0,
    domainPriceUsd: Number(row.domain_price_usd) || 0,
    usdPkrRate: row.usd_pkr_rate === null || row.usd_pkr_rate === undefined || !Number.isFinite(Number(row.usd_pkr_rate))
      ? null : Number(row.usd_pkr_rate),
    bankName: row.bank_name ?? null,
    accountTitle: row.account_title ?? null,
    iban: row.iban ?? null,
    jazzcash: row.jazzcash ?? null,
    easypaisa: row.easypaisa ?? null,
    supportEmail: row.support_email ?? null,
    affiliateCommissionPercent: Number(row.affiliate_commission_percent) || 0,
    landingHeadline: row.landing_headline ?? null,
    landingFeatures: row.landing_features ?? null,
    landingFaq: row.landing_faq ?? null,
  };
}

function isMissingFunctionError(message: string): boolean {
  return /function .* does not exist|could not find the function|schema cache/i.test(message);
}

// ---- Platform settings (public read, admin write) ----

/** Public settings (landing/pricing): fee + landing copy + support
 *  email only, via the narrow DELTA #20 RPC — bank details never load
 *  on public pages. Falls back to the old table read only while
 *  delta20 has not run yet. */
export async function loadPlatformSettings(): Promise<PlatformSettings | null> {
  if (!supabase) return null;
  const rpc = await supabase.rpc('get_public_platform_settings');
  if (!rpc.error && rpc.data) return mapSettingsRow(rpc.data as SettingsJson);
  if (rpc.error && !isMissingFunctionError(rpc.error.message)) return null;
  const { data, error } = await supabase
    .from('platform_settings')
    .select('yearly_fee_pkr, founding_fee_pkr, founding_label, phone_price_usd, domain_price_usd, support_email')
    .eq('id', 1)
    .maybeSingle();
  if (error || !data) return null;
  return mapSettingsRow(data as SettingsJson);
}

/** Checkout payment instructions, fetched only by the checkout page
 *  through the narrow DELTA #20 RPC. */
export async function loadCheckoutPaymentDetails(): Promise<Partial<PlatformSettings> | null> {
  if (!supabase) return null;
  const rpc = await supabase.rpc('get_checkout_payment_details');
  if (!rpc.error && rpc.data) {
    const r = rpc.data as SettingsJson;
    return {
      bankName: r.bank_name ?? null,
      accountTitle: r.account_title ?? null,
      iban: r.iban ?? null,
      jazzcash: r.jazzcash ?? null,
      easypaisa: r.easypaisa ?? null,
      supportEmail: r.support_email ?? null,
    };
  }
  if (rpc.error && !isMissingFunctionError(rpc.error.message)) return null;
  const { data, error } = await supabase
    .from('platform_settings')
    .select('bank_name, account_title, iban, jazzcash, easypaisa, support_email')
    .eq('id', 1)
    .maybeSingle();
  if (error || !data) return null;
  const r = data as SettingsJson;
  return {
    bankName: r.bank_name ?? null,
    accountTitle: r.account_title ?? null,
    iban: r.iban ?? null,
    jazzcash: r.jazzcash ?? null,
    easypaisa: r.easypaisa ?? null,
    supportEmail: r.support_email ?? null,
  };
}

/** Owner settings: the full row (admin RLS). Pre-delta20 the same read
 *  works; the public/checkout RPCs are the fallback if it ever fails. */
export async function loadOwnerPlatformSettings(): Promise<PlatformSettings | null> {
  if (!supabase) return null;
  const { data, error } = await supabase
    .from('platform_settings')
    .select('*')
    .eq('id', 1)
    .maybeSingle();
  if (!error && data) return mapSettingsRow(data as SettingsJson);
  const [pub, checkout] = await Promise.all([loadPlatformSettings(), loadCheckoutPaymentDetails()]);
  if (!pub) return null;
  return { ...pub, ...(checkout ?? {}) };
}

export async function savePlatformSettings(
  s: PlatformSettings,
  changedFields?: string[],
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const patch: Record<string, unknown> = {
    yearly_fee_pkr: s.yearlyFeePkr,
    founding_fee_pkr: s.foundingFeePkr,
    founding_label: s.foundingLabel,
    phone_price_usd: s.phonePriceUsd,
    domain_price_usd: s.domainPriceUsd,
    bank_name: s.bankName,
    account_title: s.accountTitle,
    iban: s.iban,
    jazzcash: s.jazzcash,
    easypaisa: s.easypaisa,
    support_email: s.supportEmail,
    updated_at: new Date().toISOString(),
  };
  // DELTA #20 columns: sent only when the owner UI provides them, and a
  // missing-column database retries without them with an honest note.
  const extra: Record<string, unknown> = {};
  if (s.affiliateCommissionPercent !== undefined) {
    extra.affiliate_commission_percent = s.affiliateCommissionPercent;
  }
  if (s.landingHeadline !== undefined) extra.landing_headline = s.landingHeadline;
  if (s.landingFeatures !== undefined) extra.landing_features = s.landingFeatures;
  if (s.landingFaq !== undefined) extra.landing_faq = s.landingFaq;
  // DELTA #23 column: owner USD/PKR rate. Sent via extra so a pre-delta23
  // database retries without it and reports honestly instead of failing
  // the whole settings save.
  extra.usd_pkr_rate = s.usdPkrRate;
  let { data, error } = await supabase
    .from('platform_settings')
    .update({ ...patch, ...extra })
    .eq('id', 1)
    .select('id');
  let extraNote = '';
  if (error && Object.keys(extra).length > 0 && /column|schema cache|could not find/i.test(error.message)) {
    ({ data, error } = await supabase.from('platform_settings').update(patch).eq('id', 1).select('id'));
    if (!error) {
      extraNote =
        ' Some newer fields (affiliate rate / landing editor / USD-PKR rate) were not saved: run delta20_security.sql and delta23_pkr_safepay_wallet.sql first.';
    }
  }
  if (error) return { error: error.message };
  // Row-check: a zero-row update (RLS denied / row missing) is a
  // failure, never a silent "saved".
  if (!data || data.length === 0) {
    return { error: 'Settings were not saved — no settings row was updated. Sign in as the platform owner and try again.' };
  }
  // Full audit: every settings save is logged with the changed field
  // names (never bank values). Fee changes keep their own action too.
  const fields = changedFields && changedFields.length ? changedFields.join(', ') : 'platform settings';
  await logOwnerAction('settings_change', 'settings', '1', `Settings saved: ${fields}`);
  return { error: extraNote ? extraNote.trim() : null };
}

// ---- Owner: sellers + platform leads ----

export interface SellerWithCount extends SellerRow {
  clientCount: number;
}

export async function loadSellersWithCounts(): Promise<{ sellers: SellerWithCount[]; error: string | null }> {
  if (!supabase) return { sellers: [], error: 'Real mode is not configured.' };
  const { data: sellers, error } = await supabase
    .from('sellers')
    .select('*')
    .order('created_at', { ascending: false })
    .returns<SellerRow[]>();
  if (error) return { sellers: [], error: error.message };
  const { data: clients, error: clientsError } = await supabase.from('clients').select('seller_id').returns<{ seller_id: string }[]>();
  // A failed clients read must not silently report every seller as
  // having 0 clients (2026-12-22g).
  if (clientsError) return { sellers: [], error: clientsError.message };
  const counts = new Map<string, number>();
  for (const c of clients ?? []) counts.set(c.seller_id, (counts.get(c.seller_id) ?? 0) + 1);
  return {
    sellers: (sellers ?? []).map((s) => ({ ...s, clientCount: counts.get(s.id) ?? 0 })),
    error: null,
  };
}

export async function addSeller(name: string, email: string, amount?: number): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const cleanEmail = email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
    return { error: 'Please enter a valid seller email.' };
  }
  // Duplicate check first: one seller row per email, or the claim flow
  // becomes ambiguous (DELTA #20 unique index is the backstop).
  const { data: existing, error: dupError } = await supabase
    .from('sellers')
    .select('id, status')
    .ilike('email', escapeIlikePattern(cleanEmail))
    .limit(1)
    .maybeSingle();
  if (dupError) return { error: dupError.message };
  if (existing) {
    return {
      error: `A seller with ${cleanEmail} already exists (${(existing as { status: string }).status}). Renew or reactivate that account instead of adding a duplicate.`,
    };
  }
  const now = new Date();
  // Batch 9: a new seller's yearly access starts today.
  const { data, error } = await supabase.from('sellers').insert({
    name: name.trim(),
    email: cleanEmail,
    status: 'active',
    paid_at: now.toISOString(),
    expires_at: addYear(now).toISOString(),
  }).select('id').single();
  if (error) return { error: error.message };
  await logOwnerAction('seller_added', 'seller', (data as { id: string } | null)?.id ?? null, `${name.trim()} (${cleanEmail}), access 1 year${amount ? `, amount Rs ${amount.toLocaleString()}` : ''}`);
  return { error: null };
}

export async function setSellerStatus(id: string, status: 'active' | 'suspended'): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  // Batch 9: server-side, admin-only RPC (DELTA #9) — the admin check lives
  // inside the function and it writes the audit row itself. Fall back to
  // the direct update (still admin-RLS-gated) when DELTA #9 is not run yet.
  const { error: rpcError } = await supabase.rpc('owner_set_seller_status', { p_seller_id: id, p_status: status });
  if (!rpcError) return { error: null };
  if (!/function .* does not exist|relation .* does not exist/i.test(rpcError.message)) {
    return { error: rpcError.message };
  }
  // Row-check: a zero-row update (seller deleted / RLS-hidden) returns
  // no PostgREST error, so without .select('id') the UI claimed the
  // status changed when nothing did (2026-12-23q).
  const { data, error } = await supabase.from('sellers').update({ status }).eq('id', id).select('id');
  if (error) return { error: error.message };
  if (!data || data.length === 0) {
    return { error: 'Seller status was not changed — no seller row was updated (it may have been deleted, or this account lacks permission). Refresh the list and try again.' };
  }
  await logOwnerAction(status === 'suspended' ? 'suspend_seller' : 'activate_seller', 'seller', id, `status -> ${status} (direct update, DELTA #9 not run yet)`);
  return { error: null };
}

/** Renew one seller's yearly access by 1 year (owner only, DELTA #9 RPC). */
export async function renewSellerPayment(id: string, amount?: number): Promise<{ expiresAt: string | null; error: string | null }> {
  if (!supabase) return { expiresAt: null, error: 'Real mode is not configured.' };
  const { data, error: rpcError } = await supabase.rpc('owner_renew_seller', { p_seller_id: id });
  if (!rpcError) {
    if (amount) await logOwnerAction('renew_seller', 'seller', id, `renewed 1 year, amount Rs ${amount.toLocaleString()}`);
    return { expiresAt: typeof data === 'string' ? data : null, error: null };
  }
  if (!/function .* does not exist|relation .* does not exist/i.test(rpcError.message)) {
    return { expiresAt: null, error: rpcError.message };
  }
  // Fallback when DELTA #9 is not run yet: extend from max(now, expiry).
  const { data: row } = await supabase.from('sellers').select('expires_at').eq('id', id).maybeSingle();
  const current = (row as { expires_at: string | null } | null)?.expires_at ?? null;
  const base = current && new Date(current) > new Date() ? new Date(current) : new Date();
  const next = addYear(base).toISOString();
  const { data: renewed, error } = await supabase.from('sellers').update({ paid_at: new Date().toISOString(), expires_at: next }).eq('id', id).select('id');
  if (error) return { expiresAt: null, error: error.message };
  // Zero rows = seller gone/RLS-hidden; never report a new expiry that
  // was not written (2026-12-23q).
  if (!renewed || renewed.length === 0) {
    return { expiresAt: null, error: 'Renewal was not saved — no seller row was updated (it may have been deleted, or this account lacks permission). Refresh the list and try again.' };
  }
  await logOwnerAction('renew_seller', 'seller', id, `renewed 1 year${amount ? `, amount Rs ${amount.toLocaleString()}` : ''}, expires ${next.slice(0, 10)} (direct update, DELTA #9 not run yet)`);
  return { expiresAt: next, error: null };
}

// ---- Batch 9: owner audit log ----
// Real mode: rows come from owner_audit_log (admin-only RLS read); writes
// go through the log_owner_action RPC (admin-only, SECURITY DEFINER).
// Demo mode: the local audit store in audit.ts (see OwnerDashboard).

export async function logOwnerAction(
  action: AuditAction,
  targetType: AuditEntry['targetType'],
  targetId: string | null,
  detail: string,
): Promise<void> {
  if (!supabase) return;
  try {
    await supabase.rpc('log_owner_action', {
      p_action: action,
      p_target_type: targetType,
      p_target_id: targetId,
      p_detail: detail,
    });
  } catch { /* audit is best-effort — never break the owner action itself */ }
}

export async function loadOwnerAuditLog(): Promise<{ entries: AuditEntry[]; error: string | null }> {
  if (!supabase) return { entries: [], error: 'Real mode is not configured.' };
  const { data, error } = await supabase
    .from('owner_audit_log')
    .select('id, actor_user_id, action, target_type, target_id, detail, created_at')
    .order('created_at', { ascending: false })
    .limit(200)
    .returns<Array<{ id: string; actor_user_id: string | null; action: string; target_type: string; target_id: string | null; detail: string | null; created_at: string }>>();
  if (error) return { entries: [], error: error.message };
  return {
    entries: (data ?? []).map((r) => ({
      id: r.id,
      action: r.action as AuditAction,
      targetType: r.target_type as AuditEntry['targetType'],
      targetId: r.target_id ?? '',
      detail: r.detail ?? '',
      actor: r.actor_user_id ?? 'owner',
      at: r.created_at,
    })),
    error: null,
  };
}

/** Demo-mode audit append (real mode writes through the RPC above). */
export function demoAuditEntry(
  action: AuditAction,
  targetType: AuditEntry['targetType'],
  targetId: string | null,
  detail: string,
): AuditEntry {
  return newAuditEntry(action, targetType, targetId ?? '', detail, 'owner');
}

export async function loadPlatformLeads(): Promise<{ leads: PlatformLeadRow[]; error: string | null }> {
  if (!supabase) return { leads: [], error: 'Real mode is not configured.' };
  const { data, error } = await supabase
    .from('platform_leads')
    .select('*')
    .order('created_at', { ascending: false })
    .returns<PlatformLeadRow[]>();
  if (error) return { leads: [], error: error.message };
  return { leads: data ?? [], error: null };
}

export async function insertPlatformLead(name: string, phone: string, note: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const { error } = await supabase.from('platform_leads').insert({ name, phone, note, source: 'landing_demo' });
  return { error: error ? error.message : null };
}

// ---- Seller white-label brand (client-facing surfaces) ----

/**
 * The brand shown on a seller's client-facing surfaces (join link,
 * portal + its sign-in, pay page, test link, embed), resolved from
 * exactly one identifier the surface's URL already carries. Goes
 * through the get_seller_brand RPC (DELTA #17b): seller_branding is
 * seller-own-only under RLS, so a signed-out client cannot read it
 * directly, and the RPC exposes only brand name / logo / accent +
 * seller display name, only for a live seller.
 *
 * Never throws. Until DELTA #17b runs, when the seller set no
 * branding, or when the seller is unknown / not live, the platform
 * fallback comes back and the surface renders exactly as it did
 * before white-label branding. loadSellerBrandResult additionally
 * distinguishes that not-found fallback from a lookup that FAILED
 * (network / RPC error), for surfaces that must not claim a live
 * seller's page is unavailable just because the lookup broke; the
 * plain loadSellerBrand wrapper keeps the old best-effort contract
 * for the join / portal / pay / test / embed surfaces, where the
 * brand is decoration on a page that works without it.
 */
export async function loadSellerBrandResult(lookup: SellerBrandLookup): Promise<SellerBrandLoadResult> {
  if (!supabase || !sellerBrandLookupKey(lookup)) {
    return { status: 'not-found', brand: awFallbackBrand() };
  }
  try {
    const { data, error } = await supabase.rpc('get_seller_brand', {
      p_seller_id: lookup.sellerId?.trim() || null,
      p_client_id: lookup.clientId?.trim() || null,
      p_pay_token: lookup.payToken?.trim() || null,
    });
    return sellerBrandLoadResultFromRpc(data, error);
  } catch (err) {
    return isMissingSellerBrandRpcError(err)
      ? { status: 'not-found', brand: awFallbackBrand() }
      : { status: 'load-failed', brand: awFallbackBrand() };
  }
}

/** Best-effort brand only (join / portal / pay / test / embed). */
export async function loadSellerBrand(lookup: SellerBrandLookup): Promise<SellerBrand> {
  return (await loadSellerBrandResult(lookup)).brand;
}

// ---- Public test links (anon) ----

export interface PublicAgentBundle {
  agent: Agent;
  client: Client;
  sources: KnowledgeSource[];
  sellerId: string;
  /** Batch 9: true when the seller is suspended or expired (DELTA #9 RPC).
   *  The test-link page shows a "paused" card instead of the agent. */
  sellerPaused: boolean;
  /** Wave 6: the seller's white-label brand for the test-link / embed
   *  header (platform fallback until DELTA #17b / no branding set). */
  sellerBrand: SellerBrand;
  /** DELTA #25: the seller's own Bot Builder offline message, when the
   *  public bundle carries it (draft/paused agent, live seller).
   *  Undefined before delta25 runs — callers show the generic Away
   *  text then, never an invented one. */
  offlineMessage?: string;
}

function deriveBusinessName(row: AgentRow): string {
  // Pre-delta24 fallback only: the business name is taken from the
  // agent's welcome message when it names the business.
  const text = row.first_message || row.greeting || '';
  const m = text.match(/Welcome to ([^.!]+)[.!]/i);
  return m ? m[1].trim() : row.name;
}

/**
 * The name a public widget/test link shows for the business. DELTA #24
 * returns the client's real business_name in the public bundle (the
 * Bot Builder Business Name edit saves there); before that SQL runs —
 * or if it is blank — the greeting-derived fallback above applies, so
 * the header never shows a blank or an invented name.
 */
export function resolvePublicBusinessName(
  bundleBusinessName: unknown,
  row: Pick<AgentRow, 'first_message' | 'greeting' | 'name'>,
): string {
  if (typeof bundleBusinessName === 'string' && bundleBusinessName.trim()) {
    return bundleBusinessName.trim();
  }
  return deriveBusinessName(row as AgentRow);
}

/**
 * The seller's offline message from the public bundle (DELTA #25),
 * capped and trimmed — or undefined when the bundle does not carry
 * one (pre-delta25, blank, or a suspended seller), so the widget /
 * paused card falls back to the generic Away text.
 */
export function resolvePublicOfflineMessage(bundleOfflineMessage: unknown): string | undefined {
  if (typeof bundleOfflineMessage !== 'string') return undefined;
  const text = bundleOfflineMessage.trim().slice(0, 500);
  return text || undefined;
}

export async function loadPublicAgentResult(agentId: string): Promise<PublicAgentLoadResult> {
  try {
    return await loadPublicAgentInner(agentId);
  } catch (e) {
    return { bundle: null, error: e instanceof Error ? e.message : 'Demo load failed.' };
  }
}

/** Bundle-only wrapper for callers that do not show load errors. */
export async function loadPublicAgent(agentId: string): Promise<PublicAgentBundle | null> {
  const { bundle } = await loadPublicAgentResult(agentId);
  return bundle;
}

export interface PublicAgentLoadResult {
  bundle: PublicAgentBundle | null;
  /** Non-null only when the load itself failed (network/DB/config) —
   *  bundle null with error null means genuinely missing, so callers
   *  never tell a visitor a valid link does not exist because of a
   *  temporary failure (2026-12-22y). */
  error: string | null;
}

async function loadPublicAgentInner(agentId: string): Promise<PublicAgentLoadResult> {
  if (!supabase) return { bundle: null, error: 'Real mode is not configured.' };
  // DELTA #20: narrow RPC — only this agent's public fields, never
  // system_prompt or widget extras, and only when active + seller live.
  const rpc = await supabase.rpc('get_public_agent', { p_agent_id: agentId });
  if (!rpc.error && rpc.data) {
    const bundle = rpc.data as {
      paused?: boolean;
      seller_id?: string;
      business_name?: string;
      offline_message?: string;
      agent?: Record<string, unknown>;
      knowledge?: Array<{ id?: string; question?: string; answer?: string; channel?: string }>;
      sources?: Array<Record<string, unknown>>;
    };
    if (bundle.paused || !bundle.agent) {
      // Paused link: no agent fields were returned. The page shows the
      // paused card from sellerPaused; a placeholder agent keeps the
      // bundle shape without inventing business details.
      const sellerId = bundle.seller_id ?? '';
      const placeholder = mapAgentRow(
        {
          id: agentId, seller_id: sellerId, client_id: '', name: 'Agent',
          greeting: '', voice: '', active: false, industry: 'Other',
          agent_type: 'both', status: 'paused', voice_goal: '',
          chatbot_goal: '', first_message: '', system_prompt: '',
          personality_default: true, timezone: 'Asia/Karachi',
          language: 'English', llm_model: '', responsiveness: 50,
          voice_provider: 'OpenAI', voice_name: '', data_fields: [],
          widget_settings: {}, calls_count: 0, chats_count: 0,
          created_at: new Date().toISOString(),
        } as AgentRow,
        '',
      );
      const offlineMessage = resolvePublicOfflineMessage(bundle.offline_message);
      if (offlineMessage) placeholder.botOfflineMessage = offlineMessage;
      return { error: null, bundle: {
        offlineMessage,
        agent: placeholder,
        client: {
          id: '', businessName: 'This business', type: 'other', phone: '—',
          city: '—', monthlyPrice: 0, demo: false,
          createdAt: new Date().toISOString().slice(0, 10),
        },
        sources: [],
        sellerId,
        sellerPaused: true,
        sellerBrand: await loadSellerBrand({ sellerId }),
      } };
    }
    const row = {
      ...(bundle.agent as Record<string, unknown>),
      system_prompt: '',
      calls_count: 0,
      chats_count: 0,
    } as unknown as AgentRow;
    // Plain facts are stored with an empty question — keep them.
    // Channel tags ride in the text so voice never sees chat-only
    // facts and chat never sees voice-only facts (knowledge.ts).
    const items = (bundle.knowledge ?? [])
      .filter((k) => typeof k.answer === 'string' && k.answer.trim())
      .map((k) => ({
        id: k.id,
        question: String(k.question ?? ''),
        answer: String(k.answer),
        channel: normalizeChannel(k.channel),
      }));
    const knowledge = formatKnowledgeItems(items);
    const sources: KnowledgeSource[] = (bundle.sources ?? []).map((src) => ({
      id: String(src.id ?? ''),
      agentId,
      kind: (src.kind === 'url' || src.kind === 'file' ? src.kind : 'text') as KnowledgeSource['kind'],
      title: String(src.title ?? ''),
      content: String(src.content ?? ''),
      url: typeof src.url === 'string' ? src.url : '',
      enabled: src.enabled !== false,
      channel: (src.channel === 'voice' || src.channel === 'chat' ? src.channel : 'both') as
        | 'voice' | 'chat' | 'both',
      demo: false,
    }));
    const agent = mapAgentRow(row, knowledge);
    agent.knowledgeItems = items;
    const client: Client = {
      id: row.client_id,
      businessName: resolvePublicBusinessName(bundle.business_name, row),
      type: 'other',
      phone: '—',
      city: '—',
      monthlyPrice: 0,
      demo: false,
      createdAt: row.created_at ? row.created_at.slice(0, 10) : new Date().toISOString().slice(0, 10),
    };
    return { error: null, bundle: {
      agent,
      client,
      sources,
      sellerId: row.seller_id,
      sellerPaused: false,
      offlineMessage: resolvePublicOfflineMessage(bundle.offline_message) ?? agent.botOfflineMessage,
      sellerBrand: await loadSellerBrand({ sellerId: row.seller_id }),
    } };
  }
  if (rpc.error && !isMissingFunctionError(rpc.error.message)) return { bundle: null, error: rpc.error.message };
  // Pre-delta20 fallback: old anon reads (explicit columns, extras and
  // system prompt stripped client-side) until the SQL has run.
  const { data, error } = await supabase
    .from('agents')
    .select('id, seller_id, client_id, name, greeting, voice, active, industry, agent_type, status, voice_goal, chatbot_goal, first_message, personality_default, timezone, language, llm_model, responsiveness, voice_provider, voice_name, data_fields, widget_settings, created_at')
    .eq('id', agentId)
    .maybeSingle();
  const rawRow = data as (AgentRow & Record<string, unknown>) | null;
  if (error) return { bundle: null, error: error.message };
  if (!rawRow) return { bundle: null, error: null };
  const row = {
    ...rawRow,
    system_prompt: '',
    calls_count: 0,
    chats_count: 0,
    widget_settings:
      rawRow.widget_settings && typeof rawRow.widget_settings === 'object'
        ? Object.fromEntries(
            Object.entries(rawRow.widget_settings as Record<string, unknown>).filter(
              ([k]) => k !== 'extras',
            ),
          )
        : rawRow.widget_settings,
  } as AgentRow;
  const agentPaused = row.status !== 'active';
  let rpcPaused = false;
  const pauseCheck = await supabase.rpc('seller_pause_status', { p_seller_id: row.seller_id });
  if (pauseCheck.error && !isMissingFunctionError(pauseCheck.error.message)) {
    return { bundle: null, error: pauseCheck.error.message };
  }
  if (typeof pauseCheck.data === 'boolean') rpcPaused = pauseCheck.data;
  const sellerPaused = agentPaused || rpcPaused;
  // Channel columns arrive with delta20; on an older database the
  // channel select errors, so retry without it rather than losing
  // all knowledge (channels then honestly default to 'both').
  const sb = supabase;
  const loadKnowledgeRows = async () => {
    const withChannel = await sb
      .from('agent_knowledge')
      .select('id, agent_id, question, answer, channel')
      .eq('agent_id', agentId);
    if (!withChannel.error) return { rows: withChannel.data ?? [], error: null };
    const plain = await sb
      .from('agent_knowledge')
      .select('id, agent_id, question, answer')
      .eq('agent_id', agentId)
      .returns<AgentKnowledgeRow[]>();
    return { rows: plain.data ?? [], error: plain.error ? plain.error.message : null };
  };
  const loadSourceRows = async () => {
    const withChannel = await sb
      .from('knowledge_sources')
      .select('id, agent_id, kind, title, content, url, enabled, channel')
      .eq('agent_id', agentId)
      .eq('enabled', true);
    if (!withChannel.error) return { rows: withChannel.data ?? [], error: null };
    const plain = await sb
      .from('knowledge_sources')
      .select('id, agent_id, kind, title, content, url, enabled')
      .eq('agent_id', agentId)
      .eq('enabled', true)
      .returns<KnowledgeSourceRow[]>();
    return { rows: plain.data ?? [], error: plain.error ? plain.error.message : null };
  };
  const [knowledgeLoad, sourceLoad, sellerBrand] = await Promise.all([
    loadKnowledgeRows(),
    loadSourceRows(),
    loadSellerBrand({ sellerId: row.seller_id }),
  ]);
  if (knowledgeLoad.error || sourceLoad.error) {
    return { bundle: null, error: knowledgeLoad.error ?? sourceLoad.error };
  }
  const knowledgeRows = knowledgeLoad.rows;
  const sourceRows = sourceLoad.rows;
  const items = (knowledgeRows as Array<Record<string, unknown>>)
    .filter((k) => typeof k.answer === 'string' && k.answer.trim())
    .map((k) => ({
      id: String(k.id ?? ''),
      question: String(k.question ?? ''),
      answer: String(k.answer),
      channel: normalizeChannel(k.channel),
    }));
  const knowledge = formatKnowledgeItems(items);
  const sources: KnowledgeSource[] = (sourceRows as Array<Record<string, unknown>>).map((src) => ({
    id: String(src.id ?? ''),
    agentId: String(src.agent_id ?? agentId),
    kind: (src.kind === 'url' || src.kind === 'file' ? src.kind : 'text') as KnowledgeSource['kind'],
    title: String(src.title ?? ''),
    content: String(src.content ?? ''),
    url: typeof src.url === 'string' ? src.url : '',
    enabled: src.enabled !== false,
    channel: normalizeChannel(src.channel),
    demo: false,
  }));
  const client: Client = {
    id: row.client_id,
    businessName: deriveBusinessName(row),
    type: 'other',
    phone: '—',
    city: '—',
    monthlyPrice: 0,
    demo: false,
    createdAt: row.created_at.slice(0, 10),
  };
  const agent = mapAgentRow(row, knowledge);
  agent.knowledgeItems = items;
  return { error: null, bundle: { agent, client, sources, sellerId: row.seller_id, sellerPaused, sellerBrand } };
}

export async function insertPublicLead(args: {
  sellerId: string;
  clientId: string;
  agentId: string;
  name: string;
  phone: string;
  note: string;
  source: string;
  collectedData: Record<string, string>;
}): Promise<{ error: string | null; leadId: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.', leadId: null };
  // The id is generated here and inserted explicitly, so callers get
  // the real DB lead id back (anon visitors have insert-only RLS, so
  // a RETURNING/select read-back would fail). Bookings must use THIS
  // id — never a local/demo lead id.
  const leadId = newUuid();
  const { error } = await supabase.from('leads').insert({
    id: leadId,
    seller_id: args.sellerId,
    client_id: args.clientId,
    agent_id: args.agentId,
    name: args.name,
    phone: args.phone || '—',
    note: args.note,
    source: args.source,
    collected_data: args.collectedData,
  });
  return { error: error ? error.message : null, leadId: error ? null : leadId };
}

// Public widget/test-call booking: anonymous insert into bookings only for
// an ACTIVE agent (bookings_public_insert policy checks ownership
// server-side). Called from addLead/callDone when the visitor actually
// booked an appointment — the booking then appears in the Calendar tab.
export async function insertPublicBooking(args: {
  id?: string;
  sellerId: string;
  clientId: string;
  agentId: string;
  leadId?: string;
  name: string;
  phone: string;
  service: string;
  appointment: string;
  /** Structured start instant (ISO UTC) + the timezone it was read in,
   *  when the visitor's words were unambiguous (delta17 columns). */
  appointmentAt?: string | null;
  appointmentTimezone?: string | null;
  source: 'chat_widget' | 'test_call';
}): Promise<{ error: string | null; bookingId: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.', bookingId: null };
  const bookingId = isUuid(args.id) ? args.id : newUuid();
  const row = {
    id: bookingId,
    seller_id: args.sellerId,
    client_id: args.clientId,
    agent_id: args.agentId,
    // Omit local/demo lead ids: only a DB uuid can satisfy lead_id.
    lead_id: isUuid(args.leadId) ? args.leadId : null,
    name: args.name,
    phone: args.phone || '—',
    service: args.service,
    appointment: args.appointment,
    status: 'booked',
    source: args.source,
  };
  const structured = args.appointmentAt && args.appointmentTimezone
    ? {
      appointment_at: args.appointmentAt,
      appointment_timezone: args.appointmentTimezone,
    }
    : {};
  let { error } = await supabase.from('bookings').insert({ ...row, ...structured });
  if (error && args.appointmentAt) {
    const m = error.message.toLowerCase();
    const missingColumn = (m.includes('appointment_at') || m.includes('appointment_timezone'))
      && (m.includes('column') || m.includes('schema cache') || m.includes('could not find'));
    if (missingColumn) {
      // delta17 not run yet: save free-text-only rather than losing the
      // booking; structured capture persists once the SQL has run.
      console.warn('Booking saved without structured datetime — run delta17_bookings.sql:', error.message);
      ({ error } = await supabase.from('bookings').insert(row));
    }
  }
  return { error: error ? error.message : null, bookingId: error ? null : bookingId };
}

// Test-call bookkeeping: bump the agent's call counter so the dashboard
// reflects test calls made from the call screen.
//
// Batch 3 fix: the old client-side read-then-write
// (update calls_count = <count read into the page> + 1) silently failed
// whenever the seller's update was denied, and two overlapping calls could
// overwrite each other. The server-side RPC increments atomically and only
// for the agent's owning seller (or the platform admin). Until the DELTA #3f
// SQL has been run on the live database the RPC does not exist yet, so the
// direct update is kept as a fallback — it uses the same ownership RLS
// policy, so it succeeds exactly when the seller owns the agent.
export async function incrementAgentCalls(
  agentId: string,
  currentCount: number,
): Promise<{ error: string | null; newCount: number | null }> {
  if (!supabase) return { error: 'Real mode is not configured.', newCount: null };
  const { data, error: rpcError } = await supabase.rpc('increment_agent_calls', {
    p_agent_id: agentId,
  });
  if (!rpcError) {
    return { error: null, newCount: typeof data === 'number' ? data : null };
  }
  // RPC missing (DELTA #3f not run yet) or another server error — fall back
  // to the direct update instead of losing the count entirely.
  const { data: bumped, error } = await supabase
    .from('agents')
    .update({ calls_count: currentCount + 1 })
    .eq('id', agentId)
    .select('id');
  if (error) return { error: error.message, newCount: null };
  // Zero rows (agent deleted / update not permitted) is not a saved
  // count — reporting currentCount + 1 would be a false success that
  // reverts on reload (2026-12-23q).
  if (!bumped || bumped.length === 0) {
    return { error: 'Call count was not saved — no agent row was updated.', newCount: null };
  }
  return { error: null, newCount: currentCount + 1 };
}

// Chat-session bookkeeping: bump the agent's chats counter once per
// chat session (the visitor's first message — see App.tsx). Unlike
// calls, the visitor is usually signed out (embed page / shared widget
// link), so this goes through the increment_agent_chats RPC (DELTA
// #13), which counts only ACTIVE agents and is granted to anon +
// authenticated. There is deliberately no direct-update fallback: an
// anonymous visitor cannot update the agents table under RLS, and a
// read-then-write from the page would race other visitors.
//
// Best-effort by contract: this never throws. Until DELTA #13 has run
// on the live database the RPC does not exist and the count simply is
// not recorded — the caller logs the error and the chat carries on.
// Nothing in the UI claims a chat was counted before this resolves.
export async function incrementAgentChats(
  agentId: string,
): Promise<{ error: string | null; newCount: number | null }> {
  if (!supabase) return { error: 'Real mode is not configured.', newCount: null };
  try {
    const { data, error } = await supabase.rpc('increment_agent_chats', {
      p_agent_id: agentId,
    });
    if (error) return { error: error.message, newCount: null };
    return { error: null, newCount: typeof data === 'number' ? data : null };
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Chat count update failed.', newCount: null };
  }
}

// Persist a finished public test call (anonymous visitor, no sign-in).
// The calls table is authenticated-only under RLS, so this goes through the
// insert_public_call RPC (DELTA #6), which validates the agent is active
// and inserts the row server-side — the visitor never writes the table.
export async function insertPublicCall(args: {
  agentId: string;
  clientId: string;
  callerNumber: string;
  summary: string;
  transcript: Array<{ who: 'agent' | 'caller'; text: string }>;
  durationSec: number;
}): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const { error } = await supabase.rpc('insert_public_call', {
    p_agent_id: args.agentId,
    p_client_id: args.clientId,
    p_caller_number: args.callerNumber,
    p_summary: args.summary,
    p_transcript: args.transcript,
    p_duration_sec: args.durationSec,
  });
  return { error: error ? error.message : null };
}

// ---- Public payment links (pay page, no sign-in) ----

export interface PublicPaymentLink {
  token: string;
  label: string;
  amountPkr: number;
  method: string;
  currency: string;
  provider: string | null;
  amountUsdMinor: number | null;
  fxRatePkrPerUsd: number | null;
  amountPkrMinor: number | null;
  status: string;
  businessName: string;
  payJazzcash: string | null;
  payEasypaisa: string | null;
  payBankName: string | null;
  payAccountTitle: string | null;
  payAccountNumber: string | null;
  /** Wave 6: the seller's white-label brand for the pay-page header,
   *  resolved from the same token (DELTA #17b; platform fallback). */
  sellerBrand: SellerBrand;
}

// Reads one payment link by its public token through a SECURITY DEFINER
// function (DELTA #5) — anonymous visitors never read the table directly.
export async function getPaymentLink(
  token: string,
): Promise<{ link: PublicPaymentLink | null; error: string | null }> {
  if (!supabase) return { link: null, error: 'Real mode is not configured.' };
  const { data, error } = await supabase.rpc('get_payment_link', { p_token: token });
  if (error) return { link: null, error: error.message };
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;
  if (!row) return { link: null, error: null };
  // Brand header for the pay page; best-effort, never blocks the link.
  const sellerBrand = await loadSellerBrand({ payToken: token });
  return {
    link: {
      token: String(row.token ?? token),
      label: String(row.label ?? ''),
      amountPkr: Number(row.amount_pkr ?? 0),
      method: String(row.method ?? ''),
      currency: String(row.currency ?? 'USD'),
      provider: (row.provider as string | null) ?? null,
      amountUsdMinor: row.amount_usd_minor === null || row.amount_usd_minor === undefined ? null : Number(row.amount_usd_minor),
      fxRatePkrPerUsd: row.fx_rate_pkr_per_usd === null || row.fx_rate_pkr_per_usd === undefined ? null : Number(row.fx_rate_pkr_per_usd),
      amountPkrMinor: row.amount_pkr_minor === null || row.amount_pkr_minor === undefined ? null : Number(row.amount_pkr_minor),
      status: String(row.status ?? ''),
      businessName: String(row.business_name ?? ''),
      payJazzcash: (row.pay_jazzcash as string | null) ?? null,
      payEasypaisa: (row.pay_easypaisa as string | null) ?? null,
      payBankName: (row.pay_bank_name as string | null) ?? null,
      payAccountTitle: (row.pay_account_title as string | null) ?? null,
      payAccountNumber: (row.pay_account_number as string | null) ?? null,
      sellerBrand,
    },
    error: null,
  };
}

// The client confirms they paid (with a reference). The link becomes
// 'claimed' (payer-claimed, unverified); the seller verifies it in
// the Payments tab, which moves it to 'paid' — Stripe-confirmed links
// go straight to 'paid' via the webhook.
export async function confirmPaymentLink(
  token: string,
  reference: string,
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const { data, error } = await supabase.rpc('confirm_payment_link', {
    p_token: token,
    p_reference: reference,
  });
  if (error) return { error: error.message };
  // RPC returns false when nothing was claimed (cancelled/expired/
  // already paid) — that is NOT a recorded confirmation.
  return { error: data === true ? null : 'This payment link could not be confirmed (it may be cancelled or expired).' };
}

// ---- Client portal (signed-in client) ----

export interface PortalCall {
  id: string;
  caller: string;
  summary: string;
  at: string;
  // Real duration from the calls table (Step 4 usage metering). 0 when the
  // row predates duration tracking — never estimated.
  durationSec: number;
  // Recording audio URL when a real recording exists (Phase 2 telephony).
  // Null until then — the portal says "not available yet", never faked.
  recordingUrl?: string | null;
}

export interface PortalSubscription {
  status: string;
  amountPkr: number;
  periodEnd: string;
}

export interface PortalPhoneUsage {
  minutesBilled: number;
  smsCount: number;
  /** What the client is charged for phone usage (seller pricing), USD cents. */
  chargeCents: number;
}

export interface PortalBundle {
  client: Client;
  clientRow: ClientRow;
  agent: Agent | undefined;
  agents: Agent[];
  leads: Lead[];
  bookings: Booking[];
  support: SupportMessage[];
  calls: PortalCall[];
  subscription: PortalSubscription | null;
  /** Batch 9: true when the seller is suspended or expired — the portal
   *  shows a "paused" card instead of the client's data. */
  sellerPaused: boolean;
  /** Wave 6: the seller's white-label brand for the portal header
   *  (platform fallback until DELTA #17b / no branding set). */
  sellerBrand: SellerBrand;
  /** DELTA #19 phone usage cost; null when no usage rows exist or the
   *  delta has not run yet — the portal then shows no cost section. */
  phoneUsage: PortalPhoneUsage | null;
  /** Sections whose query failed (error or rejection). Their lists are
   *  empty because the load failed, NOT because nothing exists — the
   *  portal must say so instead of showing false empty states. */
  failedSections: PortalSection[];
}

/** Portal sections loaded by loadPortalData. */
export type PortalSection = 'agents' | 'leads' | 'bookings' | 'support' | 'calls' | 'subscription';

export interface PortalSectionOutcome<T> {
  section: PortalSection;
  data: T | null;
  failed: boolean;
}

/**
 * Settle one portal query: a PostgREST error or a rejected promise
 * (network drop) marks the section failed instead of silently
 * becoming an empty list. The raw error goes to the console only —
 * never to the client, who gets plain "could not be loaded" copy.
 */
export async function settlePortalSection<T>(
  section: PortalSection,
  query: PromiseLike<{ data: T; error: unknown }>,
): Promise<PortalSectionOutcome<T>> {
  try {
    const { data, error } = await query;
    if (error) {
      console.error(`Portal section "${section}" failed to load:`, error);
      return { section, data: null, failed: true };
    }
    return { section, data: data ?? null, failed: false };
  } catch (e) {
    console.error(`Portal section "${section}" failed to load:`, e);
    return { section, data: null, failed: true };
  }
}

interface CallRow {
  id: string;
  caller_number: string | null;
  summary: string | null;
  duration_sec: number | null;
  recording_url: string | null;
  created_at: string;
}

function mapCallRow(row: CallRow): PortalCall {
  return {
    id: row.id,
    caller: row.caller_number ?? '—',
    summary: row.summary ?? '',
    at: row.created_at,
    durationSec: row.duration_sec ?? 0,
    recordingUrl: row.recording_url ?? null,
  };
}

async function loadPortalData(clientRow: ClientRow): Promise<{
  agents: Agent[];
  leads: Lead[];
  bookings: Booking[];
  support: SupportMessage[];
  calls: PortalCall[];
  subscription: PortalSubscription | null;
  sellerBrand: SellerBrand;
  phoneUsage: PortalPhoneUsage | null;
  failedSections: PortalSection[];
}> {
  const empty = { agents: [] as Agent[], leads: [] as Lead[], bookings: [] as Booking[], support: [] as SupportMessage[], calls: [] as PortalCall[], subscription: null as PortalSubscription | null, sellerBrand: awFallbackBrand(), phoneUsage: null as PortalPhoneUsage | null, failedSections: [] as PortalSection[] };
  if (!supabase) return empty;
  // Every section settles on its own: one failed query (or a dropped
  // connection rejecting one) must not blank the whole portal, and a
  // failed section is reported as failed — never as "nothing here".
  const [agentRes, leadRes, bookingRes, supportRes, callRes, subRes, sellerBrand] = await Promise.all([
    settlePortalSection('agents', supabase.from('agents').select('*').eq('client_id', clientRow.id).order('created_at', { ascending: true }).returns<AgentRow[]>()),
    settlePortalSection('leads', supabase.from('leads').select('*').eq('client_id', clientRow.id).order('created_at', { ascending: false }).returns<LeadRow[]>()),
    // Bookings: client read policy added in delta20; before it runs this
    // returns no rows for clients (seller preview still reads own).
    settlePortalSection('bookings', supabase.from('bookings').select('*').eq('client_id', clientRow.id).order('created_at', { ascending: false }).returns<BookingRow[]>()),
    settlePortalSection('support', supabase.from('support_messages').select('*').eq('client_id', clientRow.id).order('created_at', { ascending: true }).returns<SupportMessageRow[]>()),
    settlePortalSection('calls', supabase.from('calls').select('id, caller_number, summary, duration_sec, created_at').eq('client_id', clientRow.id).order('created_at', { ascending: false }).returns<CallRow[]>()),
    settlePortalSection('subscription', supabase.from('subscriptions').select('status, amount_pkr, period_end').eq('client_id', clientRow.id).order('created_at', { ascending: false }).limit(1).maybeSingle()),
    // Portal header brand (best-effort; platform fallback on any miss).
    loadSellerBrand({ sellerId: clientRow.seller_id }),
  ]);
  const failedSections = [agentRes, leadRes, bookingRes, supportRes, callRes, subRes]
    .filter((r) => r.failed)
    .map((r) => r.section);
  const agentRows = agentRes.data ?? [];
  // Agent knowledge text is not needed for the portal summary; keep it empty
  // so the portal never waits on extra reads.
  const agents = agentRows.map((r) => mapAgentRow(r, ''));
  const sub = subRes.data as { status: string; amount_pkr: number; period_end: string } | null;
  const calls = (callRes.data ?? []).map(mapCallRow);
  // Recording URLs (DELTA #7 column): read separately so the portal still
  // shows calls when the column does not exist yet (DELTA #7 not run).
  // Real audio arrives with Phase 2 telephony; until then URLs stay null.
  try {
    const recRes = await supabase
      .from('calls')
      .select('id, recording_url')
      .eq('client_id', clientRow.id)
      .not('recording_url', 'is', null);
    if (!recRes.error && recRes.data) {
      const byId = new Map((recRes.data as Array<{ id: string; recording_url: string | null }>).map((r) => [r.id, r.recording_url]));
      calls.forEach((c) => { c.recordingUrl = byId.get(c.id) ?? null; });
    }
  } catch { /* column missing — recordings stay unavailable, calls unaffected */ }
  // Phone usage cost (DELTA #19): real usage_events rows only. Any
  // read failure (delta not run yet) leaves phoneUsage null and the
  // portal simply shows no cost section — never an estimated charge.
  let phoneUsage: PortalPhoneUsage | null = null;
  try {
    const usageRes = await supabase
      .from('usage_events')
      .select('kind, minutes_billed, charge_cents')
      .eq('client_id', clientRow.id)
      .limit(1000);
    if (!usageRes.error && usageRes.data && usageRes.data.length > 0) {
      const rows = usageRes.data as Array<{ kind: string; minutes_billed: number | null; charge_cents: number | null }>;
      phoneUsage = {
        minutesBilled: rows.reduce((n, r) => n + (Number(r.minutes_billed) || 0), 0),
        smsCount: rows.filter((r) => r.kind === 'sms').length,
        chargeCents: rows.reduce((n, r) => n + (Number(r.charge_cents) || 0), 0),
      };
    }
  } catch { /* usage cost unavailable — portal unaffected */ }
  return {
    agents,
    phoneUsage,
    leads: (leadRes.data ?? []).map(mapLeadRow),
    bookings: (bookingRes.data ?? []).map(bookingFromRow),
    support: (supportRes.data ?? []).map(mapSupportRow),
    calls,
    subscription: sub ? { status: sub.status, amountPkr: Number(sub.amount_pkr) || 0, periodEnd: sub.period_end } : null,
    sellerBrand,
    failedSections,
  };
}

export async function loadClientPortal(clientRow: ClientRow): Promise<PortalBundle> {
  const client = mapClientRow(clientRow);
  const data = await loadPortalData(clientRow);
  const sellerPaused = await isSellerPaused(clientRow.seller_id);
  return { client, clientRow, agent: data.agents[0], sellerPaused, ...data };
}

/**
 * Seller preview of a client's portal: the seller opens the portal from
 * their own dashboard and sees exactly what the client sees (read-only).
 * Before this, the portal screen only checked the SIGNED-IN user's own
 * client link, so a seller clicking "Client portal" landed on an
 * "Ask your provider for access" dead end — the portal was unreachable
 * in real mode for everyone. RLS allows this read: sellers read their
 * own clients, agents, leads and support rows.
 */
export async function loadSellerClientPortal(clientId: string): Promise<PortalBundle | null> {
  if (!supabase) return null;
  const { data: row, error } = await supabase.from('clients').select('*').eq('id', clientId).maybeSingle();
  // A failed read is not "no such client": throw so the caller shows a
  // load error with retry, not a false "portal not found". Null is
  // only a genuinely missing / not-owned client row.
  if (error) throw error;
  const clientRow = row as ClientRow | null;
  if (!clientRow) return null;
  const client = mapClientRow(clientRow);
  const data = await loadPortalData(clientRow);
  const sellerPaused = await isSellerPaused(clientRow.seller_id);
  return { client, clientRow, agent: data.agents[0], sellerPaused, ...data };
}

/** Batch 9: one-boolean pause check (DELTA #9 RPC). False when the RPC is
 *  unavailable (DELTA #9 not run) — the portal then stays open, and the
 *  seller gate in App.tsx is the backstop for expired sign-ins. */
async function isSellerPaused(sellerId: string): Promise<boolean> {
  if (!supabase) return false;
  try {
    const { data } = await supabase.rpc('seller_pause_status', { p_seller_id: sellerId });
    return data === true;
  } catch {
    return false;
  }
}

export async function sendClientSupport(clientRow: ClientRow, text: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const { error } = await supabase.from('support_messages').insert({
    seller_id: clientRow.seller_id,
    client_id: clientRow.id,
    sender: 'client',
    body: text,
  });
  return { error: error ? error.message : null };
}

export async function setAgentActive(agentId: string, active: boolean): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  // .select('id') so a zero-row update is visible: clients have a
  // select-only policy on agents, so their update matches no rows and
  // PostgREST returns no error — without this check the portal showed
  // a false success that reverted on reload. Zero rows = not permitted
  // (or no such agent) and is reported as a failure to the UI.
  const { data, error } = await supabase
    .from('agents')
    .update({ status: active ? 'active' : 'paused', active })
    .eq('id', agentId)
    .select('id');
  if (error) return { error: error.message };
  if (!data || data.length === 0) {
    return { error: 'Agent status was not changed — this account does not have permission to change it.' };
  }
  return { error: null };
}

// ---- Checkout: promo validation + payment requests (DELTA #3) ----

/** Validate a promo code via RPC. Returns percent_off, or null if invalid/inactive. */
export async function validatePromo(code: string): Promise<{ percentOff: number | null; error: string | null }> {
  if (!supabase) return { percentOff: null, error: 'Real mode is not configured.' };
  const { data, error } = await supabase.rpc('validate_promo', { p_code: code.trim() });
  if (error) return { percentOff: null, error: error.message };
  return { percentOff: typeof data === 'number' ? data : null, error: null };
}

function sanitizeFileName(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]/g, '-').slice(0, 80) || 'receipt';
}

/** Method is encoded in the receipt path (payment_requests has no method column). */
export function methodFromReceiptPath(path: string | null): CheckoutMethod {
  if (path && path.includes('-jazzcash-')) return 'jazzcash';
  if (path && path.includes('-easypaisa-')) return 'easypaisa';
  return 'bank';
}

/**
 * Map raw insert errors (DELTA #15 guard trigger / pending-email unique
 * index) to buyer-readable text. Unknown errors pass through unchanged.
 */
export function friendlyPaymentRequestError(message: string): string {
  if (message.includes('already pending verification') || message.includes('payment_requests_one_pending_per_email')) {
    return 'A payment request for this email is already pending verification. Please wait for approval, or message us on WhatsApp if you need to change it.';
  }
  if (message.includes('promo code is not valid')) return 'This promo code is not valid.';
  if (message.includes('receipt has already been submitted')) {
    return 'This receipt has already been submitted. Please upload the receipt for this payment.';
  }
  if (message.includes('receipt upload is required')) return 'A payment receipt upload is required.';
  return message;
}

/**
 * Checkout submit (real mode): upload the receipt to the private
 * 'payment-proofs' bucket, then insert a pending payment_request.
 * No seller row is created until the owner verifies the payment.
 * The amount/discount sent here are advisory only: once DELTA #15 has
 * run, a database trigger re-derives both from platform_settings and
 * the real promo row, so a tampered client cannot invent its price.
 * Before DELTA #15 runs the sent values are stored as-is (unchanged
 * legacy behaviour — the owner still eyeballs amount + receipt).
 */
export async function submitPaymentRequest(args: {
  name: string;
  email: string;
  phone: string;
  promoCode: string | null;
  discountPercent: number | null;
  amountPkr: number;
  method: CheckoutMethod;
  file: File | null;
  referrerSellerId?: string | null;
}): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  // Validate before uploading so a doomed insert never orphans a file in
  // the bucket (anon/authenticated have no delete policy to clean up).
  const email = args.email.trim().toLowerCase();
  if (!args.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || args.phone.replace(/\D/g, '').length < 10) {
    return { error: 'Please enter a valid name, email and phone number.' };
  }
  // Random segment: receipt paths must not be guessable from the
  // timestamp + file name (DELTA #15 also rejects reusing a path).
  // 100% promo ($0): no receipt exists to upload (delta20 allows it).
  let path: string | null = null;
  if (args.file) {
    const random = typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    path = `receipts/${Date.now()}-${args.method}-${random}-${sanitizeFileName(args.file.name)}`;
    const { error: uploadError } = await supabase.storage.from('payment-proofs').upload(path, args.file);
    if (uploadError) return { error: `Receipt upload failed: ${uploadError.message}` };
  } else if (args.amountPkr > 0) {
    return { error: 'Please upload your payment receipt.' };
  }
  const { error } = await supabase.from('payment_requests').insert({
    name: args.name.trim(),
    email,
    phone: args.phone.trim(),
    promo_code: args.promoCode,
    discount_percent: args.discountPercent,
    amount_pkr: args.amountPkr,
    receipt_path: path,
    status: 'pending',
    referrer_seller_id: args.referrerSellerId || null,
  });
  return { error: error ? friendlyPaymentRequestError(error.message) : null };
}

export function mapPaymentRequestRow(row: PaymentRequestRow): PaymentRequest {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    phone: row.phone,
    promoCode: row.promo_code,
    discountPercent: row.discount_percent === null || row.discount_percent === undefined ? null : Number(row.discount_percent),
    amountPkr: Number(row.amount_pkr) || 0,
    method: methodFromReceiptPath(row.receipt_path),
    receiptPath: row.receipt_path,
    status: row.status,
    note: row.note,
    whatsappNotifiedAt: row.whatsapp_notified_at ? row.whatsapp_notified_at.slice(0, 16).replace('T', ' ') : null,
    referrerSellerId: row.referrer_seller_id ?? null,
    at: row.created_at.slice(0, 16).replace('T', ' '),
    demo: false,
  };
}

const STATUS_ORDER: Record<PaymentRequest['status'], number> = { pending: 0, verified: 1, rejected: 2 };

export function sortPaymentRequests(list: PaymentRequest[]): PaymentRequest[] {
  return [...list].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.at.localeCompare(a.at));
}

export async function loadPaymentRequests(): Promise<{ requests: PaymentRequest[]; error: string | null }> {
  if (!supabase) return { requests: [], error: 'Real mode is not configured.' };
  const { data, error } = await supabase
    .from('payment_requests')
    .select('*')
    .order('created_at', { ascending: false })
    .returns<PaymentRequestRow[]>();
  if (error) return { requests: [], error: error.message };
  return { requests: sortPaymentRequests((data ?? []).map(mapPaymentRequestRow)), error: null };
}

export async function getReceiptSignedUrl(path: string): Promise<{ url: string | null; error: string | null }> {
  if (!supabase) return { url: null, error: 'Real mode is not configured.' };
  const { data, error } = await supabase.storage.from('payment-proofs').createSignedUrl(path, 3600);
  if (error || !data) return { url: null, error: error ? error.message : 'Could not create receipt link.' };
  return { url: data.signedUrl, error: null };
}

// ---- Subscription records (subscriptions table) ----
// The table was read by BillingTab, the client portal and owner oversight
// but nothing ever inserted rows, so those views were permanently empty.
// Rows are now written at the two moments a payment is verified:
//   seller_platform — owner verifies a seller's yearly payment request;
//   client_agent    — seller verifies a client's payment link, but ONLY
//                     when the link is clearly the client's monthly agent
//                     fee (see clientLinkIsMonthlyFee). Payment links are
//                     otherwise generic one-off payments with a free-text
//                     label, so inventing a subscription period for them
//                     would be dishonest; those stay payment records only.
//
// AMOUNT UNIT: payment_requests.amount_pkr is now genuinely PKR — AW's
// seller yearly fee (Rs 69,900 fallback, owner-editable, bank transfer +
// screenshot + owner verification). Manual seller-client payment links
// still hold USD in amount_pkr (client monthlyPrice is USD); Safepay
// links are USD-priced (currency='USD'/provider='safepay') with the
// exact PKR charge + FX snapshot in amount_pkr_minor/fx_rate (delta23);
// their legacy amount_pkr holds the whole-rupee PKR charge.
// subscriptions.amount_pkr therefore stores PKR for seller_platform rows
// and USD for client_agent rows — readers must format by kind. The column
// is int, so amounts are rounded to whole units on write.
//
// Idempotency: subscriptions has no link back to the payment request /
// payment link, so a pre-check query dedupes on seller+kind(+client)+
// period_end before inserting. The seller side is additionally protected
// by the pending-claim guard in verifyPaymentRequest (a request can be
// verified once, and each verify moves period_end a year out, so a retry
// of the same request finds the same period_end and inserts nothing).
// The client side is protected by the invoice linkId guard (Verify is
// hidden once the Paid record exists). Known limitation: two truly
// simultaneous verifies could both pass the pre-check before either
// inserts — there is no unique constraint to stop that race without SQL.
//
// Failure contract: recording a subscription NEVER fails the payment
// verification itself. Callers get { recorded, error } and surface the
// error honestly instead of claiming a subscription was recorded.

export interface SubscriptionWriteResult {
  recorded: boolean;
  /** True when an identical row already existed (retry — nothing inserted). */
  alreadyExisted?: boolean;
  periodStart?: string;
  periodEnd?: string;
  error: string | null;
}

function dateOnlyUtc(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/** Seller-platform period: starts where the paid year starts (today for a
 *  first payment, the previous expiry for an early renewal) and ends at
 *  the new sellers.expires_at. */
export function sellerPlatformPeriod(base: Date, newExpiryIso: string): { periodStart: string; periodEnd: string } {
  return { periodStart: dateOnlyUtc(base), periodEnd: newExpiryIso.slice(0, 10) };
}

/**
 * Is this payment link clearly the client's monthly agent fee?
 * Evidence in code: client billing is monthly (Client.monthlyPrice,
 * "Client Billing — monthly total", portal "Monthly price"), and the
 * payment-link label placeholder is "e.g. December monthly". A link
 * counts as the monthly fee only when the seller's own label says
 * monthly/month, or the amount exactly equals the client's set monthly
 * price. Anything else is treated as a generic one-off payment.
 */
export function clientLinkIsMonthlyFee(label: string, amount: number, clientMonthlyPrice: number): boolean {
  if (/\bmonth(ly)?\b/i.test(label)) return true;
  return clientMonthlyPrice > 0 && amount === clientMonthlyPrice;
}

/** One monthly period = 30 days from the period start. The start is the
 *  later of the payment date and the previous period's end, so paying
 *  early extends instead of overlapping, and paying late restarts today. */
export function clientAgentPeriod(paymentDate: Date, previousPeriodEnd: string | null): { periodStart: string; periodEnd: string } {
  const prevEnd = previousPeriodEnd ? new Date(`${previousPeriodEnd.slice(0, 10)}T00:00:00.000Z`) : null;
  const start = prevEnd && !Number.isNaN(prevEnd.getTime()) && prevEnd > paymentDate ? prevEnd : paymentDate;
  const end = new Date(start.getTime() + 30 * 24 * 60 * 60 * 1000);
  return { periodStart: dateOnlyUtc(start), periodEnd: dateOnlyUtc(end) };
}

async function insertSubscriptionRow(args: {
  sellerId: string;
  clientId: string | null;
  kind: 'seller_platform' | 'client_agent';
  amount: number;
  periodStart: string;
  periodEnd: string;
}): Promise<SubscriptionWriteResult> {
  if (!supabase) return { recorded: false, error: 'Real mode is not configured.' };
  try {
    // Dedupe pre-check (see race limitation in the header comment).
    let check = supabase
      .from('subscriptions')
      .select('id')
      .eq('seller_id', args.sellerId)
      .eq('kind', args.kind)
      .eq('period_end', args.periodEnd);
    check = args.clientId ? check.eq('client_id', args.clientId) : check.is('client_id', null);
    const { data: existing, error: checkError } = await check.limit(1).maybeSingle();
    if (checkError) return { recorded: false, error: checkError.message };
    if (existing) {
      return { recorded: true, alreadyExisted: true, periodStart: args.periodStart, periodEnd: args.periodEnd, error: null };
    }
    const { error } = await supabase.from('subscriptions').insert({
      seller_id: args.sellerId,
      client_id: args.clientId,
      kind: args.kind,
      // Legacy column name; holds the USD amount (see header comment).
      amount_pkr: Math.round(args.amount),
      period_start: args.periodStart,
      period_end: args.periodEnd,
      status: 'active',
    });
    if (error) return { recorded: false, error: error.message };
    return { recorded: true, periodStart: args.periodStart, periodEnd: args.periodEnd, error: null };
  } catch (e) {
    return { recorded: false, error: e instanceof Error ? e.message : 'Subscription record could not be saved.' };
  }
}

/**
 * Record the seller_platform subscription for a verified yearly payment.
 * Owner-only in practice: the delta14 guard rejects seller_platform rows
 * from non-admins, so a failure here (e.g. guard/RLS) is reported back
 * as a warning — the verification and access extension still stand.
 */
export async function recordSellerPlatformSubscription(args: {
  sellerId: string;
  amount: number;
  base: Date;
  newExpiryIso: string;
}): Promise<SubscriptionWriteResult> {
  const { periodStart, periodEnd } = sellerPlatformPeriod(args.base, args.newExpiryIso);
  return insertSubscriptionRow({
    sellerId: args.sellerId,
    clientId: null,
    kind: 'seller_platform',
    amount: args.amount,
    periodStart,
    periodEnd,
  });
}

/**
 * Record the client_agent subscription for a verified monthly-fee payment
 * link. Callers must gate on clientLinkIsMonthlyFee first — this helper
 * assumes the payment really is one month of agent fee and extends from
 * the client's latest existing client_agent period end when that is
 * still in the future.
 */
export async function recordClientAgentSubscription(args: {
  sellerId: string;
  clientId: string;
  amount: number;
  paymentDate: Date;
}): Promise<SubscriptionWriteResult> {
  if (!supabase) return { recorded: false, error: 'Real mode is not configured.' };
  let previousPeriodEnd: string | null = null;
  try {
    const { data, error } = await supabase
      .from('subscriptions')
      .select('period_end')
      .eq('seller_id', args.sellerId)
      .eq('client_id', args.clientId)
      .eq('kind', 'client_agent')
      .order('period_end', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (error) return { recorded: false, error: error.message };
    previousPeriodEnd = (data as { period_end: string } | null)?.period_end ?? null;
  } catch (e) {
    return { recorded: false, error: e instanceof Error ? e.message : 'Subscription record could not be saved.' };
  }
  const { periodStart, periodEnd } = clientAgentPeriod(args.paymentDate, previousPeriodEnd);
  return insertSubscriptionRow({
    sellerId: args.sellerId,
    clientId: args.clientId,
    kind: 'client_agent',
    amount: args.amount,
    periodStart,
    periodEnd,
  });
}

/**
 * Verify a payment request: create the seller (active, unclaimed) unless a
 * seller with this email already exists, then mark the request verified.
 * The seller claims the row by signing up/in with the same email.
 * Also records the seller_platform subscription row for the paid year;
 * if that insert fails the verification still succeeds and the failure
 * comes back as subscriptionWarning for the owner UI to show honestly.
 */
export async function verifyPaymentRequest(
  req: PaymentRequest,
): Promise<{ error: string | null; subscriptionRecorded?: boolean; subscriptionWarning?: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  // Claim the request FIRST, only from 'pending': a double-click, a second
  // tab, or a stale list can never verify (and extend the seller) twice.
  // Zero affected rows = someone already verified/rejected it.
  const { data: claimed, error: claimError } = await supabase
    .from('payment_requests')
    .update({ status: 'verified' })
    .eq('id', req.id)
    .eq('status', 'pending')
    .select('id');
  if (claimError) return { error: claimError.message };
  if (!claimed || claimed.length === 0) {
    return { error: 'This payment request is no longer pending (already verified or rejected), so it was not verified again. Refresh the list to see its current status.' };
  }
  // If anything below fails, hand the claim back to 'pending' so the owner
  // can retry instead of being stuck with a verified-but-not-extended seller.
  const releaseClaim = async () => {
    const { data: released, error: releaseError } = (await supabase
      ?.from('payment_requests')
      .update({ status: 'pending' })
      .eq('id', req.id)
      .eq('status', 'verified')
      .select('id')) ?? { data: null, error: null };
    // A failed/zero-row release leaves the request stuck 'verified'
    // with no extension — never swallow that silently (2026-12-23q).
    if (releaseError || !released || released.length === 0) {
      console.error('Payment request claim could not be released back to pending:', releaseError?.message ?? 'no row updated');
    }
  };
  const { data: existing, error: existingError } = await supabase
    .from('sellers')
    .select('id, phone, expires_at')
    .ilike('email', escapeIlikePattern(req.email.trim()))
    .maybeSingle();
  if (existingError) { await releaseClaim(); return { error: existingError.message }; }
  let sellerId = (existing as { id: string } | null)?.id ?? null;
  // Batch 9: verifying a payment (re)starts the yearly access — 1 year
  // from the later of now / current expiry, so a renewal never shortens
  // a still-valid year. A first payment starts the year today.
  const now = new Date();
  const currentExpiry = (existing as { expires_at: string | null } | null)?.expires_at ?? null;
  const base = currentExpiry && new Date(currentExpiry) > now ? new Date(currentExpiry) : now;
  const newExpiry = addYear(base).toISOString();
  if (!existing) {
    const { data: inserted, error: insertError } = await supabase.from('sellers').insert({
      name: req.name.trim(),
      email: req.email.trim().toLowerCase(),
      phone: req.phone.trim() || null,
      status: 'active',
      user_id: null,
      paid_at: now.toISOString(),
      expires_at: newExpiry,
    }).select('id').single();
    if (insertError) { await releaseClaim(); return { error: insertError.message }; }
    sellerId = (inserted as { id: string } | null)?.id ?? null;
  } else {
    // A verified payment also reactivates a suspended seller — paying
    // and staying suspended with no message would be dishonest. The
    // owner suspend action remains available afterwards if needed.
    const patch = !(existing as { phone: string | null }).phone && req.phone.trim()
      ? { phone: req.phone.trim(), paid_at: now.toISOString(), expires_at: newExpiry, status: 'active' as const }
      : { paid_at: now.toISOString(), expires_at: newExpiry, status: 'active' as const };
    const { data: extended, error: extendError } = await supabase.from('sellers').update(patch).eq('id', (existing as { id: string }).id).select('id');
    if (extendError) { await releaseClaim(); return { error: extendError.message }; }
    // Zero rows would leave the payment 'verified' while the seller's
    // access never extended — hand the claim back and say so.
    if (!extended || extended.length === 0) {
      await releaseClaim();
      return { error: 'Payment was not verified — the seller row could not be updated (it may have been deleted, or this account lacks permission), so access was not extended. Refresh the list and try again.' };
    }
  }
  // Affiliate: the payment is verified, so the referral is 'paid' and
  // the commission is the owner-set rate (DELTA #20) applied to the
  // verified amount. Rate 0 = record only, no invented money.
  if (req.referrerSellerId && sellerId && req.referrerSellerId !== sellerId) {
    const { data: dup } = await supabase
      .from('referrals')
      .select('id, status')
      .eq('referrer_seller_id', req.referrerSellerId)
      .eq('referred_seller_id', sellerId)
      .maybeSingle();
    let ratePercent = 0;
    const settingsRes = await supabase
      .from('platform_settings')
      .select('affiliate_commission_percent')
      .eq('id', 1)
      .maybeSingle();
    if (!settingsRes.error && settingsRes.data) {
      ratePercent = Math.min(
        100,
        Math.max(0, Number((settingsRes.data as { affiliate_commission_percent?: number }).affiliate_commission_percent) || 0),
      );
    }
    const commission = Math.round((req.amountPkr * ratePercent) / 100);
    if (!dup) {
      const { error: refError } = await supabase.from('referrals').insert({
        referrer_seller_id: req.referrerSellerId,
        referred_email: req.email.trim().toLowerCase(),
        referred_seller_id: sellerId,
        status: 'paid',
        commission_pkr: commission,
      });
      if (refError) console.error('Referral record failed:', refError.message);
    } else if ((dup as { status?: string }).status !== 'paid') {
      const { data: refUpdated, error: refError } = await supabase
        .from('referrals')
        .update({ status: 'paid', commission_pkr: commission })
        .eq('id', (dup as { id: string }).id)
        .select('id');
      if (refError) console.error('Referral update failed:', refError.message);
      else if (!refUpdated || refUpdated.length === 0) console.error('Referral update failed: no referral row was updated');
    }
  }
  // Subscription record for the paid year (amount_pkr holds PKR here — see the
  // subscriptions header comment). Best-effort by contract: a failed
  // insert never undoes the verification or the access extension; the
  // owner sees the warning instead of a false "recorded" claim.
  let subscriptionRecorded = false;
  let subscriptionWarning: string | null = null;
  if (sellerId) {
    const sub = await recordSellerPlatformSubscription({
      sellerId,
      amount: req.amountPkr,
      base,
      newExpiryIso: newExpiry,
    });
    subscriptionRecorded = sub.recorded;
    if (!sub.recorded) {
      subscriptionWarning = `Payment verified and access extended, but the subscription record could not be saved: ${sub.error ?? 'unknown error'}`;
      console.error('Seller subscription record failed:', sub.error);
    }
  } else {
    subscriptionWarning = 'Payment verified, but no seller row id was returned, so no subscription record was saved.';
  }
  await logOwnerAction('verify_payment', 'payment_request', req.id, `${req.name.trim()} (${req.email.trim()}), Rs ${req.amountPkr.toLocaleString()} — access to ${newExpiry.slice(0, 10)}${subscriptionRecorded ? '; subscription recorded' : '; subscription record FAILED'}`);
  return { error: null, subscriptionRecorded, subscriptionWarning };
}

export async function rejectPaymentRequest(id: string, note: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  // Only a pending request can be rejected — a verified request (seller
  // already extended) can never be flipped to rejected from a stale list.
  const { data: rejected, error } = await supabase
    .from('payment_requests')
    .update({ status: 'rejected', note: note.trim() || null })
    .eq('id', id)
    .eq('status', 'pending')
    .select('id');
  if (error) return { error: error.message };
  if (!rejected || rejected.length === 0) {
    return { error: 'This payment request is no longer pending (already verified or rejected), so it was not changed. Refresh the list to see its current status.' };
  }
  await logOwnerAction('reject_payment', 'payment_request', id, note.trim() || 'rejected');
  return { error: null };
}

// ---- Owner: promo codes manager (real mode) ----

export function mapPromoRow(row: PromoCodeRow): PromoCode {
  const r = row as PromoCodeRow & {
    expires_at?: string | null;
    max_uses?: number | null;
    used_count?: number | null;
  };
  return {
    id: row.id,
    code: row.code,
    percentOff: Number(row.percent_off) || 0,
    active: row.active,
    expiresAt: r.expires_at ?? null,
    maxUses: r.max_uses ?? null,
    usedCount: Number(r.used_count) || 0,
    createdAt: row.created_at.slice(0, 10),
    demo: false,
  };
}

export async function loadPromoCodes(): Promise<{ codes: PromoCode[]; error: string | null }> {
  if (!supabase) return { codes: [], error: 'Real mode is not configured.' };
  const { data, error } = await supabase
    .from('promo_codes')
    .select('*')
    .order('created_at', { ascending: false })
    .returns<PromoCodeRow[]>();
  if (error) return { codes: [], error: error.message };
  return { codes: (data ?? []).map(mapPromoRow), error: null };
}

export async function addPromoCode(
  code: string,
  percentOff: number,
  opts?: { expiresAt?: string | null; maxUses?: number | null },
): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const row: Record<string, unknown> = {
    code: code.trim().toUpperCase(),
    percent_off: percentOff,
    active: true,
  };
  if (opts?.expiresAt) row.expires_at = opts.expiresAt;
  if (opts?.maxUses) row.max_uses = opts.maxUses;
  let { data, error } = await supabase.from('promo_codes').insert(row).select('id').single();
  if (error && (opts?.expiresAt || opts?.maxUses) && /column|schema cache|could not find/i.test(error.message)) {
    return {
      error: 'Promo expiry / usage limit needs delta20_security.sql run first — the code was not created.',
    };
  }
  if (error) return { error: error.message };
  await logOwnerAction(
    'promo_create',
    'promo',
    (data as { id: string } | null)?.id ?? null,
    `${code.trim().toUpperCase()} — ${percentOff}% off${opts?.maxUses ? `, max ${opts.maxUses} uses` : ''}${opts?.expiresAt ? `, expires ${opts.expiresAt.slice(0, 10)}` : ''}`,
  );
  return { error: null };
}

export async function setPromoActive(id: string, active: boolean): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  // Row-check every promo write: a zero-row update/delete (code
  // deleted in another tab / RLS-hidden) returns no PostgREST error,
  // so without .select('id') the UI claimed a change that never
  // happened and the audit log recorded it too (2026-12-23q).
  const { data, error } = await supabase.from('promo_codes').update({ active }).eq('id', id).select('id');
  if (error) return { error: error.message };
  if (!data || data.length === 0) {
    return { error: 'Promo code was not changed — no promo row was updated (it may have been deleted, or this account lacks permission). Refresh the list and try again.' };
  }
  await logOwnerAction('promo_change', 'promo', id, active ? 'activated' : 'deactivated');
  return { error: null };
}

export async function deletePromoCode(id: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const { data, error } = await supabase.from('promo_codes').delete().eq('id', id).select('id');
  if (error) return { error: error.message };
  if (!data || data.length === 0) {
    return { error: 'Promo code was not deleted — no promo row was removed (it may already be deleted, or this account lacks permission). Refresh the list and try again.' };
  }
  await logOwnerAction('promo_delete', 'promo', id, 'deleted');
  return { error: null };
}

export async function updatePromoPercent(id: string, percentOff: number): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const { data, error } = await supabase.from('promo_codes').update({ percent_off: percentOff }).eq('id', id).select('id');
  if (error) return { error: error.message };
  if (!data || data.length === 0) {
    return { error: 'Promo discount was not changed — no promo row was updated (it may have been deleted, or this account lacks permission). Refresh the list and try again.' };
  }
  await logOwnerAction('promo_change', 'promo', id, `discount -> ${percentOff}%`);
  return { error: null };
}

/** Usage count per promo code = payment_requests rows carrying that code. */
export async function loadPromoUsageCounts(): Promise<{ counts: Record<string, number>; error: string | null }> {
  if (!supabase) return { counts: {}, error: 'Real mode is not configured.' };
  const { data, error } = await supabase
    .from('payment_requests')
    .select('promo_code')
    .not('promo_code', 'is', null)
    .returns<{ promo_code: string | null }[]>();
  if (error) return { counts: {}, error: error.message };
  const counts: Record<string, number> = {};
  for (const row of data ?? []) {
    if (row.promo_code) {
      const key = row.promo_code.trim().toUpperCase();
      counts[key] = (counts[key] ?? 0) + 1;
    }
  }
  return { counts, error: null };
}

// ---- Owner seller oversight (Expansion #9/#10) ----

export interface OversightSeller {
  id: string;
  name: string;
  email: string;
  phone: string | null;
  status: 'active' | 'suspended';
  userId: string | null;
  joinedAt: string;
  /** Batch 9: yearly access window (DELTA #9). Null = no expiry recorded. */
  paidAt: string | null;
  expiresAt: string | null;
  expiryStatus: 'none' | 'active' | 'expiring-soon' | 'expired';
  clientsCount: number;
  agentsCount: number;
  leadsCount: number;
  activeAgents: number;
  draftAgents: number;
  demosCreated: number;
  calls: number;
  chats: number;
  lastActivity: string | null;
}

export interface OversightClient {
  id: string;
  sellerId: string;
  businessName: string;
  industry: string;
  status: string;
  createdAt: string;
  agentsCount: number;
  leadsCount: number;
  contactName: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
}

export interface OversightAgent {
  id: string;
  sellerId: string;
  clientId: string;
  name: string;
  agentType: string;
  status: string;
  industry: string;
  createdAt: string;
}

export interface OversightLead {
  id: string;
  sellerId: string;
  clientId: string;
  name: string;
  phone: string;
  email: string | null;
  createdAt: string;
}

export interface OversightSubscription {
  id: string;
  sellerId: string | null;
  clientId: string | null;
  kind: string;
  status: string;
  amountPkr: number;
  periodEnd: string;
}

export interface OwnerOversight {
  sellers: OversightSeller[];
  clients: OversightClient[];
  agents: OversightAgent[];
  leads: OversightLead[];
  subscriptions: OversightSubscription[];
  hasSubscriptions: boolean;
  totals: { sellers: number; activeSellers: number; clients: number; pendingPayments: number; expiringSoon: number; revenueCollectedPkr: number };
}

const EMPTY_OVERSIGHT: OwnerOversight = {
  sellers: [],
  clients: [],
  agents: [],
  leads: [],
  subscriptions: [],
  hasSubscriptions: false,
  totals: { sellers: 0, activeSellers: 0, clients: 0, pendingPayments: 0, expiringSoon: 0, revenueCollectedPkr: 0 },
};

function maxDate(values: Array<string | null | undefined>): string | null {
  let best: string | null = null;
  for (const v of values) {
    if (v && (!best || v > best)) best = v;
  }
  return best;
}

/**
 * Owner oversight bundle: grouped selects under admin RLS, aggregated
 * client-side. Never selects agent API-key fields (agents table stores only
 * has_llm_key/has_voice_key flags; keys are never rendered in owner views).
 */
export async function loadOwnerOversight(): Promise<{ oversight: OwnerOversight; error: string | null }> {
  if (!supabase) return { oversight: EMPTY_OVERSIGHT, error: 'Real mode is not configured.' };
  const [sellersRes, clientsRes, agentsRes, leadsRes, prospectsRes, subsRes, pendingRes, reqPhonesRes, verifiedRes] = await Promise.all([
    supabase.from('sellers').select('id, user_id, name, email, phone, status, paid_at, expires_at, created_at').returns<SellerRow[]>(),
    supabase.from('clients').select('id, seller_id, business_name, business_type, phone, contact_name, contact_email, contact_phone, status, created_at').returns<Array<{ id: string; seller_id: string; business_name: string; business_type: string; phone: string; contact_name: string | null; contact_email: string | null; contact_phone: string | null; status: string; created_at: string }>>(),
    supabase.from('agents').select('id, seller_id, client_id, name, agent_type, status, industry, calls_count, chats_count, created_at').returns<Array<{ id: string; seller_id: string; client_id: string; name: string; agent_type: string; status: string; industry: string; calls_count: number; chats_count: number; created_at: string }>>(),
    supabase.from('leads').select('id, seller_id, client_id, name, phone, collected_data, created_at').order('created_at', { ascending: false }).returns<Array<{ id: string; seller_id: string; client_id: string; name: string; phone: string; collected_data: Record<string, unknown> | null; created_at: string }>>(),
    supabase.from('prospects').select('id, seller_id, test_agent_id').returns<Array<{ id: string; seller_id: string; test_agent_id: string | null }>>(),
    supabase.from('subscriptions').select('id, seller_id, client_id, kind, amount_pkr, period_end, status').returns<Array<{ id: string; seller_id: string | null; client_id: string | null; kind: string; amount_pkr: number; period_end: string; status: string }>>(),
    supabase.from('payment_requests').select('id', { count: 'exact', head: true }).eq('status', 'pending'),
    supabase.from('payment_requests').select('email, phone, created_at').order('created_at', { ascending: false }).returns<Array<{ email: string; phone: string; created_at: string }>>(),
    // Batch 9: revenue collected = verified payment requests, summed.
    supabase.from('payment_requests').select('amount_pkr').eq('status', 'verified').returns<Array<{ amount_pkr: number }>>(),
  ]);
  const firstError = sellersRes.error || clientsRes.error || agentsRes.error || leadsRes.error || prospectsRes.error || subsRes.error || pendingRes.error || reqPhonesRes.error || verifiedRes.error;
  if (firstError) return { oversight: EMPTY_OVERSIGHT, error: firstError.message };

  const clientRows = clientsRes.data ?? [];
  const agentRows = agentsRes.data ?? [];
  const leadRows = leadsRes.data ?? [];
  const prospectRows = prospectsRes.data ?? [];
  const subRows = subsRes.data ?? [];

  const agents: OversightAgent[] = agentRows.map((a) => ({
    id: a.id,
    sellerId: a.seller_id,
    clientId: a.client_id,
    name: a.name,
    agentType: a.agent_type,
    status: a.status,
    industry: a.industry,
    createdAt: a.created_at.slice(0, 10),
  }));
  const leads: OversightLead[] = leadRows.map((l) => ({
    id: l.id,
    sellerId: l.seller_id,
    clientId: l.client_id,
    name: l.name,
    phone: l.phone,
    email: l.collected_data && typeof l.collected_data.email === 'string' && l.collected_data.email ? l.collected_data.email : null,
    createdAt: l.created_at.slice(0, 16).replace('T', ' '),
  }));
  const clients: OversightClient[] = clientRows.map((c) => {
    const clientAgents = agents.filter((a) => a.clientId === c.id);
    return {
      id: c.id,
      sellerId: c.seller_id,
      businessName: c.business_name,
      industry: clientAgents[0]?.industry || c.business_type,
      status: c.status,
      createdAt: c.created_at.slice(0, 10),
      agentsCount: clientAgents.length,
      leadsCount: leads.filter((l) => l.clientId === c.id).length,
      contactName: c.contact_name ?? null,
      contactEmail: c.contact_email ?? null,
      contactPhone: c.contact_phone ?? c.phone ?? null,
    };
  });
  const subscriptions: OversightSubscription[] = subRows.map((s) => ({
    id: s.id,
    sellerId: s.seller_id,
    clientId: s.client_id,
    kind: s.kind,
    status: s.status,
    amountPkr: Number(s.amount_pkr) || 0,
    periodEnd: s.period_end,
  }));

  const phoneByEmail = new Map<string, string>();
  for (const r of reqPhonesRes.data ?? []) {
    const key = r.email.trim().toLowerCase();
    if (r.phone && !phoneByEmail.has(key)) phoneByEmail.set(key, r.phone);
  }
  const sellers: OversightSeller[] = (sellersRes.data ?? []).map((s) => {
    const sellerClients = clientRows.filter((c) => c.seller_id === s.id);
    const sellerAgents = agentRows.filter((a) => a.seller_id === s.id);
    const sellerLeads = leadRows.filter((l) => l.seller_id === s.id);
    return {
      id: s.id,
      name: s.name,
      email: s.email,
      phone: s.phone ?? phoneByEmail.get(s.email.trim().toLowerCase()) ?? null,
      status: s.status,
      userId: s.user_id,
      joinedAt: s.created_at.slice(0, 10),
      paidAt: s.paid_at ?? null,
      expiresAt: s.expires_at ?? null,
      expiryStatus: expiryStatus(s.expires_at ?? null),
      clientsCount: sellerClients.length,
      agentsCount: sellerAgents.length,
      leadsCount: sellerLeads.length,
      activeAgents: sellerAgents.filter((a) => a.status === 'active').length,
      draftAgents: sellerAgents.filter((a) => a.status === 'draft').length,
      demosCreated: prospectRows.filter((p) => p.seller_id === s.id && p.test_agent_id).length,
      calls: sellerAgents.reduce((sum, a) => sum + (Number(a.calls_count) || 0), 0),
      chats: sellerAgents.reduce((sum, a) => sum + (Number(a.chats_count) || 0), 0),
      lastActivity: maxDate([
        ...sellerClients.map((c) => c.created_at),
        ...sellerAgents.map((a) => a.created_at),
        ...sellerLeads.map((l) => l.created_at),
      ])?.slice(0, 10) ?? null,
    };
  });
  sellers.sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return b.joinedAt.localeCompare(a.joinedAt);
  });

  return {
    oversight: {
      sellers,
      clients,
      agents,
      leads,
      subscriptions,
      hasSubscriptions: subscriptions.length > 0,
      totals: {
        sellers: sellers.length,
        activeSellers: sellers.filter((s) => s.status === 'active').length,
        clients: clients.length,
        pendingPayments: pendingRes.count ?? 0,
        // Batch 9: sellers whose access ends within 30 days, or already
        // expired — the owner's renewal list. Revenue = verified payments.
        expiringSoon: sellers.filter((s) => s.expiryStatus === 'expiring-soon' || s.expiryStatus === 'expired').length,
        // PKR-era seller fees only; legacy USD-era amounts (<= 5000, non-zero)
        // are never summed or shown as rupees.
        revenueCollectedPkr: (verifiedRes.data ?? []).filter((r) => Number(r.amount_pkr) === 0 || Number(r.amount_pkr) > 5000).reduce((sum, r) => sum + (Number(r.amount_pkr) || 0), 0),
      },
    },
    error: null,
  };
}

/**
 * Record that the owner opened the WhatsApp notify link for a request.
 * Honest label: "opened", not delivered. Fully automatic sending needs the
 * WhatsApp Business (Meta Cloud) API + an approved template — Phase 2.
 */
export async function markWhatsAppNotified(id: string): Promise<{ error: string | null }> {
  if (!supabase) return { error: 'Real mode is not configured.' };
  const { data, error } = await supabase
    .from('payment_requests')
    .update({ whatsapp_notified_at: new Date().toISOString() })
    .eq('id', id)
    .select('id');
  if (error) return { error: error.message };
  // Zero rows = request gone/RLS-hidden; the tracking stamp was not
  // saved, so do not report it as recorded (2026-12-23q).
  if (!data || data.length === 0) {
    return { error: 'WhatsApp tracking was not saved — no payment request row was updated. Refresh the list and try again.' };
  }
  return { error: null };
}
