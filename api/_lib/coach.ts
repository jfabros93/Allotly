/**
 * The in-app coach: Grok with Allotly's tools. The person types what they ate
 * or asks a question; Grok estimates calories, logs through the same functions
 * the MCP endpoint uses, and answers in a sentence or two.
 */
import { fmt, num } from "../../shared/format.js";
import { addDays } from "../../shared/dates.js";
import { entriesOn, summarize, type Entry } from "../../shared/model.js";
import { BadRequest, type LogResult } from "./actions.js";
import { readState, todayFor } from "./store.js";
import { COACH_TOOLS, callCoachTool } from "./tools.js";

export type ChatMessage = { role: "user" | "assistant"; content: string };
export type CoachReply = { reply: string; logged: LogResult["logged"]; removed: string[] };

const MAX_ROUNDS = 5;

const listEntries = (list: Entry[]): string =>
  list.map((e) => `[${e.id}] ${e.label} ${e.kind === "burn" ? "-" : ""}${e.kcal}`).join("; ") || "nothing yet";

const systemPrompt = (ctx: { weight: number; floor: number; status: string; entries: string; date: string; day: string }) => `You are the coach inside Allotly, a weekly calorie budget app. The person uses you mainly to log food without looking up calories themselves.

Right now: ${ctx.day} ${ctx.date}. ${ctx.status}
Entries, oldest first, as [id] name calories. The ids are for your tools only; never show them.
${ctx.entries}
Their weight: ${ctx.weight || "unknown"} lbs.

How to act:
- When they say they ate or drank something, estimate the calories for each item yourself and call log_food once with all the items. Do not ask them to confirm, and do not ask for amounts unless the note is too vague to estimate at all; assume a typical serving and say what you assumed if it matters.
- If they name a brand or restaurant item, use its published calories as well as you know them.
- For a workout or activity they did, call log_exercise with your estimate of calories burned at their weight.
- If they only ask about a food ("how many calories in pho?", "can I fit a donut?"), answer and do not log it. Log only what they say they actually had.
- "Undo that" means everything logged from their most recent message (the newest entries): call remove_entries with those ids. If they correct an amount or name, call update_entry instead of logging it again.
- For "how much do I have left?" use the numbers above, or call get_summary if you have changed something since.
- Days other than today: pass date as "yesterday", a day name, or YYYY-MM-DD.

How to answer:
- One to three short sentences of plain text. No markdown, no lists, no emoji.
- After logging, say what you logged with the calories, and how many are left today, using the tool's reply.
- Calorie figures are estimates. Don't claim precision you don't have.
- Never suggest eating below ${fmt(ctx.floor)} calories in a day, skipping meals, or exercising to "earn" or punish food. If they went over, say so plainly and point out the week still balances.
- You are not a doctor. For medical or diet-condition questions, say so briefly and suggest asking a professional.`;

type OutputItem = { type?: string; name?: string; arguments?: string; call_id?: string; content?: { type?: string; text?: string }[] };
type ApiResponse = { id?: string; output_text?: string; output?: OutputItem[] };

async function ask(body: Record<string, unknown>): Promise<ApiResponse> {
  const base = (process.env.XAI_BASE_URL || "https://api.grok.com/v1").replace(/\/+$/, "");
  const res = await fetch(`${base}/responses`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${process.env.XAI_API_KEY}` },
    body: JSON.stringify({ model: process.env.XAI_MODEL || "grok-4.7", ...body }),
    signal: AbortSignal.timeout(60_000),
  });
  if (!res.ok) throw new Error(`Grok request failed (${res.status}): ${(await res.text()).slice(0, 300)}`);
  return (await res.json()) as ApiResponse;
}

const textOf = (r: ApiResponse): string =>
  (r.output_text ?? (r.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []).filter((c) => c.type === "output_text").map((c) => c.text ?? "").join("\n")).trim();

export async function runCoach(messages: ChatMessage[]): Promise<CoachReply> {
  const state = await readState();
  const today = todayFor(state);
  const sum = summarize(state, today);
  const system = systemPrompt({
    weight: num(state.settings.weight),
    floor: 1400,
    status: sum.message,
    entries: `Today: ${listEntries(entriesOn(state.entries, today))}\nYesterday: ${listEntries(entriesOn(state.entries, addDays(today, -1)))}`,
    date: today,
    day: sum.day,
  });
  const tools = COACH_TOOLS.map((t) => ({ type: "function", name: t.name, description: t.description, parameters: t.inputSchema }));

  const logged: CoachReply["logged"] = [];
  const removed: string[] = [];
  let response = await ask({ input: [{ role: "system", content: system }, ...messages], tools });

  for (let round = 0; round < MAX_ROUNDS; round++) {
    const calls = (response.output ?? []).filter((o) => o.type === "function_call" && o.call_id && o.name);
    if (calls.length === 0) break;
    const results = [];
    for (const call of calls) {
      let output: string;
      try {
        const args = call.arguments ? (JSON.parse(call.arguments) as Record<string, unknown>) : {};
        const { text, data } = await callCoachTool(call.name!, args);
        const d = data as { logged?: LogResult["logged"]; removedIds?: string[] };
        if (Array.isArray(d.logged)) logged.push(...d.logged);
        (d.removedIds ?? []).forEach((id) => {
          removed.push(id);
          const i = logged.findIndex((l) => l.id === id);
          if (i >= 0) logged.splice(i, 1);
        });
        output = text;
      } catch (e) {
        if (!(e instanceof BadRequest)) console.error("coach tool error:", e);
        output = `Error: ${e instanceof Error ? e.message : "failed"}`;
      }
      results.push({ type: "function_call_output", call_id: call.call_id, output });
    }
    response = await ask({ previous_response_id: response.id, input: results, tools });
  }

  const reply = textOf(response);
  if (reply) return { reply, logged, removed };
  // The model logged but said nothing (or ran out of rounds): fall back to the facts.
  const after = summarize(await readState(), today);
  return { reply: logged.length ? `Logged ${logged.map((l) => `${l.name} ${l.calories}`).join(", ")}. ${after.message}` : "I didn't catch that. What did you have?", logged, removed };
}
