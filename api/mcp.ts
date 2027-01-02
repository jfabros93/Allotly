/**
 * MCP endpoint, so Grok (or any MCP client) can use Allotly as a connector.
 * Add this URL as a custom connector / MCP server:  https://<your-app>/api/mcp
 *
 * A small stateless "streamable HTTP" server: each POST carries one JSON-RPC
 * message (or a batch) and gets a plain JSON reply.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireBot } from "./_lib/auth.js";
import { BadRequest } from "./_lib/actions.js";
import { TOOLS, callTool } from "./_lib/tools.js";
import { bodyOf, errorMessage } from "./_lib/http.js";

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };

async function handleRpc(msg: Rpc): Promise<object | null> {
  const reply = (result: unknown) => ({ jsonrpc: "2.0", id: msg.id ?? null, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: msg.id ?? null, error: { code, message } });
  const isNotification = msg.id === undefined || msg.id === null;
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return reply({
        protocolVersion: PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0],
        capabilities: { tools: {} },
        serverInfo: { name: "allotly", title: "Allotly calorie budget", version: "2.0.0" },
        instructions: "Allotly is the user's weekly calorie budget. When they say what they ate, estimate calories and call log_food; for workouts call log_exercise. Always tell them what is left today after logging.",
      });
    }
    case "ping": return reply({});
    case "tools/list": return reply({ tools: TOOLS });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = (msg.params?.arguments as Record<string, unknown>) ?? {};
      try {
        const { text, data } = await callTool(name, args);
        return reply({ content: [{ type: "text", text }], structuredContent: data });
      } catch (e) {
        if (!(e instanceof BadRequest)) console.error("mcp tool error:", e);
        // Tool problems are reported as a result the model can read and fix, not as a protocol error.
        return reply({ content: [{ type: "text", text: `Error: ${errorMessage(e)}` }], isError: true });
      }
    }
    default:
      return isNotification ? null : fail(-32601, `Method not found: ${msg.method}`);
  }
}

export default async function handler(req: VercelRequest, res: VercelResponse) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method === "GET" || req.method === "DELETE") {
    // No server-initiated stream and no sessions to end.
    res.setHeader("Allow", "POST");
    return res.status(405).json({ jsonrpc: "2.0", id: null, error: { code: -32000, message: "Use POST" } });
  }
  if (req.method !== "POST") return res.status(405).end();
  if (!requireBot(req, res)) return;

  const raw: unknown = Array.isArray(req.body) ? req.body : bodyOf(req);
  const batch = Array.isArray(raw);
  const messages = (batch ? raw : [raw]) as Rpc[];
  if (messages.length === 0 || messages.some((m) => !m || typeof m !== "object" || typeof m.method !== "string")) {
    return res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
  }
  const replies: object[] = [];
  for (const m of messages) {
    const r = await handleRpc(m);
    if (r) replies.push(r);
  }
  // Only notifications: accepted, nothing to send back.
  if (replies.length === 0) return res.status(202).end();
  return res.status(200).json(batch ? replies : replies[0]);
}
