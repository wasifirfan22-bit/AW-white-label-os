-- ============ DELTA #14 — SQL hardening: expiry + self-promote (2026-12-12) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- -> SQL Editor -> paste this whole file -> Run. Run it in that project
-- only, AFTER DELTA #13. Do NOT run from the app, and do not run it in
-- the Barerah or SehatPoint projects.
--
-- WHAT IT DOES:
--   1. Expiry/suspension stops being UI-only. New central helper
--      public.seller_is_live(seller_id) = seller exists, status='active'
--      AND not past expires_at (a NULL expires_at counts as live, so
--      legacy/demo rows that were never given an expiry keep working).
--      It is now enforced in: my_seller_id() (every seller-scoped RLS
--      policy), the public test-link reads (agents / knowledge /
--      sources), the public lead + booking inserts, insert_public_call,
--      increment_agent_chats, register_client (public client signup),
--      seller_pause_status (redefined on the same helper), and the
--      client-portal read policies (an expired/suspended seller's
--      clients are paused at the database, not just in the UI).
--      A seller can still SELECT their own sellers row while expired
--      (sellers_self is unchanged) so the app can show the expiry
--      screen; they just cannot read/write tenant data or serve
--      public visitors until renewed/reactivated.
--   2. Self-promotion via direct API is blocked by column-guard
--      triggers (RLS policies alone cannot restrict single columns):
--        * seller_branding: a non-admin can never set
--          domain_status='verified' or whatsapp_status='connected'.
--          Attempts are coerced back to 'pending' (or 'not_connected'
--          with no number), and changing the domain/number after a
--          real verification also resets the status to 'pending'.
--          Preserving an already-verified status on an unchanged
--          domain/number still works, so the app's saveBranding
--          upsert (which always re-sends the loaded statuses) is
--          unaffected.
--        * agents: calls_count/chats_count are forced to 0 on insert
--          and cannot be changed by a direct non-admin UPDATE (the
--          increment_agent_calls / increment_agent_chats RPCs are
--          SECURITY DEFINER and remain the only counter path).
--        * referrals: a non-admin insert is coerced to
--          status='signed_up', commission_pkr=0,
--          referred_seller_id=NULL; a non-admin UPDATE cannot change
--          status/commission/referred_seller_id. The owner's
--          verify-payment insert (admin) is unaffected.
--        * subscriptions: a non-admin cannot insert, update or
--          delete a kind='seller_platform' row (their own platform
--          subscription is owner-managed), and a client_agent row's
--          client_id must belong to the same seller. The app only
--          ever SELECTs subscriptions, so no legit flow changes.
--      Every guard bypasses the platform admin, the service role and
--      the SQL editor (current_user not in anon/authenticated), so
--      owner-side and Edge Function paths are unaffected.
--
-- IDEMPOTENT: safe to re-run. Columns are added only if missing,
-- functions are create-or-replace, policies/triggers are dropped if
-- they exist and recreated identically, grant/revoke are repeatable.
-- Running it twice changes nothing the second time and deletes no data.
--
-- NOTE: this file is the delta to run live. It is mirrored at the end
-- of schema.sql. Until it has run, expiry is enforced by the UI only
-- and the self-promote writes above are still possible via direct API.

-- ---------- 0) Columns the guards rely on (no-op if deltas #7/#9 ran) ----------
alter table public.sellers add column if not exists expires_at timestamptz;
alter table public.seller_branding
  add column if not exists domain_status text not null default 'pending';
alter table public.seller_branding
  add column if not exists whatsapp_number text;
alter table public.seller_branding
  add column if not exists whatsapp_status text not null default 'not_connected';

-- ---------- 1) Central live check ----------
-- One boolean, no seller data leaked (same contract as
-- seller_pause_status). SECURITY DEFINER so anon policies can use it
-- without any grant on the sellers table.
create or replace function public.seller_is_live(p_seller_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1 from public.sellers
     where id = p_seller_id
       and status = 'active'
       and (expires_at is null or expires_at > now())
  );
$$;
revoke execute on function public.seller_is_live(uuid) from public;
grant execute on function public.seller_is_live(uuid) to anon, authenticated;

-- Every seller-scoped policy keys off my_seller_id(), so gating it
-- here gates the whole seller dashboard at the database.
create or replace function public.my_seller_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select id from public.sellers
   where user_id = auth.uid() and public.seller_is_live(id)
   limit 1;
