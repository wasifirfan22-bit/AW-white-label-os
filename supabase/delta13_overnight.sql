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
