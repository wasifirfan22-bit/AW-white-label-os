-- ============ DELTA #15 — checkout integrity + cross-tenant client guard ============
-- Run AFTER delta14. Idempotent; safe to re-run. No data is deleted or
-- rewritten: existing rows are untouched, only new inserts/updates are
-- guarded. Until this is run the app keeps working exactly as before
-- (client-sent amount), so there is no broken window — but the protections
-- below only exist once it has run.
--
-- Gaps closed:
--   1. payment_requests amount/discount/promo were client-trusted: the anon
--      insert policy only checked status='pending', so a direct API insert
--      could claim amount 1, a 100% discount, a made-up promo code, any
--      referrer, or no receipt at all, and the owner would verify against
--      those invented numbers. A BEFORE INSERT trigger now derives the
--      amount server-side from platform_settings (same rule as the app:
--      founding fee, else yearly fee, each only if a sane USD value
--      1..5000, else the $249 seed) minus the real active promo percent.
--   2. Duplicate pending requests: the same email could spam unlimited
--      pending rows. The trigger serialises per email and rejects a second
--      pending row; a partial unique index backs it up (creation is
--      skipped with a notice if old duplicate pending rows already exist —
--      the trigger still blocks new duplicates; reject the extras in the
--      owner dashboard and re-run to get the index).
--   3. A signed-in buyer could not check out at all: payment_requests and
--      the receipt bucket only had anon insert policies, so an existing
--      seller renewing while logged in was rejected by RLS. Authenticated
--      insert is now allowed (the trigger still derives every amount).
--   4. Cross-tenant client_id: agents/leads/bookings policies only check
--      seller_id = me, so a seller could attach an agent/lead/booking to
--      ANOTHER seller's client (that client's portal would then see the
--      agent). A trigger enforces client belongs to seller, and for
--      leads/bookings that agent (and booking lead) belong to the same
--      seller+client. Public anon lead/booking inserts already matched
--      the agent (delta14); this covers the authenticated path too.
--   5. Receipt bucket capped at 10 MB server-side (the UI already says
--      10 MB; direct API uploads were uncapped).

-- ---------- 1+2) payment_requests insert guard ----------
create or replace function public.guard_payment_request_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_fee int;
  v_pct int;
  v_email text;
