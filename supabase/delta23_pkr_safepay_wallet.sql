-- DELTA 23 (2026-12-18): PKR seller subscription + Safepay seller
-- earnings wallet. Run AFTER delta22, BEFORE deploying the matching
-- frontend/Edge Functions. Idempotent where practical.
--
-- Part 1: AW seller yearly fee is Pakistani rupees. USD-era stored
-- values (<= 5000, e.g. 249) are migrated to the original PKR seed
-- Rs 69,900 / founding fee cleared — Rs 249 must never render.
-- Part 2 (Wasif correction, same day): seller Safepay links are priced
-- in USD for US/UK clients; Safepay charges/settles PKR to AW at the
-- owner USD/PKR rate snapshotted on the link. The seller Wallet is
-- USD-first dual ledger: USD gross, rate snapshot, PKR gross/fee/net,
-- USD net credited from the actual PKR net. Withdrawals are requested
-- in USD and lock the exact PKR payout from FIFO settlement lots.
-- Safepay stays Setup pending until Wasif sets the rate, completes
-- production approval (including written confirmation that collecting
-- for multiple sellers under this wallet model is allowed) and sets
-- server secrets himself. No keys belong in this file.

-- ---------- 1) PKR seller fee migration ----------
update public.platform_settings
   set yearly_fee_pkr = 69900
 where id = 1 and (yearly_fee_pkr is null or yearly_fee_pkr <= 5000 or yearly_fee_pkr > 10000000);
update public.platform_settings
   set founding_fee_pkr = null
 where id = 1 and founding_fee_pkr is not null
   and (founding_fee_pkr <= 5000 or founding_fee_pkr > 10000000);
alter table public.platform_settings
  alter column yearly_fee_pkr set default 69900;
alter table public.platform_settings
  drop constraint if exists platform_settings_yearly_fee_pkr_range;
alter table public.platform_settings
  add constraint platform_settings_yearly_fee_pkr_range
  check (yearly_fee_pkr between 5001 and 10000000);
alter table public.platform_settings
  drop constraint if exists platform_settings_founding_fee_pkr_range;
alter table public.platform_settings
  add constraint platform_settings_founding_fee_pkr_range
  check (founding_fee_pkr is null or founding_fee_pkr between 5001 and 10000000);

-- Payment-request insert guard: delta21 body with the PKR fee guard.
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

  -- PKR seller fee (2026-12-18): only sane PKR-sized stored values are
  -- honoured. USD-era values (<= 5000, e.g. 249) fall back to the
  -- original PKR seed Rs 69,900 — never Rs 249.
  select case
           when founding_fee_pkr between 5001 and 10000000 then founding_fee_pkr
           when yearly_fee_pkr between 5001 and 10000000 then yearly_fee_pkr
           else 69900
         end
    into v_fee
    from public.platform_settings where id = 1;
  v_fee := coalesce(v_fee, 69900);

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

-- ---------- 2) Owner USD/PKR rate + Safepay USD-priced links ----------
-- Seller Safepay links are priced in USD (US/UK clients). Safepay
-- charges/settles PKR, converted at this owner-controlled rate and
-- snapshotted on the link at creation. No live FX is fetched anywhere.
-- Rate unset = Safepay USD link creation/checkout stays Setup pending.
alter table public.platform_settings
  add column if not exists usd_pkr_rate numeric(12,4);
alter table public.platform_settings
  drop constraint if exists platform_settings_usd_pkr_rate_range;
alter table public.platform_settings
  add constraint platform_settings_usd_pkr_rate_range
  check (usd_pkr_rate is null or usd_pkr_rate between 50 and 2000);

-- Public settings now also carry the (non-secret) USD/PKR rate so the
-- seller dashboard can preview the PKR charge before creating a link.
create or replace function public.get_public_platform_settings()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'yearly_fee_pkr', yearly_fee_pkr,
    'founding_fee_pkr', founding_fee_pkr,
    'founding_label', founding_label,
    'phone_price_usd', phone_price_usd,
    'domain_price_usd', domain_price_usd,
    'usd_pkr_rate', usd_pkr_rate,
    'support_email', support_email,
    'landing_headline', landing_headline,
    'landing_features', landing_features,
    'landing_faq', landing_faq
  ) from public.platform_settings where id = 1;
