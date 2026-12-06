// Gemini-backed answers for the demo agent and widget chatbot.
// The API key comes ONLY from the environment (VITE_GEMINI_API_KEY, set in
// AI Studio env vars). It is never hardcoded and never committed — see
// .env.example. The key must be a Gemini provider key (starts with "AIza").
// When no key is configured, or a call fails, callers fall back to the
// keyword matcher in chatbot.ts, so the chat always answers.

const GEMINI_MODEL = 'gemini-2.5-flash';
const GEMINI_URL = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`;

export function isGeminiConfigured(): boolean {
  try {
    return Boolean(import.meta.env.VITE_GEMINI_API_KEY?.trim());
  } catch {
    return false;
  }
}

function geminiKey(): string {
  return (import.meta.env.VITE_GEMINI_API_KEY as string | undefined)?.trim() ?? '';
}

interface GeminiPart {
  text?: string;
}

interface GeminiResponse {
  candidates?: { content?: { parts?: GeminiPart[] } }[];
}

/**
 * Ask Gemini a visitor question, grounded ONLY in the supplied knowledge.
 * Returns the answer text, or null when the key is missing, the call fails,
 * or no usable answer comes back (caller then uses the keyword fallback).
 */
export async function askGemini(
  question: string,
  knowledge: string,
  businessName: string,
): Promise<string | null> {
  const key = geminiKey();
  if (!key) {
    // Visible in the AI Studio debug panel: distinguishes "no key in this
    // build" from "key present but the call failed". Never log the key.
    console.info('[Gemini] no API key configured — keyword answers will be used');
    return null;
  }
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), 10000);
  try {
    const prompt = [
      `You are the AI assistant for ${businessName}. Answer the visitor's question using ONLY the business knowledge below.`,
      'Rules: keep the answer short (1-3 sentences), professional English, friendly and natural — like a helpful receptionist, not a search result.',
      'If the knowledge does not contain the answer, say "I don\'t have that information yet — please leave your name and number and the team will get back to you."',
      'Never invent prices, timings, addresses, phone numbers, services or offers. Never mention that you are an AI model, and never mention how you work.',
      '',
      'Business knowledge:',
      knowledge.trim() || '(No business knowledge has been added yet.)',
      '',
      `Visitor question: ${question}`,
    ].join('\n');
    const res = await fetch(GEMINI_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': key,
      },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.3, maxOutputTokens: 240 },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      console.warn('[Gemini] request failed with status', res.status, '— keyword answers will be used');
      return null;
    }
    const data = (await res.json()) as GeminiResponse;
    const text = (data.candidates?.[0]?.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join('')
      .trim();
    if (!text) {
      console.info('[Gemini] empty answer — keyword answers will be used');
      return null;
    }
    console.info('[Gemini] AI answer received');
    return text;
  } catch {
    console.warn('[Gemini] request error — keyword answers will be used');
    return null;
  } finally {
    window.clearTimeout(timeout);
  }
}
