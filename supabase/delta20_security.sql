-- ============ DELTA #20 — security wave (2026-12-13) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- -> SQL Editor -> paste this whole file -> Run. Run it in that project
-- only, AFTER delta19_phone_billing.sql. Do NOT run from the app, and
-- do not run it in any other project.
--
-- WHAT IT DOES:
--   1. register_client: the contact email must match the signed-in
--      user's JWT email (anon can no longer register a client row for
--      someone else's email). Grant narrowed to authenticated.
--   2. claim_seller_profile / claim_client_profile claim exactly ONE
--      row (oldest match), backed by unique partial indexes on the
--      claimable email sets (index creation is skipped with a NOTICE
--      if legacy duplicates exist — the single-row claim still holds).
--   3. Anon enumeration closed: the anon SELECT policies/grants on
--      agents / agent_knowledge / knowledge_sources are replaced by
--      get_public_agent(agent_id), which returns only the fields the
--      public test/embed/chat surfaces need for THAT agent (never
--      system_prompt, never widget extras with transfer/SMS/integration
--      data), and only when the agent is active and the seller live.
--      A draft/paused/expired agent returns just {paused:true}.
--   4. platform_settings is no longer anon-readable as a table (bank
--      details + legacy promo columns were enumerable). Public pages
--      use get_public_platform_settings() (fee/landing/support only);
--      checkout uses get_checkout_payment_details() (the payment
--      instructions a buyer is meant to see). Admin keeps full read.
--   5. Money-table self-promote guards (non-admin seller tokens):
--      invoices (amount/client/link immutable, paid is terminal),
--      usage_events (server-written only), phone_numbers (no direct
--      active/billing/rent writes), payment_links (insert active only,
--      seller can cancel but never mark paid, amount/token immutable),
--      subscriptions (client_agent insert needs a paid monthly link as
--      evidence; no seller update/delete), clients (user_id immutable
--      and null on seller insert; status never back to pending),
--      agents.has_llm_key/has_voice_key (derived from seller_secrets,
--      never seller-asserted). Seller read-own is preserved everywhere.
--   6. Promo codes gain expires_at / max_uses / used_count, enforced
--      in validate_promo and atomically at checkout insert; a 100%
--      promo (amount $0) no longer needs a receipt upload.
--   7. Knowledge items gain a channel (voice/chat/both); platform
--      settings gain affiliate_commission_percent + landing editor
--      fields; yearly fee column default becomes 249 (USD).
--   8. Owner audit log accepts settings_change.
--
-- IDEMPOTENT: safe to re-run. No data is deleted or rewritten.
-- Deploy order: push the app code first (it falls back to the old
-- reads while this delta is unrun), then run this file, then redeploy
-- the Edge Functions (create-checkout, stripe-webhook,
-- whatsapp-webhook, gemini-proxy, seller-keys, domain-verify,
-- webhook-deliver, telephony-webhook).

-- ---------- 0) Columns ----------
alter table public.agent_knowledge
  add column if not exists channel text not null default 'both'
  check (channel in ('voice', 'chat', 'both'));
alter table public.knowledge_sources
  add column if not exists channel text not null default 'both'
  check (channel in ('voice', 'chat', 'both'));
alter table public.promo_codes add column if not exists expires_at timestamptz;
alter table public.promo_codes add column if not exists max_uses int
  check (max_uses is null or max_uses > 0);
alter table public.promo_codes
  add column if not exists used_count int not null default 0;
alter table public.platform_settings
  add column if not exists affiliate_commission_percent int not null default 0
  check (affiliate_commission_percent between 0 and 100);
alter table public.platform_settings add column if not exists landing_headline text;
alter table public.platform_settings add column if not exists landing_features text;
alter table public.platform_settings add column if not exists landing_faq text;
alter table public.platform_settings
  alter column yearly_fee_pkr set default 249;
alter table public.prospects add column if not exists whatsapp text;
alter table public.prospects add column if not exists city text;
alter table public.leads
  add column if not exists status text not null default 'new'
  check (status in ('new', 'contacted', 'booked', 'closed', 'lost'));

-- ---------- 1) register_client: email must match the JWT ----------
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
  v_jwt_email text;