$$;
revoke execute on function public.my_seller_id() from public, anon;
grant execute on function public.my_seller_id() to authenticated;

-- Same helper, same contract as DELTA #9 (true = paused for any
-- reason, including unknown seller; the reason is never leaked).
create or replace function public.seller_pause_status(p_seller_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select not public.seller_is_live(p_seller_id);
$$;
revoke execute on function public.seller_pause_status(uuid) from public;
grant execute on function public.seller_pause_status(uuid) to anon, authenticated;

-- ---------- 2) Public test-link reads: live seller only ----------
drop policy if exists agents_public_test on public.agents;
create policy agents_public_test on public.agents
  for select to anon
  using (status = 'active' and public.seller_is_live(seller_id));

drop policy if exists knowledge_public_test on public.agent_knowledge;
create policy knowledge_public_test on public.agent_knowledge
  for select to anon
  using (
    public.seller_is_live(seller_id)
    and agent_id in (select id from public.agents where status = 'active')
  );

drop policy if exists sources_public_test on public.knowledge_sources;
create policy sources_public_test on public.knowledge_sources
  for select to anon
  using (
    enabled = true
    and public.seller_is_live(seller_id)
    and agent_id in (select id from public.agents where status = 'active')
  );

-- ---------- 3) Public inserts: live seller only ----------
drop policy if exists leads_public_insert on public.leads;
create policy leads_public_insert on public.leads
  for insert to anon
  with check (
    exists (
      select 1 from public.agents a
      where a.id = agent_id
        and a.status = 'active'
        and a.seller_id = seller_id
        and a.client_id = client_id
        and public.seller_is_live(a.seller_id)
    )
  );

drop policy if exists bookings_public_insert on public.bookings;
create policy bookings_public_insert on public.bookings
  for insert to anon
  with check (
    exists (
      select 1 from public.agents a
      where a.id = agent_id
        and a.status = 'active'
        and a.seller_id = seller_id
        and a.client_id = client_id
        and public.seller_is_live(a.seller_id)
    )
  );

