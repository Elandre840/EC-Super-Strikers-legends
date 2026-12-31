import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function cleanText(input: unknown, maxLen = 80): string {
  if (typeof input !== 'string') return '';
  return input.replace(/[\r\n\t<>]/g, ' ').trim().slice(0, maxLen);
}

function cleanLang(input: unknown): 'English' | 'isiXhosa' | 'Afrikaans' {
  if (input === 'isiXhosa' || input === 'Afrikaans') return input;
  return 'English';
}

const modelCooldownUntil = new Map<string, number>();

function isModelCoolingDown(model: string): number {
  const until = modelCooldownUntil.get(model) ?? 0;
  const remainingMs = until - Date.now();
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : 0;
}

function recordRateLimit(model: string, err: unknown) {
  const msg = err instanceof Error ? err.message : String(err);
  // Default 5 minute cooldown if upstream doesn't specify; cap at 15 min in memory
  // so upgrading the key or quota resets promptly after restart or wait.
  let cooldownMs = 5 * 60 * 1000;
  const match = msg.match(/retry in\s+(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i);
  if (match && (match[1] || match[2] || match[3])) {
    const h = Number(match[1] || 0);
    const m = Number(match[2] || 0);
    const s = Number(match[3] || 0);
    const parsed = (h * 3600 + m * 60 + s) * 1000;
    if (parsed > 0) {
      cooldownMs = Math.min(parsed, 15 * 60 * 1000);
    }
  }
  modelCooldownUntil.set(model, Date.now() + cooldownMs);
}

function extractGeminiError(err: unknown, model?: string): { status: number; message: string; retryAfterSec?: number } {
  const msg = err instanceof Error ? err.message : String(err);
  if (/API_KEY_INVALID|PERMISSION_DENIED|403/i.test(msg)) {
    return {
      status: 403,
      message: 'Please check your Gemini API key in the Settings > Secrets panel.',
    };
  }
  if (/RESOURCE_EXHAUSTED|429|quota|rate limit/i.test(msg)) {
    if (model) recordRateLimit(model, err);
    const retryAfterSec = model ? isModelCoolingDown(model) : 60;
    return {
      status: 429,
      retryAfterSec,
      message:
        'AI daily limit reached on the Free Tier. Check Settings > Secrets to use a billing-enabled key, or try again later.',
    };
  }
  return {
    status: 500,
    message: 'Unable to reach the AI service right now. Please try again.',
  };
}

const app = express();
app.use(express.json({ limit: '100kb' }));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, aiConfigured: Boolean(getGeminiClient()) });
});