begin
  if auth.uid() is null then
    raise exception 'Please create your login first, then finish registration.';
  end if;
  v_jwt_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  if v_jwt_email = '' or v_jwt_email <> lower(btrim(coalesce(p_contact_email, ''))) then
    raise exception 'The contact email must match the email you signed in with.';
  end if;
  if not exists (select 1 from public.sellers where id = p_seller_id) then
    raise exception 'Seller not found.';
  end if;
  if not public.seller_is_live(p_seller_id) then
    raise exception 'This seller is not accepting signups right now.';
  end if;
  if p_business_name is null or btrim(p_business_name) = '' then
    raise exception 'Business name is required.';
  end if;
  if exists (
    select 1 from public.clients
    where seller_id = p_seller_id and lower(contact_email) = v_jwt_email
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
    v_jwt_email,
    nullif(btrim(coalesce(p_contact_phone, '')), ''),
    nullif(btrim(coalesce(p_website, '')), '')
  ) returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.register_client(uuid, text, text, text, text, text, text, text)
  from public, anon;
grant execute on function public.register_client(uuid, text, text, text, text, text, text, text)
  to authenticated;

-- ---------- 2) Claim RPCs: exactly one row + unique partial indexes ----------
create or replace function public.claim_seller_profile()
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_seller_id uuid;
  v_email text;
begin
  if auth.uid() is null then
    return null;
  end if;
  select id into v_seller_id from public.sellers
   where user_id = auth.uid() order by created_at asc limit 1;
  if v_seller_id is not null then
    return v_seller_id;
  end if;
  v_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  if v_email = '' then
    return null;
  end if;
  -- Single-row claim: even if legacy duplicates exist, one login can
  -- never claim two seller rows in one call.
  update public.sellers
     set user_id = auth.uid()
   where id = (
     select id from public.sellers
      where lower(email) = v_email and user_id is null
      order by created_at asc limit 1
   )
   returning id into v_seller_id;
  return v_seller_id;
end;
$$;
revoke execute on function public.claim_seller_profile() from public, anon;
grant execute on function public.claim_seller_profile() to authenticated;

create or replace function public.claim_client_profile()
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_client_id uuid;
  v_email text;
begin
  if auth.uid() is null then
    return null;
  end if;
  select id into v_client_id from public.clients
   where user_id = auth.uid() order by created_at asc limit 1;
  if v_client_id is not null then
    return v_client_id;
  end if;
  v_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  if v_email = '' then
    return null;
  end if;
  update public.clients
     set user_id = auth.uid()
   where id = (
     select id from public.clients
      where lower(contact_email) = v_email and user_id is null and status = 'active'
      order by created_at asc limit 1
   )
   returning id into v_client_id;
  return v_client_id;
end;
$$;
revoke execute on function public.claim_client_profile() from public, anon;
grant execute on function public.claim_client_profile() to authenticated;

-- One claimable row per email. Skipped with a NOTICE (not a failure) if
-- legacy duplicates already exist; clean them up and re-run.
do $$
begin
  create unique index if not exists sellers_claimable_email_unique
    on public.sellers (lower(email)) where user_id is null;
exception when unique_violation then
  raise notice 'sellers_claimable_email_unique not created: duplicate unclaimed seller emails exist. Remove the extras, then re-run delta20.';
end;
$$;
do $$
begin
  create unique index if not exists clients_claimable_email_unique
    on public.clients (lower(contact_email))
    where user_id is null and status = 'active' and contact_email is not null;
exception when unique_violation then
  raise notice 'clients_claimable_email_unique not created: duplicate claimable client emails exist. Remove the extras, then re-run delta20.';
end;
$$;

