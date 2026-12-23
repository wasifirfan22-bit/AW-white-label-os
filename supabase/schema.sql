-- AW White Label Hub — Supabase schema (Phase 1 + 1.1 + 1.2)
--
-- ============ Security checklist (Wasif, har dafa) ============
--   1. Authentication > Providers > Email: "Confirm email" ON rakhein.
--   2. Owner (platform admin) ka password strong rakhein — owner route
--      app mein chhupa hai (#/owner), asal hifazat Supabase Auth +
--      platform_admins RLS hai: sirf admin rows is_platform_admin() pass karti hain.
--   3. service_role / secret key kabhi app, browser ya chat mein nahi —
--      app mein sirf anon/publishable key jati hai.
--   4. anon role ko sirf platform_settings SELECT milta hai (landing price);
--      baqi sab tables authenticated + RLS ke peeche hain.
--   5. RLS test hamesha asal signed-in login se karein, SQL Editor se nahi.
-- Run order:
--   1. Supabase dashboard mein naya project banayein (SehatPoint/Barerah se ALAG project).
--   2. SQL Editor mein ye poori file ek dafa run karein.
--   3. Authentication > Providers mein Email enable karein.
--   4. Apne owner user ko platform_admins mein insert karein (neeche example hai, pehle
--      Auth mein user banayein, phir uski UUID yahan daalein).
--   5. Test hamesha asal signed-in login se karein — SQL Editor mein RLS test nahi hota,
--      wahan user session nahi hota. Permission error aaye to pehle GRANT check karein:
--      RLS policy akeli table tak access nahi deti, grant lazmi hai.
--
-- Multi-tenant rule: seller sirf apni rows dekhta hai, client sirf apni,
-- platform admin (Wasif) sab dekhta hai.

create extension if not exists pgcrypto;

-- ============ Tables ============

create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Single-row settings: landing price yahin se aati hai (owner dashboard edit karta hai).
create table if not exists public.platform_settings (
  id int primary key default 1 check (id = 1),
  yearly_fee_pkr int not null default 69900,
  founding_fee_pkr int,
  founding_label text not null default 'Founding seller offer',
  phone_price_usd numeric(6,2) not null default 5,
  domain_price_usd numeric(6,2) not null default 1,
  updated_at timestamptz not null default now()
);

create table if not exists public.sellers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid unique references auth.users (id) on delete cascade,
  name text not null,
  email text not null,
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now()
);

create table if not exists public.seller_branding (
  seller_id uuid primary key references public.sellers (id) on delete cascade,
  brand_name text not null default 'My AI Agency',
  accent_color text not null default '#1d6fe0',
  logo_url text,
  custom_domain text,
  updated_at timestamptz not null default now()
);

create table if not exists public.clients (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  user_id uuid unique references auth.users (id) on delete set null,
  business_name text not null,
  business_type text not null default 'other' check (business_type in ('salon', 'clinic', 'restaurant', 'gym', 'other')),
  phone text not null,
  city text,
  monthly_price_pkr int not null default 0,
  status text not null default 'active' check (status in ('active', 'suspended')),
  created_at timestamptz not null default now()
);

create table if not exists public.agents (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  name text not null,
  greeting text not null,
  voice text not null default 'Female — Urdu/English',
  active boolean not null default true,
  -- API keys Phase 2 mein encrypted server-side store hongi; yahan sirf reference flag hai.
  has_llm_key boolean not null default false,
  has_voice_key boolean not null default false,
  -- Phase 1.1 studio fields
  industry text not null default 'Other',
  agent_type text not null default 'both' check (agent_type in ('voice', 'chat', 'both')),
  status text not null default 'draft' check (status in ('draft', 'active', 'paused')),
  voice_goal text not null default '',
  chatbot_goal text not null default '',
  first_message text not null default '',
  system_prompt text not null default '',
  personality_default boolean not null default true,
  timezone text not null default 'Asia/Karachi',
  language text not null default 'English+Urdu mix',
  llm_model text not null default 'gemini-3.5-flash-lite',
  responsiveness int not null default 50 check (responsiveness between 0 and 100),
  voice_provider text not null default 'OpenAI' check (voice_provider in ('OpenAI', 'ElevenLabs')),
  voice_name text not null default 'Alloy',
  data_fields jsonb not null default '[]'::jsonb,
  widget_settings jsonb not null default '{}'::jsonb,
  calls_count int not null default 0,
  chats_count int not null default 0,
  created_at timestamptz not null default now()
);

-- Phase 1.1: seller ke prospects (demo-first selling tracker)
create table if not exists public.prospects (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  business_name text not null,
  email text not null,
  industry text not null default 'Other',
  test_agent_id uuid references public.agents (id) on delete set null,
  status text not null default 'New' check (status in ('New', 'Demo Sent', 'Replied', 'Closed', 'Lost')),
  created_at timestamptz not null default now()
);

-- Phase 1.1: agent knowledge sources (text/file abhi, URL Phase 2 auto-read)
create table if not exists public.knowledge_sources (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents (id) on delete cascade,
  seller_id uuid not null references public.sellers (id) on delete cascade,
  kind text not null check (kind in ('text', 'url', 'file')),
  title text not null,
  content text not null default '',
  url text,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.agent_knowledge (
  id uuid primary key default gen_random_uuid(),
  agent_id uuid not null references public.agents (id) on delete cascade,
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  question text not null,
  answer text not null,
  created_at timestamptz not null default now()
);

create table if not exists public.phone_numbers (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid references public.clients (id) on delete set null,
  agent_id uuid references public.agents (id) on delete set null,
  e164 text not null unique,
  provider text,
  status text not null default 'pending' check (status in ('pending', 'active', 'released')),
  created_at timestamptz not null default now()
);

create table if not exists public.calls (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  agent_id uuid references public.agents (id) on delete set null,
  caller_number text,
  summary text,
  transcript jsonb,
  duration_sec int not null default 0,
  outcome text,
  created_at timestamptz not null default now()
);

create table if not exists public.chats (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  agent_id uuid references public.agents (id) on delete set null,
  messages jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.leads (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  agent_id uuid references public.agents (id) on delete set null,
  name text not null,
  phone text not null,
  note text,
  source text not null default 'chat_widget',
  -- Phase 1.1: data-collection schema ke jawab (name/phone/service/appointment…)
  collected_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid references public.sellers (id) on delete cascade,
  client_id uuid references public.clients (id) on delete cascade,
  kind text not null check (kind in ('seller_platform', 'client_agent')),
  amount_pkr int not null,
  period_start date not null,
  period_end date not null,
  status text not null default 'active' check (status in ('active', 'expired', 'cancelled')),
  created_at timestamptz not null default now()
);

create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid references public.sellers (id) on delete cascade,
  client_id uuid references public.clients (id) on delete cascade,
  amount_pkr int not null,
  method text check (method in ('jazzcash', 'bank', 'cash', 'card')),
  status text not null default 'pending' check (status in ('pending', 'paid', 'rejected')),
  proof_url text,
  created_at timestamptz not null default now()
);

create table if not exists public.usage_events (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid references public.clients (id) on delete set null,
  agent_id uuid references public.agents (id) on delete set null,
  kind text not null check (kind in ('call_minute', 'chat', 'sms')),
  quantity numeric(10,2) not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.support_messages (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  sender text not null check (sender in ('client', 'seller')),
  body text not null,
  created_at timestamptz not null default now()
);

-- Seed the single settings row (Wasif owner dashboard se badal sakta hai).
insert into public.platform_settings (id) values (1) on conflict (id) do nothing;

-- ============ Helper functions ============

create or replace function public.is_platform_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.platform_admins where user_id = auth.uid());
$$;

create or replace function public.my_seller_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select id from public.sellers where user_id = auth.uid() and status = 'active' limit 1;
$$;

create or replace function public.my_client_id()
returns uuid
language sql stable security definer set search_path = public
as $$
  select id from public.clients where user_id = auth.uid() and status = 'active' limit 1;
$$;

-- ============ Grants (RLS ke saath lazmi) ============

revoke all on all tables in schema public from anon;
grant select on public.platform_settings to anon; -- landing price public hai
grant select, insert, update, delete on
  public.platform_admins, public.platform_settings, public.sellers,
  public.seller_branding, public.clients, public.agents, public.agent_knowledge,
  public.prospects, public.knowledge_sources,
  public.phone_numbers, public.calls, public.chats, public.leads,
  public.subscriptions, public.invoices, public.usage_events, public.support_messages
to authenticated;
revoke execute on function public.is_platform_admin(), public.my_seller_id(), public.my_client_id() from public, anon;
grant execute on function public.is_platform_admin(), public.my_seller_id(), public.my_client_id() to authenticated;

-- ============ Row Level Security ============

alter table public.platform_admins enable row level security;
alter table public.platform_settings enable row level security;
alter table public.sellers enable row level security;
alter table public.seller_branding enable row level security;
alter table public.clients enable row level security;
alter table public.agents enable row level security;
alter table public.agent_knowledge enable row level security;
alter table public.prospects enable row level security;
alter table public.knowledge_sources enable row level security;
alter table public.phone_numbers enable row level security;
alter table public.calls enable row level security;
alter table public.chats enable row level security;
alter table public.leads enable row level security;
alter table public.subscriptions enable row level security;
alter table public.invoices enable row level security;
alter table public.usage_events enable row level security;
alter table public.support_messages enable row level security;

-- Har CREATE POLICY se pehle DROP POLICY IF EXISTS hai taake file dobara
-- run karne par error na aaye. CREATE POLICY ek command list nahi leta
-- (masalan "for insert, update" ghalat hai) — is liye har command ki
-- alag policy hai.

-- platform_admins: sirf admin khud ko dekhe/manage kare
drop policy if exists admin_all on public.platform_admins;
create policy admin_all on public.platform_admins
  for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- platform_settings: sab parh sakte hain (landing price public hai),
-- likhna sirf admin. settings_read ka using(true) jaan boojh kar hai:
-- ye ek hi public-read policy hai, baqi sab band hain.
drop policy if exists settings_read on public.platform_settings;
create policy settings_read on public.platform_settings
  for select to anon, authenticated using (true);
drop policy if exists settings_admin_write on public.platform_settings;
create policy settings_admin_write on public.platform_settings
  for update to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- sellers: seller apni row parhe, likhna sirf admin
drop policy if exists sellers_self on public.sellers;
create policy sellers_self on public.sellers
  for select to authenticated
  using (user_id = auth.uid() or public.is_platform_admin());
drop policy if exists sellers_admin_write on public.sellers;
drop policy if exists sellers_admin_insert on public.sellers;
create policy sellers_admin_insert on public.sellers
  for insert to authenticated
  with check (public.is_platform_admin());
drop policy if exists sellers_admin_update on public.sellers;
create policy sellers_admin_update on public.sellers
  for update to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());
