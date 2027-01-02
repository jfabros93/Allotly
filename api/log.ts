/**
 * Log food or exercise from a bot.
 *   POST   /api/log  { items: [{ name, calories, type? }], date? }   type is "food" (default) or "exercise"
 *   POST   /api/log  { text: "lunch 600, ran 2 miles", date? }
 *   POST   /api/log  { undo: true }      or  DELETE /api/log        remove the last thing the bot logged
 * date: "today" (default), "yesterday", a day name, or YYYY-MM-DD.
 * The reply always includes `message`, a sentence with what is left today and this week.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireBot } from "./_lib/auth.js";
import { BadRequest, logItems, undoLast } from "./_lib/actions.js";
import { bodyOf, errorMessage, send } from "./_lib/http.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!requireBot(req, res)) return;
  try {
    const body = bodyOf(req);
    if (req.method === "DELETE" || (req.method === "POST" && body.undo === true)) return send(res, 200, await undoLast());
    if (req.method === "POST") return send(res, 200, await logItems(body));
    return send(res, 405, { error: "Use POST" });
  } catch (e) {
    if (e instanceof BadRequest) return send(res, 400, { error: e.message });
    console.error("log error:", e);
    return send(res, 500, { error: "Could not log", details: errorMessage(e) });
  }
}
