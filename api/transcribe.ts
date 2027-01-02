/**
 * POST /api/transcribe  (raw audio, Content-Type: application/octet-stream, X-Audio-Type: audio/webm|audio/mp4|...)
 *   -> { text }
 * Speech to text for the coach's microphone. The audio is passed to xAI and not stored here.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireApp } from "./_lib/auth.js";
import { grokConfigured } from "./_lib/grok.js";
import { errorMessage, send } from "./_lib/http.js";

/** Vercel refuses bodies over 4.5 MB; a minute of speech is well under 1 MB. */
const MAX_BYTES = 4_000_000;
const EXT: Record<string, string> = { "audio/webm": "webm", "audio/mp4": "m4a", "audio/ogg": "ogg", "audio/aac": "aac", "audio/mpeg": "mp3", "audio/wav": "wav" };

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!requireApp(req, res)) return;
  if (req.method !== "POST") return send(res, 405, { error: "Use POST" });
  if (!grokConfigured()) return send(res, 422, { error: "Voice needs an xAI API key. Add XAI_API_KEY to the project in Vercel and redeploy." });

  const audio: unknown = req.body;
  if (!Buffer.isBuffer(audio) || audio.length === 0) return send(res, 400, { error: "No audio received" });
  if (audio.length > MAX_BYTES) return send(res, 413, { error: "That recording is too long. Keep it under a minute." });
  const type = String(req.headers["x-audio-type"] ?? "").split(";")[0].trim().toLowerCase();
  const ext = EXT[type];
  if (!ext) return send(res, 415, { error: "This browser's audio format isn't supported." });

  try {
    const form = new FormData();
    form.append("format", "true"); // "six hundred" -> 600
    form.append("language", "en");
    form.append("file", new Blob([new Uint8Array(audio)], { type }), `note.${ext}`); // xAI requires the file last
    const base = (process.env.XAI_BASE_URL || "https://api.grok.com/v1").replace(/\/+$/, "");
    const r = await fetch(`${base}/stt`, {
      method: "POST",
      headers: { Authorization: `Bearer ${process.env.XAI_API_KEY}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    if (!r.ok) throw new Error(`Transcription failed (${r.status}): ${(await r.text()).slice(0, 300)}`);
    const data = (await r.json()) as { text?: unknown };
    return send(res, 200, { text: typeof data.text === "string" ? data.text.trim().slice(0, 1500) : "" });
  } catch (e) {
    console.error("transcribe error:", e);
    return send(res, 502, { error: "Couldn't turn that into text. Try again, or type it.", details: errorMessage(e) });
  }
}
