-- ============ DELTA #21 — gap-wave security fixes (2026-12-16) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- -> SQL Editor -> paste this whole file -> Run. Run it in that project
-- only, AFTER delta20_security.sql. Do NOT run from the app, and do not
-- run it in any other project.
--
-- WHAT IT DOES:
--   1. Anon write caps + status/source constraints for platform_leads,
--      leads and bookings (length caps, fixed source/status values for
--      anon inserts, per-agent/global hourly insert ceilings), and the
--      same style of caps inside insert_public_call / insert_public_chat
--      / increment_agent_chats (durable per-agent hourly counter table,
--      so the chat counter cannot be inflated without bound).
--   2. Receipt uploads: storage policy only accepts receipts/<safe
--      name> paths, the bucket only accepts image/PDF mime types at
--      10 MB, and the payment-request guard re-checks path shape, the
--      stored mime type and size before a receipt can back a request.
--   3. Promo codes: validate_promo input is bounded (1..64 chars,
--      percent 1..100); rejecting (or refunding) a payment request
--      releases its promo use exactly once, so a rejected buyer does
--      not burn a limited code forever.
--   4. get_payment_link hides the seller's pay details unless the link
--      is active, unexpired and the seller is live; confirm_payment_link
--      enforces the same. payment_links gains expires_at and the
--      refunded/disputed statuses (Stripe webhook marks them).
--   5. Client-agent subscriptions need verified-invoice evidence 1:1:
--      a Paid invoice tied to a paid monthly payment link backs at
--      most ONE subscription (evidence_invoice_id, unique). The guard
--      picks the oldest unused qualifying invoice when the caller does
--      not name one, so the existing verify flow keeps working.
--   6. Custom domains are unique across sellers (normalised: lower
--      case, no leading www., no trailing dot).
--   7. RLS: usage_events + bookings client reads require a live
--      seller (delta19/20 recreated them without the gate);
--      announcements are readable only by a signed-in seller or the
--      platform admin, not by any authenticated account.
--   8. activate_seller_from_payment_request: service-role-only RPC the
--      Stripe webhook calls on a verified card payment — claims the
--      request, creates/extends the seller by one year, records the
--      seller_platform subscription and an owner-audit row, all in one
--      transaction and idempotent on replay.
--
-- IDEMPOTENT: safe to re-run. No data is deleted. Length/source CHECKs
-- are added NOT VALID where legacy rows might not satisfy them: they
-- still bind every new insert/update, they just do not fail the whole
-- delta over a pre-existing oversized row.
-- Deploy order: run this file, then redeploy the Edge Functions
-- (gemini-proxy, create-checkout, stripe-webhook, whatsapp-webhook,
-- telephony-webhook, webhook-deliver). The Stripe webhook fails closed
-- (503, Stripe retries) until the activation RPC exists.

-- ---------- 0) Columns + status vocabularies ----------
alter table public.payment_links add column if not exists expires_at timestamptz;
alter table public.payment_links
  drop constraint if exists payment_links_status_check;
alter table public.payment_links
  add constraint payment_links_status_check
  check (status in ('active', 'paid', 'cancelled', 'refunded', 'disputed'));

alter table public.payment_requests add column if not exists stripe_reference text;
alter table public.payment_requests add column if not exists stripe_session_id text;
alter table public.payment_requests add column if not exists refunded_at timestamptz;
alter table public.payment_requests add column if not exists disputed_at timestamptz;
alter table public.payment_requests
  drop constraint if exists payment_requests_status_check;
alter table public.payment_requests
  add constraint payment_requests_status_check
  check (status in ('pending', 'verified', 'rejected', 'refunded', 'disputed'));
create unique index if not exists payment_requests_stripe_reference_unique
  on public.payment_requests (stripe_reference)
  where stripe_reference is not null;
create unique index if not exists payment_requests_stripe_session_unique
  on public.payment_requests (stripe_session_id)
  where stripe_session_id is not null;

do $$
begin
  if to_regclass('public.topup_requests') is not null then
    alter table public.topup_requests
      drop constraint if exists topup_requests_status_check;
    alter table public.topup_requests
      add constraint topup_requests_status_check
      check (status in ('pending', 'paid', 'cancelled', 'refunded', 'disputed'));
    alter table public.topup_requests
      add column if not exists stripe_reference text;
  end if;
end $$;

alter table public.subscriptions
  add column if not exists evidence_invoice_id uuid
  references public.invoices (id) on delete set null;
-- One verified invoice backs at most one subscription.
create unique index if not exists subscriptions_evidence_invoice_unique
  on public.subscriptions (evidence_invoice_id)
  where evidence_invoice_id is not null;

