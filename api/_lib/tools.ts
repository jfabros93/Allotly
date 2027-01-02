/** The things a model can do in Allotly. One list, used by the MCP endpoint and the in-app coach. */
import { BadRequest, getSummary, logItems, logWeight, removeEntries, undoLast, updateEntry } from "./actions.js";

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

export const TOOLS = [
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

export async function callTool(name: string, args: Record<string, unknown>): Promise<{ text: string; data: unknown }> {
  switch (name) {
    case "log_food": { const r = await logItems({ items: args.items, date: args.date, forceType: "food" }); return { text: r.message, data: r }; }
    case "log_exercise": { const r = await logItems({ items: args.items, date: args.date, forceType: "exercise" }); return { text: r.message, data: r }; }
    case "get_summary": { const r = await getSummary(); return { text: r.message, data: r }; }
    case "undo_last_entry": { const r = await undoLast(); return { text: r.message, data: r }; }
    case "log_weight": { const r = await logWeight({ weight: args.weight_lbs, date: args.date }); return { text: r.message, data: r }; }
    default: throw new BadRequest(`Unknown tool: ${name}`);
  }
}

/**
 * The in-app coach sees every entry with its id, including ones typed in the
 * app, so it removes or corrects exactly the right one instead of "the last
 * thing the bot logged".
 */
export const COACH_TOOLS = [
  ...TOOLS.filter((t) => t.name !== "undo_last_entry"),
  {
    name: "remove_entries",
    description: "Remove one or more logged entries by id. Use when the user says something was wrong or asks to undo.",
    inputSchema: { type: "object", properties: { ids: { type: "array", minItems: 1, items: { type: "string" } } }, required: ["ids"] },
  },
  {
    name: "update_entry",
    description: "Correct the name or calories of one logged entry, by id.",
    inputSchema: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, calories: { type: "number" } }, required: ["id"] },
  },
];

export async function callCoachTool(name: string, args: Record<string, unknown>): Promise<{ text: string; data: unknown }> {
  if (name === "remove_entries") { const r = await removeEntries(args.ids); return { text: r.message, data: r }; }
  if (name === "update_entry") { const r = await updateEntry(args); return { text: r.message, data: r }; }
  return callTool(name, args);
}
