import type { VercelRequest, VercelResponse } from "@vercel/node";

export type Reply = { status: number; body: any; headers: Record<string, string> };

/** Call an API handler the way Vercel would, without a network. */
export async function call(
  handler: (req: VercelRequest, res: VercelResponse) => unknown,
  opts: { method?: string; headers?: Record<string, string>; body?: unknown; query?: Record<string, string> } = {},
): Promise<Reply> {
  const out: Reply = { status: 200, body: undefined, headers: {} };
  const res = {
    setHeader(k: string, v: string) { out.headers[k.toLowerCase()] = v; return res; },
    status(c: number) { out.status = c; return res; },
    json(b: unknown) { out.body = JSON.parse(JSON.stringify(b)); return res; },
    end() { return res; },
  };
  const headers: Record<string, string> = {};
  Object.entries(opts.headers ?? {}).forEach(([k, v]) => { headers[k.toLowerCase()] = v; });
  const req = { method: opts.method ?? "GET", headers, body: opts.body, query: opts.query ?? {} };
  await handler(req as unknown as VercelRequest, res as unknown as VercelResponse);
  return out;
}

export const PASS = { "X-Allotly-Passcode": "test-pass" };