-- Owner audit: refund/dispute marks from the Stripe webhook.
do $$
begin
  if to_regclass('public.owner_audit_log') is not null then
    alter table public.owner_audit_log
      drop constraint if exists owner_audit_log_action_check;
    alter table public.owner_audit_log
      add constraint owner_audit_log_action_check check (action in (
        'verify_payment', 'reject_payment', 'seller_added', 'suspend_seller', 'activate_seller',
        'renew_seller', 'fee_change', 'promo_change', 'promo_create', 'promo_delete',
        'announcement_create', 'announcement_change', 'settings_change',
        'payment_refunded', 'payment_disputed'
      ));
    alter table public.owner_audit_log
      drop constraint if exists owner_audit_log_target_type_check;
    alter table public.owner_audit_log
      add constraint owner_audit_log_target_type_check check (target_type in (
        'seller', 'payment_request', 'promo', 'settings', 'announcement',
        'payment_link', 'topup_request'
      ));
  end if;
end $$;

-- ---------- 1) Anon caps: constraints (NOT VALID = new rows bound) ----------
do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('platform_leads', 'platform_leads_caps_check',
       'char_length(btrim(name)) between 1 and 120 and char_length(btrim(phone)) between 5 and 32 '
       || 'and (note is null or char_length(note) <= 2000) '
       || 'and source in (''landing_demo'', ''landing'', ''manual'', ''import'')'),
      ('leads', 'leads_caps_check',
       'char_length(btrim(name)) between 1 and 120 and char_length(btrim(phone)) between 1 and 32 '
       || 'and (note is null or char_length(note) <= 2000) '
       || 'and source in (''chat_widget'', ''test_call'', ''manual'', ''whatsapp'', ''voice'', ''phone'', ''website'') '
       || 'and status in (''new'', ''contacted'', ''booked'', ''closed'', ''lost'') '
       || 'and jsonb_typeof(collected_data) = ''object'' and octet_length(collected_data::text) <= 8192'),
      ('bookings', 'bookings_caps_check',
       'char_length(btrim(name)) between 1 and 120 '
       || 'and (phone is null or char_length(btrim(phone)) <= 32) '
       || 'and char_length(service) <= 200 and char_length(btrim(appointment)) between 1 and 200 '
       || 'and status in (''booked'', ''confirmed'', ''cancelled'') '
       || 'and source in (''chat_widget'', ''test_call'')')
    ) as t(tbl, con, expr)
  loop
    if to_regclass('public.' || spec.tbl) is null then
      continue;
    end if;
    if not exists (
      select 1 from pg_constraint
      where conname = spec.con and conrelid = ('public.' || spec.tbl)::regclass
    ) then
      execute format(
        'alter table public.%I add constraint %I check (%s) not valid',
        spec.tbl, spec.con, spec.expr);
    end if;
  end loop;
end $$;

-- Durable per-agent hourly counter for the public RPCs (chat counter,
-- public call/chat inserts). RLS on, no policy, no client grants: only
-- the SECURITY DEFINER functions below touch it.
create table if not exists public.agent_counter_hits (
  agent_id uuid not null references public.agents (id) on delete cascade,
  kind text not null check (kind in ('chat_counter', 'public_call', 'public_chat')),
  window_start timestamptz not null,
  hits int not null default 0 check (hits >= 0),
  primary key (agent_id, kind, window_start)
);
alter table public.agent_counter_hits enable row level security;
revoke all on public.agent_counter_hits from anon, authenticated;

create or replace function public._agent_counter_hit(
  p_agent_id uuid, p_kind text, p_limit int
)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_window timestamptz := date_trunc('hour', now());
  v_hits int;
begin
  if not exists (select 1 from public.agents where id = p_agent_id) then
    return false;
  end if;
  delete from public.agent_counter_hits
   where agent_id = p_agent_id and window_start < now() - interval '2 hours';
  insert into public.agent_counter_hits (agent_id, kind, window_start, hits)
  values (p_agent_id, p_kind, v_window, 1)
  on conflict (agent_id, kind, window_start) do update
     set hits = public.agent_counter_hits.hits + 1
   where public.agent_counter_hits.hits < p_limit
  returning hits into v_hits;
  return v_hits is not null;
end;
$$;
revoke execute on function public._agent_counter_hit(uuid, text, int)
  from public, anon, authenticated;

-- Anon insert guards: fixed status/source + hourly ceilings. The
-- advisory lock serialises the count check per agent (or globally for
-- platform leads) so parallel inserts cannot all slip under the cap.
create or replace function public.guard_anon_platform_lead()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  -- SECURITY DEFINER (counts must bypass RLS), so the caller is
  -- judged by the JWT role, not current_user.
  if coalesce(auth.role(), '') <> 'anon' then
    return new;
  end if;
  new.source := 'landing_demo';
  new.name := btrim(coalesce(new.name, ''));
  new.phone := btrim(coalesce(new.phone, ''));
  if char_length(new.name) not between 1 and 120
     or char_length(new.phone) not between 5 and 32
     or length(regexp_replace(new.phone, '\D', '', 'g')) < 7
     or char_length(coalesce(new.note, '')) > 2000 then
    raise exception 'lead details are not valid';
  end if;
  perform pg_advisory_xact_lock(hashtext('platform_leads_anon'));
  if (select count(*) from public.platform_leads
       where created_at > now() - interval '1 hour') >= 200 then
    raise exception 'too many leads right now, please try again later'
      using errcode = 'too_many_connections';
  end if;
  return new;
