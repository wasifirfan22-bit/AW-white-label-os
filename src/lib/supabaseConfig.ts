/**
 * Phase 1 Supabase environment configuration reader.
 * Reads VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY from Vite environment variables.
 * Phase 2 will initialize @supabase/supabase-js using these values.
 */
export interface SupabaseEnvConfig {
  url: string;
  anonKey: string;
  configured: boolean;
}

const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '';

export const supabaseConfig: SupabaseEnvConfig = {
  url: supabaseUrl.trim(),
  anonKey: supabaseAnonKey.trim(),
  configured: Boolean(supabaseUrl.trim() && supabaseAnonKey.trim()),
};