-- ---------- 3) get_public_agent: narrow public agent bundle ----------
create or replace function public.get_public_agent(p_agent_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_agent public.agents%rowtype;
  v_knowledge jsonb;
  v_sources jsonb;
begin
  select * into v_agent from public.agents where id = p_agent_id;
  if not found then
    return null;
  end if;
  -- Draft/paused agent or suspended/expired seller: existence of a
  -- paused link only — no agent fields leak.
  if v_agent.status <> 'active' or not public.seller_is_live(v_agent.seller_id) then
    return jsonb_build_object('paused', true, 'seller_id', v_agent.seller_id);
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', k.id, 'question', k.question, 'answer', k.answer,
           'channel', k.channel) order by k.created_at), '[]'::jsonb)
    into v_knowledge
    from public.agent_knowledge k where k.agent_id = p_agent_id;
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', s.id, 'kind', s.kind, 'title', s.title,
           'content', s.content, 'url', s.url, 'enabled', s.enabled,
           'channel', s.channel) order by s.created_at), '[]'::jsonb)
    into v_sources
    from public.knowledge_sources s
   where s.agent_id = p_agent_id and s.enabled = true;
  return jsonb_build_object(
    'paused', false,
    'seller_id', v_agent.seller_id,
    'agent', jsonb_build_object(
      'id', v_agent.id,
      'seller_id', v_agent.seller_id,
      'client_id', v_agent.client_id,
      'name', v_agent.name,
      'greeting', v_agent.greeting,
      'voice', v_agent.voice,
      'active', v_agent.active,
      'industry', v_agent.industry,
      'agent_type', v_agent.agent_type,
      'status', v_agent.status,
      'voice_goal', v_agent.voice_goal,
      'chatbot_goal', v_agent.chatbot_goal,
      'first_message', v_agent.first_message,
      'personality_default', v_agent.personality_default,
      'timezone', v_agent.timezone,
      'language', v_agent.language,
      'llm_model', v_agent.llm_model,
      'responsiveness', v_agent.responsiveness,
      'voice_provider', v_agent.voice_provider,
      'voice_name', v_agent.voice_name,
      'data_fields', v_agent.data_fields,
      -- Widget appearance + bot settings, WITHOUT extras (transfer
      -- numbers, SMS actions, integration requests stay private).
      'widget_settings', coalesce(v_agent.widget_settings, '{}'::jsonb) - 'extras',
      'created_at', v_agent.created_at
    ),
    'knowledge', v_knowledge,
    'sources', v_sources
  );
end;
$$;
revoke execute on function public.get_public_agent(uuid) from public;
grant execute on function public.get_public_agent(uuid) to anon, authenticated;

drop policy if exists agents_public_test on public.agents;
drop policy if exists knowledge_public_test on public.agent_knowledge;
drop policy if exists sources_public_test on public.knowledge_sources;
revoke select on public.agents from anon;
revoke select on public.agent_knowledge from anon;
revoke select on public.knowledge_sources from anon;

-- ---------- 4) platform_settings: narrow public RPCs ----------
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
    'support_email', support_email,
    'landing_headline', landing_headline,
    'landing_features', landing_features,
    'landing_faq', landing_faq
  ) from public.platform_settings where id = 1;
$$;
revoke execute on function public.get_public_platform_settings() from public;
grant execute on function public.get_public_platform_settings() to anon, authenticated;

-- Checkout-only payment instructions (what a buyer is shown at
-- checkout). Still no legacy promo columns.
create or replace function public.get_checkout_payment_details()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'bank_name', bank_name,
    'account_title', account_title,
    'iban', iban,
    'jazzcash', jazzcash,
    'easypaisa', easypaisa,
    'support_email', support_email
  ) from public.platform_settings where id = 1;
$$;
revoke execute on function public.get_checkout_payment_details() from public;
grant execute on function public.get_checkout_payment_details() to anon, authenticated;

drop policy if exists settings_read on public.platform_settings;
drop policy if exists settings_admin_read on public.platform_settings;
create policy settings_admin_read on public.platform_settings
  for select to authenticated
  using (public.is_platform_admin());
revoke select on public.platform_settings from anon;

-- ---------- 5) Money-table self-promote guards ----------
-- Shared bypass (same as delta14): service role / SQL editor /
-- SECURITY DEFINER RPCs (current_user not anon/authenticated) and the
-- platform admin are owner paths. Everyone else is guarded.