drop policy if exists sellers_admin_delete on public.sellers;
create policy sellers_admin_delete on public.sellers
  for delete to authenticated
  using (public.is_platform_admin());

-- seller_branding: seller apni branding, admin sab
drop policy if exists branding_own on public.seller_branding;
create policy branding_own on public.seller_branding
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());

-- Generic tenant rule: seller apni rows, client apni rows, admin sab.
-- clients
drop policy if exists clients_seller on public.clients;
create policy clients_seller on public.clients
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists clients_self_read on public.clients;
create policy clients_self_read on public.clients
  for select to authenticated
  using (id = public.my_client_id());

-- agents
drop policy if exists agents_seller on public.agents;
create policy agents_seller on public.agents
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists agents_client_read on public.agents;
create policy agents_client_read on public.agents
  for select to authenticated
  using (client_id = public.my_client_id());

-- agent_knowledge
drop policy if exists knowledge_seller on public.agent_knowledge;
create policy knowledge_seller on public.agent_knowledge
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists knowledge_client_read on public.agent_knowledge;
create policy knowledge_client_read on public.agent_knowledge
  for select to authenticated
  using (client_id = public.my_client_id());

-- prospects: seller apne prospects, admin sab
drop policy if exists prospects_seller on public.prospects;
create policy prospects_seller on public.prospects
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());

-- knowledge_sources: seller apne agents ke sources, admin sab;
-- client apne agent ke sources parh sakta hai (portal display ke liye)
drop policy if exists sources_seller on public.knowledge_sources;
create policy sources_seller on public.knowledge_sources
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists sources_client_read on public.knowledge_sources;
create policy sources_client_read on public.knowledge_sources
  for select to authenticated
  using (agent_id in (select id from public.agents where client_id = public.my_client_id()));

-- phone_numbers
drop policy if exists numbers_seller on public.phone_numbers;
create policy numbers_seller on public.phone_numbers
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());

-- calls
drop policy if exists calls_seller on public.calls;
create policy calls_seller on public.calls
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists calls_client_read on public.calls;
create policy calls_client_read on public.calls
  for select to authenticated
  using (client_id = public.my_client_id());

-- chats
drop policy if exists chats_seller on public.chats;
create policy chats_seller on public.chats
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists chats_client_read on public.chats;
create policy chats_client_read on public.chats
  for select to authenticated
  using (client_id = public.my_client_id());

-- leads
drop policy if exists leads_seller on public.leads;
create policy leads_seller on public.leads
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists leads_client_read on public.leads;
create policy leads_client_read on public.leads
  for select to authenticated
  using (client_id = public.my_client_id());

-- subscriptions
drop policy if exists subs_seller on public.subscriptions;
create policy subs_seller on public.subscriptions
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists subs_client_read on public.subscriptions;
create policy subs_client_read on public.subscriptions
  for select to authenticated
  using (client_id = public.my_client_id());

-- invoices
drop policy if exists invoices_seller on public.invoices;
create policy invoices_seller on public.invoices
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists invoices_client_read on public.invoices;
create policy invoices_client_read on public.invoices
  for select to authenticated
  using (client_id = public.my_client_id());

-- usage_events
drop policy if exists usage_seller on public.usage_events;
create policy usage_seller on public.usage_events
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists usage_client_read on public.usage_events;
create policy usage_client_read on public.usage_events
  for select to authenticated
  using (client_id = public.my_client_id());

-- support_messages: client apne bhej/parh sakta hai, seller apne clients ke
drop policy if exists support_seller on public.support_messages;
create policy support_seller on public.support_messages
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
drop policy if exists support_client on public.support_messages;
drop policy if exists support_client_select on public.support_messages;
create policy support_client_select on public.support_messages
  for select to authenticated
  using (client_id = public.my_client_id());
drop policy if exists support_client_insert on public.support_messages;
create policy support_client_insert on public.support_messages
  for insert to authenticated
  with check (client_id = public.my_client_id() and sender = 'client');

-- ============ Owner bootstrap (manual, ek dafa) ============
-- Pehle Auth mein Wasif ka user banayein, phir UUID daal kar ye chalayein:
-- insert into public.platform_admins (user_id) values ('<WASIF-USER-UUID>');

-- ============ DELTA 2026-12-06 (Phase 1.3-B: real auth + real data) ============
-- Idempotent: safe to run on the live DB and safe to re-run.
-- Muse runs this section on the live project; the rest of the file is already live.

-- 1) Platform leads: landing demo-agent lead capture (public insert, admin read)
create table if not exists public.platform_leads (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  phone text not null,
  note text,
  source text not null default 'landing_demo',
  created_at timestamptz not null default now()
);
alter table public.platform_leads enable row level security;
revoke all on public.platform_leads from anon, authenticated;
grant insert on public.platform_leads to anon;
grant select, insert, update, delete on public.platform_leads to authenticated;
drop policy if exists platform_leads_public_insert on public.platform_leads;
create policy platform_leads_public_insert on public.platform_leads
  for insert to anon
  with check (true);
drop policy if exists platform_leads_admin on public.platform_leads;
create policy platform_leads_admin on public.platform_leads
  for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- 2) Seller claim: owner adds seller by email (user_id null); on first login the
--    seller claims the row. Security definer so the claim works before any
--    seller-scoped policy can match.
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
  select id into v_seller_id from public.sellers where user_id = auth.uid() limit 1;
  if v_seller_id is not null then
    return v_seller_id;
  end if;
  v_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  if v_email = '' then
    return null;
  end if;
  update public.sellers
     set user_id = auth.uid()
   where lower(email) = v_email and user_id is null
   returning id into v_seller_id;
  return v_seller_id;
end;
$$;
revoke execute on function public.claim_seller_profile() from public, anon;
grant execute on function public.claim_seller_profile() to authenticated;

-- 3) Public test links: anonymous visitors may read ACTIVE agents and their
--    knowledge so a shared test link works without login. Draft/paused agents
--    stay invisible. Sellers publish only what they intend to demo.
drop policy if exists agents_public_test on public.agents;
create policy agents_public_test on public.agents
  for select to anon
  using (status = 'active');
grant select on public.agents to anon;
drop policy if exists knowledge_public_test on public.agent_knowledge;
create policy knowledge_public_test on public.agent_knowledge
  for select to anon
  using (agent_id in (select id from public.agents where status = 'active'));
grant select on public.agent_knowledge to anon;
drop policy if exists sources_public_test on public.knowledge_sources;
create policy sources_public_test on public.knowledge_sources
  for select to anon
  using (enabled = true and agent_id in (select id from public.agents where status = 'active'));
grant select on public.knowledge_sources to anon;

-- 4) Public test/widget leads: anonymous insert into leads only for an ACTIVE
--    agent, and seller_id/client_id must match that agent's owner rows.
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
    )
  );
grant insert on public.leads to anon;

-- ============ DELTA 2026-12-06 #2 (Phase 1.3-D: pricing + checkout) ============
-- Idempotent. Muse runs this section on the live DB after DELTA #1.

-- 1) Checkout settings: promo + manual payment details (owner-editable).
--    platform_settings is already anon-readable (settings_read), which the
--    public checkout needs to display payment instructions.
alter table public.platform_settings add column if not exists promo_code text;
alter table public.platform_settings add column if not exists promo_fee_pkr int;
alter table public.platform_settings add column if not exists payment_bank text;
alter table public.platform_settings add column if not exists payment_jazzcash text;
alter table public.platform_settings add column if not exists payment_easypaisa text;

-- 2) Public seller application via checkout: anonymous insert of a PENDING
--    seller (status 'suspended' until the owner verifies payment and
--    activates). user_id must stay null; claim happens at first login.
drop policy if exists sellers_public_apply on public.sellers;
create policy sellers_public_apply on public.sellers
  for insert to anon
  with check (status = 'suspended' and user_id is null);
grant insert on public.sellers to anon;

-- 3) Public checkout invoice: anonymous insert of a PENDING invoice only.
drop policy if exists invoices_public_apply on public.invoices;
create policy invoices_public_apply on public.invoices
  for insert to anon
  with check (status = 'pending');
grant insert on public.invoices to anon;

-- 4) Receipt uploads: private bucket; anonymous upload, admin read.
insert into storage.buckets (id, name, public)
values ('payment-proofs', 'payment-proofs', false)
on conflict (id) do nothing;
drop policy if exists payment_proofs_public_insert on storage.objects;
create policy payment_proofs_public_insert on storage.objects
  for insert to anon
  with check (bucket_id = 'payment-proofs');