$$;
revoke execute on function public.get_public_platform_settings() from public;
grant execute on function public.get_public_platform_settings() to anon, authenticated;

alter table public.payment_links
  add column if not exists currency text not null default 'USD';
alter table public.payment_links
  add column if not exists provider text;
alter table public.payment_links
  add column if not exists amount_usd_minor bigint;
alter table public.payment_links
  add column if not exists fx_rate_pkr_per_usd numeric(12,4);
alter table public.payment_links
  add column if not exists amount_pkr_minor bigint;
alter table public.payment_links
  drop constraint if exists payment_links_currency_check;
alter table public.payment_links
  add constraint payment_links_currency_check check (currency in ('USD', 'PKR'));
alter table public.payment_links
  drop constraint if exists payment_links_provider_check;
alter table public.payment_links
  add constraint payment_links_provider_check check (provider is null or provider = 'safepay');
alter table public.payment_links
  drop constraint if exists payment_links_method_check;
alter table public.payment_links
  add constraint payment_links_method_check
  check (method in ('jazzcash', 'easypaisa', 'bank', 'cash', 'card', 'safepay'));
alter table public.payment_links
  drop constraint if exists payment_links_safepay_pkr_check;
alter table public.payment_links
  drop constraint if exists payment_links_safepay_snapshot_check;
alter table public.payment_links
  add constraint payment_links_safepay_snapshot_check check (
    (provider is distinct from 'safepay'
      and amount_usd_minor is null and fx_rate_pkr_per_usd is null and amount_pkr_minor is null)
    or (provider = 'safepay' and method = 'safepay' and currency = 'USD'
      and amount_usd_minor between 100 and 100000000
      and fx_rate_pkr_per_usd between 50 and 2000
      and amount_pkr_minor = ceil(amount_usd_minor * fx_rate_pkr_per_usd)::bigint)
  );

