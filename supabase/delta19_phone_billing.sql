-- ============ DELTA #19 — Phone billing: wallet + per-minute usage (2026-12-13) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- -> SQL Editor -> paste this whole file -> Run. That project only,
-- after DELTA #10/#12. Do NOT run from the app, and do not run it in
-- the Barerah or SehatPoint projects. Run this BEFORE redeploying the
-- telephony-webhook / create-checkout / stripe-webhook functions.
--
-- MODEL (reference-style): a seller tops up a USD wallet, buys a phone
-- number once (monthly rent debited from the wallet), then pays per
-- billed minute for calls and per SMS. The owner sets base rates
-- (phone_rates); each seller sets what they charge their own clients
-- (seller_phone_pricing: explicit client rate or a markup percent).
--
-- HONESTY / SECURITY:
-- * Money moves ONLY through the SECURITY DEFINER RPCs below, called
--   by the service role (Edge Functions) or the platform admin.
--   Sellers can READ their own wallet/transactions; they have no
--   insert/update/delete grant on wallets, wallet_transactions,
--   phone_numbers or usage_events, so a seller cannot self-credit,
--   fake a balance, or self-activate a number from the app/API.
-- * buy_number_record is called server-side ONLY after the provider
--   confirms a real purchase; it debits the first month's rent in the
--   same transaction. No provider keys = no purchase = no number row.
-- * Every money movement carries a unique idempotency_key, so a
--   replayed webhook can never double-credit or double-charge.
-- * Balances are USD cents, never negative (CHECK balance_cents >= 0).
--
-- IDEMPOTENT: yes — safe to re-run. Create-if-not-exists,
-- add-column-if-not-exists, drop-policy-if-exists before create,
-- repeatable grant/revoke, seed rows on-conflict-do-nothing.

-- ---------- 1) Wallets + transactions ----------
create table if not exists public.wallets (
  seller_id uuid primary key references public.sellers (id) on delete cascade,
  balance_cents int not null default 0 check (balance_cents >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  kind text not null check (kind in
    ('topup', 'number_rent', 'call_charge', 'sms_charge', 'refund', 'adjustment')),
  amount_cents int not null check (amount_cents <> 0),
  balance_after_cents int not null check (balance_after_cents >= 0),
  ref_type text,
  ref_id text,
  idempotency_key text not null unique,
  created_at timestamptz not null default now()
);
create index if not exists wallet_transactions_seller_idx
  on public.wallet_transactions (seller_id, created_at desc);

alter table public.wallets enable row level security;
alter table public.wallet_transactions enable row level security;

revoke all on public.wallets from anon, authenticated;
revoke all on public.wallet_transactions from anon, authenticated;
grant select on public.wallets to authenticated;
grant select on public.wallet_transactions to authenticated;

drop policy if exists wallets_read_own on public.wallets;
create policy wallets_read_own on public.wallets
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());

drop policy if exists wallet_transactions_read_own on public.wallet_transactions;
create policy wallet_transactions_read_own on public.wallet_transactions
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());

-- ---------- 2) Owner base rates ----------
-- country_code is the dial code ('+44', '+1', ...); '*' is the default
-- rate used when no country row matches. per_minute_cents is per billed
-- minute (per SMS when direction = 'sms'). number_rent_cents is the
-- monthly rent debited when a number is bought / renewed.
create table if not exists public.phone_rates (
  id uuid primary key default gen_random_uuid(),
  country_code text not null check (country_code = '*' or country_code ~ '^\+[1-9][0-9]{0,4}$'),
  direction text not null check (direction in ('inbound', 'outbound', 'sms')),
  per_minute_cents int not null check (per_minute_cents >= 0),
  number_rent_cents int not null default 500 check (number_rent_cents >= 0),
  active boolean not null default true,
  updated_at timestamptz not null default now(),
  unique (country_code, direction)
);

alter table public.phone_rates enable row level security;
revoke all on public.phone_rates from anon, authenticated;
grant select on public.phone_rates to anon, authenticated;
grant insert, update, delete on public.phone_rates to authenticated;