drop policy if exists payment_proofs_admin_read on storage.objects;
create policy payment_proofs_admin_read on storage.objects
  for select to authenticated
  using (bucket_id = 'payment-proofs' and public.is_platform_admin());

-- DELTA #2b: allow Easypaisa as an invoice method (checkout).
alter table public.invoices drop constraint if exists invoices_method_check;
alter table public.invoices add constraint invoices_method_check
  check (method in ('jazzcash', 'easypaisa', 'bank', 'cash', 'card'));

-- ============ DELTA 2026-12-06 #3 (Phase 1.3-C: payment flow) ============
-- Supersedes DELTA #2's direct seller/invoice public insert: checkout now
-- creates a payment_request; the owner verifies and only then a seller row
-- is created. Idempotent. Muse runs this after DELTA #1/#2.

-- 1) Owner payment details (structured fields; DELTA #2 free-text payment_*
--    columns are superseded by these and left unused).
alter table public.platform_settings add column if not exists bank_name text;
alter table public.platform_settings add column if not exists account_title text;
alter table public.platform_settings add column if not exists iban text;
alter table public.platform_settings add column if not exists jazzcash text;
alter table public.platform_settings add column if not exists easypaisa text;

-- 2) Promo codes: admin-managed; validated via RPC so codes are not enumerable.
create table if not exists public.promo_codes (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  percent_off int not null check (percent_off between 1 and 90),
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.promo_codes enable row level security;
revoke all on public.promo_codes from anon, authenticated;
grant select, insert, update, delete on public.promo_codes to authenticated;
drop policy if exists promo_codes_admin on public.promo_codes;
create policy promo_codes_admin on public.promo_codes
  for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

create or replace function public.validate_promo(p_code text)
returns int
language sql stable security definer set search_path = public
as $$
  select percent_off from public.promo_codes
   where upper(code) = upper(trim(p_code)) and active = true
   limit 1;
$$;
revoke execute on function public.validate_promo(text) from public;
grant execute on function public.validate_promo(text) to anon, authenticated;

-- 3) Payment requests from checkout.
create table if not exists public.payment_requests (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  email text not null,
  phone text not null,
  promo_code text,
  amount_pkr int not null,
  receipt_path text,
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected')),
  note text,
  created_at timestamptz not null default now()
);
alter table public.payment_requests enable row level security;
revoke all on public.payment_requests from anon, authenticated;
grant insert on public.payment_requests to anon;
grant select, insert, update, delete on public.payment_requests to authenticated;
drop policy if exists payment_requests_public_insert on public.payment_requests;
create policy payment_requests_public_insert on public.payment_requests
  for insert to anon
  with check (status = 'pending');
drop policy if exists payment_requests_admin on public.payment_requests;
create policy payment_requests_admin on public.payment_requests
  for all to authenticated
  using (public.is_platform_admin())
  with check (public.is_platform_admin());

-- 4) Remove DELTA #2 public seller/invoice inserts (superseded by requests).
drop policy if exists sellers_public_apply on public.sellers;
revoke insert on public.sellers from anon;
drop policy if exists invoices_public_apply on public.invoices;
revoke insert on public.invoices from anon;
-- (storage bucket 'payment-proofs' + policies are in DELTA #2.)

-- DELTA #3b: owner-editable support email (blank by default; never defaults
-- to the owner login email). Shown in footer Contact + checkout help line
-- only when set.
alter table public.platform_settings add column if not exists support_email text;

-- DELTA #3c: promo snapshot on payment requests + percent range 1-100.
alter table public.payment_requests add column if not exists discount_percent int;
alter table public.promo_codes drop constraint if exists promo_codes_percent_off_check;
alter table public.promo_codes add constraint promo_codes_percent_off_check
  check (percent_off between 1 and 100);

-- DELTA #3d: contact details (seller phone from payment request; client contacts).
alter table public.sellers add column if not exists phone text;
alter table public.clients add column if not exists contact_name text;
alter table public.clients add column if not exists contact_email text;
alter table public.clients add column if not exists contact_phone text;
-- RLS unchanged: sellers/clients rows remain seller-scoped + admin-all, so
-- contact details are visible only to the owning seller and the platform
-- admin. No anon policy exposes them.

-- DELTA #3e: WhatsApp notify tracking (one-tap wa.me flow; automatic sending
-- needs WhatsApp Business/Meta Cloud API + approved template = Phase 2).
alter table public.payment_requests add column if not exists whatsapp_notified_at timestamptz;

-- DELTA #3f: atomic test-call counter (Fix batch 3, 2026-12-06).
-- The old client-side read-then-write (update calls_count = <page count> + 1)
-- silently failed whenever the seller's update was denied, and two calls
-- ending at once could overwrite each other. This RPC increments
-- server-side in one statement, only for the agent's owning seller (or the
-- platform admin), and returns the new count so the UI can sync to the
-- database value. Idempotent. Run after DELTA #3e. Until it is run, the app
-- falls back to the direct update (same ownership RLS), so nothing breaks.
create or replace function public.increment_agent_calls(p_agent_id uuid)
returns int
language plpgsql security definer set search_path = public
as $$
declare
  v_count int;
begin
  update public.agents
     set calls_count = calls_count + 1
   where id = p_agent_id
     and (seller_id = public.my_seller_id() or public.is_platform_admin())
  returning calls_count into v_count;
  if v_count is null then
    raise exception 'agent not found or not owned by caller';
  end if;
  return v_count;
end;
$$;
revoke execute on function public.increment_agent_calls(uuid) from public;
grant execute on function public.increment_agent_calls(uuid) to authenticated;

-- ============ DELTA 2026-12-06 #4 (Batch 4: client portal access) ============
-- Gap found live: a seller could create a client, but the client could
-- NEVER sign in or see a portal. clients.user_id was never set anywhere —
-- no invite, no claim, no link — so resolveClient() always returned null
-- and every client landed on "pending approval". The seller's own
-- "Client portal" button hit the same dead end, because the portal screen
-- only checked the signed-in user's own client link.
-- This delta mirrors the seller claim (claim_seller_profile): when a
-- client signs in with the contact email the seller stored, the client
-- row is claimed by matching contact_email. Idempotent. Run after DELTA #3f.
-- The seller must store the client's contact email first (Clients tab);
-- without it there is nothing to match, and the Clients tab says so.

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
  select id into v_client_id from public.clients where user_id = auth.uid() limit 1;
  if v_client_id is not null then
    return v_client_id;
  end if;
  v_email := lower(coalesce(auth.jwt() ->> 'email', ''));
  if v_email = '' then
    return null;
  end if;
  update public.clients
     set user_id = auth.uid()
   where lower(contact_email) = v_email and user_id is null and status = 'active'
   returning id into v_client_id;
  return v_client_id;
end;
$$;
revoke execute on function public.claim_client_profile() from public, anon;
grant execute on function public.claim_client_profile() to authenticated;

-- ============ DELTA 2026-12-07 #5 (Batch 5: payment links + seller pay details) ============
-- Gap found in the 100% parity audit: the reference system lets a seller
-- create a direct payment link for a client (amount + client, send by
-- WhatsApp/email, client pays, dashboard shows paid). We only had manual
-- payment records. Payment links are backed by this table; the public pay
-- page (#/pay/<token>) reads one link through get_payment_link (SECURITY
-- DEFINER) and confirms payment through confirm_payment_link — anonymous
-- visitors never read the table directly. The client pays by JazzCash /
-- Easypaisa / bank using the seller's details (seller_branding columns
-- below, set in the seller Settings tab); the seller still verifies the
-- payment in the Payments tab before it counts as verified, same as manual
-- records. A card gateway (Stripe for UK/US clients) plugs in here in
-- Phase 2. Idempotent. Run after DELTA #4.
create table if not exists public.payment_links (
  id uuid primary key default gen_random_uuid(),
  token text not null unique,
  seller_id uuid references public.sellers (id) on delete cascade,
  client_id uuid references public.clients (id) on delete cascade,
  label text not null,
  amount_pkr int not null check (amount_pkr > 0),
  method text check (method in ('jazzcash', 'bank', 'cash', 'card')),
  status text not null default 'active' check (status in ('active', 'paid', 'cancelled')),
  reference text,
  paid_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.payment_links enable row level security;

drop policy if exists payment_links_seller on public.payment_links;
create policy payment_links_seller on public.payment_links
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());

drop policy if exists payment_links_client_read on public.payment_links;
create policy payment_links_client_read on public.payment_links
  for select to authenticated
  using (client_id = public.my_client_id());

revoke all on public.payment_links from anon;
grant select, insert, update, delete on public.payment_links to authenticated;

-- Seller's receiving details, shown on their payment links.
alter table public.seller_branding add column if not exists pay_jazzcash text;
alter table public.seller_branding add column if not exists pay_easypaisa text;
alter table public.seller_branding add column if not exists pay_bank_name text;
alter table public.seller_branding add column if not exists pay_account_title text;
alter table public.seller_branding add column if not exists pay_account_number text;

-- Public read of ONE link by token (pay page). Returns the business name and
-- the seller's receiving details so the client knows where to pay.
create or replace function public.get_payment_link(p_token text)
returns table (
  token text, label text, amount_pkr int, method text, status text,
  business_name text, pay_jazzcash text, pay_easypaisa text,
  pay_bank_name text, pay_account_title text, pay_account_number text
)
language plpgsql security definer set search_path = public
as $$
begin
  return query
  select l.token, l.label, l.amount_pkr, l.method, l.status,
         coalesce(c.business_name, 'Your seller'),
         b.pay_jazzcash, b.pay_easypaisa, b.pay_bank_name,
         b.pay_account_title, b.pay_account_number
    from public.payment_links l
    left join public.clients c on c.id = l.client_id
    left join public.seller_branding b on b.seller_id = l.seller_id
   where l.token = p_token;
