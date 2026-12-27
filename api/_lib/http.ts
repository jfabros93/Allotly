import type { VercelRequest, VercelResponse } from "@vercel/node";

export const send = (res: VercelResponse, status: number, body: unknown) => {
  res.setHeader("Cache-Control", "no-store");
  return res.status(status).json(body);
};

/** The JSON body as an object, whether the platform parsed it already or not. */
export const bodyOf = (req: VercelRequest): Record<string, unknown> => {
  const b: unknown = req.body;
  if (b && typeof b === "object" && !Buffer.isBuffer(b)) return b as Record<string, unknown>;
  try {
    const text = Buffer.isBuffer(b) ? b.toString("utf-8") : typeof b === "string" ? b : "";
    const parsed: unknown = text ? JSON.parse(text) : {};
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
};

export const errorMessage = (e: unknown): string => (e instanceof Error ? e.message : "Unknown error");
