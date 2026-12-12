-- ============ DELTA #10 — Phase 2 server-side foundation (2026-12-12) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- (project ref qnftoibnbvivdxkbliuw) -> SQL Editor -> paste this whole
-- file -> Run. Run it in that project only, after DELTA #9. Do NOT run
-- from the app, and do not run it in the Barerah or SehatPoint projects.
--
-- WHAT IT CREATES:
--   1. public.seller_secrets      — encrypted seller keys, service-role only
--   2. public.phone_setup_requests — new / forwarding / SIP number setup
--   3. public.webhook_events       — provider event audit, service-role only
--   4. calls.provider_call_sid + calls.recording_sid (+ unique index)
-- Backing tables for the Phase 2 Edge Functions (supabase/functions/):
-- gemini-proxy, telephony-webhook, whatsapp-webhook, stripe-webhook,
-- create-checkout.
--
-- IDEMPOTENT: yes — every statement is safe to re-run (create table/index
-- if not exists, add column if not exists, drop policy if exists before
-- create policy, repeatable grant/revoke). Running it twice changes
-- nothing the second time and deletes no data.
--
-- Security rules in this delta:
-- * seller_secrets holds ONLY ciphertext (AES-GCM ciphertext + IV, base64).
--   RLS is enabled with NO policy and all client grants revoked, so the only
--   reader/writer is the service role inside an Edge Function. A seller's
--   raw LLM/voice key is never stored in plaintext and never readable from
--   the browser. The encryption key itself is an Edge Function secret,
--   never a database value.
-- * webhook_events is the same: RLS on, no policy, service-role only.
-- * phone_setup_requests follows the existing seller-own pattern
--   (seller_id = public.my_seller_id() or platform admin), so a seller sees
--   and manages only their own number-setup requests.
-- * calls gains provider_call_sid / recording_sid so telephony webhooks can
--   find and finalise the exact call row (unique per provider call).

-- ---------- 1) seller_secrets: encrypted seller keys, service-role only ----------
create table if not exists public.seller_secrets (
  seller_id uuid primary key references public.sellers (id) on delete cascade,
  llm_key_ciphertext text,
  llm_key_iv text,
  voice_key_ciphertext text,
  voice_key_iv text,
  updated_at timestamptz not null default now()
);
alter table public.seller_secrets enable row level security;
-- No policy on purpose: anon/authenticated can neither read nor write.
-- Only the service role (Edge Functions) bypasses RLS.
revoke all on public.seller_secrets from anon, authenticated;

-- ---------- 2) phone_setup_requests: new / forwarding / SIP number setup ----------
-- One row per request to connect a phone number to an agent. Status starts
-- at 'setup_pending' and only moves when the number is really connected —
-- the UI must keep showing "Setup pending" until then.
create table if not exists public.phone_setup_requests (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid references public.clients (id) on delete set null,
  agent_id uuid references public.agents (id) on delete set null,
  kind text not null check (kind in ('new', 'forwarding', 'sip')),
  country text,
  existing_number text,
  sip_host text,
  status text not null default 'setup_pending'
    check (status in ('setup_pending', 'in_progress', 'connected', 'rejected', 'cancelled')),
  created_at timestamptz not null default now()
);
alter table public.phone_setup_requests enable row level security;
grant select, insert, update, delete on public.phone_setup_requests to authenticated;
drop policy if exists phone_setup_requests_own on public.phone_setup_requests;
create policy phone_setup_requests_own on public.phone_setup_requests
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
create index if not exists phone_setup_requests_seller_idx
  on public.phone_setup_requests (seller_id, created_at desc);

-- ---------- 3) webhook_events: provider event audit, service-role only ----------
create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_type text,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.webhook_events enable row level security;
-- No policy on purpose: written and read only by Edge Functions
-- (service role). Payloads can contain caller/customer details, so no
-- client role gets access.
revoke all on public.webhook_events from anon, authenticated;
create index if not exists webhook_events_provider_idx
  on public.webhook_events (provider, created_at desc);

-- ---------- 4) calls: provider ids for telephony finalise/recording ----------
alter table public.calls add column if not exists provider_call_sid text;
alter table public.calls add column if not exists recording_sid text;
create unique index if not exists calls_provider_call_sid_uidx
  on public.calls (provider_call_sid)
  where provider_call_sid is not null;
