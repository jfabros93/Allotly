/**
 * POST /api/parse { text } -> { items, via }
 * Used by the app's "type what you ate" box. Reads numbers that are already in
 * the text; otherwise asks Grok for estimates (needs XAI_API_KEY). Logs nothing.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireApp } from "./_lib/auth.js";
import { BadRequest, itemsFromText } from "./_lib/actions.js";
import { bodyOf, errorMessage, send } from "./_lib/http.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!requireApp(req, res)) return;
  if (req.method !== "POST") return send(res, 405, { error: "Use POST" });
  try {
    const text = String(bodyOf(req).text ?? "").trim();
    if (!text) return send(res, 400, { error: "Nothing to read" });
    return send(res, 200, await itemsFromText(text));
  } catch (e) {
    if (e instanceof BadRequest) {
      return send(res, 422, { needsKey: true, error: "Add the calories yourself, like \"chicken burrito 650\". To have Grok estimate them here, add an xAI API key to the app (see docs/GROK.md)." });
    }
    console.error("parse error:", e);
    return send(res, 502, { error: "Grok could not be reached", details: errorMessage(e) });
  }
}