end;
$$;
revoke execute on function public.get_payment_link(text) from public;
grant execute on function public.get_payment_link(text) to anon, authenticated;

-- Public confirm: the client says they paid (with a reference). Only an
-- active link can be confirmed, and only once.
create or replace function public.confirm_payment_link(p_token text, p_reference text)
returns boolean
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  update public.payment_links
     set status = 'paid', reference = nullif(btrim(p_reference), ''), paid_at = now()
   where token = p_token and status = 'active'
  returning id into v_id;
  return v_id is not null;
end;
$$;
revoke execute on function public.confirm_payment_link(text, text) from public;
grant execute on function public.confirm_payment_link(text, text) to anon, authenticated;

-- ============ DELTA 2026-12-07 #6 (Batch 5: public test-call insert + review link) ============
-- (a) The calls table is authenticated-only under RLS, so an anonymous
-- visitor on a public test link could never persist their call — the
-- Conversations tab stayed empty for test-link calls. This RPC validates
-- the agent is active and belongs to the client, then inserts the call
-- server-side (transcript + real duration, never faked). The seller's own
-- test calls use createCallRow (authenticated insert) instead.
-- (b) review_url on clients: the Google review link the seller shares with
-- a client (Leads tab "Ask for review"). Local-only before this delta.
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
   where id = p_agent_id and status = 'active' and client_id = p_client_id;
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

alter table public.clients add column if not exists review_url text;

-- ============ DELTA #7 — Fix Batch 6 (2026-12-07) ============
-- Client self-signup, bookings, webhooks, referrals, recording_url,
-- domain/WhatsApp branding columns, payment_requests referrer.
-- Full file: ~/workspace/goals/aw-tech-seller-platform-ai-agents-resale/hidden_files/delta7_batch6.sql
-- DELTA #7 — Fix Batch 6 (2026-12-07). Run ONCE in Supabase SQL Editor,
-- after DELTA #5/#6. Idempotent: every statement is safe to re-run.
-- Covers: client self-signup (Step 3), bookings (Step 5), call recordings
-- column (Step 5), custom domain + WhatsApp columns (Steps 6/8),
-- referrals (Step 7), webhooks (Step 9).

-- ---------- 1) clients: 'pending' status for self-signup requests ----------
alter table public.clients drop constraint if exists clients_status_check;
alter table public.clients
  add constraint clients_status_check check (status in ('active', 'suspended', 'pending'));

-- ---------- 2) register_client: public self-signup RPC ----------
-- SECURITY DEFINER so an anonymous visitor can request an account. The row
-- is ALWAYS created as 'pending' — the seller must approve it in the
-- Clients tab before the client can sign in (claim_client_profile still
-- requires status = 'active'). A duplicate email for the same seller is
-- rejected; user_id is the Auth id of the account just created on the
-- signup page, so the portal claim matches on first sign-in.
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
  v_seller_status text;
begin
  select status into v_seller_status from public.sellers where id = p_seller_id;
  if v_seller_status is null then
    raise exception 'Seller not found.';
  end if;
  if v_seller_status <> 'active' then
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
    monthly_price_pkr, status, contact_name, contact_email, contact_phone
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
    nullif(btrim(coalesce(p_contact_phone, '')), '')
  ) returning id into v_id;
  -- p_website is accepted by the signup form but has no column on clients
  -- yet — it is not stored. The seller sees the business name + contact
  -- details on the request; the website can be added after approval.
  return v_id;
end;
$$;
revoke execute on function public.register_client(uuid, text, text, text, text, text, text, text) from public;
grant execute on function public.register_client(uuid, text, text, text, text, text, text, text) to anon, authenticated;

-- ---------- 3) bookings: real appointment slots (Step 5) ----------
create table if not exists public.bookings (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete cascade,
  agent_id uuid references public.agents (id) on delete set null,
  lead_id uuid references public.leads (id) on delete set null,
  name text not null,
  phone text,
  service text not null default '',
  appointment text not null,
  status text not null default 'booked' check (status in ('booked', 'confirmed', 'cancelled')),
  source text not null default 'chat_widget' check (source in ('chat_widget', 'test_call')),
  created_at timestamptz not null default now()
);
alter table public.bookings enable row level security;
grant select, insert, update, delete on public.bookings to authenticated;
drop policy if exists bookings_own on public.bookings;
create policy bookings_own on public.bookings
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());

-- ---------- 4) webhooks: seller n8n/HTTP endpoints (Step 9) ----------
create table if not exists public.webhooks (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  url text not null,
  events text[] not null default '{}',
  active boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.webhooks enable row level security;
grant select, insert, update, delete on public.webhooks to authenticated;
drop policy if exists webhooks_own on public.webhooks;
create policy webhooks_own on public.webhooks
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());

-- ---------- 5) referrals: seller-to-seller affiliate (Step 7) ----------
-- commission_pkr stays 0 until the platform owner sets a rate. The row is
-- written when the referred seller's payment is verified (Checkout ref=).
create table if not exists public.referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_seller_id uuid not null references public.sellers (id) on delete cascade,
  referred_email text not null,
  referred_seller_id uuid references public.sellers (id) on delete set null,
  status text not null default 'signed_up' check (status in ('signed_up', 'paid')),
  commission_pkr int not null default 0,
  created_at timestamptz not null default now()
);
alter table public.referrals enable row level security;
grant select, insert, update, delete on public.referrals to authenticated;
drop policy if exists referrals_own on public.referrals;
create policy referrals_own on public.referrals
  for all to authenticated
  using (referrer_seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (referrer_seller_id = public.my_seller_id() or public.is_platform_admin());

-- ---------- 6) calls: recording URL hook (Step 5) ----------
-- Real audio arrives with Phase 2 telephony. Until then the column stays
-- NULL and the portal shows "Recording not available yet" — never a fake.
alter table public.calls add column if not exists recording_url text;

-- ---------- 7) seller_branding: custom domain + WhatsApp (Steps 6/8) ----------
-- custom_domain already exists (schema). Domain stays 'pending' until a
-- DNS check verifies it (Phase 2); WhatsApp stays 'not_connected' until
-- the Business API number is verified (Phase 2).
alter table public.seller_branding add column if not exists domain_status text not null default 'pending' check (domain_status in ('pending', 'verified'));
alter table public.seller_branding add column if not exists whatsapp_number text;
alter table public.seller_branding add column if not exists whatsapp_status text not null default 'not_connected' check (whatsapp_status in ('not_connected', 'pending', 'connected'));

-- ---------- 8) payment_requests: affiliate referrer (Step 7) ----------
-- Checkout captures ?ref=<sellerId>; the owner sees who referred the sale.
alter table public.payment_requests add column if not exists referrer_seller_id uuid references public.sellers (id) on delete set null;

-- DELTA #7 addendum (Batch 6, Step 6): Google Calendar email on seller_branding.
alter table public.seller_branding add column if not exists google_calendar_email text;

-- DELTA #7 addendum (Batch 6, Step 6): public widget/test-call booking inserts.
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
    )
  );
grant insert on public.bookings to anon;
-- ============ DELTA 2026-12-07 #9 (Batch 9: owner expiry/renewal + audit log + seller pause) ============
-- Owner A–Z spec items 1 + 4 + 6: a seller's yearly access has a paid date
-- and an expiry; the owner sees who is expiring soon and renews; an expired
-- or suspended seller is blocked, and their public test links + client
-- portals are paused. Every owner money/status action is written to the
-- owner audit log.
--
-- SECURITY (Batch 9 gate):
-- * owner_audit_log: RLS enabled, NO direct insert/update/delete for any
--   client role. The ONLY write path is the SECURITY DEFINER function
--   log_owner_action, which refuses non-admins. Reads are admin-only.
-- * owner_set_seller_status / owner_renew_seller: SECURITY DEFINER, refuse
--   non-admins inside the function (RLS alone is not trusted for these —
--   the check is in the function body, so a stolen seller token cannot
--   suspend another seller or renew itself).
-- * seller_pause_status: SECURITY DEFINER, read-only, granted to anon +
--   authenticated. It returns ONE boolean (paused or not) — never a seller
--   row, never an expiry date, never a reason. Test links and client
--   portals call it before showing anything.
-- * No LLM/voice key storage is created here. Keys are NEVER stored in a
--   table the frontend can read (Batch 9 security correction); seller-key
--   storage is Phase 2, encrypted server-side behind an Edge Function.
-- * Idempotent. Run after DELTA #7. Do NOT run from the app — run in the
--   Supabase SQL editor.

-- ---- 1. Seller paid date + expiry (yearly access) ----
alter table public.sellers add column if not exists paid_at timestamptz;
alter table public.sellers add column if not exists expires_at timestamptz;

-- Backfill: existing sellers paid when they joined; access runs 1 year
-- from the join date (or from now when the join date is already >1y ago,
-- so nobody is silently expired by this migration).
update public.sellers
   set paid_at = coalesce(paid_at, created_at),
       expires_at = coalesce(expires_at,
         greatest(created_at + interval '365 days', now() + interval '365 days'))
 where expires_at is null;

-- ---- 2. Owner audit log (admin reads only; writes only via RPC) ----
create table if not exists public.owner_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid,
  action text not null check (action in (
    'verify_payment', 'reject_payment', 'seller_added', 'suspend_seller', 'activate_seller',
    'renew_seller', 'fee_change', 'promo_change', 'promo_create', 'promo_delete'
  )),
  target_type text not null check (target_type in ('seller', 'payment_request', 'promo', 'settings')),
  target_id text,
  detail text,
  created_at timestamptz not null default now()
);

alter table public.owner_audit_log enable row level security;