end;
$$;
drop trigger if exists platform_leads_anon_guard on public.platform_leads;
create trigger platform_leads_anon_guard
  before insert on public.platform_leads
  for each row execute function public.guard_anon_platform_lead();

drop policy if exists platform_leads_public_insert on public.platform_leads;
create policy platform_leads_public_insert on public.platform_leads
  for insert to anon
  with check (
    source = 'landing_demo'
    and char_length(btrim(name)) between 1 and 120
    and char_length(btrim(phone)) between 5 and 32
    and (note is null or char_length(note) <= 2000)
  );

create or replace function public.guard_anon_lead()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'anon' then
    return new;
  end if;
  new.status := 'new';
  if new.source not in ('chat_widget', 'test_call') then
    new.source := 'chat_widget';
  end if;
  new.name := btrim(coalesce(new.name, ''));
  new.phone := btrim(coalesce(new.phone, ''));
  if new.agent_id is null
     or char_length(new.name) not between 1 and 120
     or char_length(new.phone) not between 1 and 32
     or char_length(coalesce(new.note, '')) > 2000
     or jsonb_typeof(coalesce(new.collected_data, '{}'::jsonb)) <> 'object'
     or octet_length(coalesce(new.collected_data, '{}'::jsonb)::text) > 8192 then
    raise exception 'lead details are not valid';
  end if;
  perform pg_advisory_xact_lock(hashtext('leads_anon:' || new.agent_id::text));
  if (select count(*) from public.leads
       where agent_id = new.agent_id
         and created_at > now() - interval '1 hour') >= 100 then
    raise exception 'too many leads right now, please try again later'
      using errcode = 'too_many_connections';
  end if;
  return new;
end;
$$;
drop trigger if exists leads_anon_guard on public.leads;
create trigger leads_anon_guard
  before insert on public.leads
  for each row execute function public.guard_anon_lead();

drop policy if exists leads_public_insert on public.leads;
create policy leads_public_insert on public.leads
  for insert to anon
  with check (
    status = 'new'
    and source in ('chat_widget', 'test_call')
    and char_length(btrim(name)) between 1 and 120
    and char_length(btrim(phone)) between 1 and 32
    and (note is null or char_length(note) <= 2000)
    and octet_length(collected_data::text) <= 8192
    and exists (
      select 1 from public.agents a
      where a.id = agent_id
        and a.status = 'active'
        and a.seller_id = seller_id
        and a.client_id = client_id
        and public.seller_is_live(a.seller_id)
    )
  );

create or replace function public.guard_anon_booking()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'anon' then
    return new;
  end if;
  new.status := 'booked';
  if new.source not in ('chat_widget', 'test_call') then
    new.source := 'chat_widget';
  end if;
  new.name := btrim(coalesce(new.name, ''));
  if new.agent_id is null
     or char_length(new.name) not between 1 and 120
     or char_length(btrim(coalesce(new.phone, ''))) > 32
     or char_length(coalesce(new.service, '')) > 200
     or char_length(btrim(coalesce(new.appointment, ''))) not between 1 and 200
     or (new.appointment_at is not null
         and (new.appointment_at < now() - interval '1 day'
              or new.appointment_at > now() + interval '2 years')) then
    raise exception 'booking details are not valid';
  end if;
  perform pg_advisory_xact_lock(hashtext('bookings_anon:' || new.agent_id::text));
  if (select count(*) from public.bookings
       where agent_id = new.agent_id
         and created_at > now() - interval '1 hour') >= 100 then
    raise exception 'too many bookings right now, please try again later'
      using errcode = 'too_many_connections';
  end if;
  return new;
end;
$$;
drop trigger if exists bookings_anon_guard on public.bookings;
create trigger bookings_anon_guard
  before insert on public.bookings
  for each row execute function public.guard_anon_booking();

drop policy if exists bookings_public_insert on public.bookings;
create policy bookings_public_insert on public.bookings
  for insert to anon
  with check (
    status = 'booked'
    and source in ('chat_widget', 'test_call')
    and char_length(btrim(name)) between 1 and 120
    and (phone is null or char_length(btrim(phone)) <= 32)
    and char_length(service) <= 200
    and char_length(btrim(appointment)) between 1 and 200
    and exists (
      select 1 from public.agents a
      where a.id = agent_id
        and a.status = 'active'
        and a.seller_id = seller_id
        and a.client_id = client_id
        and public.seller_is_live(a.seller_id)
    )
  );

-- Public call insert: capped transcript/summary/duration + hourly cap.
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
  v_transcript jsonb := coalesce(p_transcript, '[]'::jsonb);
