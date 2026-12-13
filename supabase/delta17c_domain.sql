-- DELTA 17c — server-side custom-domain verification (Wave 6).
-- Run AFTER delta14_hardening.sql (the seller_branding status guard it
-- installs is what keeps client-written 'verified' at 'pending'; the
-- domain-verify Edge Function writes 'verified' with the service role,
-- which that guard lets through). Idempotent: running it twice changes
-- nothing the second time and deletes no data.
--
-- What this adds:
--   seller_branding.domain_last_checked_at — when the domain-verify
--   function last ran a DNS check for this seller. The function enforces
--   a minimum interval between checks from this timestamp, so the guard
--   survives Edge Function cold starts (its in-memory IP limit alone is
--   per-isolate and best-effort).
--
-- The function also works before this delta runs — it retries its
-- select/update without the column — but then only the in-memory limit
-- applies. Run this delta, then deploy domain-verify (JWT ON).
-- No other secrets are needed: SUPABASE_URL / SUPABASE_ANON_KEY /
-- SUPABASE_SERVICE_ROLE_KEY are auto-injected by Supabase.

-- Columns the function relies on (no-op if delta #7 / delta14 ran).
alter table public.seller_branding
  add column if not exists custom_domain text;
alter table public.seller_branding
  add column if not exists domain_status text not null default 'pending';
alter table public.seller_branding
  add column if not exists domain_last_checked_at timestamptz;

comment on column public.seller_branding.domain_last_checked_at is
  'Last server-side DNS verification attempt (domain-verify Edge Function). Server-written only; drives the minimum interval between checks.';

-- The timestamp is a rate-limit input, so a seller must not be able to
-- clear/backdate it to check faster, or fake it. Same bypass rule as
-- the delta14 guards: service role / SQL editor / SECURITY DEFINER
-- (current_user not anon/authenticated) and platform admin pass;
-- everyone else gets the previous value coerced back (never an error,
-- so a normal branding save — which does not send this column — is
-- unaffected either way).
create or replace function public.guard_domain_last_checked()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if public.is_platform_admin() then
    return new;
  end if;
  if tg_op = 'INSERT' then
    -- saveBranding is an upsert: if the row already exists, leave the
    -- value for the UPDATE guard to judge against OLD (same reasoning
    -- as guard_seller_branding_status in delta14).
    if exists (select 1 from public.seller_branding where seller_id = new.seller_id) then
      return new;
    end if;
    new.domain_last_checked_at := null;
  else -- UPDATE
    new.domain_last_checked_at := old.domain_last_checked_at;
  end if;
  return new;
end;
$$;
drop trigger if exists seller_branding_domain_checked_guard on public.seller_branding;
create trigger seller_branding_domain_checked_guard
  before insert or update on public.seller_branding
  for each row execute function public.guard_domain_last_checked();