-- Payment-link money guard: delta20 body + Safepay snapshot derivation.
-- On insert the server (never the seller's browser) snapshots the owner
-- rate and exact PKR charge; rate unset fails honest Setup pending.
-- Snapshot/currency/provider/method are immutable for everyone after.
create or replace function public.guard_payment_link_money()
returns trigger
language plpgsql set search_path = public
as $$
declare
  v_rate numeric;
begin
  if tg_op = 'UPDATE'
     and (new.currency is distinct from old.currency
       or new.provider is distinct from old.provider
       or new.method is distinct from old.method
       or new.amount_usd_minor is distinct from old.amount_usd_minor
       or new.fx_rate_pkr_per_usd is distinct from old.fx_rate_pkr_per_usd
       or new.amount_pkr_minor is distinct from old.amount_pkr_minor) then
    raise exception 'payment link currency, provider and FX snapshot cannot be changed';
  end if;
  if tg_op = 'INSERT' and current_user in ('anon', 'authenticated') then
    if new.provider = 'safepay' or new.method = 'safepay' then
      new.provider := 'safepay';
      new.method := 'safepay';
      new.currency := 'USD';
      if new.amount_usd_minor is null or new.amount_usd_minor not between 100 and 100000000 then
        raise exception 'Safepay link USD amount must be between $1 and $1,000,000.';
      end if;
      select usd_pkr_rate into v_rate from public.platform_settings where id = 1;
      if v_rate is null or v_rate not between 50 and 2000 then
        raise exception 'Safepay USD links are Setup pending — the owner has not set the USD/PKR rate yet.';
      end if;
      new.fx_rate_pkr_per_usd := v_rate;
      new.amount_pkr_minor := ceil(new.amount_usd_minor * v_rate)::bigint;
      -- Legacy whole-rupee column kept in step for older readers.
      new.amount_pkr := ceil(new.amount_pkr_minor / 100.0)::int;
    else
      new.provider := null;
      new.amount_usd_minor := null;
      new.fx_rate_pkr_per_usd := null;
      new.amount_pkr_minor := null;
      new.currency := coalesce(new.currency, 'USD');
    end if;
  end if;
  if current_user not in ('anon', 'authenticated') then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if public.is_platform_admin() then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  if tg_op = 'INSERT' then
    new.status := 'active';
    new.reference := null;
    new.paid_at := null;
    if new.amount_pkr is null or new.amount_pkr <= 0 then
      raise exception 'payment link amount must be positive';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'paid' then
      raise exception 'a paid payment link cannot be deleted';
    end if;
    return old;
  end if;
  if new.seller_id is distinct from old.seller_id
     or new.client_id is distinct from old.client_id
     or new.amount_pkr is distinct from old.amount_pkr
     or new.token is distinct from old.token then
    raise exception 'payment link amount, token and client cannot be changed';
  end if;
  if new.status is distinct from old.status then
    if not (old.status = 'active' and new.status = 'cancelled') then
      raise exception 'only an active payment link can be cancelled; paid is set by the payment itself';
    end if;
    new.paid_at := old.paid_at;
    new.reference := old.reference;
  end if;
  return new;
end;
$$;
drop trigger if exists payment_links_money_guard on public.payment_links;
create trigger payment_links_money_guard
  before insert or update or delete on public.payment_links
  for each row execute function public.guard_payment_link_money();

-- Public pay-link read also returns the USD price + PKR charge snapshot
-- so the client sees both before paying. Pay details are never exposed
-- for Safepay links (hosted checkout instead).
drop function if exists public.get_payment_link(text);
create or replace function public.get_payment_link(p_token text)
returns table (
  token text, label text, amount_pkr int, method text, currency text,
  provider text, amount_usd_minor bigint, fx_rate_pkr_per_usd numeric,
  amount_pkr_minor bigint, status text,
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
  select l.token, l.label, l.amount_pkr, l.method, l.currency, l.provider,
         l.amount_usd_minor, l.fx_rate_pkr_per_usd, l.amount_pkr_minor,
         case
           when l.status = 'active'
                and l.expires_at is not null and l.expires_at <= now()
             then 'expired'
           else l.status
         end,
         coalesce(c.business_name, 'Your seller'),
         case when payable and l.provider is distinct from 'safepay' then b.pay_jazzcash end,
         case when payable and l.provider is distinct from 'safepay' then b.pay_easypaisa end,
         case when payable and l.provider is distinct from 'safepay' then b.pay_bank_name end,
         case when payable and l.provider is distinct from 'safepay' then b.pay_account_title end,
         case when payable and l.provider is distinct from 'safepay' then b.pay_account_number end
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

alter table public.invoices drop constraint if exists invoices_method_check;
alter table public.invoices
  add constraint invoices_method_check
  check (method in ('jazzcash', 'easypaisa', 'bank', 'cash', 'card', 'safepay'));

-- ---------- 3) Seller Wallet dual ledger (USD primary, PKR settled) ----------
create table if not exists public.seller_wallet_transactions (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete restrict,
  client_id uuid references public.clients (id) on delete set null,
  payment_link_id uuid references public.payment_links (id) on delete set null,
  provider text not null default 'safepay' check (provider = 'safepay'),
  provider_reference text not null,
  provider_event_id text,
  usd_gross_minor bigint not null check (usd_gross_minor > 0),
  fx_rate_pkr_per_usd numeric(12,4) not null check (fx_rate_pkr_per_usd between 50 and 2000),
  pkr_gross_minor bigint not null check (pkr_gross_minor > 0),
  pkr_fee_minor bigint check (pkr_fee_minor is null or pkr_fee_minor between 0 and pkr_gross_minor),
  pkr_net_minor bigint check (pkr_net_minor is null or pkr_net_minor between 0 and pkr_gross_minor),
  usd_net_minor bigint check (usd_net_minor is null or usd_net_minor >= 0),
  status text not null default 'pending_settlement'
    check (status in ('pending_settlement', 'available', 'duplicate_review', 'reversed')),
  received_at timestamptz not null default now(),
  available_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_reference),
  check (pkr_gross_minor = ceil(usd_gross_minor * fx_rate_pkr_per_usd)::bigint),
  check (pkr_fee_minor is null or pkr_net_minor is null
         or pkr_fee_minor + pkr_net_minor = pkr_gross_minor),
  check ((pkr_net_minor is null) = (usd_net_minor is null)),
  check (usd_net_minor is null
         or usd_net_minor = floor(pkr_net_minor / fx_rate_pkr_per_usd)::bigint),
  check (status <> 'available' or (pkr_net_minor is not null and usd_net_minor is not null))
);
create unique index if not exists seller_wallet_tx_event_unique
  on public.seller_wallet_transactions (provider, provider_event_id)
  where provider_event_id is not null;