-- Active rates are public (landing/dashboard price display); only the
-- platform admin may write them.
drop policy if exists phone_rates_read_active on public.phone_rates;
create policy phone_rates_read_active on public.phone_rates
  for select to authenticated
  using (active or public.is_platform_admin());
-- Separate anon policy: anon has no execute grant on
-- is_platform_admin(), so it must not appear in the anon policy.
drop policy if exists phone_rates_read_active_anon on public.phone_rates;
create policy phone_rates_read_active_anon on public.phone_rates
  for select to anon
  using (active);

drop policy if exists phone_rates_admin_insert on public.phone_rates;
create policy phone_rates_admin_insert on public.phone_rates
  for insert to authenticated
  with check (public.is_platform_admin());

drop policy if exists phone_rates_admin_update on public.phone_rates;
create policy phone_rates_admin_update on public.phone_rates
  for update to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

drop policy if exists phone_rates_admin_delete on public.phone_rates;
create policy phone_rates_admin_delete on public.phone_rates
  for delete to authenticated
  using (public.is_platform_admin());

-- Seed defaults (owner edits these in Owner Dashboard -> Settings).
-- Rent $5.00/month matches platform_settings.phone_price_usd seed.
insert into public.phone_rates (country_code, direction, per_minute_cents, number_rent_cents)
values
  ('*', 'inbound', 3, 500),
  ('*', 'outbound', 5, 500),
  ('*', 'sms', 2, 500)
on conflict (country_code, direction) do nothing;

-- ---------- 3) Seller client pricing (markup) ----------
create table if not exists public.seller_phone_pricing (
  seller_id uuid primary key references public.sellers (id) on delete cascade,
  client_per_minute_cents int check (client_per_minute_cents is null or client_per_minute_cents >= 0),
  client_number_rent_cents int check (client_number_rent_cents is null or client_number_rent_cents >= 0),
  markup_percent int check (markup_percent is null or markup_percent between 0 and 1000),
  updated_at timestamptz not null default now()
);

alter table public.seller_phone_pricing enable row level security;
revoke all on public.seller_phone_pricing from anon, authenticated;
grant select, insert, update on public.seller_phone_pricing to authenticated;

drop policy if exists seller_phone_pricing_own on public.seller_phone_pricing;
create policy seller_phone_pricing_own on public.seller_phone_pricing
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());

drop policy if exists seller_phone_pricing_insert_own on public.seller_phone_pricing;
create policy seller_phone_pricing_insert_own on public.seller_phone_pricing
  for insert to authenticated
  with check (seller_id = public.my_seller_id());

drop policy if exists seller_phone_pricing_update_own on public.seller_phone_pricing;
create policy seller_phone_pricing_update_own on public.seller_phone_pricing
  for update to authenticated
  using (seller_id = public.my_seller_id())
  with check (seller_id = public.my_seller_id());

-- ---------- 4) Top-up requests (fixed denominations, server-validated) ----------
-- A seller creates a pending request for one fixed denomination; the
-- amount is never caller-trusted beyond this CHECK. Card payment goes
-- through create-checkout (amount re-derived from this row server-side)
-- and stripe-webhook credits the wallet; manual payment is credited by
-- the owner after verification. Sellers cannot update a request.
create table if not exists public.topup_requests (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  amount_cents int not null check (amount_cents in (1000, 2500, 5000, 10000)),
  method text not null default 'card' check (method in ('card', 'manual')),
  status text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);
create index if not exists topup_requests_seller_idx
  on public.topup_requests (seller_id, created_at desc);

alter table public.topup_requests enable row level security;
revoke all on public.topup_requests from anon, authenticated;
grant select, insert on public.topup_requests to authenticated;

drop policy if exists topup_requests_read_own on public.topup_requests;
create policy topup_requests_read_own on public.topup_requests
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());

drop policy if exists topup_requests_insert_own on public.topup_requests;
create policy topup_requests_insert_own on public.topup_requests
  for insert to authenticated
  with check (seller_id = public.my_seller_id() and status = 'pending' and paid_at is null);