begin
  -- Service role / SQL editor / security-definer RPCs are owner paths.
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

  -- A public checkout insert is always a fresh pending request.
  new.status := 'pending';
  new.note := null;
  new.whatsapp_notified_at := null;
  new.name := trim(coalesce(new.name, ''));
  v_email := lower(trim(coalesce(new.email, '')));
  new.email := v_email;
  new.phone := trim(coalesce(new.phone, ''));
  if length(new.name) = 0
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
     or length(regexp_replace(new.phone, '\D', '', 'g')) < 10 then
    raise exception 'Please enter a valid name, email and phone number.';
  end if;

  -- One pending request per email (serialised so two simultaneous
  -- submits cannot both pass the check).
  perform pg_advisory_xact_lock(hashtext('payment_request:' || v_email));
  if exists (
    select 1 from public.payment_requests
     where lower(email) = v_email and status = 'pending'
  ) then
    raise exception 'A payment request for this email is already pending verification. Please wait for approval, or message us on WhatsApp if you need to change it.'
      using errcode = 'unique_violation';
  end if;

  -- The receipt must be a real uploaded file in the private bucket, and
  -- one receipt file backs exactly one request (no reusing someone
  -- else's receipt path).
  if new.receipt_path is null or new.receipt_path not like 'receipts/%' then
    raise exception 'A payment receipt upload is required.';
  end if;
  perform pg_advisory_xact_lock(hashtext('payment_receipt:' || new.receipt_path));
  if not exists (
    select 1 from storage.objects o
     where o.bucket_id = 'payment-proofs' and o.name = new.receipt_path
  ) then
    raise exception 'A payment receipt upload is required.';
  end if;
  if exists (
    select 1 from public.payment_requests where receipt_path = new.receipt_path
  ) then
    raise exception 'This receipt has already been submitted. Please upload the receipt for this payment.';
  end if;

  -- Referrer must be a real, active seller and not the buyer themselves;
  -- a bad ref never blocks checkout, it is simply dropped.
  if new.referrer_seller_id is not null and not exists (
    select 1 from public.sellers s
     where s.id = new.referrer_seller_id
       and s.status = 'active'
       and lower(s.email) <> v_email
  ) then
    new.referrer_seller_id := null;
  end if;

  -- Amount is derived here, never trusted from the client. Fee rule
  -- mirrors effectiveYearlyFee in the app (USD only, $249 seed).
  select case
           when founding_fee_pkr between 1 and 5000 then founding_fee_pkr
           when yearly_fee_pkr between 1 and 5000 then yearly_fee_pkr
           else 249
         end
    into v_fee
    from public.platform_settings where id = 1;
  v_fee := coalesce(v_fee, 249);

  if new.promo_code is not null and trim(new.promo_code) <> '' then
    select percent_off into v_pct
      from public.promo_codes
     where upper(code) = upper(trim(new.promo_code)) and active = true;
    if v_pct is null then
      raise exception 'This promo code is not valid.';
    end if;
    new.promo_code := upper(trim(new.promo_code));
    new.discount_percent := v_pct;
  else
    new.promo_code := null;
    new.discount_percent := null;
    v_pct := 0;
  end if;
  new.amount_pkr := round(v_fee * (100 - coalesce(v_pct, 0)) / 100.0)::int;
  return new;
end;
$$;
drop trigger if exists payment_requests_insert_guard on public.payment_requests;
create trigger payment_requests_insert_guard
  before insert on public.payment_requests
  for each row execute function public.guard_payment_request_insert();

-- Backstop for the one-pending-per-email rule. If old duplicate pending
-- rows already exist the index cannot be built yet: say so instead of
-- failing the whole delta (the trigger above still blocks new dupes).
do $$
begin
  create unique index if not exists payment_requests_one_pending_per_email
    on public.payment_requests (lower(email))
    where status = 'pending';
exception when unique_violation then
  raise notice 'payment_requests_one_pending_per_email not created: duplicate pending rows already exist. Reject the extras in the owner dashboard, then re-run delta15.';
end;
$$;

-- ---------- 3) signed-in buyers can check out too ----------
drop policy if exists payment_requests_auth_insert on public.payment_requests;
create policy payment_requests_auth_insert on public.payment_requests
  for insert to authenticated
  with check (status = 'pending');

drop policy if exists payment_proofs_auth_insert on storage.objects;
create policy payment_proofs_auth_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'payment-proofs');

-- ---------- 5) receipt size cap matches the UI promise ----------
update storage.buckets
   set file_size_limit = 10485760
 where id = 'payment-proofs';

-- ---------- 4) cross-tenant client ownership (agents/leads/bookings) ----------
-- Invariant for everyone, admin included: the client must belong to the
-- row's seller; a lead/booking agent (and a booking's lead) must belong
-- to that same seller+client. Legacy mismatched rows, if any, are not
-- rewritten — but updating one will fail until it is pointed at the
-- right client, which is the honest signal.
create or replace function public.guard_client_ownership()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not exists (
    select 1 from public.clients c
     where c.id = new.client_id and c.seller_id = new.seller_id
  ) then
    raise exception 'client does not belong to this seller';
  end if;
  if tg_table_name in ('leads', 'bookings') then
    if new.agent_id is not null and not exists (
      select 1 from public.agents a
       where a.id = new.agent_id
         and a.seller_id = new.seller_id
         and a.client_id = new.client_id
    ) then
      raise exception 'agent does not belong to this seller and client';
    end if;
  end if;
  if tg_table_name = 'bookings' then
    if new.lead_id is not null and not exists (
      select 1 from public.leads l
       where l.id = new.lead_id
         and l.seller_id = new.seller_id
         and l.client_id = new.client_id
    ) then
      raise exception 'lead does not belong to this seller and client';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists agents_client_ownership_guard on public.agents;
create trigger agents_client_ownership_guard
  before insert or update on public.agents
  for each row execute function public.guard_client_ownership();
drop trigger if exists leads_client_ownership_guard on public.leads;
create trigger leads_client_ownership_guard
  before insert or update on public.leads
  for each row execute function public.guard_client_ownership();
drop trigger if exists bookings_client_ownership_guard on public.bookings;
create trigger bookings_client_ownership_guard
  before insert or update on public.bookings
  for each row execute function public.guard_client_ownership();
