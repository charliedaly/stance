import 'dotenv/config';
import express from 'express';
import path from 'path';
import fs from 'fs';
import {fileURLToPath} from 'url';
import {GoogleGenAI} from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {'User-Agent': 'aistudio-build'},
    timeout: 35000,
  },
});

const ALLOWED_ENTITY_KINDS = new Set(['event', 'person', 'place', 'media', 'story', 'map', 'note']);
const ALLOWED_IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_TEXT_FIELD = 6000;
const MAX_NOTES_COUNT = 20;
const MAX_MEDIA_COUNT = 20;
const MAX_IMAGES_COUNT = 2;
const MAX_IMAGE_BASE64_LEN = 2_200_000; // ~1.6 MB binary

function clampStr(value: unknown, maxLen = MAX_TEXT_FIELD): string {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, maxLen);
}

interface RefItem {
  kind: string;
  id: string;
  label: string;
}

function sanitizeRefs(raw: unknown, maxCount = 30): RefItem[] {
  if (!Array.isArray(raw)) return [];
  const out: RefItem[] = [];
  for (const item of raw.slice(0, maxCount)) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const kind = clampStr(rec.kind, 20);
    const id = clampStr(rec.id, 120);
    const label = clampStr(rec.label, 200);
    if (!ALLOWED_ENTITY_KINDS.has(kind) || !id || !label) continue;
    out.push({kind, id, label});
  }
  return out;
}

