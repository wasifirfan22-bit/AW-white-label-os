-- ============ DELTA #12 — Phone setup requests hardening (2026-12-12) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- -> SQL Editor -> paste this whole file -> Run. Run it in that project
-- only, after DELTA #10 (it also creates the table if DELTA #10 was
-- skipped, so running it alone is safe). Do NOT run from the app, and
-- do not run it in the Barerah or SehatPoint projects.
--
-- WHAT IT DOES:
--   1. public.phone_setup_requests gains sip_username (username only —
--      a SIP password is never stored anywhere in this system).
--   2. Status self-promotion guard: sellers can insert / select /
--      delete their own requests, but can NOT update them, and inserts
--      must land at status 'setup_pending'. Only the service role /
--      SQL editor (owner-side, after a real verified connection) can
--      move a request to 'connected'. The UI therefore can never show
--      "Connected" for a number that is not really connected.
--   3. Per-kind shape checks (forwarding/SIP need an international
--      number, SIP needs host + username, new needs a country).
--
-- IDEMPOTENT: yes — safe to re-run. Create-if-not-exists, add-column-
-- if-not-exists, drop-policy-if-exists before create, repeatable
-- grant/revoke, and constraints added only when missing. Running it
-- twice changes nothing the second time and deletes no data.

-- ---------- 1) Table (same shape as DELTA #10, plus sip_username) ----------
create table if not exists public.phone_setup_requests (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid references public.clients (id) on delete set null,
  agent_id uuid references public.agents (id) on delete set null,
  kind text not null check (kind in ('new', 'forwarding', 'sip')),
  country text,
  existing_number text,
  sip_host text,
  sip_username text,
  status text not null default 'setup_pending'
    check (status in ('setup_pending', 'in_progress', 'connected', 'rejected', 'cancelled')),
  created_at timestamptz not null default now()
);
alter table public.phone_setup_requests
  add column if not exists sip_username text;

alter table public.phone_setup_requests enable row level security;
create index if not exists phone_setup_requests_seller_idx
  on public.phone_setup_requests (seller_id, created_at desc);

-- ---------- 2) Status guard: no seller UPDATE, insert = setup_pending ----------
-- The old DELTA #10 policy was FOR ALL (including UPDATE), which let a
-- seller set their own request to 'connected'. Replace it with
-- select / insert / delete policies only, and revoke UPDATE outright.
-- The platform admin is also bound by this from the app; marking a
-- number connected is an owner-side service-role/SQL-editor action
-- taken only after telephony is really live and a test call passes.
revoke all on public.phone_setup_requests from anon;
revoke update on public.phone_setup_requests from authenticated;
grant select, insert, delete on public.phone_setup_requests to authenticated;

drop policy if exists phone_setup_requests_own on public.phone_setup_requests;
drop policy if exists phone_setup_requests_select on public.phone_setup_requests;
drop policy if exists phone_setup_requests_insert on public.phone_setup_requests;
drop policy if exists phone_setup_requests_delete on public.phone_setup_requests;

create policy phone_setup_requests_select on public.phone_setup_requests
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());

create policy phone_setup_requests_insert on public.phone_setup_requests
  for insert to authenticated
  with check (
    (seller_id = public.my_seller_id() or public.is_platform_admin())
    and status = 'setup_pending'
  );

create policy phone_setup_requests_delete on public.phone_setup_requests
  for delete to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());

-- ---------- 3) Per-kind shape checks ----------
-- Added NOT VALID so any older rows that predate these rules do not
-- block the migration; every new insert is still checked. (The app
-- validates the same rules before saving — this is the backstop.)
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'phone_setup_requests_kind_shape'
      and conrelid = 'public.phone_setup_requests'::regclass
  ) then
    alter table public.phone_setup_requests
      add constraint phone_setup_requests_kind_shape check (
        (kind = 'new' and country is not null and btrim(country) <> '')
        or (kind = 'forwarding'
            and existing_number ~ '^\+[1-9][0-9]{6,14}$')
        or (kind = 'sip'
            and existing_number ~ '^\+[1-9][0-9]{6,14}$'
            and sip_host is not null and btrim(sip_host) <> ''
            and sip_username is not null and btrim(sip_username) <> '')
      ) not valid;
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'phone_setup_requests_sip_host_shape'
      and conrelid = 'public.phone_setup_requests'::regclass
  ) then
    alter table public.phone_setup_requests
      add constraint phone_setup_requests_sip_host_shape check (
        sip_host is null
        or sip_host ~ '^[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?(\.[A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?)+(:[0-9]{1,5})?$'
      ) not valid;
  end if;
end $$;
