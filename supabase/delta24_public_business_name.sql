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
