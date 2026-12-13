-- DELTA 18 — owner announcement to all sellers (Wave 7, Owner A-Z item 9).
-- Run AFTER delta17c_domain.sql (and after DELTA #9, which created
-- owner_audit_log — the audit CHECK extension below is skipped safely if
-- that table does not exist yet, but announcements then have no audit
-- record until DELTA #9 + this delta have both run). Idempotent: running
-- it twice changes nothing the second time and deletes no data.
--
-- What this adds:
--   announcements — one in-app message from the platform owner to every
--   seller (fee change, maintenance, ...). Sellers see active,
--   unexpired rows as a banner in their dashboard. In-app only: nothing
--   here sends email or WhatsApp (that is Phase 2 provider work).
--
-- Security:
-- * Platform admins (public.is_platform_admin(), same check as every
--   other owner table) have full access: compose, list all (including
--   inactive/expired — the record of what was sent), deactivate.
-- * Any signed-in user may SELECT only rows that are active and not
--   expired. No insert/update/delete policy exists for non-admins.
-- * anon has NO access at all (revoked, no policy).
-- * Title/body length CHECKs mirror the app validation, so a direct API
--   write cannot store an empty or oversized announcement either.
-- * owner_audit_log gains 'announcement_create' / 'announcement_change'
--   actions and the 'announcement' target type, so composing or
--   (de)activating an announcement leaves the same audit record as
--   every other owner action (log_owner_action RPC, DELTA #9).

create table if not exists public.announcements (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  body text not null check (char_length(btrim(body)) between 1 and 2000),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  expires_at timestamptz check (expires_at is null or expires_at > created_at),
  created_by uuid
);

create index if not exists announcements_created_at_idx
  on public.announcements (created_at desc);

alter table public.announcements enable row level security;

-- Grants (RLS still decides row by row): signed-in users only, anon none.
revoke all on public.announcements from anon;
revoke all on public.announcements from authenticated;
grant select, insert, update, delete on public.announcements to authenticated;

-- Owner: full access (compose, see the full sent record, deactivate).
drop policy if exists announcements_admin_all on public.announcements;
create policy announcements_admin_all on public.announcements
  for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- Sellers (any signed-in user): read only what is live right now.
drop policy if exists announcements_authenticated_read on public.announcements;
create policy announcements_authenticated_read on public.announcements
  for select to authenticated
  using (active and (expires_at is null or expires_at > now()));

-- Audit log: allow the announcement actions + target type. The CHECK
-- constraints were created inline in DELTA #9, so they carry the default
-- names owner_audit_log_action_check / owner_audit_log_target_type_check.
-- Drop-and-re-add with the full old list plus the new values; existing
-- rows all satisfy the wider list, and re-running is a no-op in effect.
do $$
begin
  if to_regclass('public.owner_audit_log') is not null then
    alter table public.owner_audit_log
      drop constraint if exists owner_audit_log_action_check;
    alter table public.owner_audit_log
      add constraint owner_audit_log_action_check check (action in (
        'verify_payment', 'reject_payment', 'seller_added', 'suspend_seller', 'activate_seller',
        'renew_seller', 'fee_change', 'promo_change', 'promo_create', 'promo_delete',
        'announcement_create', 'announcement_change'
      ));
    alter table public.owner_audit_log
      drop constraint if exists owner_audit_log_target_type_check;
    alter table public.owner_audit_log
      add constraint owner_audit_log_target_type_check check (target_type in (
        'seller', 'payment_request', 'promo', 'settings', 'announcement'
      ));
  end if;
end $$;
