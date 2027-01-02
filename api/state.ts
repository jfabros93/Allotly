/**
 * The web app's endpoint.
 *   GET  /api/state            -> { state }
 *   POST /api/state { ops }    -> { state }   apply changes to the saved copy
 *   POST /api/state { import } -> { state }   one-time upload of old browser data, only if nothing is saved yet
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireApp } from "./_lib/auth.js";
import { bodyOf, errorMessage, send } from "./_lib/http.js";
import { mutate, readState } from "./_lib/store.js";
import { applyOps, normalizeState, type Op } from "../shared/model.js";

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (!requireApp(req, res)) return;
  try {
    if (req.method === "GET") return send(res, 200, { state: await readState() });
    if (req.method === "POST") {
      const body = bodyOf(req);
      const ops = Array.isArray(body.ops) ? (body.ops as Op[]).slice(0, 500) : [];
      const { state } = await mutate((before, today) => {
        const blank = before.rev === 0 && before.entries.length === 0 && before.weighins.length === 0;
        const start = body.import && blank ? normalizeState(body.import, today) : before;
        return { state: applyOps(start, ops), result: null };
      });
      return send(res, 200, { state });
    }
    return send(res, 405, { error: "Method not allowed" });
  } catch (e) {
    console.error("state error:", e);
    return send(res, 500, { error: "Could not read or save data", details: errorMessage(e) });
  }
}
