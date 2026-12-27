/** GET /api/summary -> what is eaten and left today and this week, plus today's entries. */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireBot } from "./_lib/auth.js";
import { getSummary } from "./_lib/actions.js";
import { errorMessage, send } from "./_lib/http.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!requireBot(req, res)) return;
  if (req.method !== "GET") return send(res, 405, { error: "Use GET" });
  try {
    return send(res, 200, await getSummary());
  } catch (e) {
    console.error("summary error:", e);
    return send(res, 500, { error: "Could not read data", details: errorMessage(e) });
  }
}