-- ---------- 5) phone_numbers + usage_events extensions ----------
alter table public.phone_numbers add column if not exists provider_sid text;
alter table public.phone_numbers add column if not exists country_code text;
alter table public.phone_numbers add column if not exists monthly_rent_cents int
  check (monthly_rent_cents is null or monthly_rent_cents >= 0);
alter table public.phone_numbers add column if not exists client_rent_cents int
  check (client_rent_cents is null or client_rent_cents >= 0);
alter table public.phone_numbers add column if not exists next_renewal_at timestamptz;
alter table public.phone_numbers add column if not exists billing_status text
  not null default 'setup_pending'
  check (billing_status in ('setup_pending', 'active', 'past_due', 'released'));

alter table public.usage_events add column if not exists call_id uuid
  references public.calls (id) on delete set null;
alter table public.usage_events add column if not exists minutes_billed int
  check (minutes_billed is null or minutes_billed >= 0);
alter table public.usage_events add column if not exists rate_cents int
  check (rate_cents is null or rate_cents >= 0);
alter table public.usage_events add column if not exists cost_cents int
  check (cost_cents is null or cost_cents >= 0);
alter table public.usage_events add column if not exists charge_cents int
  check (charge_cents is null or charge_cents >= 0);
-- One usage row per call: charge_call_usage is idempotent per call.
create unique index if not exists usage_events_call_id_uidx
  on public.usage_events (call_id) where call_id is not null;

-- Sellers/clients may READ numbers and usage, never write them: a
-- number becomes active only via buy_number_record (service role,
-- after a confirmed provider purchase) and usage only via the charge
-- RPCs. This replaces the old FOR ALL seller policies.
revoke all on public.phone_numbers from anon, authenticated;
grant select on public.phone_numbers to authenticated;
drop policy if exists numbers_seller on public.phone_numbers;
drop policy if exists numbers_read_own on public.phone_numbers;
create policy numbers_read_own on public.phone_numbers
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());

revoke all on public.usage_events from anon, authenticated;
grant select on public.usage_events to authenticated;
drop policy if exists usage_seller on public.usage_events;
drop policy if exists usage_read_own on public.usage_events;
create policy usage_read_own on public.usage_events
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());
-- usage_client_read (client reads own usage) is kept from earlier deltas;
-- recreate it here so this file is self-contained.
drop policy if exists usage_client_read on public.usage_events;
create policy usage_client_read on public.usage_events
  for select to authenticated
  using (client_id = public.my_client_id());

-- ---------- 6) Money RPCs (service role / platform admin only) ----------
-- True only for the service role (Edge Functions), the platform admin,
-- or the SQL editor (session_user postgres). A signed-in seller calling
-- these RPCs directly gets 'not_authorized' — no self-credit, ever.
create or replace function public._phone_billing_authorized()
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(auth.role() = 'service_role', false)
      or public.is_platform_admin()
      or session_user in ('postgres', 'service_role', 'supabase_admin');
$$;
revoke execute on function public._phone_billing_authorized() from public, anon, authenticated;