const SYSTEM_INSTRUCTION = `You are a careful, factual genealogy archivist writing a concise archival dossier entry for a family history application called ChronoAtlas.

Rules:
1. Write ONLY facts supported by the provided record details, dates, linked people, places, notes, and any attached document/photo images. Do NOT invent names, dates, professions, causes, or historical claims that are not present in the source material.
2. If an attached image contains legible text (such as a birth, marriage, or death certificate, census line, letter, or caption), carefully transcribe and summarize the relevant facts (names, dates, ages, occupations, addresses, witnesses, clergy) and note any illegible parts honestly.
3. If the record has very little information, keep the dossier brief and clearly note what details remain to be verified rather than padding with speculation.
4. Format the "body" in clean, readable Markdown (short paragraphs, optional ### subheadings, bullet lists for key extracted details, > blockquote only for short verbatim excerpts from notes or certificates).
5. You may link ONLY to the provided reference IDs using exact ChronoAtlas syntax: [[kind:ID|Label]]. For example, if a person reference is {kind:"person", id:"p1", label:"John Smith"}, write [[person:p1|John Smith]]. Never invent IDs that are not in the Reference List.
6. Return JSON strictly matching the schema: {"summary": string, "body": string}. "summary" is one concise sentence (max 140 characters). "body" is 1–4 crisp paragraphs or compact structured notes (typically 80–280 words).`;

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    summary: {
      type: 'string',
      description: 'A single concise factual sentence summarizing this record (max 140 chars).',
    },
    body: {
      type: 'string',
      description:
        'Clean Markdown archival dossier body using only facts from the provided record, notes, and images, optionally using [[kind:ID|Label]] links strictly from the provided references.',
    },
  },
  required: ['summary', 'body'],
};

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({limit: '6mb'}));

  app.post('/api/draft-dossier', async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({
          error:
            'Drafting is unavailable because GEMINI_API_KEY is not configured in Settings → Secrets.',
        });
      }

      const body = req.body;
      if (!body || typeof body !== 'object') {
        return res.status(400).json({error: 'Invalid request body.'});
      }

      const entityKind = clampStr(body.entityKind, 20);
      const heading = clampStr(body.heading, 240);
      if (!ALLOWED_ENTITY_KINDS.has(entityKind) || !heading) {
        return res.status(400).json({error: 'Missing valid entityKind or heading.'});
      }

      const storyTitle = clampStr(body.storyTitle, 200);
      const eventType = clampStr(body.eventType, 60);
      const dateLabel = clampStr(body.dateLabel, 120);
      const description = clampStr(body.description, MAX_TEXT_FIELD);
      const source = clampStr(body.source, 500);
      const placeSummary = clampStr(body.placeSummary, 500);
      const personMeta = clampStr(body.personMeta, 800);

      const notes: Array<{type: string; text: string}> = [];
      if (Array.isArray(body.notes)) {
        for (const n of body.notes.slice(0, MAX_NOTES_COUNT)) {
          if (!n || typeof n !== 'object') continue;
          const rec = n as Record<string, unknown>;
          const text = clampStr(rec.text, 4000);
          if (!text) continue;
          notes.push({type: clampStr(rec.type, 80) || 'Note', text});
        }
      }

      const mediaItems: Array<{title: string; date?: string; mime?: string}> = [];
      if (Array.isArray(body.mediaItems)) {
        for (const m of body.mediaItems.slice(0, MAX_MEDIA_COUNT)) {
          if (!m || typeof m !== 'object') continue;
          const rec = m as Record<string, unknown>;
          const title = clampStr(rec.title, 240);
          if (!title) continue;
          mediaItems.push({
            title,
            date: clampStr(rec.date, 60) || undefined,
            mime: clampStr(rec.mime, 80) || undefined,
          });
        }
      }

      const refs = sanitizeRefs(body.references, 40);

      const imageBlocks: Array<{type: 'image'; mime_type: string; data: string}> = [];
      if (Array.isArray(body.images)) {
        for (const img of body.images.slice(0, MAX_IMAGES_COUNT)) {
          if (!img || typeof img !== 'object') continue;
          const rec = img as Record<string, unknown>;
          const mimeType = clampStr(rec.mimeType, 40).toLowerCase();
          const data = typeof rec.data === 'string' ? rec.data.trim() : '';
          if (
            !ALLOWED_IMAGE_MIMES.has(mimeType) ||
            !data ||
            data.length > MAX_IMAGE_BASE64_LEN ||
            !/^[A-Za-z0-9+/=]+$/.test(data)
          ) {
            continue;
          }
          imageBlocks.push({type: 'image', mime_type: mimeType, data});
        }
      }

      const sections: string[] = [
        `Record type: ${entityKind}`,
        `Title: ${heading}`,
      ];
      if (storyTitle) sections.push(`Story context: ${storyTitle}`);
      if (eventType) sections.push(`Event type: ${eventType}`);
      if (dateLabel) sections.push(`Date: ${dateLabel}`);
      if (placeSummary) sections.push(`Place: ${placeSummary}`);
      if (personMeta) sections.push(`Details: ${personMeta}`);
      if (description) sections.push(`Description:\n${description}`);
      if (source) sections.push(`Source citation: ${source}`);

      if (notes.length > 0) {
        sections.push(
          `Associated notes:\n${notes
            .map((n, i) => `--- Note ${i + 1} (${n.type}) ---\n${n.text}`)
            .join('\n')}`
        );
      }

      if (mediaItems.length > 0) {
        sections.push(
          `Associated media items:\n${mediaItems
            .map(
              (m) =>
                `- ${m.title}${m.date ? ` (${m.date})` : ''}${m.mime ? ` [${m.mime}]` : ''}`
            )
            .join('\n')}`
        );
      }

      if (imageBlocks.length > 0) {
        sections.push(
          `Attached images: ${imageBlocks.length} scan(s) provided below for careful transcription/inspection.`
        );
      }

      if (refs.length > 0) {
        sections.push(
          `Reference list (ONLY use these exact IDs if adding [[kind:ID|Label]] links):\n${refs
            .map((r) => `- ${r.kind}:${r.id} => ${r.label}`)
            .join('\n')}`
        );
      }

      const promptText = `Draft a factual, well-structured archival dossier for this record.\n\n${sections.join('\n\n')}`;

      const interactionInput =
        imageBlocks.length > 0
          ? [...imageBlocks, {type: 'text' as const, text: promptText}]
          : promptText;

      const interaction = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        system_instruction: SYSTEM_INSTRUCTION,
        input: interactionInput,
        store: false,
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: RESPONSE_SCHEMA,
        },
        generation_config: {
          thinking_level: 'minimal',
        },
      });

      const rawOutput = interaction.output_text?.trim() || '';
      if (!rawOutput) {
        return res.status(502).json({error: 'Drafting returned an empty response.'});
      }

      let parsed: {summary?: unknown; body?: unknown};
      try {
        parsed = JSON.parse(rawOutput);
      } catch {
        // If JSON parsing ever fails, treat output as raw Markdown body
        return res.json({
          summary: '',
          body: rawOutput,
        });
      }

      const summary = clampStr(parsed.summary, 240);
      const rawDraftBody =
        typeof parsed.body === 'string' ? parsed.body.trim().slice(0, 12000) : '';
      if (!rawDraftBody) {
        return res.status(502).json({error: 'Drafting returned an empty dossier body.'});
      }

      // Unwrap any [[kind:id|label]] mention whose kind:id wasn't in the provided references
      const allowedRefKeys = new Set(refs.map((r) => `${r.kind}:${r.id}`));
      const draftBody = rawDraftBody.replace(
        /\[\[(person|place|event|media|story|map|note):([^\]|]+)\|([^\]]+)\]\]/g,
        (full, kind: string, id: string, label: string) =>
          allowedRefKeys.has(`${kind}:${id.trim()}`) ? full : label
      );

      return res.json({summary, body: draftBody});
    } catch (err: unknown) {
      const status =
        err && typeof err === 'object' && 'status' in err && typeof (err as {status?: unknown}).status === 'number'
          ? (err as {status: number}).status
          : 500;
      const rawMsg = err instanceof Error ? err.message : 'Unexpected server error.';

      if (status === 403 || rawMsg.includes('API_KEY_INVALID') || rawMsg.includes('PERMISSION_DENIED')) {
        return res.status(403).json({
          error:
            'The API key was rejected. Please verify your key in Settings → Secrets.',
        });
      }
      if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')) {
        return res.status(429).json({
          error:
            'Rate limit or quota reached. Wait a moment and retry, or check your billing tier in Settings → Secrets.',
        });
      }
      if (rawMsg.includes('TimeoutError') || rawMsg.toLowerCase().includes('timed out')) {
        return res.status(504).json({
          error: 'Drafting timed out. Please retry.',
        });
      }

      console.error('Error in /api/draft-dossier:', rawMsg);
      return res.status(status >= 400 && status < 600 ? status : 500).json({
        error: rawMsg,
      });
    }
  });

  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('App build not found. Run npm run build first.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ChronoAtlas server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