begin
  if jsonb_typeof(v_transcript) <> 'array'
     or jsonb_array_length(v_transcript) > 100
     or octet_length(v_transcript::text) > 65536
     or char_length(coalesce(p_summary, '')) > 2000
     or char_length(btrim(coalesce(p_caller_number, ''))) > 32
     or coalesce(p_duration_sec, 0) not between 0 and 14400 then
    return false;
  end if;
  select seller_id into v_seller_id from public.agents
   where id = p_agent_id and status = 'active' and client_id = p_client_id
     and public.seller_is_live(seller_id);
  if v_seller_id is null then
    return false;
  end if;
  if coalesce(auth.role(), 'anon') = 'anon'
     and not public._agent_counter_hit(p_agent_id, 'public_call', 60) then
    return false;
  end if;
  insert into public.calls (seller_id, client_id, agent_id, caller_number, summary, transcript, duration_sec, outcome)
  values (v_seller_id, p_client_id, p_agent_id,
          nullif(left(btrim(coalesce(p_caller_number, '')), 32), ''),
          left(p_summary, 2000), v_transcript,
          greatest(least(coalesce(p_duration_sec, 0), 14400), 0), 'test_call');
  return true;
end;
$$;
revoke execute on function public.insert_public_call(uuid, uuid, text, text, jsonb, int) from public;
grant execute on function public.insert_public_call(uuid, uuid, text, text, jsonb, int) to anon, authenticated;

-- Public chat insert: delta16 caps kept; a NEW anon session also
-- counts against the durable hourly ceiling (updates to an existing
-- session do not, so a long honest chat is never cut off mid-way).
create or replace function public.insert_public_chat(
  p_agent_id uuid,
  p_session_id uuid,
  p_messages jsonb
)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_seller_id uuid;
  v_client_id uuid;
  v_clean jsonb;
  v_written int;
begin
  if p_agent_id is null or p_session_id is null then
    return false;
  end if;
  if p_messages is null
     or jsonb_typeof(p_messages) <> 'array'
     or jsonb_array_length(p_messages) < 1
     or jsonb_array_length(p_messages) > 100
     or octet_length(p_messages::text) > 65536 then
    return false;
  end if;

  select jsonb_agg(
           jsonb_build_object(
             'role', elem ->> 'role',
             'text', elem ->> 'text',
             'at', coalesce(nullif(left(elem ->> 'at', 40), ''), '')
           )
           order by ord
         )
    into v_clean
    from jsonb_array_elements(p_messages) with ordinality as t(elem, ord)
   where jsonb_typeof(elem) = 'object'
     and elem ->> 'role' in ('user', 'agent')
     and jsonb_typeof(elem -> 'text') = 'string'
     and char_length(elem ->> 'text') between 1 and 2000;

  if v_clean is null
     or jsonb_array_length(v_clean) <> jsonb_array_length(p_messages)
     or not exists (
       select 1 from jsonb_array_elements(v_clean) as e
        where e ->> 'role' = 'user'
     ) then
    return false;
  end if;

  select seller_id, client_id into v_seller_id, v_client_id
    from public.agents
   where id = p_agent_id
     and (
       (status = 'active' and public.seller_is_live(seller_id))
       or seller_id = public.my_seller_id()
     );
  if v_seller_id is null then
    return false;
  end if;

  if coalesce(auth.role(), 'anon') = 'anon'
     and not exists (select 1 from public.chats where id = p_session_id)
     and not public._agent_counter_hit(p_agent_id, 'public_chat', 120) then
    return false;
  end if;

  insert into public.chats (id, seller_id, client_id, agent_id, messages)
  values (p_session_id, v_seller_id, v_client_id, p_agent_id, v_clean)
  on conflict (id) do update
     set messages = excluded.messages
   where public.chats.agent_id = excluded.agent_id
     and jsonb_array_length(excluded.messages)
         >= jsonb_array_length(public.chats.messages);

  get diagnostics v_written = row_count;
  return v_written > 0;
end;
$$;
revoke execute on function public.insert_public_chat(uuid, uuid, jsonb) from public;
grant execute on function public.insert_public_chat(uuid, uuid, jsonb) to anon, authenticated;

-- Chat counter: anon increments are durably capped per agent/hour.
-- Over the cap the current count is returned unchanged (the chat
-- itself still works; only the public counter stops inflating).
create or replace function public.increment_agent_chats(p_agent_id uuid)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  v_count int;
begin
  if coalesce(auth.role(), 'anon') = 'anon'
     and not public._agent_counter_hit(p_agent_id, 'chat_counter', 120) then
    select chats_count into v_count from public.agents where id = p_agent_id;
    if v_count is null then
      raise exception 'agent not found or not active';
    end if;
    return v_count;
  end if;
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

-- ---------- 2) Receipt storage: path + mime ----------
insert into storage.buckets (id, name, public)
values ('payment-proofs', 'payment-proofs', false)
on conflict (id) do nothing;
update storage.buckets
   set file_size_limit = 10485760,
       allowed_mime_types = array[
         'image/jpeg', 'image/png', 'image/webp', 'image/gif',
         'application/pdf'
       ]
 where id = 'payment-proofs';