-- Internal atomic wallet movement: row-locks the wallet, applies the
-- signed amount, writes the ledger row. Idempotency: an existing key
-- returns the original transaction unchanged. Raises
-- 'insufficient_balance' when a debit exceeds the balance.
create or replace function public._wallet_apply(
  p_seller_id uuid,
  p_amount_cents int,
  p_kind text,
  p_ref_type text,
  p_ref_id text,
  p_idempotency_key text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_existing public.wallet_transactions%rowtype;
  v_balance int;
  v_txn_id uuid;
begin
  if p_amount_cents = 0 then
    raise exception 'amount_must_not_be_zero';
  end if;
  if p_idempotency_key is null or btrim(p_idempotency_key) = '' then
    raise exception 'idempotency_key_required';
  end if;

  select * into v_existing from public.wallet_transactions
   where idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object(
      'status', 'already_applied',
      'transaction_id', v_existing.id,
      'balance_cents', v_existing.balance_after_cents);
  end if;

  insert into public.wallets (seller_id) values (p_seller_id)
  on conflict (seller_id) do nothing;

  select balance_cents into v_balance from public.wallets
   where seller_id = p_seller_id for update;

  if v_balance + p_amount_cents < 0 then
    raise exception 'insufficient_balance';
  end if;

  update public.wallets
     set balance_cents = v_balance + p_amount_cents, updated_at = now()
   where seller_id = p_seller_id;

  insert into public.wallet_transactions
    (seller_id, kind, amount_cents, balance_after_cents, ref_type, ref_id, idempotency_key)
  values
    (p_seller_id, p_kind, p_amount_cents, v_balance + p_amount_cents,
     p_ref_type, p_ref_id, p_idempotency_key)
  returning id into v_txn_id;

  return jsonb_build_object(
    'status', 'applied',
    'transaction_id', v_txn_id,
    'balance_cents', v_balance + p_amount_cents);
end;
$$;
revoke execute on function public._wallet_apply(uuid, int, text, text, text, text)
  from public, anon, authenticated;

-- Credit a wallet (paid top-up / refund / owner adjustment).
create or replace function public.wallet_topup_credit(
  p_seller_id uuid,
  p_amount_cents int,
  p_ref_type text default 'topup_request',
  p_ref_id text default null,
  p_idempotency_key text default null,
  p_kind text default 'topup'
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public._phone_billing_authorized() then
    raise exception 'not_authorized';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'amount_must_be_positive';
  end if;
  if p_kind not in ('topup', 'refund', 'adjustment') then
    raise exception 'invalid_credit_kind';
  end if;
  return public._wallet_apply(
    p_seller_id, p_amount_cents, p_kind, p_ref_type, p_ref_id,
    coalesce(nullif(btrim(p_idempotency_key), ''),
             'credit:' || p_seller_id::text || ':' || coalesce(p_ref_id, gen_random_uuid()::text)));
end;
$$;
revoke execute on function public.wallet_topup_credit(uuid, int, text, text, text, text)
  from public, anon;
grant execute on function public.wallet_topup_credit(uuid, int, text, text, text, text)
  to authenticated;

-- Debit a wallet (number rent / call / SMS). Raises
-- 'insufficient_balance' instead of ever going negative.
create or replace function public.wallet_debit(
  p_seller_id uuid,
  p_amount_cents int,
  p_kind text,
  p_ref_type text default null,
  p_ref_id text default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
begin
  if not public._phone_billing_authorized() then
    raise exception 'not_authorized';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 then
    raise exception 'amount_must_be_positive';
  end if;
  if p_kind not in ('number_rent', 'call_charge', 'sms_charge', 'adjustment') then
    raise exception 'invalid_debit_kind';
  end if;
  return public._wallet_apply(
    p_seller_id, -p_amount_cents, p_kind, p_ref_type, p_ref_id,
    coalesce(nullif(btrim(p_idempotency_key), ''),
             'debit:' || p_seller_id::text || ':' || coalesce(p_ref_id, gen_random_uuid()::text)));
end;
$$;
revoke execute on function public.wallet_debit(uuid, int, text, text, text, text)
  from public, anon;
grant execute on function public.wallet_debit(uuid, int, text, text, text, text)
  to authenticated;

-- Rate lookup: longest matching dial-code prefix wins, then '*'.
create or replace function public._phone_rate_for(p_number text, p_direction text)
returns public.phone_rates
language sql stable security definer set search_path = public
as $$
  select r.* from public.phone_rates r
   where r.active and r.direction = p_direction
     and (r.country_code = '*' or p_number like r.country_code || '%')
   order by (r.country_code = '*') asc, length(r.country_code) desc
   limit 1;
$$;
revoke execute on function public._phone_rate_for(text, text) from public, anon, authenticated;

-- Charge one finished call: ceil minutes x owner base rate debited
-- from the seller wallet; the client charge (seller pricing/markup)
-- is recorded on the usage row. Idempotent per call_id — a replayed
-- status callback returns the original charge. If the wallet cannot
-- cover the full cost (balance hit $0 mid-call), whatever balance
-- remains is debited and the shortfall is reported honestly in the
-- return value; the usage row always records the full cost.
create or replace function public.charge_call_usage(
  p_call_id uuid,
  p_direction text default 'inbound'
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_call public.calls%rowtype;
  v_existing public.usage_events%rowtype;
  v_rate public.phone_rates%rowtype;
  v_pricing public.seller_phone_pricing%rowtype;
  v_number text;
  v_minutes int;
  v_cost int;
  v_client_rate int;
  v_charge int;
  v_balance int;
  v_debited int := 0;
  v_status text := 'charged';
begin
  if not public._phone_billing_authorized() then
    raise exception 'not_authorized';
  end if;
  if p_direction not in ('inbound', 'outbound') then
    raise exception 'invalid_direction';
  end if;

  select * into v_existing from public.usage_events where call_id = p_call_id;
  if found then
    return jsonb_build_object(
      'status', 'already_charged', 'usage_id', v_existing.id,
      'minutes_billed', v_existing.minutes_billed,
      'cost_cents', v_existing.cost_cents,
      'charge_cents', v_existing.charge_cents);
  end if;

  select * into v_call from public.calls where id = p_call_id;
  if not found then
    raise exception 'call_not_found';
  end if;

  v_minutes := ceil(greatest(coalesce(v_call.duration_sec, 0), 0) / 60.0)::int;

  -- The dialled number decides the country rate; fall back to the
  -- agent's assigned number, then the '*' default rate.
  select e164 into v_number from public.phone_numbers
   where agent_id = v_call.agent_id and status = 'active'
   order by created_at limit 1;
  v_rate := public._phone_rate_for(coalesce(v_number, ''), p_direction);
  if v_rate.id is null then
    raise exception 'no_active_rate';
  end if;

  select * into v_pricing from public.seller_phone_pricing
   where seller_id = v_call.seller_id;
  v_client_rate := coalesce(
    v_pricing.client_per_minute_cents,
    case when v_pricing.markup_percent is not null and v_pricing.markup_percent > 0
         then round(v_rate.per_minute_cents * (1 + v_pricing.markup_percent / 100.0))::int
         else v_rate.per_minute_cents end);

  v_cost := v_minutes * v_rate.per_minute_cents;
  v_charge := v_minutes * v_client_rate;

  insert into public.usage_events
    (seller_id, client_id, agent_id, kind, quantity, call_id,
     minutes_billed, rate_cents, cost_cents, charge_cents)
  values
    (v_call.seller_id, v_call.client_id, v_call.agent_id, 'call_minute',
     v_minutes, p_call_id, v_minutes, v_rate.per_minute_cents, v_cost, v_charge)
  on conflict (call_id) where call_id is not null do nothing
  returning * into v_existing;
  if v_existing.id is null then
    select * into v_existing from public.usage_events where call_id = p_call_id;
    return jsonb_build_object(
      'status', 'already_charged', 'usage_id', v_existing.id,
      'minutes_billed', v_existing.minutes_billed,
      'cost_cents', v_existing.cost_cents,
      'charge_cents', v_existing.charge_cents);
  end if;

  if v_cost > 0 then
    insert into public.wallets (seller_id) values (v_call.seller_id)
    on conflict (seller_id) do nothing;
    select balance_cents into v_balance from public.wallets
     where seller_id = v_call.seller_id for update;
    v_debited := least(v_balance, v_cost);
    if v_debited > 0 then
      perform public._wallet_apply(
        v_call.seller_id, -v_debited, 'call_charge', 'call', p_call_id::text,
        'call_charge:' || p_call_id::text);
    end if;
    if v_debited < v_cost then
      v_status := 'partial_insufficient_balance';
    end if;
  end if;

  return jsonb_build_object(
    'status', v_status, 'usage_id', v_existing.id,
    'minutes_billed', v_minutes, 'rate_cents', v_rate.per_minute_cents,
    'cost_cents', v_cost, 'charge_cents', v_charge,
    'debited_cents', v_debited,
    'shortfall_cents', v_cost - v_debited);
end;
$$;
revoke execute on function public.charge_call_usage(uuid, text) from public, anon;
grant execute on function public.charge_call_usage(uuid, text) to authenticated;

-- Record a number the provider has CONFIRMED purchased (server-side
-- only — the Edge Function buys from the provider first, then calls
-- this). Debits the first month's rent atomically; raises
-- 'insufficient_balance' and records nothing when the wallet cannot
-- cover the rent, so an active number always means rent was paid.
-- Idempotent per e164: replaying returns the existing number.
create or replace function public.buy_number_record(
  p_seller_id uuid,
  p_client_id uuid,
  p_agent_id uuid,
  p_e164 text,
  p_provider text,
  p_provider_sid text,
  p_country_code text default null
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_existing public.phone_numbers%rowtype;
  v_rate public.phone_rates%rowtype;
  v_pricing public.seller_phone_pricing%rowtype;
  v_client_rent int;
  v_id uuid;
begin
  if not public._phone_billing_authorized() then
    raise exception 'not_authorized';
  end if;
  if p_e164 is null or p_e164 !~ '^\+[1-9][0-9]{6,14}$' then
    raise exception 'invalid_e164';
  end if;
  if p_provider_sid is null or btrim(p_provider_sid) = '' then
    -- No provider confirmation, no number. Never invent one.
    raise exception 'provider_confirmation_required';
  end if;

  select * into v_existing from public.phone_numbers where e164 = p_e164;
  if found then
    if v_existing.seller_id <> p_seller_id then
      raise exception 'number_owned_by_another_seller';
    end if;
    return jsonb_build_object(
      'status', 'already_recorded', 'phone_number_id', v_existing.id,
      'e164', v_existing.e164, 'billing_status', v_existing.billing_status);
  end if;

  v_rate := public._phone_rate_for(p_e164, 'inbound');
  if v_rate.id is null then
    raise exception 'no_active_rate';
  end if;

  select * into v_pricing from public.seller_phone_pricing
   where seller_id = p_seller_id;
  v_client_rent := coalesce(
    v_pricing.client_number_rent_cents,
    case when v_pricing.markup_percent is not null and v_pricing.markup_percent > 0
         then round(v_rate.number_rent_cents * (1 + v_pricing.markup_percent / 100.0))::int
         else v_rate.number_rent_cents end);

  -- Rent first: insufficient balance aborts the whole transaction.
  if v_rate.number_rent_cents > 0 then
    perform public._wallet_apply(
      p_seller_id, -v_rate.number_rent_cents, 'number_rent',
      'phone_number', p_e164, 'number_rent:' || p_e164 || ':' ||
        to_char(now(), 'YYYY-MM'));
  end if;

  insert into public.phone_numbers
    (seller_id, client_id, agent_id, e164, provider, provider_sid,
     country_code, monthly_rent_cents, client_rent_cents,
     next_renewal_at, status, billing_status)
  values
    (p_seller_id, p_client_id, p_agent_id, p_e164, p_provider,
     p_provider_sid, coalesce(p_country_code, v_rate.country_code),
     v_rate.number_rent_cents, v_client_rent,
     now() + interval '1 month', 'active', 'active')
  returning id into v_id;

  return jsonb_build_object(
    'status', 'purchased', 'phone_number_id', v_id, 'e164', p_e164,
    'monthly_rent_cents', v_rate.number_rent_cents,
    'client_rent_cents', v_client_rent,
    'next_renewal_at', (now() + interval '1 month'));
end;
$$;
revoke execute on function public.buy_number_record(uuid, uuid, uuid, text, text, text, text)
  from public, anon;
grant execute on function public.buy_number_record(uuid, uuid, uuid, text, text, text, text)
  to authenticated;

-- Service role executes the RPCs from Edge Functions.
grant execute on function
  public.wallet_topup_credit(uuid, int, text, text, text, text),
  public.wallet_debit(uuid, int, text, text, text, text),
  public.charge_call_usage(uuid, text),
  public.buy_number_record(uuid, uuid, uuid, text, text, text, text)
to service_role;
