/**
 * Asks Grok (xAI API) to turn free text like "chicken burrito and a coke"
 * into items with calorie estimates. Only used when XAI_API_KEY is set.
 */
import type { ParsedItem } from "../../shared/parse.js";

export const grokConfigured = (): boolean => !!process.env.XAI_API_KEY;

const SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          name: { type: "string", description: "Short name, e.g. 'Chicken burrito'" },
          calories: { type: "number", description: "Best single estimate in kcal" },
          type: { type: "string", enum: ["food", "exercise"] },
        },
        required: ["name", "calories", "type"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
};

const SYSTEM = (weightLbs: number) => `You turn a person's note about what they ate, drank, or did for exercise into a list of items with calorie estimates.
- One item per distinct food, drink, or activity. Keep names short.
- "calories" is your best single estimate in kcal for the amount described. If no amount is given, assume one typical restaurant or home serving.
- type is "food" for anything eaten or drunk, "exercise" for activity. For exercise, estimate calories burned for a person weighing ${weightLbs || 180} lbs.
- If the note contains nothing to log, return an empty list.`;

export async function grokParse(text: string, weightLbs: number): Promise<ParsedItem[]> {
  const base = (process.env.XAI_BASE_URL || "https://api.grok.com/v1").replace(/\/+$/, "");
  const res = await fetch(`${base}/responses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.XAI_API_KEY}` },
    body: JSON.stringify({
      model: process.env.XAI_MODEL || "grok-4.7",
      input: [
        { role: "system", content: SYSTEM(weightLbs) },
        { role: "user", content: text.slice(0, 2000) },
      ],
      text: { format: { type: "json_schema", name: "calorie_log", schema: SCHEMA, strict: true } },
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`Grok request failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const data = (await res.json()) as { output_text?: string; output?: { type?: string; content?: { type?: string; text?: string }[] }[] };
  const out = data.output_text
    ?? data.output?.find((o) => o.type === "message")?.content?.find((c) => c.type === "output_text")?.text
    ?? "";
  const parsed = JSON.parse(out) as { items?: unknown };
  return cleanItems(parsed.items);
}

/** Keep only well-formed items, whoever produced them. */
export function cleanItems(raw: unknown): ParsedItem[] {
  if (!Array.isArray(raw)) return [];
  const out: ParsedItem[] = [];
  raw.slice(0, 30).forEach((x) => {
    if (!x || typeof x !== "object") return;
    const i = x as Record<string, unknown>;
    const calories = typeof i.calories === "number" ? i.calories : typeof i.calories === "string" ? parseFloat(i.calories) : NaN;
    if (!isFinite(calories) || calories <= 0 || calories > 10000) return;
    const t = String(i.type ?? "food").toLowerCase();
    const type = /exercise|burn|workout|activity/.test(t) ? "exercise" : "food";
    const name = typeof i.name === "string" && i.name.trim() ? i.name.trim().slice(0, 80) : type === "food" ? "Food" : "Exercise";
    out.push({ name, calories: Math.round(calories), type });
  });
  return out;
}
