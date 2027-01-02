/** What a bot can do. Shared by the plain REST endpoints and the MCP endpoint. */
import { resolveDate } from "../../shared/dates.js";
import { applyOp, makeEntry, summarize, type Entry, type Summary } from "../../shared/model.js";
import { parseQuickDay, type ParsedItem } from "../../shared/parse.js";
import { num } from "../../shared/format.js";
import { cleanItems, grokConfigured, grokParse } from "./grok.js";
import { mutate, readState, todayFor } from "./store.js";

export class BadRequest extends Error {}

export type LogResult = { logged: { id: string; name: string; calories: number; type: "food" | "exercise"; date: string }[]; summary: Summary; message: string };

const describe = (logged: LogResult["logged"]): string =>
  logged.map((l) => `${l.name} ${l.type === "exercise" ? "-" : ""}${l.calories}`).join(", ");

/** Turn free text into items: numbers in the text first, Grok for everything else. */
export async function itemsFromText(text: string): Promise<{ items: ParsedItem[]; via: "numbers" | "grok"; day?: "yesterday" }> {
  const weight = num((await readState()).settings.weight);
  const quick = parseQuickDay(text, weight);
  if (quick) return { items: quick.items, via: "numbers", ...(quick.day === "yesterday" ? { day: quick.day } : {}) };
  if (!grokConfigured()) {
    throw new BadRequest("I can only read notes that include calories (like \"lunch 600\") until XAI_API_KEY is set. Send items with calories instead.");
  }
  return { items: await grokParse(text, weight), via: "grok" };
}

export async function logItems(input: { items?: unknown; text?: unknown; date?: unknown; forceType?: "food" | "exercise" }): Promise<LogResult> {
  let items = cleanItems(input.items);
  let date = input.date;
  if (items.length === 0 && typeof input.text === "string" && input.text.trim()) {
    const read = await itemsFromText(input.text.trim());
    items = read.items;
    // "yesterday lunch 600" means yesterday, unless the caller named a date.
    date ||= read.day;
  }
  if (input.forceType) items = items.map((i) => ({ ...i, type: input.forceType! }));
  if (items.length === 0) throw new BadRequest("Nothing to log. Send items like [{\"name\":\"Chicken burrito\",\"calories\":650}].");

  const { state, result } = await mutate((before, today) => {
    const r = resolveDate(date, today);
    if ("error" in r) throw new BadRequest(r.error);
    const entries: Entry[] = items.map((i, n) =>
      makeEntry({ date: r.date, kind: i.type === "exercise" ? "burn" : "food", kcal: i.calories, label: i.name, source: "grok", at: Date.now() + n }));
    return { state: applyOp(before, { op: "addEntries", entries }), result: entries };
  });
  const summary = summarize(state, todayFor(state));
  const logged = result.map((e) => ({ id: e.id, name: e.label, calories: e.kcal, type: e.kind === "food" ? ("food" as const) : ("exercise" as const), date: e.date }));
  const when = logged[0].date === summary.date ? "" : ` for ${logged[0].date}`;
  return { logged, summary, message: `Logged${when}: ${describe(logged)}. ${summary.short}` };
}

/** Remove the most recent thing the bot logged. */
export async function undoLast(): Promise<{ removed: LogResult["logged"][number] | null; summary: Summary; message: string }> {
  const { state, result } = await mutate((before) => {
    // Newest by time; among entries logged in the same instant, the one added last.
    const last = before.entries.reduce<Entry | null>((best, e) => (e.source === "grok" && (!best || e.at >= best.at) ? e : best), null);
    return last ? { state: applyOp(before, { op: "deleteEntry", id: last.id }), result: last } : { state: before, result: null };
  });
  const summary = summarize(state, todayFor(state));
  if (!result) return { removed: null, summary, message: `Nothing to undo. ${summary.short}` };
  const removed = { id: result.id, name: result.label, calories: result.kcal, type: result.kind === "food" ? ("food" as const) : ("exercise" as const), date: result.date };
  return { removed, summary, message: `Removed ${removed.name} (${removed.calories}) from ${removed.date}. ${summary.short}` };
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

/** Remove specific entries, whoever logged them. In-app coach only. */
export async function removeEntries(ids: unknown): Promise<{ removedIds: string[]; message: string }> {
  const want = new Set(Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : []);
  const { state, result } = await mutate((before) => {
    const hit = before.entries.filter((e) => want.has(e.id));
    return { state: hit.length ? hit.reduce((s, e) => applyOp(s, { op: "deleteEntry", id: e.id }), before) : before, result: hit };
  });
  if (result.length === 0) throw new BadRequest("No entry has that id. Use the ids in the list you were given.");
  return { removedIds: result.map((e) => e.id), message: `Removed ${result.map((e) => `${e.label} ${e.kcal}`).join(", ")}. ${summarize(state, todayFor(state)).short}` };
}

/** Correct one entry's name or calories. In-app coach only. */
export async function updateEntry(input: { id?: unknown; name?: unknown; calories?: unknown }): Promise<{ message: string }> {
  const kcal = input.calories === undefined ? undefined : Number(input.calories);
  if (kcal !== undefined && !(kcal > 0 && kcal <= 10000)) throw new BadRequest("calories must be between 1 and 10000");
  const { state, result } = await mutate((before) => {
    if (!before.entries.some((e) => e.id === input.id)) throw new BadRequest("No entry has that id. Use the ids in the list you were given.");
    const next = applyOp(before, { op: "updateEntry", id: String(input.id), patch: { kcal, label: typeof input.name === "string" ? input.name : undefined } });
    return { state: next, result: next.entries.find((e) => e.id === input.id)! };
  });
  return { message: `Changed to ${result.label} ${result.kcal}. ${summarize(state, todayFor(state)).short}` };
}