drop policy if exists owner_audit_log_admin_read on public.owner_audit_log;
create policy owner_audit_log_admin_read on public.owner_audit_log
  for select to authenticated
  using (public.is_platform_admin());

-- No direct writes for anyone: insert/update/delete have no policy, so
-- they are denied even for authenticated users. The RPC below is the
-- only writer (SECURITY DEFINER bypasses RLS by design).
revoke all on public.owner_audit_log from anon;
revoke all on public.owner_audit_log from authenticated;
grant select on public.owner_audit_log to authenticated;

-- ---- 3. Audit write path (admin-only, SECURITY DEFINER) ----
create or replace function public.log_owner_action(
  p_action text, p_target_type text, p_target_id text, p_detail text
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
begin
  if not public.is_platform_admin() then
    raise exception 'not a platform admin';
  end if;
  insert into public.owner_audit_log (actor_user_id, action, target_type, target_id, detail)
  values (auth.uid(), p_action, p_target_type, p_target_id, nullif(btrim(coalesce(p_detail, '')), ''))
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.log_owner_action(text, text, text, text) from public;
grant execute on function public.log_owner_action(text, text, text, text) to authenticated;

-- ---- 4. Owner suspend/activate (admin-only, audited, one call) ----
-- Replaces the app's direct sellers UPDATE for status changes: the check
-- lives in the function, so a non-admin caller cannot flip any seller.
create or replace function public.owner_set_seller_status(p_seller_id uuid, p_status text)
returns boolean
language plpgsql security definer set search_path = public
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'not a platform admin';
  end if;
  if p_status not in ('active', 'suspended') then
    raise exception 'invalid seller status';
  end if;
  update public.sellers set status = p_status where id = p_seller_id;
  if not found then
    return false;
  end if;
  insert into public.owner_audit_log (actor_user_id, action, target_type, target_id, detail)
  values (auth.uid(),
    case when p_status = 'suspended' then 'suspend_seller' else 'activate_seller' end,
    'seller', p_seller_id::text, 'status -> ' || p_status);
  return true;
end;
$$;
revoke execute on function public.owner_set_seller_status(uuid, text) from public;
grant execute on function public.owner_set_seller_status(uuid, text) to authenticated;

-- ---- 5. Owner renew (admin-only, audited) ----
-- Extends access by 365 days from the later of now / current expiry, so a
-- renewal never shortens a still-valid year. Sets paid_at to now.
-- Returns the new expiry, or null when the seller does not exist.
create or replace function public.owner_renew_seller(p_seller_id uuid)
returns timestamptz
language plpgsql security definer set search_path = public
as $$
declare
  v_new_expiry timestamptz;
begin
  if not public.is_platform_admin() then
    raise exception 'not a platform admin';
  end if;
  update public.sellers
     set paid_at = now(),
         expires_at = greatest(coalesce(expires_at, now()), now()) + interval '365 days'
   where id = p_seller_id
  returning expires_at into v_new_expiry;
  if v_new_expiry is null then
    return null;
  end if;
  insert into public.owner_audit_log (actor_user_id, action, target_type, target_id, detail)
  values (auth.uid(), 'renew_seller', 'seller', p_seller_id::text,
    'renewed 1 year, expires ' || to_char(v_new_expiry, 'YYYY-MM-DD'));
  return v_new_expiry;
end;
$$;
revoke execute on function public.owner_renew_seller(uuid) from public;
grant execute on function public.owner_renew_seller(uuid) to authenticated;

-- ---- 6. Seller pause check for public test links + client portals ----
-- Read-only, one boolean, no seller data leaked. True when the seller is
-- suspended, expired, or does not exist — the caller shows the same
-- "paused" card in all three cases, so the reason is not leaked either.
create or replace function public.seller_pause_status(p_seller_id uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce(
    (select (status <> 'active'
            or (expires_at is not null and expires_at < now()))
       from public.sellers where id = p_seller_id),
    true);
$$;
revoke execute on function public.seller_pause_status(uuid) from public;
grant execute on function public.seller_pause_status(uuid) to anon, authenticated;

-- ============ DELTA #10 — Phase 2 server-side foundation (2026-12-12) ============
-- Backing tables for the Phase 2 Edge Functions (supabase/functions/):
-- gemini-proxy, telephony-webhook, whatsapp-webhook, stripe-webhook,
-- create-checkout. Idempotent: every statement is safe to re-run. Run in the
-- Supabase SQL Editor after DELTA #9. Do NOT run from the app.
--
-- Security rules in this delta:
-- * seller_secrets holds ONLY ciphertext (AES-GCM ciphertext + IV, base64).
--   RLS is enabled with NO policy and all client grants revoked, so the only
--   reader/writer is the service role inside an Edge Function. A seller's
--   raw LLM/voice key is never stored in plaintext and never readable from
--   the browser. The encryption key itself is an Edge Function secret,
--   never a database value.
-- * webhook_events is the same: RLS on, no policy, service-role only.
-- * phone_setup_requests follows the existing seller-own pattern
--   (seller_id = public.my_seller_id() or platform admin), so a seller sees
--   and manages only their own number-setup requests.
-- * calls gains provider_call_sid / recording_sid so telephony webhooks can
--   find and finalise the exact call row (unique per provider call).

-- ---------- 1) seller_secrets: encrypted seller keys, service-role only ----------
create table if not exists public.seller_secrets (
  seller_id uuid primary key references public.sellers (id) on delete cascade,
  llm_key_ciphertext text,
  llm_key_iv text,
  voice_key_ciphertext text,
  voice_key_iv text,
  updated_at timestamptz not null default now()
);
alter table public.seller_secrets enable row level security;
-- No policy on purpose: anon/authenticated can neither read nor write.
-- Only the service role (Edge Functions) bypasses RLS.
revoke all on public.seller_secrets from anon, authenticated;

-- ---------- 2) phone_setup_requests: new / forwarding / SIP number setup ----------
-- One row per request to connect a phone number to an agent. Status starts
-- at 'setup_pending' and only moves when the number is really connected —
-- the UI must keep showing "Setup pending" until then.
create table if not exists public.phone_setup_requests (
  id uuid primary key default gen_random_uuid(),
  seller_id uuid not null references public.sellers (id) on delete cascade,
  client_id uuid references public.clients (id) on delete set null,
  agent_id uuid references public.agents (id) on delete set null,
  kind text not null check (kind in ('new', 'forwarding', 'sip')),
  country text,
  existing_number text,
  sip_host text,
  status text not null default 'setup_pending'
    check (status in ('setup_pending', 'in_progress', 'connected', 'rejected', 'cancelled')),
  created_at timestamptz not null default now()
);
alter table public.phone_setup_requests enable row level security;
grant select, insert, update, delete on public.phone_setup_requests to authenticated;
drop policy if exists phone_setup_requests_own on public.phone_setup_requests;
create policy phone_setup_requests_own on public.phone_setup_requests
  for all to authenticated
  using (seller_id = public.my_seller_id() or public.is_platform_admin())
  with check (seller_id = public.my_seller_id() or public.is_platform_admin());
create index if not exists phone_setup_requests_seller_idx
  on public.phone_setup_requests (seller_id, created_at desc);

-- ---------- 3) webhook_events: provider event audit, service-role only ----------
create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_type text,
  payload jsonb not null default '{}'::jsonb,
  processed_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.webhook_events enable row level security;
-- No policy on purpose: written and read only by Edge Functions
-- (service role). Payloads can contain caller/customer details, so no
-- client role gets access.
revoke all on public.webhook_events from anon, authenticated;
create index if not exists webhook_events_provider_idx
  on public.webhook_events (provider, created_at desc);

-- ---------- 4) calls: provider ids for telephony finalise/recording ----------
alter table public.calls add column if not exists provider_call_sid text;
alter table public.calls add column if not exists recording_sid text;
create unique index if not exists calls_provider_call_sid_uidx
  on public.calls (provider_call_sid)
  where provider_call_sid is not null;

-- ===== DELTA #11 (overnight 2026-12-12): easypaisa method + invoice link_id =====
-- ============ DELTA #11 — overnight payments fixes (2026-12-12) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- -> SQL Editor -> paste this whole file -> Run. Run it in that project
-- only, after the earlier deltas. Do NOT run from the app, and do not run
-- it in any other project.
--
-- WHAT IT DOES:
--   1. payment_links.method check gains 'easypaisa' (the pay page and the
--      seller Payments tab already offer Easypaisa; the table check did
--      not, so creating an Easypaisa link failed at the database).
--   2. invoices gains link_id (the payment link an invoice came from) and
--      label (human-readable invoice label), plus a unique partial index
--      on link_id so one payment link can never produce two invoices.
--
-- IDEMPOTENT: safe to re-run. The constraint is dropped if it exists and
-- recreated with the same definition; columns are added only if missing;
-- the index is created only if missing. Running it twice changes nothing
-- the second time and deletes no data.
--
-- NOTE: this file is the delta to run live. The coordinator mirrors it
-- into schema.sql separately.

-- ---------- 1) payment_links: allow 'easypaisa' ----------
alter table public.payment_links
  drop constraint if exists payment_links_method_check;
alter table public.payment_links
  add constraint payment_links_method_check
  check (method in ('jazzcash', 'easypaisa', 'bank', 'cash', 'card'));

-- ---------- 2) invoices: link_id + label ----------
alter table public.invoices
  add column if not exists link_id uuid
    references public.payment_links (id) on delete set null;
alter table public.invoices
  add column if not exists label text;

-- One invoice per payment link (rows without a link are unaffected).
create unique index if not exists invoices_link_id_unique
  on public.invoices (link_id)
  where link_id is not null;

-- ===== DELTA #12 (overnight 2026-12-12): phone setup requests hardening =====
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

