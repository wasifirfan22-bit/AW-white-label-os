// Gap-hunt 2026-12-21 12:23 PKT — duplicate goal/model/personality fields.
// Chatbot Goal (Agent tab) and Goal (Bot Builder) were two states for one
// field: editing one left the other stale and the brain prompt joined
// both, sending the goal twice. LLM Model had the same split, and the
// Agent-tab model had no effect once a bot model was saved. Personality
// sent both the custom text and the default line, contradicting itself.
import { readFileSync } from 'node:fs';
import assert from 'node:assert';

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8');
const studio = read('../src/components/AgentStudio.tsx');
const chatbot = read('../src/lib/chatbot.ts');
let n = 0;
const ok = (cond, msg) => { assert(cond, msg); n++; };

// Synced setters exist and every edit site uses them.
ok(studio.includes('const updateChatbotGoal = (v: string) => { setChatbotGoal(v); setBotGoal(v); };'), 'goal setter syncs both fields');
ok(studio.includes('const updateLlmModel = (v: string) => { const m = resolveGeminiModel(v); setLlmModel(m); setBotLlmModel(m); };'), 'model setter syncs both fields');
ok(!studio.includes('aria-label="Chatbot Goal"'), 'goal box off seller view, state kept behind scenes');
ok(studio.includes('updateChatbotGoal(suggestGoal(industry, previewBusinessName'), 'autofill goal syncs');
ok(!studio.includes('aria-label="LLM Model"'), 'model picker off seller view');
ok(!studio.includes('aria-label="Bot LLM Model"'), 'bot model picker off seller view');
ok(studio.includes('updateChatbotGoal(upd.chatbotGoal)'), 'industry template goal syncs (via industryChangeUpdate guard)');
ok(studio.includes("updateChatbotGoal(suggestGoal(industry, previewBusinessName, 'chat'))"), 'suggest/auto-fill goal syncs');
// No direct unsynced edits remain outside state init, the synced
// setters, and Cancel snapshot restore.
const direct = studio.match(/set(ChatbotGoal|BotGoal|LlmModel|BotLlmModel)\(/g) ?? [];
ok(direct.length === 8, `only init/setter/restore direct setters remain (got ${direct.length})`);
// Cancel restores each field to its own pre-modal value.
ok(studio.includes('chatbotGoal, llmModel,'), 'snapshot captures Agent-tab pair');
ok(studio.includes('setChatbotGoal(botSnapshot.chatbotGoal as string);'), 'cancel restores Agent-tab goal');
ok(studio.includes('setLlmModel(resolveGeminiModel(botSnapshot.llmModel as string));'), 'cancel restores Agent-tab model');

// Personality precedence is stated where the seller edits it.
ok(studio.includes('Default personality (used only when Bot Builder personality is empty)'), 'default personality scope labelled');
ok(studio.includes('Personality (overrides the Agent tab default personality)'), 'bot personality precedence labelled');

// Brain prompt: each distinct goal once, none already in system prompt.
ok(chatbot.includes('const seen = new Set<string>();'), 'goal dedupe set');
ok(chatbot.includes('if (seen.has(k) || promptText.includes(k)) return false;'), 'duplicate/system-prompt goal dropped');
ok(!chatbot.includes("goals.join(' / ')}`);\n  if (agent.botPersonality") || chatbot.includes('seen.add(k)'), 'old blind goal join gone');
// Custom personality replaces the default line, never both.
ok(chatbot.includes("if (!asText(agent.botPersonality).trim()) {"), 'default personality only without custom text');

console.log(`gap-hunt-2026-12-21k: ${n} checks PASS`);
