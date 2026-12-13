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
