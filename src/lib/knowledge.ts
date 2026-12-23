// Knowledge-base channel routing (DELTA #20): each Q&A / fact line can
// be voice-only, chat-only, or both. In the Studio text format the
// channel rides as a leading [voice] / [chat] tag (no tag = both), so
// the existing text editor, DB rows (channel column) and public bundle
// all carry the same information.

import type { KnowledgeChannel, KnowledgeItem } from './types';

export function normalizeChannel(raw: unknown): KnowledgeChannel {
  // Case/padding from a hand-edited DB row or legacy import must not
  // silently widen a voice-only fact to 'both' (gap-hunt 2026-12-23at:
  // 'VOICE' and ' voice ' both became 'both', leaking voice-only
  // knowledge into chat).
  const v = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return v === 'voice' || v === 'chat' ? v : 'both';
}

export function parseKnowledgeLine(line: string): KnowledgeItem | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const tag = trimmed.match(/^\[(voice|chat|both)\]\s*/i);
  const channel = tag ? normalizeChannel(tag[1].toLowerCase()) : 'both';
  const rest = tag ? trimmed.slice(tag[0].length) : trimmed;
  // Empty question/answer are allowed while editing in the Studio row
  // editor: clearing the answer to retype it must not turn the line
  // into a plain fact "Q: … A:" (gap-hunt 2026-12-22h). Empty items
  // are filtered out of answers and the publish gate below.
  const qa = rest.match(/^Q:\s*(.*?)\s*A:\s*(.*)$/i);
  if (qa) return { question: qa[1], answer: qa[2], channel };
  return { question: '', answer: rest, channel };
}

export function parseKnowledgeItems(text: string): KnowledgeItem[] {
  const items: KnowledgeItem[] = [];
  for (const line of (text ?? '').split('\n')) {
    const item = parseKnowledgeLine(line);
    if (item) items.push(item);
  }
  return items;
}

export function formatKnowledgeItem(item: KnowledgeItem): string {
  // An unknown channel ('sms', undefined) is 'both', never a literal
  // [sms] tag the parser would read back as fact text.
  const channel = normalizeChannel(item.channel);
  const tag = channel !== 'both' ? `[${channel}] ` : '';
  // One item is one line. A newline inside a saved answer used to
  // split it on re-parse: the continuation line lost its [voice]/[chat]
  // tag and leaked into the other channel's knowledge.
  const oneLine = (v: string) => String(v ?? '').replace(/[\r\n]+/g, ' ').trim();
  const question = oneLine(item.question);
  const answer = oneLine(item.answer);
  return question ? `${tag}Q: ${question} A: ${answer}` : `${tag}${answer}`;
}

export function formatKnowledgeItems(items: KnowledgeItem[]): string {
  return items.map(formatKnowledgeItem).join('\n');
}

/**
 * True when an item carries real knowledge. Empty rows (being edited),
 * a bare [voice]/[chat] tag, and the old Studio placeholder row
 * ("Q: New question A: Answer") are not knowledge — they must neither
 * reach the brain nor satisfy the publish gate.
 */
export function isRealKnowledgeItem(item: KnowledgeItem): boolean {
  const answer = String(item?.answer ?? '').trim();
  if (!answer) return false;
  if (String(item?.question ?? '').trim() === 'New question' && answer === 'Answer') return false;
  return true;
}

/** Knowledge text for one surface: voice answers never see chat-only
 *  facts and chat never sees voice-only facts. Tags are stripped. */
function channelLines(items: KnowledgeItem[], channel: 'voice' | 'chat'): string {
  const seen = new Set<string>();
  return items
    .filter(isRealKnowledgeItem)
    .filter((item) => { const c = normalizeChannel(item.channel); return c === 'both' || c === channel; })
    .map((item) => formatKnowledgeItem({ ...item, channel: 'both' }))
    // The same fact saved twice (typed + imported) reached the brain
    // twice; one copy is the same knowledge.
    .filter((line) => {
      // Same fact retyped with extra spaces / a full stop is one fact.
      const key = line.toLowerCase().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .join('\n');
}

export function knowledgeForChannel(text: string, channel: 'voice' | 'chat'): string {
  return channelLines(parseKnowledgeItems(text), channel);
}

export function itemsForChannel(items: KnowledgeItem[], channel: 'voice' | 'chat'): string {
  return channelLines(items ?? [], channel);
}

/**
 * Why this agent must not be published yet, or null when it may go
 * live. Single rule for the Studio Publish button AND the agents-list
 * menu Publish action — the menu used to set the agent active with no
 * greeting/knowledge check, publishing an agent that answers from
 * nothing. `sources` are the agent's Knowledge Base sources.
 */
export function publishIssue(input: {
  firstMessage: string;
  knowledge: string;
  sources?: Array<{ enabled: boolean; content: string }>;
}): string | null {
  if (!String(input.firstMessage ?? '').trim()) {
    return 'Add a greeting (first message) before publishing.';
  }
  const hasKnowledge =
    parseKnowledgeItems(input.knowledge ?? '').some(isRealKnowledgeItem) ||
    (input.sources ?? []).some(
      (src) => src?.enabled && parseKnowledgeItems(src.content ?? '').some(isRealKnowledgeItem),
    );
  if (!hasKnowledge) {
    return 'Add business knowledge (Knowledge Base) before publishing — the agent must not answer from nothing.';
  }
  return null;
}
