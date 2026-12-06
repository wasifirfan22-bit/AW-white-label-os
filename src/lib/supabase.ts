import { createClient, type SupabaseClient } from '@supabase/supabase-js';

// Supabase-ready layer. Phase 1 runs in demo mode (localStorage) until
// VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY are set in .env.local.
// Only the anon/publishable key belongs here — never a service-role key.
const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const anonKey = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const isSupabaseConfigured = Boolean(url && anonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(url as string, anonKey as string)
  : null;

export const dataMode: 'supabase' | 'demo' = isSupabaseConfigured ? 'supabase' : 'demo';