drop policy if exists payment_proofs_public_insert on storage.objects;
create policy payment_proofs_public_insert on storage.objects
  for insert to anon
  with check (
    bucket_id = 'payment-proofs'
    and name ~ '^receipts/[A-Za-z0-9][A-Za-z0-9._-]{0,179}$'
    and name not like '%..%'
  );
drop policy if exists payment_proofs_auth_insert on storage.objects;
create policy payment_proofs_auth_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'payment-proofs'
    and name ~ '^receipts/[A-Za-z0-9][A-Za-z0-9._-]{0,179}$'
    and name not like '%..%'
  );

-- ---------- 3) Promo: bounded validate + release on reject/refund ----------
create or replace function public.validate_promo(p_code text)
returns int
language sql stable security definer set search_path = public
as $$
  select percent_off from public.promo_codes
   where active = true
     and percent_off between 1 and 100
     and length(btrim(coalesce(p_code, ''))) between 1 and 64
     and upper(code) = upper(btrim(p_code))
     and (expires_at is null or expires_at > now())
     and (max_uses is null or used_count < max_uses)
   limit 1;
$$;
revoke execute on function public.validate_promo(text) from public;
grant execute on function public.validate_promo(text) to anon, authenticated;

-- The insert guard (delta20) consumes one promo use. When the owner
-- rejects the request — or a verified payment is refunded — that use
-- is released exactly once (status transition guard). Re-pending a
-- rejected request re-consumes a use, respecting max_uses.
create or replace function public.guard_payment_request_promo_release()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_promo_id uuid;
begin
  if old.promo_code is null or btrim(old.promo_code) = '' then
    return new;
  end if;
  if old.status in ('pending', 'verified')
     and new.status in ('rejected', 'refunded') then
    update public.promo_codes
       set used_count = greatest(used_count - 1, 0)
     where upper(code) = upper(btrim(old.promo_code));
  elsif old.status in ('rejected', 'refunded') and new.status = 'pending' then
    select id into v_promo_id from public.promo_codes
     where upper(code) = upper(btrim(old.promo_code)) and active = true
       and (expires_at is null or expires_at > now());
    if v_promo_id is null then
      raise exception 'This promo code is not valid.';
    end if;
    update public.promo_codes
       set used_count = used_count + 1
     where id = v_promo_id
       and (max_uses is null or used_count < max_uses);
    if not found then
      raise exception 'This promo code has reached its usage limit.';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists payment_requests_promo_release on public.payment_requests;
create trigger payment_requests_promo_release
  before update of status on public.payment_requests
  for each row execute function public.guard_payment_request_promo_release();