// 1. AI Hometown World Generator
app.post('/api/world/generate', async (req: Request, res: Response) => {
  const town = cleanText(req.body?.town, 60);
  const province = cleanText(req.body?.province, 60);
  const country = cleanText(req.body?.country, 60) || 'South Africa';
  const language = cleanLang(req.body?.language);

  if (!town) {
    res.status(400).json({ error: 'Please enter a hometown or city name.' });
    return;
  }

  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'AI world generation requires a configured GEMINI_API_KEY in Settings > Secrets.',
    });
    return;
  }

  const worldModel = 'gemini-helium';
  const waitSec = isModelCoolingDown(worldModel);
  if (waitSec > 0) {
    res.status(429).json({
      retryAfterSec: waitSec,
      error: 'AI daily limit reached on the Free Tier. Check Settings > Secrets to use a billing-enabled key, or try again later.',
    });
    return;
  }

  try {
    const prompt = `Create a vibrant, fictional, culturally authentic street football mini-league inspired by ${town}${province ? `, ${province}` : ''}, ${country}.
Keep everything original, positive, and fictional (do NOT copy real trademarked clubs or municipal orgs).
Language flavor for chants and vibe: ${language} (if isiXhosa or Afrikaans, weave in natural authentic words/phrases with English meaning clear).
Return 4 distinctive local-feeling street football clubs with bold contrasting jersey hex colors suitable for bright visibility on dark emerald night turf. Each club has 3 fun fictional teammate names matching local culture.`;

    const interaction = await ai.interactions.create({
      model: worldModel,
      input: prompt,
      system_instruction:
        'You are the creative director for EC Super Strikers, a street football RPG celebrating hometown pride. Return strictly valid JSON matching the requested schema.',
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            worldTitle: { type: 'string' },
            stadiumName: { type: 'string' },
            derbyName: { type: 'string' },
            vibe: { type: 'string' },
            crowdChants: {
              type: 'array',
              items: { type: 'string' },
            },
            clubs: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  id: { type: 'string' },
                  name: { type: 'string' },
                  shortName: { type: 'string' },
                  identity: { type: 'string' },
                  rivalryHook: { type: 'string' },
                  playStyle: {
                    type: 'string',
                    enum: ['Technical', 'Counter', 'Physical', 'Balanced'],
                  },
                  primaryHex: { type: 'string' },
                  secondaryHex: { type: 'string' },
                  rating: { type: 'integer' },
                  teammates: {
                    type: 'array',
                    items: { type: 'string' },
                  },
                },
                required: [
                  'id',
                  'name',
                  'shortName',
                  'identity',
                  'rivalryHook',
                  'playStyle',
                  'primaryHex',
                  'secondaryHex',
                  'rating',
                  'teammates',
                ],
              },
            },
          },
          required: ['worldTitle', 'stadiumName', 'derbyName', 'vibe', 'crowdChants', 'clubs'],
        },
      },
    });

    const raw = interaction.output_text?.trim();
    if (!raw) {
      throw new Error('Empty response from model');
    }
    const parsed = JSON.parse(raw);
    const clubs = Array.isArray(parsed.clubs) ? parsed.clubs.slice(0, 4) : [];
    const safeHex = (val: unknown, fallback: string) =>
      typeof val === 'string' && /^#[0-9a-fA-F]{6}$/.test(val) ? val : fallback;

    res.json({
      town,
      province: province || country,
      country,
      worldTitle: cleanText(parsed.worldTitle, 70) || `${town} Street League`,
      stadiumName: cleanText(parsed.stadiumName, 70) || `${town} Floodlight Arena`,
      derbyName: cleanText(parsed.derbyName, 70) || `${town} Derby`,
      vibe: cleanText(parsed.vibe, 220),
      crowdChants: Array.isArray(parsed.crowdChants)
        ? parsed.crowdChants.slice(0, 3).map((c: unknown) => cleanText(c, 80))
        : [],
      clubs: clubs.map((c: Record<string, unknown>, idx: number) => ({
        id: cleanText(c.id, 30) || `club-${idx + 1}`,
        name: cleanText(c.name, 40) || `${town} FC ${idx + 1}`,
        shortName: cleanText(c.shortName, 4).toUpperCase() || `T${idx + 1}`,
        identity: cleanText(c.identity, 100),
        rivalryHook: cleanText(c.rivalryHook, 100),
        playStyle:
          c.playStyle === 'Technical' ||
          c.playStyle === 'Counter' ||
          c.playStyle === 'Physical' ||
          c.playStyle === 'Balanced'
            ? c.playStyle
            : 'Balanced',
        primaryHex: safeHex(c.primaryHex, ['#f2b72c', '#2563eb', '#dc2626', '#16a34a'][idx % 4]),
        secondaryHex: safeHex(c.secondaryHex, '#111827'),
        rating: Math.max(70, Math.min(89, Number(c.rating) || 78)),
        teammates: Array.isArray(c.teammates)
          ? c.teammates.slice(0, 3).map((t: unknown) => cleanText(t, 28))
          : ['Sizwe', 'Dario', 'Mpho'],
      })),
    });
  } catch (err) {
    const { status, message, retryAfterSec } = extractGeminiError(err, worldModel);
    if (status === 429) {
      console.warn(`World generation rate limited on ${worldModel} (cooldown ${retryAfterSec}s).`);
    } else {
      console.error('World generation error:', err instanceof Error ? err.message : err);
    }
    res.status(status).json({ error: message, retryAfterSec });
  }
});