-- 5a) invoices: seller records their own client payments, but the
-- amount/client/link can never be rewritten and Paid is terminal.
create or replace function public.guard_invoice_money()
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
  if tg_op = 'INSERT' then
    if new.amount_pkr is null or new.amount_pkr <= 0 then
      raise exception 'invoice amount must be positive';
    end if;
    -- A Paid invoice tied to a payment link must match that link.
    if new.link_id is not null and not exists (
      select 1 from public.payment_links l
       where l.id = new.link_id and l.seller_id = new.seller_id
         and l.amount_pkr = new.amount_pkr
    ) then
      raise exception 'invoice does not match its payment link';
    end if;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'paid' then
      raise exception 'a paid invoice cannot be deleted';
    end if;
    return old;
  end if;
  -- UPDATE (includes upsert conflict path)
  if new.seller_id is distinct from old.seller_id
     or new.client_id is distinct from old.client_id
     or new.amount_pkr is distinct from old.amount_pkr
     or new.link_id is distinct from old.link_id then
    raise exception 'invoice amount, client and link cannot be changed';
  end if;
  if old.status = 'paid' and new.status is distinct from old.status then
    raise exception 'a paid invoice cannot change status';
  end if;
  return new;
end;
$$;
drop trigger if exists invoices_money_guard on public.invoices;
create trigger invoices_money_guard
  before insert or update or delete on public.invoices
  for each row execute function public.guard_invoice_money();

-- 5b) usage_events: written by the platform only (read-own preserved).
create or replace function public.guard_usage_events_write()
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
  raise exception 'usage events are recorded by the platform, not directly';
end;
$$;
drop trigger if exists usage_events_write_guard on public.usage_events;
create trigger usage_events_write_guard
  before insert or update or delete on public.usage_events
  for each row execute function public.guard_usage_events_write();

-- 5c) phone_numbers: a seller cannot directly create/activate a
-- number or set rent/billing; buy_number_record (definer) and the
-- service role are the only activation paths. Assigning a pending
-- number to a client/agent stays allowed.
create or replace function public.guard_phone_number_money()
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
  if tg_op = 'INSERT' then
    new.status := 'pending';
    new.billing_status := 'inactive';
    new.monthly_rent_cents := 0;
    new.client_rent_cents := 0;
    new.provider_sid := null;
    new.next_renewal_at := null;
    return new;
  end if;
  if tg_op = 'DELETE' then
    if old.status = 'active' then
      raise exception 'an active phone number cannot be deleted directly';
    end if;
    return old;
  end if;
  if new.seller_id is distinct from old.seller_id
     or new.e164 is distinct from old.e164
     or new.status is distinct from old.status
     or new.billing_status is distinct from old.billing_status
     or new.monthly_rent_cents is distinct from old.monthly_rent_cents
     or new.client_rent_cents is distinct from old.client_rent_cents
     or new.provider_sid is distinct from old.provider_sid
     or new.next_renewal_at is distinct from old.next_renewal_at then
    raise exception 'phone number status and billing are managed by the platform';
  end if;
  return new;
end;
$$;
drop trigger if exists phone_numbers_money_guard on public.phone_numbers;
create trigger phone_numbers_money_guard
  before insert or update or delete on public.phone_numbers
  for each row execute function public.guard_phone_number_money();

-- 5d) payment_links: insert active only; seller may cancel, never
-- mark paid (confirm RPC / Stripe webhook / admin do that); amount,
-- token, client immutable; paid/cancelled are terminal for sellers.
create or replace function public.guard_payment_link_money()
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

-- 5e) subscriptions: seller_platform stays owner-only (delta14);
-- client_agent insert now needs evidence — a paid payment link for
-- this seller+client at this amount that reads as the monthly fee
-- (label says month/monthly, or amount = client monthly price).
-- Seller update/delete of subscription rows is blocked.
create or replace function public.guard_subscription_money()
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
  if not exists (
    select 1
      from public.payment_links l
      join public.clients c on c.id = l.client_id
     where l.seller_id = new.seller_id
       and l.client_id = new.client_id
       and l.status = 'paid'
       and l.amount_pkr = new.amount_pkr
       and (l.label ~* '\mmonth(ly)?\M'
            or (c.monthly_price_pkr > 0 and l.amount_pkr = c.monthly_price_pkr))
  ) then
    raise exception 'a client subscription needs a paid monthly payment link as evidence';
  end if;
  new.status := 'active';
  return new;
end;
$$;
drop trigger if exists subscriptions_money_guard on public.subscriptions;
create trigger subscriptions_money_guard
  before insert or update or delete on public.subscriptions
  for each row execute function public.guard_subscription_money();

