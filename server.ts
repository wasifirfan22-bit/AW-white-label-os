import dotenv from 'dotenv';
import express, { type Request, type Response } from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI, ThinkingLevel } from '@google/genai';

dotenv.config({ path: '.env.local' });
dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getGeminiApiKey(): string {
  return process.env.GEMINI_API_KEY?.trim() ?? '';
}

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = getGeminiApiKey();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function selectServerModel(raw?: string): { sdkModel: string; thinkingLevel: ThinkingLevel } {
  const v = (raw ?? '').trim().toLowerCase();
  if (v === 'gemini-2.5-flash-lite' || v === 'gemini-3.5-flash-lite' || v === 'gemini-3.1-flash-lite') {
    return { sdkModel: 'gemini-3.5-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL };
  }
  return { sdkModel: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW };
}

function extractErrorDetails(err: unknown): { status: number; message: string } {
  if (err && typeof err === 'object') {
    const rec = err as { status?: unknown; message?: unknown };
    const status =
      typeof rec.status === 'number' && rec.status >= 400 && rec.status < 600
        ? rec.status
        : 502;
    const rawMsg = typeof rec.message === 'string' ? rec.message : 'Gemini request failed.';
    return { status, message: rawMsg };
  }
  return { status: 502, message: 'Gemini request failed.' };
}

function normalizeHistory(
  raw: unknown,
  maxTurns: number,
): Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> {
  const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  if (!Array.isArray(raw)) return contents;
  for (const item of raw.slice(-maxTurns)) {
    if (!item || typeof item !== 'object') continue;
    const turn = item as { role?: unknown; text?: unknown };
    if (typeof turn.text !== 'string' || !turn.text.trim()) continue;
    const role = turn.role === 'agent' || turn.role === 'model' ? 'model' : 'user';
    contents.push({
      role,
      parts: [{ text: turn.text.trim().slice(0, 2000) }],
    });
  }
  return contents;
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '256kb' }));

  app.get('/api/gemini/status', (_req: Request, res: Response) => {
    res.json({ configured: Boolean(getGeminiApiKey()) });
  });

  app.post('/api/gemini/ask', async (req: Request, res: Response) => {
    const body = req.body as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }

    const { question, knowledge, businessName, model, systemPrompt, brainPrompt, history } = body as {
      question?: unknown;
      knowledge?: unknown;
      businessName?: unknown;
      model?: unknown;
      systemPrompt?: unknown;
      brainPrompt?: unknown;
      history?: unknown;
    };

    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'Question is required.' });
      return;
    }
    if (question.length > 2000) {
      res.status(400).json({ error: 'Question exceeds maximum length.' });
      return;
    }
    if (knowledge !== undefined && typeof knowledge !== 'string') {
      res.status(400).json({ error: 'Knowledge must be a string.' });
      return;
    }
    if (businessName !== undefined && typeof businessName !== 'string') {
      res.status(400).json({ error: 'Business name must be a string.' });
      return;
    }
    if (model !== undefined && typeof model !== 'string') {
      res.status(400).json({ error: 'Model must be a string.' });
      return;
    }
    if (systemPrompt !== undefined && typeof systemPrompt !== 'string') {
      res.status(400).json({ error: 'System prompt must be a string.' });
      return;
    }
    if (brainPrompt !== undefined && typeof brainPrompt !== 'string') {
      res.status(400).json({ error: 'Brain prompt must be a string.' });
      return;
    }
    if (history !== undefined && !Array.isArray(history)) {
      res.status(400).json({ error: 'History must be an array.' });
      return;
    }

    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const safeBusiness = (businessName ?? '').trim().slice(0, 200) || 'the business';
    const safeKnowledge = (knowledge ?? '').trim().slice(0, 25000);
    const safeQuestion = question.trim();
    const safeAgentPrompt = (systemPrompt ?? '').trim().slice(0, 4000);
    const safeBrainPrompt = (brainPrompt ?? '').trim().slice(0, 35000);

    let systemInstruction: string;
    if (safeBrainPrompt) {
      systemInstruction = safeBrainPrompt;
    } else {
      const systemParts = [
        `You are the AI assistant for ${safeBusiness}. Answer the visitor's question using ONLY the business knowledge provided.`,
        'Rules: keep the answer short (1-3 sentences), professional English, friendly and natural — like a helpful receptionist, not a search result.',
        'If the knowledge does not contain the answer, say "I don\'t have that information yet — please leave your name and number and the team will get back to you."',
        'Never invent prices, timings, addresses, phone numbers, services or offers. Never mention that you are an AI model, and never mention how you work.',
      ];
      if (safeAgentPrompt) {
        systemParts.push('', 'About this assistant (from its own builder settings):', safeAgentPrompt);
      }
      systemParts.push(
        '',
        'Business knowledge:',
        safeKnowledge || '(No business knowledge has been added yet.)',
      );
      systemInstruction = systemParts.join('\n');
    }

    const contents = normalizeHistory(history, 8);
    contents.push({
      role: 'user',
      parts: [{ text: safeBrainPrompt ? safeQuestion : `Visitor question: ${safeQuestion}` }],
    });

    const { sdkModel, thinkingLevel } = selectServerModel(model);

    try {
      const response = await ai.models.generateContent({
        model: sdkModel,
        contents,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel },
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      res.json({ text, model: sdkModel });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      console.error('[Gemini] server request failed:', status, message);
      res.status(status).json({ error: message });
    }
  });

  app.post('/api/gemini/assistant', async (req: Request, res: Response) => {
    const body = req.body as unknown;
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      res.status(400).json({ error: 'Invalid request body.' });
      return;
    }

    const { question, context, history } = body as {
      question?: unknown;
      context?: unknown;
      history?: unknown;
    };

    if (typeof question !== 'string' || !question.trim()) {
      res.status(400).json({ error: 'Question is required.' });
      return;
    }
    if (question.length > 2000) {
      res.status(400).json({ error: 'Question exceeds maximum length.' });
      return;
    }
    if (context !== undefined && (!context || typeof context !== 'object' || Array.isArray(context))) {
      res.status(400).json({ error: 'Context must be an object.' });
      return;
    }
    if (history !== undefined && !Array.isArray(history)) {
      res.status(400).json({ error: 'History must be an array.' });
      return;
    }

    const ai = createGeminiClient();
    if (!ai) {
      res.status(503).json({
        error: 'Gemini API key is not configured on the server.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    const ctxObj = (context ?? {}) as {
      sellerName?: unknown;
      brandName?: unknown;
      agentCount?: unknown;
      clientCount?: unknown;
      leadCount?: unknown;
    };
    const safeSeller = (typeof ctxObj.sellerName === 'string' ? ctxObj.sellerName : 'Seller').trim().slice(0, 120) || 'Seller';
    const safeBrand = (typeof ctxObj.brandName === 'string' ? ctxObj.brandName : 'the platform').trim().slice(0, 120) || 'the platform';
    const safeCount = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);

    const systemInstruction = [
      `You are Ava, the AI assistant inside ${safeBrand}, a white-label platform where sellers build and resell AI call agents and chatbots to businesses.`,
      `You are helping the seller ${safeSeller}. Their workspace right now: ${safeCount(ctxObj.agentCount)} agents, ${safeCount(ctxObj.clientCount)} clients, ${safeCount(ctxObj.leadCount)} leads.`,
      'Answer their question directly and practically in professional English, short (2-5 sentences or a short list). Help with: building agents, finding clients, outreach emails, pricing their service, demos, and using this dashboard.',
      'Dashboard facts you may use: AI Home builds agents from a chat prompt or the chips; typing "find me 10 emails of salons in London" searches their prospects list and Write email drafts an outreach email; agents are edited in Agent Studio tabs; clients get a portal link and a signup link; payment links are created in Payments; bookings appear in Calendar.',
      'Never invent features, prices, phone numbers or results. If you do not know, say so plainly. Never mention API keys or how you work.',
    ].join('\n');

    const contents = normalizeHistory(history, 6);
    contents.push({
      role: 'user',
      parts: [{ text: question.trim() }],
    });

    try {
      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents,
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const text = (response.text ?? '').trim();
      if (!text) {
        res.status(502).json({ error: 'Gemini returned an empty response.' });
        return;
      }

      res.json({ text, model: 'gemini-4-hydrogen' });
    } catch (err) {
      const { status, message } = extractErrorDetails(err);
      console.error('[Gemini] AI Home server request failed:', status, message);
      res.status(status).json({ error: message });
    }
  });

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/{*splat}', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
