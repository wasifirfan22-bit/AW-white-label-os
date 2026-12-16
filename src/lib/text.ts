/**
 * Escape a literal value for PostgREST ilike: % and _ in an email
 * (e.g. "a_b@x.com", "100%@x.com") are LIKE wildcards and would
 * match other sellers' emails. Backslash is the escape character.
 */
export function escapeIlikePattern(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/** Split TTS text into sentence chunks (long utterances get cut off
 * by some speech engines; chunking keeps Ava audible to the end). */
export function chunkSpeechText(text: string, max = 180): string[] {
  const parts = text.match(/[^.!?؟۔]+[.!?؟۔]*/g)?.map((x) => x.trim()).filter(Boolean) ?? [text];
  const chunks: string[] = [];
  for (const part of parts) {
    if (part.length <= max) { chunks.push(part); continue; }
    let rest = part;
    while (rest.length > max) {
      const cut = rest.lastIndexOf(' ', max);
      const at = cut > 40 ? cut : max;
      chunks.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) chunks.push(rest);
  }
  return chunks.length ? chunks : [text];
}

/** True when a mic transcript is the agent's own TTS echoing back. */
export function isSelfEcho(transcript: string, lastAgentText: string): boolean {
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9\u0600-\u06FF ]/g, ' ').replace(/\s+/g, ' ').trim();
  const t = norm(transcript);
  const a = norm(lastAgentText);
  if (!t || !a || t.length < 12) return false;
  if (a.includes(t) || t.includes(a)) return true;
  const aWords = new Set(a.split(' '));
  const tWords = t.split(' ').filter(Boolean);
  if (tWords.length < 4) return false;
  const overlap = tWords.filter((w) => aWords.has(w)).length / tWords.length;
  return overlap >= 0.85;
}