-- 5f) clients: user_id is claim/RPC-set only; seller inserts start
-- unclaimed; status can be approved/suspended but never sent back to
-- pending; seller_id immutable.
create or replace function public.guard_client_identity()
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
    -- Upsert conflict path: an existing row keeps its user_id/status
    -- judgement for the UPDATE guard (same pattern as branding).
    if exists (select 1 from public.clients where id = new.id) then
      return new;
    end if;
    new.user_id := null;
    if new.status = 'pending' then
      new.status := 'active';
    end if;
    return new;
  end if;
  if new.user_id is distinct from old.user_id then
    raise exception 'client login link is set by the claim flow, not directly';
  end if;
  if new.seller_id is distinct from old.seller_id then
    raise exception 'a client cannot be moved to another seller';
  end if;
  if new.status = 'pending' and old.status is distinct from 'pending' then
    raise exception 'client status cannot go back to pending';
  end if;
  return new;
end;
$$;
drop trigger if exists clients_identity_guard on public.clients;
create trigger clients_identity_guard
  before insert or update on public.clients
  for each row execute function public.guard_client_identity();

-- 5g) agents.has_llm_key / has_voice_key: derived from the encrypted
-- server-side secret store, never seller-asserted.
create or replace function public.guard_agent_key_flags()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;
  if public.is_platform_admin() then
    return new;
  end if;
  new.has_llm_key := exists (
    select 1 from public.seller_secrets s
     where s.seller_id = new.seller_id and s.llm_key_ciphertext is not null
  );
  new.has_voice_key := exists (
    select 1 from public.seller_secrets s
     where s.seller_id = new.seller_id and s.voice_key_ciphertext is not null
  );
  return new;
end;
$$;
drop trigger if exists agents_key_flags_guard on public.agents;
create trigger agents_key_flags_guard
  before insert or update on public.agents
  for each row execute function public.guard_agent_key_flags();

-- ---------- 6) Promo expiry / max-use + 100% receipt skip ----------
create or replace function public.validate_promo(p_code text)
returns int
language sql stable security definer set search_path = public
as $$
  select percent_off from public.promo_codes
   where upper(code) = upper(trim(p_code)) and active = true
     and (expires_at is null or expires_at > now())
     and (max_uses is null or used_count < max_uses)
   limit 1;
$$;
revoke execute on function public.validate_promo(text) from public;
grant execute on function public.validate_promo(text) to anon, authenticated;

-- Delta15 insert guard, plus: promo expiry/max-use enforced and
-- used_count incremented atomically; a 100% promo (amount $0) needs
-- no receipt. Everything else is identical to delta15.
create or replace function public.guard_payment_request_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  v_fee int;
  v_pct int;
  v_email text;
  v_promo_id uuid;
begin
  if current_user not in ('anon', 'authenticated') then
    return new;
  end if;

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
    select id, percent_off into v_promo_id, v_pct
      from public.promo_codes
     where upper(code) = upper(trim(new.promo_code)) and active = true
       and (expires_at is null or expires_at > now());
    if v_pct is null then
      raise exception 'This promo code is not valid.';
    end if;
    -- Atomic use-count: the update only lands while a use remains.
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

  -- Receipt required only when money is actually due. A 100% promo
  -- ($0) submits with no receipt; any receipt that IS sent must still
  -- be a real, unused upload.
  if new.amount_pkr > 0 or nullif(btrim(coalesce(new.receipt_path, '')), '') is not null then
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

-- ---------- 7) Owner audit: settings_change ----------
do $$
begin
  if to_regclass('public.owner_audit_log') is not null then
    alter table public.owner_audit_log
      drop constraint if exists owner_audit_log_action_check;
    alter table public.owner_audit_log
      add constraint owner_audit_log_action_check check (action in (
        'verify_payment', 'reject_payment', 'seller_added', 'suspend_seller', 'activate_seller',
        'renew_seller', 'fee_change', 'promo_change', 'promo_create', 'promo_delete',
        'announcement_create', 'announcement_change', 'settings_change'
      ));
  end if;
end $$;

-- Portal bookings: the client can read their own bookings (read-only).
drop policy if exists bookings_client_read on public.bookings;
create policy bookings_client_read on public.bookings
  for select to authenticated
  using (client_id = public.my_client_id());
