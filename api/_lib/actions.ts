/** What a bot can do. Shared by the plain REST endpoints and the MCP endpoint. */
import { resolveDate } from "../../shared/dates.js";
import { applyOp, makeEntry, summarize, type Entry, type Summary } from "../../shared/model.js";
import { parseQuick, type ParsedItem } from "../../shared/parse.js";
import { num } from "../../shared/format.js";
import { cleanItems, grokConfigured, grokParse } from "./grok.js";
import { mutate, readState, todayFor } from "./store.js";

export class BadRequest extends Error {}

export type LogResult = { logged: { id: string; name: string; calories: number; type: "food" | "exercise"; date: string }[]; summary: Summary; message: string };

const describe = (logged: LogResult["logged"]): string =>
  logged.map((l) => `${l.name} ${l.type === "exercise" ? "-" : ""}${l.calories}`).join(", ");

/** Turn free text into items: numbers in the text first, Grok for everything else. */
export async function itemsFromText(text: string): Promise<{ items: ParsedItem[]; via: "numbers" | "grok" }> {
  const weight = num((await readState()).settings.weight);
  const quick = parseQuick(text, weight);
  if (quick) return { items: quick, via: "numbers" };
  if (!grokConfigured()) {
    throw new BadRequest("I can only read notes that include calories (like \"lunch 600\") until XAI_API_KEY is set. Send items with calories instead.");
  }
  return { items: await grokParse(text, weight), via: "grok" };
}

export async function logItems(input: { items?: unknown; text?: unknown; date?: unknown; forceType?: "food" | "exercise" }): Promise<LogResult> {
  let items = cleanItems(input.items);
  if (items.length === 0 && typeof input.text === "string" && input.text.trim()) {
    items = (await itemsFromText(input.text.trim())).items;
  }
  if (input.forceType) items = items.map((i) => ({ ...i, type: input.forceType! }));
  if (items.length === 0) throw new BadRequest("Nothing to log. Send items like [{\"name\":\"Chicken burrito\",\"calories\":650}].");

  const { state, result } = await mutate((before, today) => {
    const r = resolveDate(input.date, today);
    if ("error" in r) throw new BadRequest(r.error);
    const entries: Entry[] = items.map((i, n) =>
      makeEntry({ date: r.date, kind: i.type === "exercise" ? "burn" : "food", kcal: i.calories, label: i.name, source: "grok", at: Date.now() + n }));
    return { state: applyOp(before, { op: "addEntries", entries }), result: entries };
  });
  const summary = summarize(state, todayFor(state));
  const logged = result.map((e) => ({ id: e.id, name: e.label, calories: e.kcal, type: e.kind === "food" ? ("food" as const) : ("exercise" as const), date: e.date }));
  const when = logged[0].date === summary.date ? "" : ` for ${logged[0].date}`;
  return { logged, summary, message: `Logged${when}: ${describe(logged)}. ${summary.message}` };
}

/** Remove the most recent thing the bot logged. */
export async function undoLast(): Promise<{ removed: LogResult["logged"][number] | null; summary: Summary; message: string }> {
  const { state, result } = await mutate((before) => {
    // Newest by time; among entries logged in the same instant, the one added last.
    const last = before.entries.reduce<Entry | null>((best, e) => (e.source === "grok" && (!best || e.at >= best.at) ? e : best), null);
    return last ? { state: applyOp(before, { op: "deleteEntry", id: last.id }), result: last } : { state: before, result: null };
  });
  const summary = summarize(state, todayFor(state));
  if (!result) return { removed: null, summary, message: `Nothing to undo. ${summary.message}` };
  const removed = { id: result.id, name: result.label, calories: result.kcal, type: result.kind === "food" ? ("food" as const) : ("exercise" as const), date: result.date };
  return { removed, summary, message: `Removed ${removed.name} (${removed.calories}) from ${removed.date}. ${summary.message}` };
}

export async function getSummary(): Promise<Summary> {
  const state = await readState();
  return summarize(state, todayFor(state));
}

export async function logWeight(input: { weight?: unknown; date?: unknown }): Promise<{ message: string }> {
  const weight = typeof input.weight === "number" ? input.weight : parseFloat(String(input.weight ?? ""));
  if (!isFinite(weight) || weight < 50 || weight > 700) throw new BadRequest("weight must be a number of pounds");
  const { result } = await mutate((before, today) => {
    const r = resolveDate(input.date, today);
    if ("error" in r) throw new BadRequest(r.error);
    return { state: applyOp(before, { op: "setWeighin", date: r.date, weight: String(Math.round(weight * 10) / 10) }), result: r.date };
  });
  return { message: `Saved weigh-in: ${Math.round(weight * 10) / 10} lbs on ${result}.` };
}
