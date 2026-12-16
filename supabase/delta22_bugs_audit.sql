-- ============ DELTA #22 — bugs audit fixes (2026-12-16) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- -> SQL Editor -> paste this whole file -> Run. AFTER delta21.
-- Idempotent: safe to re-run.
--
-- WHAT IT DOES:
--   1. Payment links: payer "I Have Paid" becomes status 'claimed'
--      (unverified) instead of 'paid'. 'paid' now means only
--      seller-verified or Stripe-confirmed. confirm_payment_link
--      sets 'claimed' + claimed_at, is idempotent for an already
--      claimed link, and returns false for cancelled/expired/paid.
--   2. wallets.frozen_at: refunded/disputed top-ups freeze the
--      wallet (stripe-webhook sets it; telephony/SMS treat a frozen
--      wallet as $0 spendable). Owner clears it to unfreeze.
--   3. Checkout session columns on payment_links / payment_requests
--      / topup_requests: create-checkout records the Stripe session
--      and reuses a still-open one instead of minting duplicates.
--   4. proxy_rate_hits + proxy_rate_check: durable (shared across
--      isolates) rate cap for gemini-proxy, service-role only.

-- ---------- 1) Payment link claimed status ----------
alter table public.payment_links
  add column if not exists claimed_at timestamptz;
alter table public.payment_links
  drop constraint if exists payment_links_status_check;
alter table public.payment_links
  add constraint payment_links_status_check
  check (status in ('active', 'claimed', 'paid', 'cancelled', 'refunded', 'disputed'));

create or replace function public.confirm_payment_link(p_token text, p_reference text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_status text;
begin
  if p_token is null or length(p_token) not between 8 and 200
     or length(coalesce(p_reference, '')) > 200 then
    return false;
  end if;
  update public.payment_links l
     set status = 'claimed',
         reference = nullif(left(btrim(coalesce(p_reference, '')), 200), ''),
         claimed_at = now()
   where l.token = p_token
     and l.status = 'active'
     and (l.expires_at is null or l.expires_at > now())
     and (l.seller_id is null or public.seller_is_live(l.seller_id))
  returning l.id into v_id;
  if v_id is not null then
    return true;
  end if;
  -- Idempotent retry: already claimed (same payer tapping again /
  -- network retry) is a recorded confirmation, not an error.
  select l.status into v_status
    from public.payment_links l
   where l.token = p_token;
  return v_status = 'claimed';
end;
$$;
revoke execute on function public.confirm_payment_link(text, text) from public;
grant execute on function public.confirm_payment_link(text, text) to anon, authenticated;

-- ---------- 2) Wallet freeze ----------
alter table public.wallets
  add column if not exists frozen_at timestamptz;

-- ---------- 3) Checkout session reuse ----------
alter table public.payment_links
  add column if not exists checkout_session_id text,
  add column if not exists checkout_url text,
  add column if not exists checkout_created_at timestamptz;
alter table public.payment_requests
  add column if not exists checkout_session_id text,
  add column if not exists checkout_url text,
  add column if not exists checkout_created_at timestamptz;
do $$
begin
  if to_regclass('public.topup_requests') is not null then
    alter table public.topup_requests
      add column if not exists checkout_session_id text,
      add column if not exists checkout_url text,
      add column if not exists checkout_created_at timestamptz;
  end if;
end $$;

-- ---------- 4) Durable proxy rate cap ----------
create table if not exists public.proxy_rate_hits (
  bucket text primary key,
  window_start timestamptz not null default now(),
  hits int not null default 0
);
alter table public.proxy_rate_hits enable row level security;
revoke all on public.proxy_rate_hits from anon, authenticated;

create or replace function public.proxy_rate_check(
  p_bucket text,
  p_limit int,
  p_window_seconds int
)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_hits int;
begin
  if p_bucket is null or length(p_bucket) not between 8 and 64
     or p_limit is null or p_limit < 1 or p_limit > 1000
     or p_window_seconds is null or p_window_seconds < 10 or p_window_seconds > 3600 then
    return true;
  end if;
  insert into public.proxy_rate_hits (bucket, window_start, hits)
  values (p_bucket, now(), 1)
  on conflict (bucket) do update
     set hits = case
           when public.proxy_rate_hits.window_start
                <= now() - make_interval(secs => p_window_seconds)
           then 1
           else public.proxy_rate_hits.hits + 1
         end,
         window_start = case
           when public.proxy_rate_hits.window_start
                <= now() - make_interval(secs => p_window_seconds)
           then now()
           else public.proxy_rate_hits.window_start
         end
  returning hits into v_hits;
  return v_hits <= p_limit;
end;
$$;
revoke execute on function public.proxy_rate_check(text, int, int)
  from public, anon, authenticated;
grant execute on function public.proxy_rate_check(text, int, int)
  to service_role;
