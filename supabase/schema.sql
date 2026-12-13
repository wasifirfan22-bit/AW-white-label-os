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
  llm_model text not null default 'gemini-2.5-flash',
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
