// Overnight wave 4: chat transcript persistence (DELTA #16).
// Run: node tests/overnight-wave4-chats.test.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  MAX_CHAT_MESSAGES, MAX_CHAT_MESSAGE_CHARS, MAX_CHAT_SESSIONS_LOADED,
  chatRowsToRecord, mergeChatMessages, newChatSessionId,
  persistChatSession, sanitizeChatMessages, shouldPersistChat,
} from '../src/lib/chatPersist.ts';

let passed = 0;
function check(name, fn) { fn(); passed += 1; console.log(`ok - ${name}`); }
async function checkAsync(name, fn) { await fn(); passed += 1; console.log(`ok - ${name}`); }
const src = (rel) => readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8');

const msg = (role, text, at = '2026-12-12T10:00:00.000Z') => ({ role, text, at });

// ---------- pure helpers ----------

check('sanitize: keeps user/agent, drops junk roles and empty text', () => {
  const out = sanitizeChatMessages([
    msg('agent', 'Hello'),
    msg('system', 'secret prompt'),
    msg('user', ''),
    msg('user', 'price?'),
    null,
    { role: 'user', text: 42, at: '' },
  ]);
  assert.deepEqual(out.map((m) => m.text), ['Hello', 'price?']);
});

check('sanitize: truncates text to the RPC cap and strips extra fields', () => {
  const out = sanitizeChatMessages([
    { role: 'user', text: 'x'.repeat(MAX_CHAT_MESSAGE_CHARS + 500), at: 't'.repeat(100), phone: '0300' },
  ]);
  assert.equal(out[0].text.length, MAX_CHAT_MESSAGE_CHARS);
  assert.equal(out[0].at.length, 40);
  assert.equal('phone' in out[0], false);
});

check('sanitize: keeps only the most recent messages at the RPC cap', () => {
  const many = Array.from({ length: MAX_CHAT_MESSAGES + 25 }, (_, i) => msg('user', `m${i}`));
  const out = sanitizeChatMessages(many);
  assert.equal(out.length, MAX_CHAT_MESSAGES);
  assert.equal(out[0].text, 'm25');
  assert.equal(out[out.length - 1].text, `m${MAX_CHAT_MESSAGES + 24}`);
});

check('sanitize: non-array input is empty, never throws', () => {
  assert.deepEqual(sanitizeChatMessages(null), []);
  assert.deepEqual(sanitizeChatMessages('nope'), []);
  assert.deepEqual(sanitizeChatMessages(undefined), []);
});

check('shouldPersistChat: greeting-only session is not saved', () => {
  assert.equal(shouldPersistChat([msg('agent', 'Welcome!')]), false);
  assert.equal(shouldPersistChat([]), false);
  assert.equal(shouldPersistChat([msg('agent', 'Welcome!'), msg('user', 'hi')]), true);
});

check('merge: dedupes exact copies (live session vs reloaded rows)', () => {
  const a = [msg('agent', 'Welcome!', '2026-12-12T10:00:00.000Z'), msg('user', 'hi', '2026-12-12T10:01:00.000Z')];
  const b = [msg('user', 'hi', '2026-12-12T10:01:00.000Z'), msg('agent', 'Hello!', '2026-12-12T10:02:00.000Z')];
  const out = mergeChatMessages(a, b);
  assert.deepEqual(out.map((m) => m.text), ['Welcome!', 'hi', 'Hello!']);
});

check('merge: chronological order, same text at different times kept', () => {
  const out = mergeChatMessages(
    [msg('user', 'yes', '2026-12-12T11:00:00.000Z')],
    [msg('user', 'yes', '2026-12-12T09:00:00.000Z')],
  );
  assert.deepEqual(out.map((m) => m.at), ['2026-12-12T09:00:00.000Z', '2026-12-12T11:00:00.000Z']);
});

check('chatRowsToRecord: groups by client, oldest session first, junk skipped', () => {
  const rows = [
    { client_id: 'c1', created_at: '2026-12-12T12:00:00Z', messages: [msg('user', 'second', '2026-12-12T12:00:00.000Z')] },
    { client_id: 'c1', created_at: '2026-12-12T09:00:00Z', messages: [msg('user', 'first', '2026-12-12T09:00:00.000Z')] },
    { client_id: 'c2', created_at: '2026-12-12T10:00:00Z', messages: [msg('user', 'other client', '2026-12-12T10:00:00.000Z')] },
    { client_id: 'c1', created_at: '2026-12-12T13:00:00Z', messages: 'not-an-array' },
    { client_id: 7, created_at: '2026-12-12T13:00:00Z', messages: [msg('user', 'bad id')] },
    null,
  ];
  const rec = chatRowsToRecord(rows);
  assert.deepEqual(rec.c1.map((m) => m.text), ['first', 'second']);
  assert.deepEqual(rec.c2.map((m) => m.text), ['other client']);
  assert.deepEqual(chatRowsToRecord([]), {});
  assert.deepEqual(chatRowsToRecord(null), {});
});

check('newChatSessionId: uuid shape, unique per call', () => {
  const a = newChatSessionId();
  const b = newChatSessionId();
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i);
  assert.notEqual(a, b);
});

check('load cap is 50 sessions', () => {
  assert.equal(MAX_CHAT_SESSIONS_LOADED, 50);
});

// persistChatSession without Supabase configured (plain node): honest
// no-save, never throws, never claims saved.
await checkAsync('persistChatSession: no Supabase -> error reported, saved=false', async () => {
  const res = await persistChatSession('agent-1', newChatSessionId(), [msg('user', 'hi')]);
  assert.equal(res.saved, false);
  assert.ok(res.error);
});