-- Payment-request insert guard: delta20 body + receipt path/mime/size
-- re-checks + bounded promo code. Everything else is identical.
create or replace function public.guard_payment_request_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_fee int;
  v_pct int;
  v_email text;
  v_promo_id uuid;
  v_mime text;
  v_size bigint;
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  new.status := 'pending';
  new.note := null;
  new.whatsapp_notified_at := null;
  new.stripe_reference := null;
  new.stripe_session_id := null;
  new.refunded_at := null;
  new.disputed_at := null;
  new.name := trim(coalesce(new.name, ''));
  v_email := lower(trim(coalesce(new.email, '')));
  new.email := v_email;
  new.phone := trim(coalesce(new.phone, ''));
  if length(new.name) not between 1 and 120
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or length(v_email) > 254
     or length(new.phone) > 32
     or length(regexp_replace(new.phone, '\D', '', 'g')) < 10 then
    raise exception 'Please enter a valid name, email and phone number.';
  end if;

  perform pg_advisory_xact_lock(hashtext('payment_request:' || v_email));
  if exists (
    select 1 from public.payment_requests
     where lower(email) = v_email and status = 'pending'
  ) then
    raise exception 'A payment request for this email is already pending verification. Please wait for approval, or message us on WhatsApp if you need to change it.'
      using errcode = 'unique_violation';
  end if;

  if new.referrer_seller_id is not null and not exists (
    select 1 from public.sellers s
     where s.id = new.referrer_seller_id
       and s.status = 'active'
       and lower(s.email) <> v_email
  ) then
    new.referrer_seller_id := null;
  end if;

  select case
           when founding_fee_pkr between 1 and 5000 then founding_fee_pkr
           when yearly_fee_pkr between 1 and 5000 then yearly_fee_pkr
           else 249
         end
    into v_fee
    from public.platform_settings where id = 1;
  v_fee := coalesce(v_fee, 249);

  if new.promo_code is not null and trim(new.promo_code) <> '' then
    if length(trim(new.promo_code)) > 64 then
      raise exception 'This promo code is not valid.';
    end if;
    select id, percent_off into v_promo_id, v_pct
      from public.promo_codes
     where upper(code) = upper(trim(new.promo_code)) and active = true
       and percent_off between 1 and 100
       and (expires_at is null or expires_at > now());
    if v_pct is null then
      raise exception 'This promo code is not valid.';
    end if;
    update public.promo_codes
       set used_count = used_count + 1
     where id = v_promo_id
       and (max_uses is null or used_count < max_uses);
    if not found then
      raise exception 'This promo code has reached its usage limit.';
    end if;
    new.promo_code := upper(trim(new.promo_code));
    new.discount_percent := v_pct;
  else
    new.promo_code := null;
    new.discount_percent := null;
    v_pct := 0;
  end if;
  new.amount_pkr := round(v_fee * (100 - coalesce(v_pct, 0)) / 100.0)::int;

  if new.amount_pkr > 0 or nullif(btrim(coalesce(new.receipt_path, '')), '') is not null then
    if new.receipt_path is null
       or new.receipt_path !~ '^receipts/[A-Za-z0-9][A-Za-z0-9._-]{0,179}$'
       or new.receipt_path like '%..%' then
      raise exception 'A payment receipt upload is required.';
    end if;
    perform pg_advisory_xact_lock(hashtext('payment_receipt:' || new.receipt_path));
    select o.metadata ->> 'mimetype',
           nullif(o.metadata ->> 'size', '')::bigint
      into v_mime, v_size
      from storage.objects o
     where o.bucket_id = 'payment-proofs' and o.name = new.receipt_path;
    if not found then
      raise exception 'A payment receipt upload is required.';
    end if;
    -- Mime/size are recorded by the storage API; when present they
    -- must be a receipt image/PDF within the 10 MB bucket cap. (The
    -- bucket allowed_mime_types list is the first line of defence.)
    if v_mime is not null
       and v_mime not in ('image/jpeg', 'image/png', 'image/webp', 'image/gif', 'application/pdf') then
      raise exception 'Please upload your receipt as an image or PDF.';
    end if;
    if v_size is not null and (v_size <= 0 or v_size > 10485760) then
      raise exception 'Receipt file is too large. Please upload a file under 10 MB.';
    end if;
    if exists (
      select 1 from public.payment_requests where receipt_path = new.receipt_path
    ) then
      raise exception 'This receipt has already been submitted. Please upload the receipt for this payment.';
    end if;
  else
    new.receipt_path := null;
  end if;
  return new;
end;
$$;
drop trigger if exists payment_requests_insert_guard on public.payment_requests;
create trigger payment_requests_insert_guard
  before insert on public.payment_requests
  for each row execute function public.guard_payment_request_insert();

-- ---------- 4) Payment link: hide pay details unless payable ----------
create or replace function public.get_payment_link(p_token text)
returns table (
  token text, label text, amount_pkr int, method text, status text,
  business_name text, pay_jazzcash text, pay_easypaisa text,
  pay_bank_name text, pay_account_title text, pay_account_number text
)
language plpgsql security definer set search_path = public
as $$
begin
  if p_token is null or length(p_token) not between 8 and 200 then
    return;
  end if;
  return query
  select l.token, l.label, l.amount_pkr, l.method,
         case
           when l.status = 'active'
                and l.expires_at is not null and l.expires_at <= now()
             then 'expired'
           else l.status
         end,
         coalesce(c.business_name, 'Your seller'),
         -- Pay details only while the link can actually be paid:
         -- active + unexpired + seller live. A cancelled/paid/
         -- refunded/disputed/expired link (or a suspended seller)
         -- never exposes bank/JazzCash/Easypaisa details again.
         case when payable then b.pay_jazzcash end,
         case when payable then b.pay_easypaisa end,
         case when payable then b.pay_bank_name end,
         case when payable then b.pay_account_title end,
         case when payable then b.pay_account_number end
    from public.payment_links l
    left join public.clients c on c.id = l.client_id
    left join public.seller_branding b on b.seller_id = l.seller_id
    cross join lateral (
      select (l.status = 'active'
              and (l.expires_at is null or l.expires_at > now())
              and (l.seller_id is null or public.seller_is_live(l.seller_id))
             ) as payable
    ) p
   where l.token = p_token;
end;
$$;
revoke execute on function public.get_payment_link(text) from public;
grant execute on function public.get_payment_link(text) to anon, authenticated;

create or replace function public.confirm_payment_link(p_token text, p_reference text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_token is null or length(p_token) not between 8 and 200
     or length(coalesce(p_reference, '')) > 200 then
    return false;
  end if;
  update public.payment_links l
     set status = 'paid',
         reference = nullif(left(btrim(coalesce(p_reference, '')), 200), ''),
         paid_at = now()
   where l.token = p_token
     and l.status = 'active'
     and (l.expires_at is null or l.expires_at > now())
     and (l.seller_id is null or public.seller_is_live(l.seller_id))
  returning l.id into v_id;
  return v_id is not null;
end;
$$;
revoke execute on function public.confirm_payment_link(text, text) from public;
grant execute on function public.confirm_payment_link(text, text) to anon, authenticated;

-- ---------- 5) Subscription evidence: verified invoice, 1:1 ----------
-- Replaces the delta20 guard. A client_agent insert now needs a Paid
-- invoice (the seller-verified payment record) tied to a paid monthly
-- payment link for this seller+client at this amount, and that
-- invoice is consumed: evidence_invoice_id is unique, so the same
-- verified payment can never back two subscription periods.
create or replace function public.guard_subscription_money()
returns trigger
language plpgsql set search_path = public
as $$
declare
  v_invoice_id uuid;