create index if not exists seller_wallet_tx_seller_idx
  on public.seller_wallet_transactions (seller_id, received_at desc);

create table if not exists public.seller_withdrawal_requests (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete restrict,
  amount_usd_minor bigint not null check (amount_usd_minor > 0),
  amount_pkr_minor bigint not null check (amount_pkr_minor > 0),
  payout_method text not null check (payout_method in ('bank', 'jazzcash', 'easypaisa')),
  payout_title text not null,
  payout_account text not null,
  status text not null default 'processing'
    check (status in ('processing', 'paid', 'rejected')),
  owner_reference text,
  owner_note text,
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists seller_withdrawals_seller_idx
  on public.seller_withdrawal_requests (seller_id, requested_at desc);
create index if not exists seller_withdrawals_status_idx
  on public.seller_withdrawal_requests (status, requested_at);

-- FIFO lot allocations: which settled transactions fund a withdrawal,
-- in both currencies. Processing + paid allocations lock the lots;
-- rejecting the withdrawal frees them. This is what makes the exact
-- PKR payout for a USD request auditable and double-spend proof.
create table if not exists public.seller_withdrawal_allocations (
  withdrawal_id uuid not null references public.seller_withdrawal_requests (id) on delete restrict,
  transaction_id uuid not null references public.seller_wallet_transactions (id) on delete restrict,
  seller_id uuid not null references public.sellers (id) on delete restrict,
  usd_minor bigint not null check (usd_minor > 0),
  pkr_minor bigint not null check (pkr_minor > 0),
  created_at timestamptz not null default now(),
  primary key (withdrawal_id, transaction_id)
);
create index if not exists seller_withdrawal_alloc_tx_idx
  on public.seller_withdrawal_allocations (transaction_id);

create table if not exists public.seller_wallet_audit (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete restrict,
  transaction_id uuid references public.seller_wallet_transactions (id) on delete set null,
  withdrawal_id uuid references public.seller_withdrawal_requests (id) on delete set null,
  action text not null,
  actor_user_id uuid,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

alter table public.seller_wallet_transactions enable row level security;
alter table public.seller_withdrawal_requests enable row level security;
alter table public.seller_withdrawal_allocations enable row level security;
alter table public.seller_wallet_audit enable row level security;

drop policy if exists seller_wallet_tx_read on public.seller_wallet_transactions;
create policy seller_wallet_tx_read on public.seller_wallet_transactions
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists seller_withdrawals_read on public.seller_withdrawal_requests;
create policy seller_withdrawals_read on public.seller_withdrawal_requests
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists seller_withdrawal_alloc_read on public.seller_withdrawal_allocations;
create policy seller_withdrawal_alloc_read on public.seller_withdrawal_allocations
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists seller_wallet_audit_read on public.seller_wallet_audit;
create policy seller_wallet_audit_read on public.seller_wallet_audit
  for select to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin());

revoke all on public.seller_wallet_transactions from anon, authenticated;
revoke all on public.seller_withdrawal_requests from anon, authenticated;
revoke all on public.seller_withdrawal_allocations from anon, authenticated;
revoke all on public.seller_wallet_audit from anon, authenticated;
grant select on public.seller_wallet_transactions to authenticated;
grant select on public.seller_withdrawal_requests to authenticated;
grant select on public.seller_withdrawal_allocations to authenticated;
grant select on public.seller_wallet_audit to authenticated;

-- Available USD / PKR: settled lots minus processing+paid allocations.
create or replace function public.seller_wallet_available_usd_minor(p_seller_id uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select greatest(0,
    coalesce((select sum(usd_net_minor) from public.seller_wallet_transactions
               where seller_id = p_seller_id and status = 'available'), 0)
    - coalesce((select sum(a.usd_minor) from public.seller_withdrawal_allocations a
                  join public.seller_withdrawal_requests w on w.id = a.withdrawal_id
                 where a.seller_id = p_seller_id and w.status in ('processing', 'paid')), 0));
$$;
revoke execute on function public.seller_wallet_available_usd_minor(uuid) from public, anon, authenticated;

create or replace function public.seller_wallet_available_pkr_minor(p_seller_id uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select greatest(0,
    coalesce((select sum(pkr_net_minor) from public.seller_wallet_transactions
               where seller_id = p_seller_id and status = 'available'), 0)
    - coalesce((select sum(a.pkr_minor) from public.seller_withdrawal_allocations a
                  join public.seller_withdrawal_requests w on w.id = a.withdrawal_id
                 where a.seller_id = p_seller_id and w.status in ('processing', 'paid')), 0));
$$;
revoke execute on function public.seller_wallet_available_pkr_minor(uuid) from public, anon, authenticated;

create or replace function public.request_seller_withdrawal(
  p_amount_usd_minor bigint, p_payout_method text, p_payout_title text, p_payout_account text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_seller_id uuid := public.my_seller_id();
  v_id uuid;
  v_remaining bigint := p_amount_usd_minor;
  v_total_pkr bigint := 0;
  v_lot record;
  v_take_usd bigint;
  v_take_pkr bigint;
  v_alloc_tx uuid[] := '{}';
  v_alloc_usd bigint[] := '{}';
  v_alloc_pkr bigint[] := '{}';
begin
  if v_seller_id is null then raise exception 'Seller account required.'; end if;
  if p_amount_usd_minor is null or p_amount_usd_minor <= 0 then raise exception 'Enter a USD amount above $0.'; end if;
  if p_payout_method not in ('bank', 'jazzcash', 'easypaisa') then raise exception 'Choose a payout method.'; end if;
  if length(btrim(coalesce(p_payout_title, ''))) not between 2 and 120 then raise exception 'Enter the account title.'; end if;
  if length(regexp_replace(coalesce(p_payout_account, ''), '[\s-]', '', 'g')) not between 8 and 40 then
    raise exception 'Enter a valid IBAN or mobile wallet number.';
  end if;
  -- Serialize allocation per seller: no double-spend race.
  perform pg_advisory_xact_lock(hashtext('seller_wallet:' || v_seller_id::text));
  if p_amount_usd_minor > public.seller_wallet_available_usd_minor(v_seller_id) then
    raise exception 'Amount is more than your available USD balance.';
  end if;
  -- FIFO over available settlement lots (oldest first).
  for v_lot in
    select t.id, t.usd_net_minor, t.pkr_net_minor,
           t.usd_net_minor - coalesce(sum(a.usd_minor), 0) as lot_usd,
           t.pkr_net_minor - coalesce(sum(a.pkr_minor), 0) as lot_pkr
      from public.seller_wallet_transactions t
      left join public.seller_withdrawal_allocations a
        on a.transaction_id = t.id
       and exists (select 1 from public.seller_withdrawal_requests w
                    where w.id = a.withdrawal_id and w.status in ('processing', 'paid'))
     where t.seller_id = v_seller_id and t.status = 'available'
     group by t.id, t.usd_net_minor, t.pkr_net_minor, t.available_at, t.received_at
    having t.usd_net_minor - coalesce(sum(a.usd_minor), 0) > 0
       and t.pkr_net_minor - coalesce(sum(a.pkr_minor), 0) > 0
     order by t.available_at nulls last, t.received_at, t.id
  loop
    exit when v_remaining <= 0;
    v_take_usd := least(v_lot.lot_usd, v_remaining);
    if v_take_usd = v_lot.lot_usd then
      v_take_pkr := v_lot.lot_pkr;
    else
      -- Partial lot: floor the PKR share; dust stays in the lot.
      v_take_pkr := floor(v_lot.pkr_net_minor::numeric * v_take_usd / v_lot.usd_net_minor)::bigint;
      v_take_pkr := least(v_take_pkr, v_lot.lot_pkr);
    end if;
    if v_take_pkr <= 0 then continue; end if;
    v_alloc_tx := v_alloc_tx || v_lot.id;
    v_alloc_usd := v_alloc_usd || v_take_usd;
    v_alloc_pkr := v_alloc_pkr || v_take_pkr;
    v_total_pkr := v_total_pkr + v_take_pkr;
    v_remaining := v_remaining - v_take_usd;
  end loop;
  if v_remaining > 0 or v_total_pkr <= 0 then
    raise exception 'Amount is more than your available USD balance.';
  end if;
  insert into public.seller_withdrawal_requests
    (seller_id, amount_usd_minor, amount_pkr_minor, payout_method, payout_title, payout_account)
  values (v_seller_id, p_amount_usd_minor, v_total_pkr, p_payout_method, btrim(p_payout_title), btrim(p_payout_account))
  returning id into v_id;
  insert into public.seller_withdrawal_allocations (withdrawal_id, transaction_id, seller_id, usd_minor, pkr_minor)
  select v_id, tx, v_seller_id, usd, pkr
    from unnest(v_alloc_tx, v_alloc_usd, v_alloc_pkr) as u(tx, usd, pkr);
  insert into public.seller_wallet_audit (seller_id, withdrawal_id, action, actor_user_id, detail)
  values (v_seller_id, v_id, 'withdrawal_requested', auth.uid(),
          jsonb_build_object('amount_usd_minor', p_amount_usd_minor,
                             'amount_pkr_minor', v_total_pkr,
                             'payout_method', p_payout_method,
                             'allocations', coalesce(array_length(v_alloc_tx, 1), 0)));
  return v_id;
end;
$$;
revoke execute on function public.request_seller_withdrawal(bigint, text, text, text) from public, anon;
grant execute on function public.request_seller_withdrawal(bigint, text, text, text) to authenticated;

create or replace function public.owner_decide_withdrawal(
  p_withdrawal_id uuid, p_decision text, p_reference text, p_note text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.seller_withdrawal_requests%rowtype;
begin
  if not public.is_platform_admin() then raise exception 'Owner access required.'; end if;
  if p_decision not in ('paid', 'rejected') then raise exception 'Decision must be paid or rejected.'; end if;
  if p_decision = 'paid' and length(btrim(coalesce(p_reference, ''))) < 3 then
    raise exception 'Enter the bank/wallet reference before marking Paid.';
  end if;
  select * into v_row from public.seller_withdrawal_requests
   where id = p_withdrawal_id for update;
  if not found then raise exception 'Withdrawal not found.'; end if;
  if v_row.status <> 'processing' then
    if v_row.status = p_decision then return v_row.status; end if;
    raise exception 'Withdrawal already decided.';
  end if;
  update public.seller_withdrawal_requests
     set status = p_decision,
         owner_reference = nullif(btrim(coalesce(p_reference, '')), ''),
         owner_note = nullif(btrim(coalesce(p_note, '')), ''),
         decided_at = now(), decided_by = auth.uid(), updated_at = now()
   where id = p_withdrawal_id;
  insert into public.seller_wallet_audit (seller_id, withdrawal_id, action, actor_user_id, detail)
  values (v_row.seller_id, p_withdrawal_id,
          case when p_decision = 'paid' then 'withdrawal_paid' else 'withdrawal_rejected' end,
          auth.uid(),
          jsonb_build_object('amount_usd_minor', v_row.amount_usd_minor,
                             'amount_pkr_minor', v_row.amount_pkr_minor,
                             'reference', nullif(btrim(coalesce(p_reference, '')), '')));
  insert into public.owner_audit_log (actor_user_id, action, target_type, target_id, detail)
  values (auth.uid(),
          case when p_decision = 'paid' then 'withdrawal_paid' else 'withdrawal_rejected' end,
          'seller_withdrawal', p_withdrawal_id::text,
          'Seller withdrawal $' || (v_row.amount_usd_minor / 100.0)::text
            || ' (PKR payout Rs ' || (v_row.amount_pkr_minor / 100.0)::text || ') -> ' || p_decision);
  return p_decision;
end;
$$;
revoke execute on function public.owner_decide_withdrawal(uuid, text, text, text) from public, anon;
grant execute on function public.owner_decide_withdrawal(uuid, text, text, text) to authenticated;

-- Owner confirms the ACTUAL PKR Safepay settled; only then the derived
-- USD credit becomes withdrawable. Fee or net must be supplied — the
-- net is never guessed from the gross.
create or replace function public.owner_release_wallet_transaction(
  p_transaction_id uuid, p_fee_minor bigint, p_net_minor bigint)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_row public.seller_wallet_transactions%rowtype;
  v_fee bigint;
  v_net bigint;
  v_usd_net bigint;
begin
  if not public.is_platform_admin() then raise exception 'Owner access required.'; end if;
  select * into v_row from public.seller_wallet_transactions
   where id = p_transaction_id for update;
  if not found then raise exception 'Wallet transaction not found.'; end if;
  if v_row.status = 'available' then return 'available'; end if;
  if v_row.status <> 'pending_settlement' then raise exception 'Only pending settlement can be released.'; end if;
  v_fee := coalesce(p_fee_minor, v_row.pkr_fee_minor);
  v_net := coalesce(p_net_minor, v_row.pkr_net_minor);
  if v_fee is null and v_net is null then
    raise exception 'Enter the actual PKR amount Safepay settled before releasing.';
  end if;
  if v_fee is not null and (v_fee < 0 or v_fee > v_row.pkr_gross_minor) then
    raise exception 'Gateway fee is out of range.';
  end if;
  if v_net is not null and (v_net <= 0 or v_net > v_row.pkr_gross_minor) then
    raise exception 'Net settled amount is out of range.';
  end if;
  if v_fee is not null and v_net is not null and v_fee + v_net <> v_row.pkr_gross_minor then
    raise exception 'Fee plus net must equal the PKR amount charged.';
  end if;
  v_net := coalesce(v_net, v_row.pkr_gross_minor - v_fee);
  v_fee := coalesce(v_fee, v_row.pkr_gross_minor - v_net);
  if v_net <= 0 then raise exception 'Net settled amount is out of range.'; end if;
  v_usd_net := floor(v_net / v_row.fx_rate_pkr_per_usd)::bigint;
  update public.seller_wallet_transactions
     set status = 'available', available_at = now(), updated_at = now(),
         pkr_fee_minor = v_fee, pkr_net_minor = v_net, usd_net_minor = v_usd_net
   where id = p_transaction_id;
  insert into public.seller_wallet_audit (seller_id, transaction_id, action, actor_user_id, detail)
  values (v_row.seller_id, p_transaction_id, 'settlement_released', auth.uid(),
          jsonb_build_object('usd_gross_minor', v_row.usd_gross_minor,
                             'fx_rate_pkr_per_usd', v_row.fx_rate_pkr_per_usd,
                             'pkr_gross_minor', v_row.pkr_gross_minor,
                             'pkr_fee_minor', v_fee, 'pkr_net_minor', v_net,
                             'usd_net_minor', v_usd_net));
  return 'available';
end;
$$;
revoke execute on function public.owner_release_wallet_transaction(uuid, bigint, bigint) from public, anon;
grant execute on function public.owner_release_wallet_transaction(uuid, bigint, bigint) to authenticated;

-- Service-role only: called by the Safepay webhook Edge Function after
-- HMAC verification. Idempotent on (provider, provider_reference).
-- p_gross_minor is the PKR amount Safepay charged; it must equal the
-- link's PKR snapshot exactly. USD gross/rate come from the link.
create or replace function public.record_safepay_payment(
  p_payment_link_id uuid, p_provider_reference text, p_provider_event_id text,
  p_gross_minor bigint, p_fee_minor bigint, p_net_minor bigint)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  v_link public.payment_links%rowtype;
  v_tx public.seller_wallet_transactions%rowtype;
  v_status text := 'pending_settlement';
  v_usd_net bigint;
begin
  if length(btrim(coalesce(p_provider_reference, ''))) not between 3 and 200 then
    raise exception 'Missing Safepay reference.';
  end if;
  select * into v_tx from public.seller_wallet_transactions
   where provider = 'safepay' and provider_reference = p_provider_reference;
  if found then
    return jsonb_build_object('status', 'duplicate', 'transaction_id', v_tx.id, 'wallet_status', v_tx.status);
  end if;
  select * into v_link from public.payment_links where id = p_payment_link_id for update;
  if not found then raise exception 'Payment link not found.'; end if;
  if v_link.provider is distinct from 'safepay' or v_link.currency <> 'USD'
     or v_link.amount_usd_minor is null or v_link.fx_rate_pkr_per_usd is null
     or v_link.amount_pkr_minor is null then
    raise exception 'Payment link is not a Safepay USD link with an FX snapshot.';
  end if;
  if v_link.seller_id is null then raise exception 'Payment link has no seller.'; end if;
  if p_gross_minor is null or p_gross_minor <> v_link.amount_pkr_minor then
    raise exception 'Safepay PKR amount does not match the payment link PKR charge.';
  end if;
  if p_fee_minor is not null and (p_fee_minor < 0 or p_fee_minor > p_gross_minor) then
    raise exception 'Gateway fee is out of range.';
  end if;
  if p_net_minor is not null and (p_net_minor < 0 or p_net_minor > p_gross_minor) then
    raise exception 'Net amount is out of range.';
  end if;
  if p_fee_minor is not null and p_net_minor is not null
     and p_fee_minor + p_net_minor <> p_gross_minor then
    raise exception 'Fee plus net must equal the PKR amount charged.';
  end if;
  v_usd_net := case when p_net_minor is null then null
                    else floor(p_net_minor / v_link.fx_rate_pkr_per_usd)::bigint end;
  if v_link.status = 'paid' then
    v_status := 'duplicate_review';
  elsif v_link.status <> 'active' and v_link.status <> 'claimed' then
    raise exception 'Payment link is not payable.';
  end if;
  insert into public.seller_wallet_transactions
    (seller_id, client_id, payment_link_id, provider_reference, provider_event_id,
     usd_gross_minor, fx_rate_pkr_per_usd, pkr_gross_minor,
     pkr_fee_minor, pkr_net_minor, usd_net_minor, status)
  values (v_link.seller_id, v_link.client_id, v_link.id, p_provider_reference,
          nullif(btrim(coalesce(p_provider_event_id, '')), ''),
          v_link.amount_usd_minor, v_link.fx_rate_pkr_per_usd, p_gross_minor,
          p_fee_minor, p_net_minor, v_usd_net, v_status)
  on conflict (provider, provider_reference) do nothing
  returning * into v_tx;
  if v_tx.id is null then
    select * into v_tx from public.seller_wallet_transactions
     where provider = 'safepay' and provider_reference = p_provider_reference;
    return jsonb_build_object('status', 'duplicate', 'transaction_id', v_tx.id, 'wallet_status', v_tx.status);
  end if;
  if v_status = 'pending_settlement' then
    update public.payment_links
       set status = 'paid', reference = p_provider_reference, paid_at = now()
     where id = v_link.id;
    -- Client invoice record in USD (whole dollars, legacy column);
    -- the wallet ledger above is the exact money record.
    insert into public.invoices (seller_id, client_id, amount_pkr, method, status, link_id, label)
    values (v_link.seller_id, v_link.client_id, round(v_link.amount_usd_minor / 100.0)::int,
            'safepay', 'paid', v_link.id, v_link.label)
    on conflict (link_id) where link_id is not null do nothing;
  end if;
  insert into public.seller_wallet_audit (seller_id, transaction_id, action, actor_user_id, detail)
  values (v_link.seller_id, v_tx.id, 'safepay_payment_received', null,
          jsonb_build_object('provider_reference', p_provider_reference,
                             'usd_gross_minor', v_link.amount_usd_minor,
                             'fx_rate_pkr_per_usd', v_link.fx_rate_pkr_per_usd,
                             'pkr_gross_minor', p_gross_minor,
                             'pkr_fee_minor', p_fee_minor, 'pkr_net_minor', p_net_minor,
                             'usd_net_minor', v_usd_net, 'wallet_status', v_status));
  return jsonb_build_object('status', 'recorded', 'transaction_id', v_tx.id, 'wallet_status', v_status);
end;
$$;
revoke execute on function public.record_safepay_payment(uuid, text, text, bigint, bigint, bigint)
  from public, anon, authenticated;
grant execute on function public.record_safepay_payment(uuid, text, text, bigint, bigint, bigint)
  to service_role;

-- Owner audit vocabulary for withdrawal decisions.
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
        'payment_refunded', 'payment_disputed', 'withdrawal_paid', 'withdrawal_rejected'
      ));
    alter table public.owner_audit_log
      drop constraint if exists owner_audit_log_target_type_check;
    alter table public.owner_audit_log
      add constraint owner_audit_log_target_type_check check (target_type in (
        'seller', 'payment_request', 'promo', 'settings', 'announcement',
        'payment_link', 'topup_request', 'seller_withdrawal'
      ));
  end if;
end $$;
