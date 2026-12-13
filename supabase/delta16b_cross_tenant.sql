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
