import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Supabase layer. Real mode runs when VITE_SUPABASE_URL and
// VITE_SUPABASE_ANON_KEY are set; otherwise the app runs in demo mode
// (localStorage seed data). Only the anon/publishable key belongs here —
// never a service-role key.
// Env access that also works outside Vite (node tests): import.meta.env
// does not exist in plain node, so fall back to process.env there.
function readEnv(key: string): string | undefined {
  try {
    // Static references first: some build variants (AI Studio) only
    // substitute literal import.meta.env.VITE_* accesses, so a purely
    // dynamic lookup can miss Applied env vars (same fix as gemini.ts).
    const staticValue =
      key === 'VITE_SUPABASE_URL' ? import.meta.env?.VITE_SUPABASE_URL
      : key === 'VITE_SUPABASE_ANON_KEY' ? import.meta.env?.VITE_SUPABASE_ANON_KEY
      : undefined;
    if (staticValue) return staticValue;
    const viteEnv = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
    if (viteEnv && viteEnv[key]) return viteEnv[key];
  } catch { /* not Vite — fall through */ }
  try {
    const nodeEnv = (globalThis as unknown as { process?: { env?: Record<string, string | undefined> } }).process?.env;
    return nodeEnv?.[key];
  } catch { return undefined; }
}

const url = readEnv('VITE_SUPABASE_URL');
const anonKey = readEnv('VITE_SUPABASE_ANON_KEY');

export const isSupabaseConfigured = Boolean(url && anonKey);

/** True when real Supabase auth + data should be used (env vars present). */
export const isRealMode = isSupabaseConfigured;

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url as string, anonKey as string)
  : null;

export const dataMode: 'supabase' | 'demo' = isSupabaseConfigured ? 'supabase' : 'demo';

// ---- Database row shapes (public schema, see supabase/schema.sql) ----

export interface PlatformSettingsRow {
  id: number;
  yearly_fee_pkr: number;
  founding_fee_pkr: number | null;
  founding_label: string;
  phone_price_usd: number;
  domain_price_usd: number;
  usd_pkr_rate?: number | string | null;
  bank_name: string | null;
  account_title: string | null;
  iban: string | null;
  jazzcash: string | null;
  easypaisa: string | null;
  support_email: string | null;
  updated_at: string;
}

export interface PromoCodeRow {
  id: string;
  code: string;
  percent_off: number;
  active: boolean;
  created_at: string;
}

export interface PaymentRequestRow {
  id: string;
  name: string;
  email: string;
  phone: string;
  promo_code: string | null;
  discount_percent: number | null;
  amount_pkr: number;
  receipt_path: string | null;
  status: 'pending' | 'verified' | 'rejected';
  note: string | null;
  whatsapp_notified_at: string | null;
  referrer_seller_id: string | null;
  created_at: string;
}

export interface SellerRow {
  id: string;
  user_id: string | null;
  name: string;
  email: string;
  phone: string | null;
  status: 'active' | 'suspended';
  /** Yearly access: when the seller paid, and when access ends (DELTA #9). */
  paid_at?: string | null;
  expires_at?: string | null;
  created_at: string;
}

export interface ClientRow {
  id: string;
  seller_id: string;
  user_id: string | null;
  business_name: string;
  business_type: string;
  phone: string;
  contact_name: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  city: string | null;
  monthly_price_pkr: number;
  status: 'active' | 'suspended';
  created_at: string;
}

export interface AgentRow {
  id: string;
  seller_id: string;
  client_id: string;
  name: string;
  greeting: string;
  voice: string;
  active: boolean;
  industry: string;
  agent_type: 'voice' | 'chat' | 'both';
  status: 'draft' | 'active' | 'paused';
  voice_goal: string;
  chatbot_goal: string;
  first_message: string;
  system_prompt: string;
  personality_default: boolean;
  timezone: string;
  language: string;
  llm_model: string;
  responsiveness: number;
  voice_provider: 'OpenAI' | 'ElevenLabs';
  voice_name: string;
  data_fields: unknown;
  widget_settings: unknown;
  calls_count: number;
  chats_count: number;
  created_at: string;
}

export interface AgentKnowledgeRow {
  id: string;
  agent_id: string;
  question: string;
  answer: string;
}

export interface KnowledgeSourceRow {
  id: string;
  agent_id: string;
  seller_id: string;
  kind: 'text' | 'url' | 'file';
  title: string;
  content: string;
  url: string | null;
  enabled: boolean;
  created_at: string;
}

export interface LeadRow {
  id: string;
  seller_id: string;
  client_id: string;
  agent_id: string | null;
  name: string;
  phone: string;
  note: string | null;
  source: string;
  collected_data: Record<string, unknown> | null;
  created_at: string;
}

export interface PlatformLeadRow {
  id: string;
  name: string;
  phone: string;
  note: string | null;
  source: string;
  created_at: string;
}

export interface SupportMessageRow {
  id: string;
  seller_id: string;
  client_id: string;
  sender: 'client' | 'seller';
  body: string;
  created_at: string;
}