begin
  if current_user not in ('anon', 'authenticated') then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if public.is_platform_admin() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op <> 'INSERT' then
    raise exception 'subscription records cannot be changed directly';
  end if;
  if new.kind <> 'client_agent' then
    raise exception 'platform subscriptions are managed by the platform owner';
  end if;
  if new.client_id is null or not exists (
    select 1 from public.clients c
     where c.id = new.client_id and c.seller_id = new.seller_id
  ) then
    raise exception 'subscription client does not belong to this seller';
  end if;

  -- Serialise evidence selection per seller+client so two parallel
  -- inserts cannot pick the same invoice (the unique index is the
  -- backstop either way).
  perform pg_advisory_xact_lock(
    hashtext('subscription_evidence:' || new.seller_id::text || ':' || new.client_id::text));

  select i.id into v_invoice_id
    from public.invoices i
    join public.payment_links l on l.id = i.link_id
    join public.clients c on c.id = i.client_id
   where i.seller_id = new.seller_id
     and i.client_id = new.client_id
     and i.status = 'paid'
     and i.amount_pkr = new.amount_pkr
     and l.seller_id = new.seller_id
     and l.client_id = new.client_id
     and l.status = 'paid'
     and l.amount_pkr = new.amount_pkr
     and (l.label ~* '\mmonth(ly)?\M'
          or (c.monthly_price_pkr > 0 and l.amount_pkr = c.monthly_price_pkr))
     and (new.evidence_invoice_id is null or i.id = new.evidence_invoice_id)
     and not exists (
       select 1 from public.subscriptions s
        where s.evidence_invoice_id = i.id
     )
   order by i.created_at asc
   limit 1;
  if v_invoice_id is null then
    raise exception 'a client subscription needs a verified paid invoice for a monthly payment link as evidence, and each invoice backs one subscription only';
  end if;
  new.evidence_invoice_id := v_invoice_id;
  new.status := 'active';
  return new;
end;
$$;
drop trigger if exists subscriptions_money_guard on public.subscriptions;
create trigger subscriptions_money_guard
  before insert or update or delete on public.subscriptions
  for each row execute function public.guard_subscription_money();

-- ---------- 6) Custom domain: normalised + unique ----------
create or replace function public.guard_seller_domain_normalise()
returns trigger
language plpgsql set search_path = public
as $$
declare
  v_domain text;
begin
  v_domain := lower(btrim(coalesce(new.custom_domain, '')));
  v_domain := regexp_replace(v_domain, '^https?://', '');
  v_domain := split_part(v_domain, '/', 1);
  v_domain := regexp_replace(v_domain, '^www\.', '');
  v_domain := regexp_replace(v_domain, '\.$', '');
  new.custom_domain := nullif(v_domain, '');
  return new;
end;
$$;
drop trigger if exists seller_branding_domain_normalise on public.seller_branding;
create trigger seller_branding_domain_normalise
  before insert or update of custom_domain on public.seller_branding
  for each row execute function public.guard_seller_domain_normalise();

-- One seller per domain. Skipped with a NOTICE if duplicates already
-- exist; clear the extras, then re-run this delta.
do $$
begin
  create unique index if not exists seller_branding_custom_domain_unique
    on public.seller_branding (
      regexp_replace(
        regexp_replace(lower(btrim(custom_domain)), '^www\.', ''),
        '\.$', '')
    )
    where custom_domain is not null and btrim(custom_domain) <> '';
exception when unique_violation then
  raise notice 'seller_branding_custom_domain_unique not created: duplicate custom domains exist. Remove the extras, then re-run delta21.';
end;
$$;

-- ---------- 7) RLS: live-seller client reads + announcements ----------
drop policy if exists usage_client_read on public.usage_events;
create policy usage_client_read on public.usage_events
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

drop policy if exists bookings_client_read on public.bookings;
create policy bookings_client_read on public.bookings
  for select to authenticated
  using (client_id = public.my_client_id() and public.seller_is_live(seller_id));

-- Announcements: signed-in SELLER (any status — an expired seller may
-- still need the renewal notice) or platform admin. A client login or
-- a random authenticated account reads nothing.
drop policy if exists announcements_authenticated_read on public.announcements;
create policy announcements_authenticated_read on public.announcements
  for select to authenticated
  using (
    active
    and (expires_at is null or expires_at > now())
    and (
      public.is_platform_admin()
      or exists (select 1 from public.sellers s where s.user_id = auth.uid())
    )
  );

