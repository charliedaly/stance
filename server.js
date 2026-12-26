// server.ts
import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
var __filename = fileURLToPath(import.meta.url);
var __dirname = path.dirname(__filename);
var PORT = Number(process.env.PORT) || 3e3;
var isProd = process.env.NODE_ENV === "production";
var ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: { "User-Agent": "aistudio-build" },
    timeout: 35e3
  }
});
var ALLOWED_ENTITY_KINDS = /* @__PURE__ */ new Set(["event", "person", "place", "media", "story", "map"]);
var ALLOWED_IMAGE_MIMES = /* @__PURE__ */ new Set(["image/jpeg", "image/png", "image/webp"]);
var MAX_TEXT_FIELD = 6e3;
var MAX_NOTES_COUNT = 20;
var MAX_MEDIA_COUNT = 20;
var MAX_IMAGES_COUNT = 2;
var MAX_IMAGE_BASE64_LEN = 22e5;
function clampStr(value, maxLen = MAX_TEXT_FIELD) {
  if (typeof value !== "string") return "";
  return value.trim().slice(0, maxLen);
}
function sanitizeRefs(raw, maxCount = 30) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw.slice(0, maxCount)) {
    if (!item || typeof item !== "object") continue;
    const rec = item;
    const kind = clampStr(rec.kind, 20);
    const id = clampStr(rec.id, 120);
    const label = clampStr(rec.label, 200);
    if (!ALLOWED_ENTITY_KINDS.has(kind) || !id || !label) continue;
    out.push({ kind, id, label });
  }
  return out;
}
var SYSTEM_INSTRUCTION = `You are a careful, factual genealogy archivist writing a concise archival dossier entry for a family history application called ChronoAtlas.

Rules:
1. Write ONLY facts supported by the provided record details, dates, linked people, places, notes, and any attached document/photo images. Do NOT invent names, dates, professions, causes, or historical claims that are not present in the source material.
2. If an attached image contains legible text (such as a birth, marriage, or death certificate, census line, letter, or caption), carefully transcribe and summarize the relevant facts (names, dates, ages, occupations, addresses, witnesses, clergy) and note any illegible parts honestly.
3. If the record has very little information, keep the dossier brief and clearly note what details remain to be verified rather than padding with speculation.
4. Format the "body" in clean, readable Markdown (short paragraphs, optional ### subheadings, bullet lists for key extracted details, > blockquote only for short verbatim excerpts from notes or certificates).
5. You may link ONLY to the provided reference IDs using exact ChronoAtlas syntax: [[kind:ID|Label]]. For example, if a person reference is {kind:"person", id:"p1", label:"John Smith"}, write [[person:p1|John Smith]]. Never invent IDs that are not in the Reference List.
6. Return JSON strictly matching the schema: {"summary": string, "body": string}. "summary" is one concise sentence (max 140 characters). "body" is 1\u20134 crisp paragraphs or compact structured notes (typically 80\u2013280 words).`;
var RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    summary: {
      type: "string",
      description: "A single concise factual sentence summarizing this record (max 140 chars)."
    },
    body: {
      type: "string",
      description: "Clean Markdown archival dossier body using only facts from the provided record, notes, and images, optionally using [[kind:ID|Label]] links strictly from the provided references."
    }
  },
  required: ["summary", "body"]
};
async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  app.use(express.json({ limit: "6mb" }));
  app.post("/api/draft-dossier", async (req, res) => {
    try {
      if (!process.env.GEMINI_API_KEY) {
        return res.status(503).json({
          error: "Drafting is unavailable because GEMINI_API_KEY is not configured in Settings \u2192 Secrets."
        });
      }
      const body = req.body;
      if (!body || typeof body !== "object") {
        return res.status(400).json({ error: "Invalid request body." });
      }
      const entityKind = clampStr(body.entityKind, 20);
      const heading = clampStr(body.heading, 240);
      if (!ALLOWED_ENTITY_KINDS.has(entityKind) || !heading) {
        return res.status(400).json({ error: "Missing valid entityKind or heading." });
      }
      const storyTitle = clampStr(body.storyTitle, 200);
      const eventType = clampStr(body.eventType, 60);
      const dateLabel = clampStr(body.dateLabel, 120);
      const description = clampStr(body.description, MAX_TEXT_FIELD);
      const source = clampStr(body.source, 500);
      const placeSummary = clampStr(body.placeSummary, 500);
      const personMeta = clampStr(body.personMeta, 800);
      const notes = [];
      if (Array.isArray(body.notes)) {
        for (const n of body.notes.slice(0, MAX_NOTES_COUNT)) {
          if (!n || typeof n !== "object") continue;
          const rec = n;
          const text = clampStr(rec.text, 4e3);
          if (!text) continue;
          notes.push({ type: clampStr(rec.type, 80) || "Note", text });
        }
      }
      const mediaItems = [];
      if (Array.isArray(body.mediaItems)) {
        for (const m of body.mediaItems.slice(0, MAX_MEDIA_COUNT)) {
          if (!m || typeof m !== "object") continue;
          const rec = m;
          const title = clampStr(rec.title, 240);
          if (!title) continue;
          mediaItems.push({
            title,
            date: clampStr(rec.date, 60) || void 0,
            mime: clampStr(rec.mime, 80) || void 0
          });
        }
      }
      const refs = sanitizeRefs(body.references, 40);
      const imageBlocks = [];
      if (Array.isArray(body.images)) {
        for (const img of body.images.slice(0, MAX_IMAGES_COUNT)) {
          if (!img || typeof img !== "object") continue;
          const rec = img;
          const mimeType = clampStr(rec.mimeType, 40).toLowerCase();
          const data = typeof rec.data === "string" ? rec.data.trim() : "";
          if (!ALLOWED_IMAGE_MIMES.has(mimeType) || !data || data.length > MAX_IMAGE_BASE64_LEN || !/^[A-Za-z0-9+/=]+$/.test(data)) {
            continue;
          }
          imageBlocks.push({ type: "image", mime_type: mimeType, data });
        }
      }
      const sections = [
        `Record type: ${entityKind}`,
        `Title: ${heading}`
      ];
      if (storyTitle) sections.push(`Story context: ${storyTitle}`);
      if (eventType) sections.push(`Event type: ${eventType}`);
      if (dateLabel) sections.push(`Date: ${dateLabel}`);
      if (placeSummary) sections.push(`Place: ${placeSummary}`);
      if (personMeta) sections.push(`Details: ${personMeta}`);
      if (description) sections.push(`Description:
${description}`);
      if (source) sections.push(`Source citation: ${source}`);
      if (notes.length > 0) {
        sections.push(
          `Associated notes:
${notes.map((n, i) => `--- Note ${i + 1} (${n.type}) ---
${n.text}`).join("\n")}`
        );
      }
      if (mediaItems.length > 0) {
        sections.push(
          `Associated media items:
${mediaItems.map(
            (m) => `- ${m.title}${m.date ? ` (${m.date})` : ""}${m.mime ? ` [${m.mime}]` : ""}`
          ).join("\n")}`
        );
      }
      if (imageBlocks.length > 0) {
        sections.push(
          `Attached images: ${imageBlocks.length} scan(s) provided below for careful transcription/inspection.`
        );
      }
      if (refs.length > 0) {
        sections.push(
          `Reference list (ONLY use these exact IDs if adding [[kind:ID|Label]] links):
${refs.map((r) => `- ${r.kind}:${r.id} => ${r.label}`).join("\n")}`
        );
      }
      const promptText = `Draft a factual, well-structured archival dossier for this record.

${sections.join("\n\n")}`;
      const interactionInput = imageBlocks.length > 0 ? [...imageBlocks, { type: "text", text: promptText }] : promptText;
      const interaction = await ai.interactions.create({
        model: "gemini-3.5-flash-lite",
        system_instruction: SYSTEM_INSTRUCTION,
        input: interactionInput,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: RESPONSE_SCHEMA
        },
        generation_config: {
          thinking_level: "minimal"
        }
      });
      const rawOutput = interaction.output_text?.trim() || "";
      if (!rawOutput) {
        return res.status(502).json({ error: "Drafting returned an empty response." });
      }
      let parsed;
      try {
        parsed = JSON.parse(rawOutput);
      } catch {
        return res.json({
          summary: "",
          body: rawOutput
        });
      }
      const summary = clampStr(parsed.summary, 240);
      const draftBody = typeof parsed.body === "string" ? parsed.body.trim().slice(0, 12e3) : "";
      if (!draftBody) {
        return res.status(502).json({ error: "Drafting returned an empty dossier body." });
      }
      return res.json({ summary, body: draftBody });
    } catch (err) {
      const status = err && typeof err === "object" && "status" in err && typeof err.status === "number" ? err.status : 500;
      const rawMsg = err instanceof Error ? err.message : "Unexpected server error.";
      if (status === 403 || rawMsg.includes("API_KEY_INVALID") || rawMsg.includes("PERMISSION_DENIED")) {
        return res.status(403).json({
          error: "The API key was rejected. Please verify your key in Settings \u2192 Secrets."
        });
      }
      if (status === 429 || rawMsg.includes("RESOURCE_EXHAUSTED")) {
        return res.status(429).json({
          error: "Rate limit or quota reached. Wait a moment and retry, or check your billing tier in Settings \u2192 Secrets."
        });
      }
      if (rawMsg.includes("TimeoutError") || rawMsg.toLowerCase().includes("timed out")) {
        return res.status(504).json({
          error: "Drafting timed out. Please retry."
        });
      }
      console.error("Error in /api/draft-dossier:", rawMsg);
      return res.status(status >= 400 && status < 600 ? status : 500).json({
        error: rawMsg
      });
    }
  });
  if (!isProd) {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      const indexFile = path.join(distDir, "index.html");
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send("App build not found. Run npm run build first.");
      }
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`ChronoAtlas server listening on http://localhost:${PORT}`);
  });
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
