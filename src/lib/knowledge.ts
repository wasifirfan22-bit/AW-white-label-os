// Knowledge-base channel routing (DELTA #20): each Q&A / fact line can
// be voice-only, chat-only, or both. In the Studio text format the
// channel rides as a leading [voice] / [chat] tag (no tag = both), so
// the existing text editor, DB rows (channel column) and public bundle
// all carry the same information.

import type { KnowledgeChannel, KnowledgeItem } from './types';

export function normalizeChannel(raw: unknown): KnowledgeChannel {
  return raw === 'voice' || raw === 'chat' ? raw : 'both';
}

export function parseKnowledgeLine(line: string): KnowledgeItem | null {
  const trimmed = line.trim();
  if (!trimmed) return null;
  const tag = trimmed.match(/^\[(voice|chat|both)\]\s*/i);
  const channel = tag ? normalizeChannel(tag[1].toLowerCase()) : 'both';
  const rest = tag ? trimmed.slice(tag[0].length) : trimmed;
  const qa = rest.match(/^Q:\s*(.+?)\s*A:\s*(.+)$/i);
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
  const tag = item.channel && item.channel !== 'both' ? `[${item.channel}] ` : '';
  return item.question
    ? `${tag}Q: ${item.question} A: ${item.answer}`
    : `${tag}${item.answer}`;
}

export function formatKnowledgeItems(items: KnowledgeItem[]): string {
  return items.map(formatKnowledgeItem).join('\n');
}

/** Knowledge text for one surface: voice answers never see chat-only
 *  facts and chat never sees voice-only facts. Tags are stripped. */
export function knowledgeForChannel(text: string, channel: 'voice' | 'chat'): string {
  return parseKnowledgeItems(text)
    .filter((item) => item.channel === 'both' || item.channel === channel)
    .map((item) => formatKnowledgeItem({ ...item, channel: 'both' }))
    .join('\n');
}

export function itemsForChannel(items: KnowledgeItem[], channel: 'voice' | 'chat'): string {
  return items
    .filter((item) => item.channel === 'both' || item.channel === channel)
    .map((item) => formatKnowledgeItem({ ...item, channel: 'both' }))
    .join('\n');
}