-- Public test-call insert (DELTA #6 body + live check).
create or replace function public.insert_public_call(
  p_agent_id uuid,
  p_client_id uuid,
  p_caller_number text,
  p_summary text,
  p_transcript jsonb,
  p_duration_sec int
)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_seller_id uuid;
begin
  select seller_id into v_seller_id from public.agents
   where id = p_agent_id and status = 'active' and client_id = p_client_id
     and public.seller_is_live(seller_id);
  if v_seller_id is null then
    return false;
  end if;
  insert into public.calls (seller_id, client_id, agent_id, caller_number, summary, transcript, duration_sec, outcome)
  values (v_seller_id, p_client_id, p_agent_id, nullif(btrim(p_caller_number), ''), p_summary, coalesce(p_transcript, '[]'::jsonb), greatest(p_duration_sec, 0), 'test_call');
  return true;
end;
$$;
revoke execute on function public.insert_public_call(uuid, uuid, text, text, jsonb, int) from public;
grant execute on function public.insert_public_call(uuid, uuid, text, text, jsonb, int) to anon, authenticated;

-- Public chat counter (DELTA #13 body + live check).
-- increment_agent_calls needs no change: it already requires
-- seller_id = my_seller_id() (now expiry-aware) or platform admin.
create or replace function public.increment_agent_chats(p_agent_id uuid)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  v_count int;
begin
  update public.agents
     set chats_count = chats_count + 1
   where id = p_agent_id
     and status = 'active'
     and public.seller_is_live(seller_id)
  returning chats_count into v_count;
  if v_count is null then
    raise exception 'agent not found or not active';
  end if;
  return v_count;
end;
$$;
revoke execute on function public.increment_agent_chats(uuid) from public;
grant execute on function public.increment_agent_chats(uuid) to anon, authenticated;

-- Public client signup (DELTA #13 body; the seller check now also
-- rejects expired sellers, with the same error messages).
create or replace function public.register_client(
  p_seller_id uuid,
  p_business_name text,
  p_business_type text,
  p_contact_name text,
  p_contact_email text,
  p_contact_phone text,
  p_city text,
  p_website text
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if not exists (select 1 from public.sellers where id = p_seller_id) then
    raise exception 'Seller not found.';
  end if;
  if not public.seller_is_live(p_seller_id) then
    raise exception 'This seller is not accepting signups right now.';
  end if;
  if p_business_name is null or btrim(p_business_name) = '' then
    raise exception 'Business name is required.';
  end if;
  if p_contact_email is null or btrim(p_contact_email) = '' then
    raise exception 'Contact email is required.';
  end if;
  if exists (
    select 1 from public.clients
    where seller_id = p_seller_id and lower(contact_email) = lower(btrim(p_contact_email))
  ) then
    raise exception 'This business email is already registered with this seller.';
  end if;
  insert into public.clients (
    seller_id, user_id, business_name, business_type, phone, city,
    monthly_price_pkr, status, contact_name, contact_email, contact_phone,
    website
  ) values (
    p_seller_id,
    auth.uid(),
    btrim(p_business_name),
    case when p_business_type in ('salon', 'clinic', 'restaurant', 'gym', 'other')
      then p_business_type else 'other' end,
    coalesce(nullif(btrim(coalesce(p_contact_phone, '')), ''), '—'),
    nullif(btrim(coalesce(p_city, '')), ''),
    0,
    'pending',
    nullif(btrim(coalesce(p_contact_name, '')), ''),
    lower(btrim(p_contact_email)),
    nullif(btrim(coalesce(p_contact_phone, '')), ''),
    nullif(btrim(coalesce(p_website, '')), '')
  ) returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.register_client(uuid, text, text, text, text, text, text, text) from public;
grant execute on function public.register_client(uuid, text, text, text, text, text, text, text) to anon, authenticated;

-- ---------- 4) Client-portal reads: paused with the seller ----------
-- clients_self_read is deliberately NOT gated: the client must still
-- resolve their own row so the portal can show the paused card
-- instead of looking like a pending/unknown account.
drop policy if exists agents_client_read on public.agents;
create policy agents_client_read on public.agents
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

drop policy if exists knowledge_client_read on public.agent_knowledge;
create policy knowledge_client_read on public.agent_knowledge
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

drop policy if exists sources_client_read on public.knowledge_sources;
create policy sources_client_read on public.knowledge_sources
  for select to authenticated
  using (
    public.seller_is_live(seller_id)
    and agent_id in (select id from public.agents where client_id = public.my_client_id())
  );

drop policy if exists calls_client_read on public.calls;
create policy calls_client_read on public.calls
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

drop policy if exists chats_client_read on public.chats;
create policy chats_client_read on public.chats
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

drop policy if exists leads_client_read on public.leads;
create policy leads_client_read on public.leads
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

drop policy if exists subs_client_read on public.subscriptions;
create policy subs_client_read on public.subscriptions
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

drop policy if exists invoices_client_read on public.invoices;
create policy invoices_client_read on public.invoices
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

drop policy if exists usage_client_read on public.usage_events;
create policy usage_client_read on public.usage_events
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

drop policy if exists support_client_select on public.support_messages;
create policy support_client_select on public.support_messages
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

drop policy if exists support_client_insert on public.support_messages;
create policy support_client_insert on public.support_messages
  for insert to authenticated
  with check (
    client_id = public.my_client_id()
    and sender = 'client'
    and public.seller_is_live(seller_id)
  );

drop policy if exists payment_links_client_read on public.payment_links;
create policy payment_links_client_read on public.payment_links
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

-- ---------- 5) Column guards (self-promotion) ----------
-- Bypass rule shared by every guard below, in this order:
--   1. current_user not in (anon, authenticated) = service role, SQL
--      editor, or a SECURITY DEFINER RPC (increment_agent_*) — owner
--      paths, always allowed. Checked first so anon RPC callers never
--      evaluate is_platform_admin() (revoked from anon).
--   2. platform admin (owner in the app) — always allowed.
-- Everyone else (a seller/client token writing directly) is guarded.

-- 5a) seller_branding: verified/connected are owner/server-set only.
-- Coerce instead of raising: saveBranding always re-sends the loaded
-- statuses, so a seller who edits their domain after verification
-- must get a saved row back at 'pending', not a failed save.
create or replace function public.guard_seller_branding_status()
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
    -- saveBranding is an upsert: on conflict the BEFORE INSERT trigger
    -- fires first and its output becomes the UPDATE's NEW row. If the
    -- row already exists, leave the statuses for the UPDATE guard to
    -- judge against OLD — coercing here would silently un-verify a
    -- legitimately verified domain on every branding save.
    if exists (select 1 from public.seller_branding where seller_id = new.seller_id) then
      return new;
    end if;
    if new.domain_status = 'verified' then
      new.domain_status := 'pending';
    end if;
    if new.whatsapp_status = 'connected' then
      new.whatsapp_status := case
        when nullif(btrim(coalesce(new.whatsapp_number, '')), '') is not null
          then 'pending' else 'not_connected' end;
    end if;
  else -- UPDATE
    if new.domain_status = 'verified'
       and (old.domain_status is distinct from 'verified'
            or new.custom_domain is distinct from old.custom_domain) then
      new.domain_status := 'pending';
    end if;
    if new.whatsapp_status = 'connected'
       and (old.whatsapp_status is distinct from 'connected'
            or new.whatsapp_number is distinct from old.whatsapp_number) then
      new.whatsapp_status := case
        when nullif(btrim(coalesce(new.whatsapp_number, '')), '') is not null
          then 'pending' else 'not_connected' end;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists seller_branding_status_guard on public.seller_branding;
