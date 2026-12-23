// AI Home prompt intent (gap-hunt 2026-12-23al): decides whether a
// typed/spoken prompt opens the guided builder or goes to the ask
// assistant. The old inline check was two regexes (build-verb AND
// agent-noun anywhere in the text), so "don't build an agent", "how
// much does it cost to build an agent?", "make sure my chatbot
// answers in Urdu" and "my new agent is not answering calls" all
// opened a fresh build, while a Roman Urdu / Urdu-script request
// ("agent banao", "ایجنٹ بناؤ") never did. Pure helpers, no React,
// so node tests cover them directly.

import type { AgentType } from './types.ts';

const NOUN = /\b(agent|chatbot|bot|assistant)\b|ایجنٹ|چیٹ\s?بوٹ|بوٹ/;
// Strong build verbs. Roman Urdu bana-forms count, except the
// already-made forms ("bana hua agent", "agent ban gaya").
const STRONG_VERB =
  /\b(build|create|setup|set\s+up)\b|\b(banao|bana\s+do|bana\s+dein|banayein|banana|bana\s+sakte|bana\s+sakti|bana\s+saktay)\b(?!(\s+hua|\s+gaya))|بناؤ|بنا\s+دو|بنائیں|بنانا|بنا\s+سکتے|بنا\s+سکتی/;
// "make" only as make-a-agent: "make sure my chatbot..." and "make
// the agent speak Urdu" are edits/questions, not a new build.
const MAKE_VERB = /\bmake\s+(me\s+)?(a\s+|an\s+|new\s+)?(agent|chatbot|bot|assistant)\b/;
// "new agent" only when the seller asks for one: "my new agent is
// not answering calls" is a support question about an existing agent.
const NEW_AGENT =
  /\b(want|need|get|add|start)\b[^,;.!?]*\bnew\s+(agent|chatbot|bot|assistant)\b|\bnew\s+(agent|chatbot|bot|assistant)\b[^,;.!?]*\bchahiye\b|\b(want|need)\s+(a\s+|an\s+)(agent|chatbot|bot|assistant)\b|\b(agent|chatbot|bot|assistant)\s+chahiye\b|(ایجنٹ|چیٹ\s?بوٹ|بوٹ)\s+چاہیے/;
