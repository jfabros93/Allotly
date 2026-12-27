/**
 * POST /api/coach { messages: [{ role: "user" | "assistant", content }] } -> { reply, logged, removed }
 * The in-app chat. Needs XAI_API_KEY.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireApp } from "./_lib/auth.js";
import { runCoach, type ChatMessage } from "./_lib/coach.js";
import { grokConfigured } from "./_lib/grok.js";
import { bodyOf, errorMessage, send } from "./_lib/http.js";

const MAX_MESSAGES = 16;
const MAX_CHARS = 1500;

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!requireApp(req, res)) return;
  if (req.method !== "POST") return send(res, 405, { error: "Use POST" });
  if (!grokConfigured()) return send(res, 422, { needsKey: true, error: "The coach needs an xAI API key. Add XAI_API_KEY to the project in Vercel and redeploy." });

  const raw = bodyOf(req).messages;
  const messages: ChatMessage[] = (Array.isArray(raw) ? raw : [])
    .filter((m): m is ChatMessage => !!m && typeof m === "object" && (m.role === "user" || m.role === "assistant") && typeof m.content === "string" && m.content.trim() !== "")
    .slice(-MAX_MESSAGES)
    .map((m) => ({ role: m.role, content: m.content.slice(0, MAX_CHARS) }));
  if (messages.length === 0 || messages[messages.length - 1].role !== "user") return send(res, 400, { error: "Send a message" });

  try {
    return send(res, 200, await runCoach(messages));
  } catch (e) {
    console.error("coach error:", e);
    return send(res, 502, { error: "The coach couldn't reach Grok. Try again in a moment.", details: errorMessage(e) });
  }
}