-- ===== DELTA #13 (overnight 2026-12-12): chats counter + client website =====
-- ============ DELTA #13 — overnight wave-2 fixes (2026-12-12) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- -> SQL Editor -> paste this whole file -> Run. Run it in that project
-- only, after the earlier deltas. Do NOT run from the app, and do not
-- run it in any other project.
--
-- WHAT IT DOES:
--   1. public.increment_agent_chats(p_agent_id): atomic chats_count + 1
--      for an ACTIVE agent, callable by anon + authenticated. Chat
--      visitors (embed page / shared widget link) are usually signed
--      out, so unlike increment_agent_calls (seller-only) this RPC
--      cannot check ownership — it checks only that the agent is
--      active, the same gate the public lead/booking inserts use. It
--      returns the new count and touches nothing else. Honest limit:
--      anyone who knows an active agent's id can call it repeatedly
--      and inflate that agent's chat counter; no data is exposed or
--      changed beyond the counter itself.
--   2. public.clients gains a website column (the client business
--      website the seller / signup form already collects — before this
--      delta it was accepted by the forms and silently not stored).
--   3. register_client is recreated unchanged except that it now
--      stores p_website in the new column instead of discarding it.
--
-- IDEMPOTENT: safe to re-run. The column is added only if missing,
-- both functions are create-or-replace with the same definitions, and
-- grant/revoke are repeatable. Running it twice changes nothing the
-- second time and deletes no data.
--
-- NOTE: this file is the delta to run live. The coordinator mirrors it
-- into schema.sql separately. Until it has run, the app's chat counter
-- increment fails best-effort (chat itself is unaffected) and a client
-- website cannot be saved — the app says so instead of claiming it
-- saved.

-- ---------- 1) Atomic chat counter for public chat sessions ----------
-- Mirrors increment_agent_calls (DELTA #3f): one server-side statement,
-- so two visitors starting chats at once cannot overwrite each other.
-- The frontend calls it once per chat session, on the visitor's first
-- message — chats_count therefore counts chat sessions started, not
-- individual messages.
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
  returning chats_count into v_count;
  if v_count is null then
    raise exception 'agent not found or not active';
  end if;
  return v_count;
end;
$$;
revoke execute on function public.increment_agent_chats(uuid) from public;
grant execute on function public.increment_agent_chats(uuid) to anon, authenticated;

-- ---------- 2) Client website column ----------
alter table public.clients add column if not exists website text;

-- ---------- 3) register_client: store the signup website ----------
-- Same body as the DELTA #7 definition, with website added to the
-- insert. The row is still ALWAYS created as 'pending' — the seller
-- must approve it in the Clients tab before the client can sign in.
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
  v_seller_status text;
begin
  select status into v_seller_status from public.sellers where id = p_seller_id;
  if v_seller_status is null then
    raise exception 'Seller not found.';
  end if;
  if v_seller_status <> 'active' then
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

-- ===== DELTA #14 (hardening 2026-12-12): expiry enforcement + self-promote guards =====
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

-- ===== DELTA #15 (checkout integrity 2026-12-12, mirrored from delta15_checkout.sql) =====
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

-- ===== DELTA #16 (overnight wave 4): chat transcript persistence =====
-- ============ DELTA #16 — chat transcript persistence (overnight wave 4) ============
-- WHERE TO RUN: Supabase dashboard -> project "AW white label hub"
-- -> SQL Editor -> paste this whole file -> Run. Run it in that project
-- only, AFTER delta15 (it relies on delta14's seller_is_live /
-- my_seller_id helpers). Do NOT run from the app, and do not run it in
-- any other project.
--
-- GAP CLOSED: public.chats has existed since the base schema (seller /
-- client / agent / messages jsonb, seller-all + client-read RLS) but
-- nothing ever wrote or read it. Real-mode chat transcripts lived only
-- in browser memory, so the Conversations tab and the client portal
-- lost every transcript on reload, and public widget / embed chats
-- were never saved for the seller or client at all.
--
-- WHAT IT DOES:
--   1. public.insert_public_chat(p_agent_id, p_session_id, p_messages):
--      upserts ONE chat session row. The visitor's browser generates
--      the session id once per chat session and re-sends the growing
--      transcript after each message; the row is updated in place, so
--      a session is one row, not one row per message.
--      Security: SECURITY DEFINER (anon visitors cannot write the
--      chats table directly under RLS). seller_id / client_id are
--      derived from the agent row server-side — caller-supplied
--      seller/client values are never accepted (the function does not
--      even take them). The agent must be ACTIVE and its seller live
--      (delta14 seller_is_live), OR the caller must be the owning
--      seller (my_seller_id) — that second branch is the seller
--      testing their own draft/paused agent in the widget demo; an
--      anonymous caller can never satisfy it because my_seller_id()
--      is null without a seller login.
--      Caps (mirrored in src/lib/chatPersist.ts so honest chats are
--      never rejected): at most 100 messages, each text 1..2000
--      chars, whole payload at most 65536 bytes, roles only
--      'user' / 'agent', at least one user message (a greeting-only
--      open is not a conversation and stores nothing). Each message
--      is rebuilt as {role, text, at} only — extra keys a caller
--      sends are stripped, so nothing beyond what the chat itself
--      collects can be smuggled into the row.
--      Conflict guard: an update only applies when the existing row
--      belongs to the same agent AND the new transcript is at least
--      as long as the stored one, so a guessed session id cannot
--      overwrite another agent's session and an out-of-order save
--      cannot shrink a transcript. Returns true when a row was
--      written, false otherwise (unknown/paused agent, invalid
--      payload, conflict guard) — never raises for those, so the
--      chat UI is never broken by a failed save.
--      Honest limit (same as increment_agent_chats / insert_public_call):
--      anyone who knows an active agent's id can submit a fabricated
--      transcript for it. No data is exposed; the worst case is a
--      junk conversation in that seller's list, bounded by the caps.
--   2. Read indexes for the seller Conversations load (latest 50
--      sessions) and the client-portal load.
--
-- IDEMPOTENT: safe to re-run. create-or-replace function, repeatable
-- grant/revoke, indexes created only if missing. Deletes no data and
-- rewrites no existing rows.
--
-- NOTE: this file is the delta to run live. The coordinator mirrors it
-- into schema.sql separately. Until it has run, the app's chat save
-- fails best-effort (the RPC does not exist; the error is logged, the
-- chat itself works, and nothing on screen claims the transcript was
-- saved). Loading already works before this delta — the chats table
-- and its read policies predate it — it simply finds no rows yet.

-- ---------- 1) Chat session upsert (public widget/embed + owner demo) ----------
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

  -- Validate + rebuild: only {role, text, at} survives, roles are
  -- user/agent only, text is capped, and at least one user message
  -- must be present.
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

  -- Derive ownership from the agent row; never trust the caller.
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

-- ---------- 2) Read indexes (Conversations + portal loads) ----------
create index if not exists chats_seller_created_idx
  on public.chats (seller_id, created_at desc);
create index if not exists chats_client_created_idx
  on public.chats (client_id, created_at desc);

-- ===== DELTA #16b (overnight wave 4): cross-tenant consistency guards =====
-- ============ DELTA #16b — cross-tenant consistency guards (wave 4) ============
-- Run AFTER delta15. Idempotent; safe to re-run. No data is deleted or
-- rewritten and no existing row is updated: only new inserts/updates are
-- guarded. (Parent: renumber as needed and mirror into schema.sql; this
-- file deliberately does not edit schema.sql.)
--
-- Gap: delta15 added guard_client_ownership for agents/leads/bookings,
-- but the same hole stayed open everywhere else. Seller RLS policies
-- only check seller_id = me (client policies only client_id = me), so a
-- signed-in seller could attach a call / chat / payment link / invoice /
-- support message / usage event / phone number / knowledge source to
-- ANOTHER seller's client or agent with a direct API write — and that
-- client's portal (which reads by client_id) would then show the row.
-- A client could likewise file a support message under a foreign
-- seller_id. This delta closes the pattern for every remaining table
-- that carries seller_id plus client_id and/or agent_id:
--
--   calls, chats, payment_links, invoices, support_messages,
--   usage_events, phone_numbers, phone_setup_requests, prospects
--   (test_agent_id), knowledge_sources, agent_knowledge.
--
-- Invariant (same convention as delta15's guard_client_ownership —
-- it holds for everyone, platform admin and service role included;
-- there is deliberately no current_user bypass, because a consistent
-- row is the only legit owner/server write anyway):
--   * client_id set  -> that client belongs to the row's seller_id
--     (a client with a NULL seller_id is an orphan and is rejected).
--   * agent_id set   -> that agent belongs to the row's seller_id,
--     and to the row's client_id when both are set.
--   * invoices.link_id set -> that payment link belongs to the same
--     seller, and to the same client when both sides name one.
-- NULLs the app legitimately writes stay legal (verified against the
-- insert sites): payment_links.client_id and invoices.client_id may be
-- NULL (createPaymentLink/createInvoice send clientId || null),
-- calls/chats/usage_events/phone_numbers/phone_setup_requests
-- agent_id may be NULL, usage_events/phone_numbers/
-- phone_setup_requests client_id may be NULL, prospects.test_agent_id
-- may be NULL, and a payment_links/invoices row with both ids NULL
-- (legacy platform row) is left alone.
--
-- SECURITY DEFINER RPC compatibility (triggers fire inside RPCs too):
--   * insert_public_call derives seller_id from the agent and requires
--     agent.client_id = p_client_id, so its row passes by construction.
--   * confirm_payment_link only flips status/reference/paid_at on the
--     existing link; a consistent link passes unchanged.
--   * A chat RPC that derives seller/client from the agent likewise
--     passes by construction; the chats trigger is defence in depth.
--   * Edge Functions (service role): telephony call rows come from the
--     phone_numbers row + its agent, WhatsApp chat rows from the
--     seller's branding + a client resolved inside that seller + that
--     client's agent — consistent rows pass. A legacy mismatched
--     phone_numbers row would now fail its call-row write (best-effort
--     in that function; the call itself is unaffected) until the
--     number row is pointed at the right client/agent.
-- Legacy mismatched rows are not rewritten, but updating one fails
-- until it is consistent — fix seller_id/client_id/agent_id together
-- in ONE update (the guard judges the new row as a whole), exactly
-- like delta15. That failure is the honest signal, not a silent pass.
--
-- Deliberately skipped, with reason:
--   * agents/leads/bookings — already guarded by delta15.
--   * subscriptions — delta14's guard already requires the client to
--     belong to the seller (and blocks seller_platform self-writes).
--   * webhooks, seller_branding, seller_secrets — seller_id only, no
--     client/agent reference to mismatch.
--   * referrals — seller-to-seller, no client/agent; delta14 guard
--     already owns status/commission/referred_seller_id.
--   * payment_requests, platform_leads, promo_codes, platform_* —
--     no tenant ids.
--   * webhook_events, owner_audit_log — service/admin only, no
--     seller/client/agent columns to cross.
--   * clients — seller_id is the tenant root itself (FK + RLS).
--
-- Promo enumeration (validate_promo): the RPC is an anon oracle by
-- design — public checkout must price a code before payment — so a
-- guessed active code reveals its percent. What pure SQL can safely
-- do is done below: uniform NULL for unknown / inactive / empty /
-- oversized input (no distinction to learn from), exact match only,
-- same int-or-null shape the app already consumes. What SQL cannot
-- honestly do is rate-limit: there is no trustworthy caller identity
-- inside the function (forwarded-for headers are spoofable and a
-- limiter table keyed by code would let an attacker lock out the
-- real promo, while one keyed by header invites unbounded junk rows
-- and write amplification on every checkout check; pg_sleep would
-- just hold pool connections). A minimum-length rule was also NOT
-- added: the owner may legitimately run a short code, and blocking
-- it in validate_promo while delta15's checkout guard still accepts
-- it would be theatre that breaks the UI. Real mitigation: owner
-- uses long, unguessable codes, and any future rate limit belongs
-- at the Edge Function / gateway layer in front of this RPC.