// Negation that cancels a build in the same clause. Urdu-script
// مت/نہیں/نہ and Roman Urdu mat/nahi/na included.
const NEGATION =
  /\b(don'?t|do\s+not|never|no\s+need|not\s+now|cancel|stop|mat|nahi|nahin)\b|مت|نہیں|نہ\s+(بناؤ|بنانا|بنائیں)/;
// "don't want to miss calls" negates missing, not building.
const NEGATION_OTHER = /\b(don'?t|do\s+not|never)\s+(want\s+to\s+)?(miss|lose|forget)\b/g;
// A clause that asks about building instead of asking TO build.
// "can/could/will you build..." and "kya aap ... bana sakte hain"
// are requests and stay builds.
const QUESTION_START =
  /^(how|what|why|when|where|which|is|are|do|does|did|kitna|kitne|kaise|kya|کیا|کتنا|کتنے|کیسے)\b/;
const REQUEST_QUESTION =
  /^(can|could|will|would)\s+you\b|\bbana\s+sakte\b|\bbuild\s+kar\s+sakte\b|\b(banayenge|banaoge)\b|بنا\s+سکتے|بنا\s+سکتی/;

function clauses(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[’‘]/g, "'")
    .split(/[,;.!?\n]|\bbut\b|\blekin\b|لیکن/)
    .map((c) => c.trim())
    .filter(Boolean);
}

function clauseIsBuild(clause: string): boolean {
  const verbAt = clause.search(STRONG_VERB);
  const makeAt = clause.search(MAKE_VERB);
  const newAt = clause.search(NEW_AGENT);
  const buildAt = [verbAt, makeAt, newAt].filter((i) => i >= 0).sort((a, b) => a - b)[0];
  if (buildAt === undefined) return false;
  // Strong verbs still need the thing being built in the clause
  // ("build a website" is not an agent build). MAKE/NEW_AGENT
  // already carry their noun.
  if (buildAt === verbAt && makeAt < 0 && newAt < 0 && !NOUN.test(clause)) return false;
  // Negation before the build verb cancels this clause ("don't
  // build an agent", "agent mat banao", "ایجنٹ مت بناؤ"); negation
  // after it ("build an agent that doesn't miss calls") does not.
  // "agent nahi chahiye" / "ایجنٹ نہیں چاہیے": the negation sits
  // between the noun and chahiye, after the match start.
  // "call agent banao chatbot nahi chahiye" (no comma): the build
  // verb comes first, the negated type after it — that is a build.
  // Only a nahi-chahiye with no earlier build verb cancels.
  const nahiChahiyeAt = clause.search(/\b(nahi|nahin|mat)\s+chahiye\b|نہیں\s+چاہیے/);
  if (nahiChahiyeAt >= 0 && !(verbAt >= 0 && verbAt < nahiChahiyeAt)
    && !(makeAt >= 0 && makeAt < nahiChahiyeAt)) return false;
  // Trailing negation is normal Roman Urdu/Urdu word order:
  // "agent banao mat", "ایجنٹ بناؤ مت" (gap-hunt 2026-12-23at).
  if (/\b(banao|bana\s+do|bana\s+dein|banayein|banana|build|create)\s+(mat|nahi|nahin)\b/.test(clause)
    || /(بناؤ|بنا\s+دو|بنائیں)\s+مت/.test(clause)) return false;
  const scrubbed = clause.replace(NEGATION_OTHER, ' ');
  const negAt = scrubbed.search(NEGATION);
  if (negAt >= 0 && negAt < buildAt) return false;
  if (QUESTION_START.test(clause) && !REQUEST_QUESTION.test(clause)) return false;
  return true;
}

/** True when the prompt asks to build an agent/chatbot (English,
 *  Roman Urdu or Urdu script) rather than asking about one. */
export function isBuildIntent(text: string): boolean {
  if (typeof text !== 'string' || !text.trim()) return false;
  return clauses(text).some(clauseIsBuild);
}

/** Which agent type a build prompt asks for. A negated type clause
 *  ("build a chatbot, not a call agent", "call agent nahi chahiye,
 *  chatbot banao") must not count toward the type. */
export function detectAgentType(text: string): AgentType {
  const all = clauses(typeof text === 'string' ? text : '');
  // Remove only the negated type segment, wherever it sits:
  // "build a chatbot not a call agent" (no comma) used to drop the
  // whole clause, fall back to all clauses, and answer 'both'.
  const TYPE_WORD = '(?:call|calls|phone|voice|calling|chat|chatbot|website|whatsapp|message|messages)';
  // Segment removal is bounded to the negated phrase itself — the
  // clauses are already comma-split, so [^,;]* would eat a following
  // positive type ("call agent nahi chahiye chatbot banao").
  const t = all.join(' ')
    .replace(new RegExp(`\\bwithout\\s+(?:phone\\s+)?${TYPE_WORD}\\b(?:\\s+agent)?`, 'g'), ' ')
    .replace(new RegExp(`\\b(?:not|no)\\s+(?:a\\s+|an\\s+|the\\s+)?${TYPE_WORD}\\b(?:\\s+agent)?`, 'g'), ' ')
    .replace(new RegExp(`\\b${TYPE_WORD}\\s+(?:agent\\s+)?(?:nahi|nahin|mat)\\b(?:\\s+chahiye)?`, 'g'), ' ')
    .replace(new RegExp(`\\b(?:nahi|nahin|mat)\\s+(?:a\\s+)?${TYPE_WORD}\\b(?:\\s+agent)?`, 'g'), ' ');
  const wantsCall = /\b(call|calls|phone|voice|calling)\b|کال|فون/.test(t);
  const wantsChat = /\b(chat|chatbot|website|whatsapp|message|messages)\b|چیٹ|ویب\s?سائٹ|واٹس\s?ایپ/.test(t);
  if (/\bboth\b|دونوں/.test(t) || (wantsCall && wantsChat)) return 'both';
  if (wantsCall) return 'voice';
  if (wantsChat) return 'chat';
  return 'both';
}
