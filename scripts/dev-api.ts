/**
 * Runs the /api functions locally so `npm run dev` works end to end.
 *   npm run dev:api     (in a second terminal, next to `npm run dev`)
 * Data is kept in .allotly-dev.json. The passcode is "dev" unless ALLOTLY_PASSCODE is set.
 */
import { createServer } from "node:http";
import type { VercelRequest, VercelResponse } from "@vercel/node";

process.env.ALLOTLY_PASSCODE ||= "dev";
if (!process.env.BLOB_READ_WRITE_TOKEN) process.env.ALLOTLY_DEV_FILE ||= ".allotly-dev.json";

const routes = ["state", "log", "summary", "mcp", "coach", "transcribe"];
const port = Number(process.env.PORT || 3001);

createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  const name = url.pathname.replace(/^\/api\//, "");
  if (!routes.includes(name)) { res.writeHead(404).end("Not found"); return; }
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const raw = Buffer.concat(chunks);
  const text = raw.toString("utf-8");
  let body: unknown;
  if (req.headers["content-type"] === "application/octet-stream") body = raw;
  else try { body = text ? JSON.parse(text) : undefined; } catch { body = text; }
  const vreq = Object.assign(req, { body, query: Object.fromEntries(url.searchParams) }) as unknown as VercelRequest;
  const vres = Object.assign(res, {
    status(code: number) { res.statusCode = code; return vres; },
    json(data: unknown) { res.setHeader("Content-Type", "application/json"); res.end(JSON.stringify(data)); return vres; },
  }) as unknown as VercelResponse;
  try {
    const mod = (await import(`../api/${name}.ts`)) as { default: (q: VercelRequest, s: VercelResponse) => unknown };
    await mod.default(vreq, vres);
  } catch (e) {
    console.error(e);
    if (!res.headersSent) res.writeHead(500);
    res.end(JSON.stringify({ error: String(e) }));
  }
}).listen(port, () => console.log(`Allotly API on http://localhost:${port} (passcode: ${process.env.ALLOTLY_PASSCODE})`));