-- ---------- 1) Tenant consistency guard ----------
-- One sibling of delta15's guard_client_ownership (that function is
-- left untouched: it assumes client_id NOT NULL, which is false for
-- payment_links/invoices/usage_events/phone_numbers). Fields are read
-- via to_jsonb(new) so one function serves tables with different
-- column sets (prospects.test_agent_id, invoices.link_id which older
-- databases may not have yet) without referencing a missing column.
create or replace function public.guard_tenant_consistency()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  j jsonb := to_jsonb(new);
  v_seller uuid := nullif(j ->> 'seller_id', '')::uuid;
  v_client uuid := nullif(j ->> 'client_id', '')::uuid;
  v_agent uuid := coalesce(
    nullif(j ->> 'agent_id', ''),
    nullif(j ->> 'test_agent_id', '')
  )::uuid;
  v_link uuid := nullif(j ->> 'link_id', '')::uuid;
begin
  if v_client is not null and not exists (
    select 1 from public.clients c
     where c.id = v_client and c.seller_id = v_seller
  ) then
    raise exception 'client does not belong to this seller';
  end if;
  if v_agent is not null and not exists (
    select 1 from public.agents a
     where a.id = v_agent
       and a.seller_id = v_seller
       and (v_client is null or a.client_id = v_client)
  ) then
    raise exception 'agent does not belong to this seller and client';
  end if;
  -- Only invoices carries link_id; on every other table v_link is
  -- NULL and this branch never runs.
  if v_link is not null and not exists (
    select 1 from public.payment_links l
     where l.id = v_link
       and l.seller_id = v_seller
       and (l.client_id is null or v_client is null
            or l.client_id = v_client)
  ) then
    raise exception 'payment link does not belong to this seller and client';
  end if;
  return new;
end;
$$;

-- Attach to every remaining tenant table. A table that does not exist
-- yet (its delta has not run on this database) is skipped with a
-- notice instead of failing the whole file half-applied; re-run this
-- delta after that table's delta to pick its guard up.
do $$
declare
  t text;
begin
  foreach t in array array[
    'calls', 'chats', 'payment_links', 'invoices', 'support_messages',
    'usage_events', 'phone_numbers', 'phone_setup_requests',
    'prospects', 'knowledge_sources', 'agent_knowledge'
  ] loop
    if to_regclass('public.' || t) is null then
      raise notice 'guard_tenant_consistency: table public.% does not exist yet, trigger skipped — re-run delta16b after its delta.', t;
      continue;
    end if;
    execute format(
      'drop trigger if exists %I on public.%I', t || '_tenant_guard', t);
    execute format(
      'create trigger %I before insert or update on public.%I '
      'for each row execute function public.guard_tenant_consistency()',
      t || '_tenant_guard', t);
  end loop;
end;
$$;

-- ---------- 2) validate_promo: uniform answer, bounded input ----------
-- Same contract as before (percent_off int, or NULL) so the checkout
-- UI is untouched; unknown, inactive, empty and oversized codes are
-- indistinguishable, and matching stays exact (no prefix/LIKE leak).
create or replace function public.validate_promo(p_code text)
returns int
language sql stable security definer set search_path = public
as $$
  select percent_off from public.promo_codes
   where active = true
     and length(trim(coalesce(p_code, ''))) between 1 and 128
     and upper(code) = upper(trim(p_code))
   limit 1;
$$;
revoke execute on function public.validate_promo(text) from public;
grant execute on function public.validate_promo(text) to anon, authenticated;

-- Case-variant duplicates ('SAVE10' vs 'save10' at different percents)
-- make both validate_promo and delta15's checkout guard pick an
-- arbitrary row. Forbid them going forward; if such a pair already
-- exists the index cannot build yet — say so instead of failing the
-- delta (deactivate/delete one in the owner dashboard, then re-run).
do $$
begin
  create unique index if not exists promo_codes_upper_code_unique
    on public.promo_codes (upper(code));
exception when unique_violation then
  raise notice 'promo_codes_upper_code_unique not created: case-variant duplicate promo codes already exist. Remove one in the owner dashboard, then re-run delta16b.';
end;
$$;

-- ===== mirrored from supabase/delta17_bookings.sql =====
-- ============ DELTA #17 — structured booking datetime (wave 6) ============
-- Run AFTER delta16b_cross_tenant.sql. Idempotent; safe to re-run.
-- (Parent: mirror into schema.sql; this file deliberately does not
-- edit schema.sql.)
--
-- Gap: bookings stored only the visitor's free-text appointment
-- ("tomorrow at 4 pm"). The Calendar tab sorted that text
-- alphabetically and could only offer .ics / Google Calendar export
-- when the text happened to carry an explicit year — a relative
-- phrase cannot be re-read later, because "tomorrow" meant tomorrow
-- on the day it was said.
--
-- Fix: two nullable columns. At collection time the app parses the
-- visitor's words deterministically (lib/bookings
-- parseAppointmentDateTime: relative today/tomorrow/weekday, explicit
-- month-name and unambiguous numeric dates, one unambiguous clock
-- time, read in the agent's timezone) and stores the start instant
-- plus the timezone it was read in. Ambiguous words ("tomorrow
-- evening", "04/05/2026") store NULLs and keep the free text exactly
-- as said — never a guessed instant.
--
-- Legacy rows are deliberately NOT backfilled: their relative phrases
-- referred to the day they were collected, and free text cannot be
-- parsed reliably in SQL. They keep appointment_at NULL and the
-- Calendar shows their words honestly (explicit-year legacy text can
-- still be exported, read in the agent's timezone).
--
-- Security: no policy changes. Row-level policies already cover the
-- new columns — bookings_own (seller/admin), bookings_public_insert
-- (anon, active agent of that seller+client, delta14 seller_is_live
-- gate), and the delta15 guard_client_ownership trigger all judge
-- the row as a whole, new columns included. An anon visitor could
-- already write arbitrary appointment text for an active agent; the
-- structured columns add no new reach, and the checks below bound
-- them to sane values. No data is deleted or rewritten.

alter table public.bookings
  add column if not exists appointment_at timestamptz;
alter table public.bookings
  add column if not exists appointment_timezone text;

comment on column public.bookings.appointment_at is
  'Structured appointment start instant (UTC), parsed at collection time from the visitor''s words. NULL = no unambiguous date/time was given; see appointment free text.';
comment on column public.bookings.appointment_timezone is
  'IANA timezone the visitor''s date/time was read in (the agent''s timezone). Set exactly when appointment_at is set.';

-- Constraints (added once; re-runs skip existing ones). Existing rows
-- have NULLs in both columns, so they satisfy every check.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'bookings_appointment_pair_check'
      and conrelid = 'public.bookings'::regclass
  ) then
    alter table public.bookings
      add constraint bookings_appointment_pair_check
      check ((appointment_at is null) = (appointment_timezone is null));
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'bookings_appointment_timezone_check'
      and conrelid = 'public.bookings'::regclass
  ) then
    alter table public.bookings
      add constraint bookings_appointment_timezone_check
      check (
        appointment_timezone is null
        or appointment_timezone ~ '^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$'
      );
  end if;

  if not exists (
    select 1 from pg_constraint
    where conname = 'bookings_appointment_at_range_check'
      and conrelid = 'public.bookings'::regclass
  ) then
    alter table public.bookings
      add constraint bookings_appointment_at_range_check
      check (
        appointment_at is null
        or (appointment_at >= '2000-01-01'::timestamptz
            and appointment_at < '2100-01-01'::timestamptz)
      );
  end if;