create trigger seller_branding_status_guard
  before insert or update on public.seller_branding
  for each row execute function public.guard_seller_branding_status();

-- 5b) agents: counters move only via the increment RPCs.
-- Insert coerces to 0 (createAgent sends 0; a duplicated agent must
-- not inherit the original's counts, and must not fail to create).
-- Direct UPDATE of a counter raises: the only app write that sends
-- calls_count is the pre-RPC fallback in incrementAgentCalls, which
-- now fails honestly instead of silently inflating/deflating counts
-- (the RPC exists since DELTA #3f, so the fallback is not the path).
create or replace function public.guard_agent_counters()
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
    new.calls_count := 0;
    new.chats_count := 0;
  elsif new.calls_count is distinct from old.calls_count
     or new.chats_count is distinct from old.chats_count then
    raise exception 'agent counters are updated by the platform, not directly';
  end if;
  return new;
end;
$$;
drop trigger if exists agents_counter_guard on public.agents;
create trigger agents_counter_guard
  before insert or update on public.agents
  for each row execute function public.guard_agent_counters();

-- 5c) referrals: paid/commission/referred link are owner-set only.
-- The owner's verify-payment insert is admin and bypasses; a seller
-- insert (no current UI) lands as a plain signed_up record at 0.
create or replace function public.guard_referral_promotion()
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
    new.status := 'signed_up';
    new.commission_pkr := 0;
    new.referred_seller_id := null;
  elsif new.status is distinct from old.status
     or new.commission_pkr is distinct from old.commission_pkr
     or new.referred_seller_id is distinct from old.referred_seller_id then
    raise exception 'referral status and commission are set by the platform owner';
  end if;
  return new;
end;
$$;
drop trigger if exists referrals_promotion_guard on public.referrals;
create trigger referrals_promotion_guard
  before insert or update on public.referrals
  for each row execute function public.guard_referral_promotion();

-- 5d) subscriptions: seller_platform rows are owner-managed.
-- A seller may still manage their own client_agent rows (no current
-- UI writes subscriptions at all), but the client must be theirs.
create or replace function public.guard_subscription_platform()
returns trigger
language plpgsql set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if public.is_platform_admin() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.kind = 'seller_platform' then
      raise exception 'platform subscriptions are managed by the platform owner';
    end if;
    return old;
  end if;
  if new.kind = 'seller_platform'
     or (tg_op = 'UPDATE' and old.kind = 'seller_platform') then
    raise exception 'platform subscriptions are managed by the platform owner';
  end if;
  if new.client_id is not null and not exists (
    select 1 from public.clients
     where id = new.client_id and seller_id = new.seller_id
  ) then
    raise exception 'subscription client does not belong to this seller';
  end if;
  return new;
end;
$$;
drop trigger if exists subscriptions_platform_guard on public.subscriptions;
create trigger subscriptions_platform_guard
  before insert or update or delete on public.subscriptions
  for each row execute function public.guard_subscription_platform();
