/**
 * MCP endpoint, so Grok (or any MCP client) can use Allotly as a connector.
 * Add this URL as a custom connector / MCP server:  https://<your-app>/api/mcp
 *
 * A small stateless "streamable HTTP" server: each POST carries one JSON-RPC
 * message (or a batch) and gets a plain JSON reply.
 */
import type { VercelRequest, VercelResponse } from "@vercel/node";
import { requireBot } from "./_lib/auth.js";
import { BadRequest, getSummary, logItems, logWeight, undoLast } from "./_lib/actions.js";
import { bodyOf, errorMessage } from "./_lib/http.js";

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

const ITEMS = {
  type: "array",
  minItems: 1,
  items: {
    type: "object",
    properties: {
      name: { type: "string", description: "Short name of the item, e.g. 'Chicken burrito'" },
      calories: { type: "number", description: "Your best single estimate in kcal for the amount described" },
    },
    required: ["name", "calories"],
  },
};
const DATE = { type: "string", description: "Which day: 'today' (default), 'yesterday', a day name like 'tue', or YYYY-MM-DD" };

const TOOLS = [
  {
    name: "log_food",
    description: "Log what the user ate or drank in their Allotly calorie budget. Estimate the calories of each item yourself from what they described (assume a typical serving if they gave no amount), then call this once with every item. Returns how many calories are left today and this week; tell the user that.",
    inputSchema: { type: "object", properties: { items: ITEMS, date: DATE }, required: ["items"] },
  },
  {
    name: "log_exercise",
    description: "Log exercise the user did, as calories burned. Estimate the burn yourself. Burned calories are added back to the budget. Returns what is left today and this week.",
    inputSchema: { type: "object", properties: { items: ITEMS, date: DATE }, required: ["items"] },
  },
  {
    name: "get_summary",
    description: "Get the user's calorie status: eaten and burned today, today's target, calories left today and this week, and today's logged items. Use it for questions like 'how much do I have left?' or 'can I afford dessert?'.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "undo_last_entry",
    description: "Remove the most recent item that was logged through this connector. Use when the user says it was wrong or asks to undo.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "log_weight",
    description: "Save a weigh-in in pounds.",
    inputSchema: { type: "object", properties: { weight_lbs: { type: "number" }, date: DATE }, required: ["weight_lbs"] },
  },
];

async function callTool(name: string, args: Record<string, unknown>): Promise<{ text: string; data: unknown }> {
  switch (name) {
    case "log_food": { const r = await logItems({ items: args.items, date: args.date, forceType: "food" }); return { text: r.message, data: r }; }
    case "log_exercise": { const r = await logItems({ items: args.items, date: args.date, forceType: "exercise" }); return { text: r.message, data: r }; }
    case "get_summary": { const r = await getSummary(); return { text: r.message, data: r }; }
    case "undo_last_entry": { const r = await undoLast(); return { text: r.message, data: r }; }
    case "log_weight": { const r = await logWeight({ weight: args.weight_lbs, date: args.date }); return { text: r.message, data: r }; }
    default: throw new BadRequest(`Unknown tool: ${name}`);
  }
}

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
