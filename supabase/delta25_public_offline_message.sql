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
