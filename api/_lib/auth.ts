import { createHash, timingSafeEqual } from "node:crypto";
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { send } from "./http.js";

const digest = (s: string) => createHash("sha256").update(s).digest();
/** Compare secrets without leaking how many characters matched. */
const same = (a: string, b: string) => timingSafeEqual(digest(a), digest(b));

const header = (req: VercelRequest, name: string): string => {
  const v = req.headers[name];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};

const bearer = (req: VercelRequest): string => {
  const m = header(req, "authorization").match(/^Bearer\s+(.+)$/i);
  return m ? m[1].trim() : "";
};

/**
 * The web app: passcode in the X-Allotly-Passcode header.
 * Returns true when the request may continue; otherwise the response is already sent.
 */
export function requireApp(req: VercelRequest, res: VercelResponse): boolean {
  const expected = process.env.ALLOTLY_PASSCODE;
  if (!expected) { send(res, 500, { error: "ALLOTLY_PASSCODE is not set on the server" }); return false; }
  const got = header(req, "x-allotly-passcode");
  if (!got || !same(got, expected)) { send(res, 401, { error: "Unauthorized" }); return false; }
  return true;
}

/**
 * A bot (Grok or anything else). Accepts ALLOTLY_BOT_TOKEN, or the passcode if
 * no bot token has been set up. The secret can arrive as "Authorization: Bearer",
 * the X-Allotly-Passcode header, or a ?key= on the URL for connector screens
 * that only take a URL.
 */
export function requireBot(req: VercelRequest, res: VercelResponse): boolean {
  const accepted = [process.env.ALLOTLY_BOT_TOKEN, process.env.ALLOTLY_PASSCODE].filter((s): s is string => !!s);
  if (accepted.length === 0) { send(res, 500, { error: "ALLOTLY_PASSCODE is not set on the server" }); return false; }
  const key = req.query?.key;
  const got = bearer(req) || header(req, "x-allotly-passcode") || (Array.isArray(key) ? key[0] : key) || "";
  if (!got || !accepted.some((s) => same(got, s))) { send(res, 401, { error: "Unauthorized" }); return false; }
  return true;
}