// 2. AI Live Match Commentary
app.post('/api/commentary', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    });
    return;
  }

  const eventType = cleanText(req.body?.eventType, 32) || 'goal';
  const playerName = cleanText(req.body?.playerName, 40) || 'The Striker';
  const nickname = cleanText(req.body?.nickname, 30);
  const playerTeam = cleanText(req.body?.playerTeam, 40) || 'Home';
  const opponentTeam = cleanText(req.body?.opponentTeam, 40) || 'Away';
  const scoreHome = Math.max(0, Math.min(99, Number(req.body?.scoreHome) || 0));
  const scoreAway = Math.max(0, Math.min(99, Number(req.body?.scoreAway) || 0));
  const town = cleanText(req.body?.town, 50) || 'Qonce';
  const language = cleanLang(req.body?.language);
  const minute = Math.max(0, Math.min(120, Number(req.body?.minute) || 1));
  const detail = cleanText(req.body?.detail, 80);

  const commentaryModel = 'gemini-3.5-flash-lite';
  const waitSec = isModelCoolingDown(commentaryModel);
  if (waitSec > 0) {
    res.status(429).json({
      retryAfterSec: waitSec,
      error: 'Live AI commentary paused due to Free Tier rate limits.',
    });
    return;
  }

  try {
    const langGuide =
      language === 'isiXhosa'
        ? 'Mix lively isiXhosa exclamations (like "Yho!", "Laduma!", "Shibobo!", "Ngena!", "Hayibo!") naturally with punchy English so everyone feels the Eastern Cape energy.'
        : language === 'Afrikaans'
          ? 'Mix lively South African Afrikaans football energy (like "Dis \'n doel!", "Wat \'n skoot!", "Lekker man!", "Kom ons gaan!", "Sjoe!") naturally with punchy English.'
          : 'Energetic South African street football commentator voice — punchy, charismatic, funny, proud of the hometown crowd.';

    const prompt = `Match moment: ${eventType.toUpperCase()}
Town: ${town}
Player: ${playerName}${nickname ? ` ("${nickname}")` : ''}
Score: ${playerTeam} ${scoreHome} - ${scoreAway} ${opponentTeam}
Time: ${minute}'
Extra context: ${detail || 'High-intensity 3v3 street football under the floodlights'}
Write ONE short, explosive live broadcast commentary call (maximum 18 words). ${langGuide}`;

    const interaction = await ai.interactions.create({
      model: commentaryModel,
      input: prompt,
      system_instruction:
        'You are the viral stadium announcer for EC Super Strikers. Output strictly valid JSON with a short explosive commentary line, crowdTag (2 words max), and hypeLevel (1-100).',
      generation_config: { thinking_level: 'minimal' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            line: { type: 'string' },
            crowdTag: { type: 'string' },
            hypeLevel: { type: 'integer' },
          },
          required: ['line', 'crowdTag', 'hypeLevel'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    res.json({
      line: cleanText(parsed.line, 160),
      crowdTag: cleanText(parsed.crowdTag, 24) || 'Crowd Erupts',
      hypeLevel: Math.max(50, Math.min(100, Number(parsed.hypeLevel) || 88)),
    });
  } catch (err) {
    const { status, message, retryAfterSec } = extractGeminiError(err, commentaryModel);
    if (status === 429) {
      console.warn(`Commentary rate limited on ${commentaryModel} (cooldown ${retryAfterSec}s).`);
    } else {
      console.error('Commentary error:', err instanceof Error ? err.message : err);
    }
    res.status(status).json({ error: message, retryAfterSec });
  }
});

// 3. AI Striker Card Scouting Report
app.post('/api/scouting-report', async (req: Request, res: Response) => {
  const ai = getGeminiClient();
  if (!ai) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured in Settings > Secrets.',
    });
    return;
  }

  const name = cleanText(req.body?.name, 40) || 'Rising Striker';
  const nickname = cleanText(req.body?.nickname, 30);
  const hometown = cleanText(req.body?.hometown, 50) || 'Qonce';
  const position = cleanText(req.body?.position, 10) || 'ST';
  const playStyle = cleanText(req.body?.playStyle, 30) || 'Speed Finisher';
  const rank = cleanText(req.body?.rank, 30) || 'Street Kid';
  const goals = Math.max(0, Number(req.body?.goals) || 0);
  const wins = Math.max(0, Number(req.body?.wins) || 0);
  const respect = Math.max(0, Number(req.body?.respect) || 0);
  const language = cleanLang(req.body?.language);

  const scoutModel = 'gemini-helium';
  const waitSec = isModelCoolingDown(scoutModel);
  if (waitSec > 0) {
    res.status(429).json({
      retryAfterSec: waitSec,
      error: 'AI daily limit reached on the Free Tier. Check Settings > Secrets to use a billing-enabled key, or try again later.',
    });
    return;
  }

  try {
    const prompt = `Write a hype, viral-ready street football scouting card blurb for ${name}${nickname ? ` "${nickname}"` : ''} from ${hometown}.
Position: ${position}, Style: ${playStyle}, Current Rank: ${rank}, Goals: ${goals}, Wins: ${wins}, Respect: ${respect}.
Flavor language: ${language}. Keep it punchy, proud, and authentic.`;

    const interaction = await ai.interactions.create({
      model: scoutModel,
      input: prompt,
      system_instruction:
        'You are the chief talent scout for EC Super Strikers. Return strictly valid JSON with short punchy copy designed for a shareable player card.',
      generation_config: { thinking_level: 'low' },
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            tagline: { type: 'string' },
            scoutNote: { type: 'string' },
            signatureMove: { type: 'string' },
            nextChallenge: { type: 'string' },
          },
          required: ['tagline', 'scoutNote', 'signatureMove', 'nextChallenge'],
        },
      },
    });

    const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
    res.json({
      tagline: cleanText(parsed.tagline, 70),
      scoutNote: cleanText(parsed.scoutNote, 180),
      signatureMove: cleanText(parsed.signatureMove, 40),
      nextChallenge: cleanText(parsed.nextChallenge, 90),
    });
  } catch (err) {
    const { status, message, retryAfterSec } = extractGeminiError(err, scoutModel);
    if (status === 429) {
      console.warn(`Scouting report rate limited on ${scoutModel} (cooldown ${retryAfterSec}s).`);
    } else {
      console.error('Scouting report error:', err instanceof Error ? err.message : err);
    }
    res.status(status).json({ error: message, retryAfterSec });
  }
});

async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`EC Super Strikers server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