-- ---------- 8) Stripe activation (service role only) ----------
-- Called by stripe-webhook after signature + livemode + amount checks.
-- One transaction: claim pending -> verified, create/extend the
-- seller by 365 days from the later of now/current expiry, record
-- the seller_platform subscription, write the audit row. A replay
-- (request already verified with the same reference) returns
-- already_verified and extends nothing twice.
create or replace function public.activate_seller_from_payment_request(
  p_payment_request_id uuid,
  p_reference text,
  p_session_id text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_req public.payment_requests%rowtype;
  v_seller_id uuid;
  v_existing_expiry timestamptz;
  v_existing_phone text;
  v_base timestamptz;
  v_new_expiry timestamptz;
  v_now timestamptz := now();
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and session_user not in ('postgres', 'service_role', 'supabase_admin') then
    raise exception 'not_authorized';
  end if;

  select * into v_req from public.payment_requests
   where id = p_payment_request_id
   for update;
  if not found then
    return jsonb_build_object('status', 'not_found');
  end if;
  if v_req.status = 'verified' then
    return jsonb_build_object(
      'status', 'already_verified',
      'payment_request_id', v_req.id);
  end if;
  if v_req.status <> 'pending' then
    return jsonb_build_object(
      'status', 'not_pending', 'payment_status', v_req.status);
  end if;

  update public.payment_requests
     set status = 'verified',
         stripe_reference = nullif(btrim(coalesce(p_reference, '')), ''),
         stripe_session_id = nullif(btrim(coalesce(p_session_id, '')), '')
   where id = v_req.id;

  select id, expires_at, phone
    into v_seller_id, v_existing_expiry, v_existing_phone
    from public.sellers
   where lower(email) = lower(btrim(v_req.email))
   order by created_at asc
   limit 1
   for update;

  v_base := greatest(coalesce(v_existing_expiry, v_now), v_now);
  v_new_expiry := v_base + interval '365 days';

  if v_seller_id is null then
    insert into public.sellers (name, email, phone, status, user_id, paid_at, expires_at)
    values (
      btrim(v_req.name),
      lower(btrim(v_req.email)),
      nullif(btrim(coalesce(v_req.phone, '')), ''),
      'active', null, v_now, v_new_expiry
    )
    returning id into v_seller_id;
  else
    update public.sellers
       set status = 'active',
           paid_at = v_now,
           expires_at = v_new_expiry,
           phone = coalesce(nullif(btrim(coalesce(v_existing_phone, '')), ''),
                            nullif(btrim(coalesce(v_req.phone, '')), ''))
     where id = v_seller_id;
  end if;

  -- Subscription record for the paid year (dedupe on period end, same
  -- rule as the owner verify flow).
  if not exists (
    select 1 from public.subscriptions
     where seller_id = v_seller_id
       and kind = 'seller_platform'
       and client_id is null
       and period_end = v_new_expiry::date
  ) then
    insert into public.subscriptions
      (seller_id, client_id, kind, amount_pkr, period_start, period_end, status)
    values (
      v_seller_id, null, 'seller_platform', v_req.amount_pkr,
      v_base::date, v_new_expiry::date, 'active'
    );
  end if;

  -- Referral: same rule as owner verify (rate may be 0 = record only).
  if v_req.referrer_seller_id is not null
     and v_req.referrer_seller_id <> v_seller_id
     and exists (select 1 from public.sellers where id = v_req.referrer_seller_id) then
    insert into public.referrals
      (referrer_seller_id, referred_email, referred_seller_id, status, commission_pkr)
    select v_req.referrer_seller_id,
           lower(btrim(v_req.email)),
           v_seller_id,
           'paid',
           round(v_req.amount_pkr * coalesce(
             (select least(100, greatest(0, affiliate_commission_percent))
                from public.platform_settings where id = 1), 0) / 100.0)::int
     where not exists (
       select 1 from public.referrals
        where referrer_seller_id = v_req.referrer_seller_id
          and referred_seller_id = v_seller_id
     );
    update public.referrals
       set status = 'paid'
     where referrer_seller_id = v_req.referrer_seller_id
       and referred_seller_id = v_seller_id
       and status <> 'paid';
  end if;

  insert into public.owner_audit_log
    (actor_user_id, action, target_type, target_id, detail)
  values (
    null, 'verify_payment', 'payment_request', v_req.id::text,
    'Stripe card payment verified for ' || lower(btrim(v_req.email))
      || ' ($' || v_req.amount_pkr::text || ') — access to '
      || to_char(v_new_expiry, 'YYYY-MM-DD')
  );

  return jsonb_build_object(
    'status', 'activated',
    'payment_request_id', v_req.id,
    'seller_id', v_seller_id,
    'expires_at', v_new_expiry);
end;
$$;
revoke execute on function public.activate_seller_from_payment_request(uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.activate_seller_from_payment_request(uuid, text, text)
  to service_role;