end $$;

-- Calendar reads: a seller's bookings by real appointment instant.
create index if not exists bookings_seller_appointment_at_idx
  on public.bookings (seller_id, appointment_at)
  where appointment_at is not null;

-- ===== mirrored from supabase/delta17b_seller_brand.sql =====
-- ============ DELTA #17b (Wave 6: per-seller white-label brand) ============
-- Gap: sellers set branding (name / logo / accent in seller_branding),
-- but every client-facing surface still showed the platform brand —
-- the client signup link (#/join/<sellerId>), the client portal and
-- its sign-in (#/portal/<clientId>), the public pay page
-- (#/pay/<token>), the public test link and the embed chat. The
-- branding table is seller-own-only under RLS (branding_own) and anon
-- has no grant on it, so a signed-out client could never read the
-- brand of the seller whose link they opened.
--
-- Fix: ONE narrow SECURITY DEFINER read, get_seller_brand, callable by
-- anon + authenticated. It resolves the seller from exactly one of
-- (seller id, client id, payment-link token) — the identifier the
-- surface's own URL already carries — and returns ONLY the public
-- brand fields: brand name, logo URL, accent colour, plus the
-- seller's display name. No email, no payment details, no domain /
-- WhatsApp / calendar fields, no keys. A seller who is suspended,
-- expired or unknown returns NO row (the UI then shows the honest
-- platform fallback), reusing delta14's seller_is_live so "live"
-- means exactly the same thing everywhere.
--
-- Writes are untouched: branding stays seller-editable only through
-- the existing branding_own policy and the delta14 status guard
-- (verified/connected remain owner/server-set). This delta adds no
-- table, no column and no policy.
--
-- Idempotent (create or replace + revoke/grant). Run AFTER delta14
-- (needs public.seller_is_live) — in the normal sequence that means
-- after delta16b, alongside the other wave-6 deltas. Until it runs,
-- the UI's brand lookup fails soft and every surface keeps showing
-- the platform brand exactly as before; nothing breaks.

create or replace function public.get_seller_brand(
  p_seller_id uuid default null,
  p_client_id uuid default null,
  p_pay_token text default null
)
returns table (
  brand_name text,
  logo_url text,
  accent_color text,
  seller_name text
)
language sql
stable
security definer
set search_path = public
as $$
  with resolved as (
    select case
      when p_seller_id is not null then p_seller_id
      when p_client_id is not null then
        (select c.seller_id from public.clients c where c.id = p_client_id)
      when nullif(btrim(coalesce(p_pay_token, '')), '') is not null then
        (select l.seller_id from public.payment_links l
          where l.token = btrim(p_pay_token))
    end as seller_id,
    -- Exactly one identifier: zero or several is a caller bug, and
    -- guessing which seller was meant could brand a surface with the
    -- wrong seller. No row is the safe answer.
    (
      (p_seller_id is not null)::int
      + (p_client_id is not null)::int
      + (nullif(btrim(coalesce(p_pay_token, '')), '') is not null)::int
    ) as id_count
  )
  select
    nullif(btrim(coalesce(b.brand_name, '')), ''),
    -- A logo is rendered as <img src> on public pages. Cap the size
    -- here so a huge data URL is never shipped to every visitor; the
    -- UI additionally allow-lists the URL scheme before rendering.
    case when b.logo_url is not null and length(b.logo_url) <= 2000000
         then b.logo_url end,
    -- Only the three monochrome shades the dashboard offers; the
    -- legacy column default (#1d6fe0) and anything else read as the
    -- default shade, same rule as the seller dashboard itself.
    case when lower(coalesce(b.accent_color, '')) in ('#111111', '#3f3f46', '#6b7280')
         then lower(b.accent_color) else '#111111' end,
    nullif(btrim(coalesce(s.name, '')), '')
  from resolved r
  join public.sellers s on s.id = r.seller_id
  left join public.seller_branding b on b.seller_id = s.id
  where r.id_count = 1
    and public.seller_is_live(s.id);
$$;

revoke execute on function public.get_seller_brand(uuid, uuid, text) from public;
grant execute on function public.get_seller_brand(uuid, uuid, text) to anon, authenticated;

-- ===== mirrored from supabase/delta17c_domain.sql =====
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

-- ===== mirrored from supabase/delta18_announcements.sql =====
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



-- ===== mirrored from supabase/delta19_phone_billing.sql =====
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

-- ===== mirrored from supabase/delta20_security.sql =====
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

-- ===== mirrored from supabase/delta21_gapwave.sql =====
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

-- ===== DELTA 23 (appended for fresh installs; same as delta23_pkr_safepay_wallet.sql) =====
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

-- ===== DELTA 24 (appended for fresh installs; same as delta24_public_business_name.sql) =====
-- DELTA #24 — public widget shows the real business name (2026-12-21 gap-hunt).
-- Run AFTER delta23 and BEFORE delta25. Idempotent: create or
-- replace + grants only. ORDER MATTERS: delta25 supersedes this
-- function (it adds offline_message on top of this bundle), so
-- never re-run delta24 after delta25 — that would silently drop
-- offline_message from the public bundle.
--
-- Gap: Bot Builder "Business Name" saves to clients.business_name, but
-- get_public_agent (delta20) never returned it, so the public widget /
-- test link header guessed the name from the greeting ("Welcome to X")
-- or fell back to the agent's own name. Editing the business name in
-- the builder therefore changed nothing a visitor could see.
--
-- Fix: the same narrow bundle, plus one public-facing field —
-- business_name from the agent's client row. It is returned ONLY on
-- the active + seller-live path, exactly like every other agent field
-- in the bundle; the paused bundle still leaks nothing. No contact
-- details, no system prompt, no widget extras are added.

create or replace function public.get_public_agent(p_agent_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_agent public.agents%rowtype;
  v_knowledge jsonb;
  v_sources jsonb;
  v_business_name text;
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
  select c.business_name into v_business_name
    from public.clients c where c.id = v_agent.client_id;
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
    'business_name', nullif(left(btrim(coalesce(v_business_name, '')), 200), ''),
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
      -- Object-guard: widget_settings has no jsonb-type check, so a
      -- scalar/array written via the API would make `jsonb - 'extras'`
      -- raise (scalar) or return a non-object bundle; degrade to {}.
      'widget_settings', case
        when jsonb_typeof(v_agent.widget_settings) = 'object'
          then v_agent.widget_settings - 'extras'
        else '{}'::jsonb end,
      'created_at', v_agent.created_at
    ),
    'knowledge', v_knowledge,
    'sources', v_sources
  );
end;
$$;
revoke execute on function public.get_public_agent(uuid) from public;
grant execute on function public.get_public_agent(uuid) to anon, authenticated;
-- DELTA #25 — public visitor sees the seller's offline message (2026-12-21 gap-hunt).
-- Run AFTER delta24. Idempotent: create or replace + grants only.
-- This function supersedes delta24's (same bundle + offline_message);
-- never re-run delta24 after this file.
--
-- Gap: Bot Builder "Offline message" saves to
-- agents.widget_settings -> bot -> offlineMessage, and the chat widget
-- shows it as the Away bubble — but only when the agent object carries
-- it. get_public_agent returned NO agent fields at all on the
-- draft/paused path (just paused + seller_id), which is exactly when
-- the offline message matters, so an embed / test-link visitor only
-- ever saw the generic "paused / Away" text and the seller's own
-- offline wording changed nothing a visitor could see.
--
-- Fix: the same narrow bundle, plus one public-facing field —
-- offline_message. On the draft/paused path it is returned ONLY when
-- the seller is live (a suspended/expired seller's text is not
-- broadcast; that path still returns no agent fields). It is capped
-- at 500 chars in SQL. No name, knowledge, contact details, system
-- prompt or widget extras are added to the paused bundle.

create or replace function public.get_public_agent(p_agent_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  v_agent public.agents%rowtype;
  v_knowledge jsonb;
  v_sources jsonb;
  v_business_name text;
  v_offline_message text;
begin
  select * into v_agent from public.agents where id = p_agent_id;
  if not found then
    return null;
  end if;
  v_offline_message := nullif(
    left(btrim(coalesce(v_agent.widget_settings -> 'bot' ->> 'offlineMessage', '')), 500),
    ''
  );
  -- Suspended/expired seller: existence of a paused link only — no
  -- agent fields (and no seller-written text) leak.
  if not public.seller_is_live(v_agent.seller_id) then
    return jsonb_build_object('paused', true, 'seller_id', v_agent.seller_id);
  end if;
  -- Draft/paused agent, live seller: paused link + the seller's own
  -- offline message (the text the Away bubble is meant to show).
  if v_agent.status <> 'active' then
    return jsonb_build_object(
      'paused', true,
      'seller_id', v_agent.seller_id,
      'offline_message', v_offline_message
    );
  end if;
  select c.business_name into v_business_name
    from public.clients c where c.id = v_agent.client_id;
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
    'business_name', nullif(left(btrim(coalesce(v_business_name, '')), 200), ''),
    'offline_message', v_offline_message,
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
      -- Object-guard: widget_settings has no jsonb-type check, so a
      -- scalar/array written via the API would make `jsonb - 'extras'`
      -- raise (scalar) or return a non-object bundle; degrade to {}.
      'widget_settings', case
        when jsonb_typeof(v_agent.widget_settings) = 'object'
          then v_agent.widget_settings - 'extras'
        else '{}'::jsonb end,
      'created_at', v_agent.created_at
    ),
    'knowledge', v_knowledge,
    'sources', v_sources
  );
end;
$$;
revoke execute on function public.get_public_agent(uuid) from public;
grant execute on function public.get_public_agent(uuid) to anon, authenticated;