await checkAsync('persistChatSession: greeting-only -> no-op, no error', async () => {
  const res = await persistChatSession('agent-1', newChatSessionId(), [msg('agent', 'Welcome!')]);
  assert.deepEqual(res, { error: null, saved: false });
});

// ---------- delta16 SQL (static) ----------

const delta = src('supabase/delta16_chats.sql');

check('delta16: run-after-delta15 + idempotent header', () => {
  assert.match(delta, /AFTER delta15/);
  assert.match(delta, /IDEMPOTENT: safe to re-run/);
  assert.match(delta, /create or replace function public\.insert_public_chat\(/);
  assert.match(delta, /create index if not exists chats_seller_created_idx/);
  assert.match(delta, /create index if not exists chats_client_created_idx/);
});

check('delta16: security definer, search_path pinned, grants like insert_public_call', () => {
  assert.match(delta, /language plpgsql security definer set search_path = public/);
  assert.match(delta, /revoke execute on function public\.insert_public_chat\(uuid, uuid, jsonb\) from public;/);
  assert.match(delta, /grant execute on function public\.insert_public_chat\(uuid, uuid, jsonb\) to anon, authenticated;/);
});

check('delta16: seller/client derived from agent row, never caller-supplied', () => {
  assert.match(delta, /select seller_id, client_id into v_seller_id, v_client_id\s+from public\.agents/);
  assert.doesNotMatch(delta, /p_seller_id|p_client_id/);
});

check('delta16: active + live seller gate, owning-seller branch for widget demo', () => {
  assert.match(delta, /status = 'active' and public\.seller_is_live\(seller_id\)/);
  assert.match(delta, /seller_id = public\.my_seller_id\(\)/);
});

check('delta16: caps mirror chatPersist (100 msgs, 2000 chars, 64KB, roles, user required)', () => {
  assert.match(delta, /jsonb_array_length\(p_messages\) > 100/);
  assert.match(delta, /octet_length\(p_messages::text\) > 65536/);
  assert.match(delta, /elem ->> 'role' in \('user', 'agent'\)/);
  assert.match(delta, /char_length\(elem ->> 'text'\) between 1 and 2000/);
  assert.match(delta, /e ->> 'role' = 'user'/);
  // Extra keys stripped: messages rebuilt as role/text/at only.
  assert.match(delta, /jsonb_build_object\(\s+'role', elem ->> 'role',\s+'text', elem ->> 'text',\s+'at',/);
});

check('delta16: upsert conflict guard (same agent, never shrinks)', () => {
  assert.match(delta, /on conflict \(id\) do update/);
  assert.match(delta, /where public\.chats\.agent_id = excluded\.agent_id/);
  assert.match(delta, /jsonb_array_length\(excluded\.messages\)\s+>= jsonb_array_length\(public\.chats\.messages\)/);
});

check('delta16: no destructive statements', () => {
  assert.doesNotMatch(delta, /\b(delete from|drop table|truncate)\b/i);
});

// ---------- wiring (static) ----------

const app = src('src/App.tsx');
const studio = src('src/components/AgentStudio.tsx');
const widget = src('src/components/ChatWidget.tsx');
const data = src('src/lib/data.ts');
const persist = src('src/lib/chatPersist.ts');

check('embed page persists transcript (real public chat, preview prop is positioning only)', () => {
  assert.match(app, /persistChatSession\(bundle\.agent\.id, chatSessionRef\.current\.sessionId, msgs\)/);
  assert.match(widget, /must never decide persistence/);
});

check('seller widget demo persists via setChats + merges into dashboard state', () => {
  assert.match(app, /persistChatSession\(agent\.id, sessionId, msgs\)/);
  assert.match(app, /mergeChatMessages\(prev\.chats\[clientId\] \?\? \[\], msgs\)/);
});

check('builder preview never persists: local state handler, no persist import in AgentStudio', () => {
  assert.match(studio, /onMessages=\{setPreviewMessages\}/);
  assert.doesNotMatch(studio, /persistChatSession|chatPersist|insert_public_chat/);
});

check('loadSellerData loads stored chats (no more chats: {})', () => {
  assert.match(data, /listChatsSafe\(\),/);
  assert.match(data, /chats: chats\.byClient,/); assert.match(data, /chatsByAgent: chats\.byAgent,/);
  assert.doesNotMatch(data, /chats: \{\},/);
  assert.match(data, /\.from\('chats'\)/);
  assert.match(data, /\.limit\(MAX_CHAT_SESSIONS_LOADED\)/);
});

check('portal loads stored chats for client + seller preview', () => {
  assert.match(app, /listClientChats\(clientId\)/);
  assert.match(app, /chats: \{ \[previewBundle\.client\.id\]: portalChats\[previewBundle\.client\.id\] \?\? \[\] \}/);
  assert.match(app, /chats: \{ \[portalBundle\.client\.id\]: portalChats\[portalBundle\.client\.id\] \?\? \[\] \}/);
});

check('conversations tab shows saved transcripts with timestamps', () => {
  assert.match(studio, /Chat transcripts/);
  assert.match(studio, /visibleChats\.slice\(-50\)/);
});

check('graceful degradation: persist/load never throw, no saved claim in widget', () => {
  assert.match(persist, /never throws/);
  assert.match(persist, /catch \(e\) \{/);
  assert.doesNotMatch(widget, /transcript (has been )?saved/i);
});

check('no reference founder/company named in new code', () => {
  for (const [name, text] of [['delta16', delta], ['chatPersist', persist]]) {
    assert.doesNotMatch(text, /afaq|call ?ai|ai can handle/i, name);
  }
});

console.log(`\n${passed} checks passed`);
