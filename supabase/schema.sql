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
  llm_model text not null default 'GPT-4.1 (recommended)',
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
