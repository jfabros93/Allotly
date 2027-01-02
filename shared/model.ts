/**
 * Allotly's data model (v2) and the only code that is allowed to change it.
 *
 * v1 kept one food total and one exercise total per weekday, with no dates.
 * v2 keeps a list of dated entries, so the week rolls over by itself, past
 * weeks are kept, a single item can be undone, and the app and a bot can both
 * add entries without overwriting each other.
 *
 * Every change is an "op". The browser applies ops to its copy right away and
 * sends them to the server, which applies the same ops to the saved copy.
 */
import { DAYS, DEFAULT_SETTINGS, computeWeek, emptyWeek, type DayLog, type Plan, type Settings, type WeighIn } from "./week.js";
import { addDays, dateForDay, dayIndexOf, isValidTz, isYmd, weekStartOf } from "./dates.js";
import { fmt, num } from "./format.js";

export type EntryKind = "food" | "burn";
export type EntrySource = "app" | "grok" | "import";
export type Entry = {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  kind: EntryKind;
  kcal: number;
  label: string;
  source: EntrySource;
  /** when it was logged, ms since epoch */
  at: number;
};

export type State = {
  v: 2;
  /** goes up by one on every saved change */
  rev: number;
  settings: Settings;
  entries: Entry[];
  weighins: WeighIn[];
  /** big-day plan per week, keyed by that week's Monday */
  plans: Record<string, Plan>;
  /** calories moved between upcoming days, per week */
  shifts: Record<string, Record<string, number>>;
  /** last day a backup copy was written (server only) */
  backupDay?: string;
};

export type Op =
  | { op: "addEntries"; entries: Entry[] }
  | { op: "deleteEntry"; id: string }
  | { op: "updateEntry"; id: string; patch: { label?: string; kcal?: number } }
  | { op: "clearDay"; date: string }
  | { op: "clearWeek"; weekStart: string }
  | { op: "resolveImport"; weekStart: string; keep: boolean }
  | { op: "setSettings"; patch: Partial<Settings> }
  | { op: "setWeighin"; date: string; weight: string }
  | { op: "removeWeighin"; date: string }
  | { op: "setPlan"; weekStart: string; plan: Plan | null }
  | { op: "setShifts"; weekStart: string; shifts: Record<string, number> };

export const MAX_KCAL = 10000;
const MAX_LABEL = 80;
/** Entries older than this are dropped when the state is saved. */
const KEEP_DAYS = 400;

export const newId = (): string => {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  const raw = c?.randomUUID ? c.randomUUID() : `${Date.now().toString(16)}${Math.random().toString(16).slice(2)}`;
  return raw.replace(/-/g, "").slice(0, 16);
};

export const emptyState = (): State => ({
  v: 2, rev: 0, settings: { ...DEFAULT_SETTINGS }, entries: [], weighins: [], plans: {}, shifts: {},
});

export const makeEntry = (e: { date: string; kind: EntryKind; kcal: number; label?: string; source?: EntrySource; at?: number; id?: string }): Entry => ({
  id: e.id ?? newId(),
  date: e.date,
  kind: e.kind,
  kcal: Math.round(e.kcal),
  label: (e.label ?? "").trim().slice(0, MAX_LABEL) || (e.kind === "food" ? "Food" : "Exercise"),
  source: e.source ?? "app",
  at: e.at ?? Date.now(),
});

/** Returns a clean entry, or null if the input can't be trusted. */
export const sanitizeEntry = (x: unknown): Entry | null => {
  if (!x || typeof x !== "object") return null;
  const e = x as Record<string, unknown>;
  const kcal = typeof e.kcal === "number" ? e.kcal : NaN;
  if (!isFinite(kcal) || kcal <= 0 || kcal > MAX_KCAL) return null;
  if (!isYmd(e.date)) return null;
  if (e.kind !== "food" && e.kind !== "burn") return null;
  if (typeof e.id !== "string" || !/^[\w-]{6,40}$/.test(e.id)) return null;
  const source: EntrySource = e.source === "grok" || e.source === "import" ? e.source : "app";
  return makeEntry({
    id: e.id, date: e.date, kind: e.kind, kcal,
    label: typeof e.label === "string" ? e.label : "",
    source, at: typeof e.at === "number" && isFinite(e.at) ? e.at : Date.now(),
  });
};

const cleanSettings = (patch: unknown, base: Settings): Settings => {
  const out: Settings = { ...base };
  if (!patch || typeof patch !== "object") return out;
  const p = patch as Record<string, unknown>;
  (["weight", "ft", "inch", "age", "goal", "activity"] as const).forEach((k) => {
    if (typeof p[k] === "string" && (p[k] as string).length <= 12) out[k] = p[k] as string;
  });
  if (isValidTz(p.tz)) out.tz = p.tz;
  return out;
};

const cleanPlan = (x: unknown): Plan | null => {
  if (!x || typeof x !== "object") return null;
  const p = x as Record<string, unknown>;
  if (typeof p.day !== "string" || !DAYS.includes(p.day)) return null;
  const others: Record<string, number> = {};
  if (p.others && typeof p.others === "object") {
    Object.entries(p.others as Record<string, unknown>).forEach(([d, v]) => {
      if (DAYS.includes(d) && typeof v === "number" && isFinite(v)) others[d] = Math.round(v);
    });
  }
  return {
    day: p.day,
    cals: typeof p.cals === "number" && isFinite(p.cals) ? p.cals : 0,
    others,
    miles: typeof p.miles === "number" && isFinite(p.miles) ? p.miles : 0,
    label: typeof p.label === "string" ? p.label.slice(0, MAX_LABEL) : "",
  };
};

const inWeek = (date: string, weekStart: string): boolean => date >= weekStart && date <= addDays(weekStart, 6);

/** Apply one change. Unknown or malformed ops are ignored, never thrown. */
export function applyOp(state: State, op: Op): State {
  switch (op?.op) {
    case "addEntries": {
      const have = new Set(state.entries.map((e) => e.id));
      const add: Entry[] = [];
      (Array.isArray(op.entries) ? op.entries : []).forEach((raw) => {
        const e = sanitizeEntry(raw);
        // Same id twice (a retry after a dropped connection) is added once.
        if (e && !have.has(e.id)) { have.add(e.id); add.push(e); }
      });
      return add.length ? { ...state, entries: [...state.entries, ...add] } : state;
    }
    case "deleteEntry":
      return { ...state, entries: state.entries.filter((e) => e.id !== op.id) };
    case "updateEntry": {
      const patch: { label?: string; kcal?: number } = {};
      if (typeof op.patch?.label === "string" && op.patch.label.trim()) patch.label = op.patch.label;
      if (typeof op.patch?.kcal === "number") patch.kcal = op.patch.kcal;
      return { ...state, entries: state.entries.map((e) => (e.id === op.id ? sanitizeEntry({ ...e, ...patch }) ?? e : e)) };
    }
    case "clearDay":
      return isYmd(op.date) ? { ...state, entries: state.entries.filter((e) => e.date !== op.date) } : state;
    case "clearWeek": {
      if (!isYmd(op.weekStart)) return state;
      const plans = { ...state.plans };
      const shifts = { ...state.shifts };
      delete plans[op.weekStart];
      delete shifts[op.weekStart];
      return { ...state, plans, shifts, entries: state.entries.filter((e) => !inWeek(e.date, op.weekStart)) };
    }
    case "resolveImport": {
      if (!isYmd(op.weekStart)) return state;
      const mine = (e: Entry) => e.source === "import" && inWeek(e.date, op.weekStart);
      return op.keep
        ? { ...state, entries: state.entries.map((e) => (mine(e) ? { ...e, source: "app" as const } : e)) }
        : { ...state, entries: state.entries.filter((e) => !mine(e)) };
    }
    case "setSettings":
      return { ...state, settings: cleanSettings(op.patch, state.settings) };
    case "setWeighin": {
      if (!isYmd(op.date) || typeof op.weight !== "string" || !(num(op.weight) > 0) || num(op.weight) > 1500) return state;
      const rest = state.weighins.filter((w) => w.date !== op.date);
      return { ...state, weighins: [...rest, { date: op.date, weight: op.weight.slice(0, 8) }].sort((a, b) => a.date.localeCompare(b.date)) };
    }
    case "removeWeighin":
      return { ...state, weighins: state.weighins.filter((w) => w.date !== op.date) };
    case "setPlan": {
      if (!isYmd(op.weekStart)) return state;
      const plans = { ...state.plans };
      const plan = cleanPlan(op.plan);
      if (plan) plans[op.weekStart] = plan; else delete plans[op.weekStart];
      return { ...state, plans };
    }
    case "setShifts": {
      if (!isYmd(op.weekStart)) return state;
      const clean: Record<string, number> = {};
      if (op.shifts && typeof op.shifts === "object") {
        Object.entries(op.shifts).forEach(([d, v]) => { if (DAYS.includes(d) && typeof v === "number" && isFinite(v)) clean[d] = v; });
      }
      const shifts = { ...state.shifts };
      if (Object.keys(clean).length) shifts[op.weekStart] = clean; else delete shifts[op.weekStart];
      return { ...state, shifts };
    }
    default:
      return state;
  }
}

export const applyOps = (state: State, ops: Op[]): State => ops.reduce(applyOp, state);

/** Drop very old entries and old weeks' plans so the saved file stays small. */
export const prune = (state: State, today: string): State => {
  const cutoff = addDays(today, -KEEP_DAYS);
  const keep = (wk: string) => wk >= weekStartOf(cutoff);
  return {
    ...state,
    entries: state.entries.filter((e) => e.date >= cutoff),
    plans: Object.fromEntries(Object.entries(state.plans).filter(([wk]) => keep(wk))),
    shifts: Object.fromEntries(Object.entries(state.shifts).filter(([wk]) => keep(wk))),
  };
};

/* ---------- reading old data ---------- */

type V1 = { settings?: unknown; logs?: Record<string, Partial<DayLog>>; weighins?: unknown };

/**
 * Convert the old one-total-per-weekday data. Its weekday totals had no dates,
 * so they are placed in the week of `weekOf` and marked "import"; the app then
 * asks once whether to keep them. The old plan is dropped: it was made for one
 * specific week that has passed.
 */
export function migrateV1(v1: V1, weekOf: string): State {
  const state = emptyState();
  state.settings = cleanSettings(v1.settings, state.settings);
  const monday = weekStartOf(weekOf);
  DAYS.forEach((d, i) => {
    const log = v1.logs?.[d];
    if (!log) return;
    const date = addDays(monday, i);
    const food = num(String(log.food ?? ""));
    const burn = num(String(log.burn ?? ""));
    if (food > 0) state.entries.push(makeEntry({ date, kind: "food", kcal: Math.min(food, MAX_KCAL), label: "Carried over total", source: "import", at: 0 }));
    if (burn > 0) state.entries.push(makeEntry({ date, kind: "burn", kcal: Math.min(burn, MAX_KCAL), label: "Carried over total", source: "import", at: 0 }));
  });
  if (Array.isArray(v1.weighins)) {
    v1.weighins.forEach((w) => {
      const x = w as { date?: unknown; weight?: unknown };
      if (isYmd(x?.date) && typeof x.weight === "string") Object.assign(state, applyOp(state, { op: "setWeighin", date: x.date, weight: x.weight }));
    });
  }
  return state;
}

/** Accepts v2 data, v1 data, or nothing, and always returns a valid v2 state. */
export function normalizeState(raw: unknown, weekOf: string): State {
  if (!raw || typeof raw !== "object") return emptyState();
  const r = raw as Record<string, unknown>;
  if (r.v !== 2) return r.settings || r.logs ? migrateV1(r as V1, weekOf) : emptyState();
  let state = emptyState();
  state.rev = typeof r.rev === "number" ? r.rev : 0;
  state.settings = cleanSettings(r.settings, state.settings);
  if (typeof r.backupDay === "string") state.backupDay = r.backupDay;
  state = applyOp(state, { op: "addEntries", entries: Array.isArray(r.entries) ? (r.entries as Entry[]) : [] });
  (Array.isArray(r.weighins) ? r.weighins : []).forEach((w) => {
    const x = w as { date: string; weight: string };
    state = applyOp(state, { op: "setWeighin", date: x?.date, weight: x?.weight });
  });
  Object.entries((r.plans as Record<string, Plan>) ?? {}).forEach(([weekStart, plan]) => { state = applyOp(state, { op: "setPlan", weekStart, plan }); });
  Object.entries((r.shifts as Record<string, Record<string, number>>) ?? {}).forEach(([weekStart, shifts]) => { state = applyOp(state, { op: "setShifts", weekStart, shifts }); });
  return state;
}

/* ---------- views ---------- */

/** Day totals for one week, in the shape the week math expects. A day with no entries stays blank. */
export function logsForWeek(entries: Entry[], weekStart: string): Record<string, DayLog> {
  const sums: Record<string, { food: number; burn: number; any: boolean }> = {};
  DAYS.forEach((d) => { sums[d] = { food: 0, burn: 0, any: false }; });
  const end = addDays(weekStart, 6);
  entries.forEach((e) => {
    if (e.date < weekStart || e.date > end) return;
    const s = sums[DAYS[dayIndexOf(e.date)]];
    s[e.kind] += e.kcal;
    s.any = true;
  });
  const out = emptyWeek();
  DAYS.forEach((d) => { if (sums[d].any) out[d] = { food: String(sums[d].food), burn: String(sums[d].burn) }; });
  return out;
}

export const entriesOn = (entries: Entry[], date: string): Entry[] =>
  entries.filter((e) => e.date === date).sort((a, b) => a.at - b.at);

export function weekView(state: State, today: string) {
  const weekStart = weekStartOf(today);
  const todayIdx = dayIndexOf(today);
  const logs = logsForWeek(state.entries, weekStart);
  const plan = state.plans[weekStart] ?? null;
  const shifts = state.shifts[weekStart] ?? {};
  const calc = computeWeek({ settings: state.settings, logs, plan, shifts, todayIdx });
  return { weekStart, todayIdx, todayDay: DAYS[todayIdx], logs, plan, shifts, calc };
}

export type Summary = ReturnType<typeof summarize>;

/** Where things stand today and this week, with a sentence a bot can repeat. */
export function summarize(state: State, today: string) {
  const { weekStart, todayDay, logs, calc } = weekView(state, today);
  const eaten = num(logs[todayDay].food);
  const burned = num(logs[todayDay].burn);
  const target = Math.round(calc.targetFor(todayDay));
  const left = Math.round(target - (eaten - burned));
  const weekLeft = Math.round(calc.remaining);
  const weekBudget = Math.round(calc.weekly);
  const dayPart = left >= 0
    ? `${fmt(left)} calories left today (${todayDay}) of a ${fmt(target)} target`
    : `${fmt(-left)} calories over today's (${todayDay}) ${fmt(target)} target`;
  const weekPart = weekLeft >= 0
    ? `${fmt(weekLeft)} left this week of ${fmt(weekBudget)}`
    : `${fmt(-weekLeft)} over this week's ${fmt(weekBudget)}`;
  const burnPart = burned > 0 ? `, ${fmt(burned)} burned` : "";
  const skipped = calc.untracked.length > 0
    ? ` (${calc.untracked.join(", ")} had nothing logged, so ${calc.untracked.length === 1 ? "it is" : "they are"} counted at the daily average of ${fmt(calc.dailyBudget)}.)`
    : "";
  return {
    date: today,
    day: todayDay,
    weekStart,
    today: { eaten, burned, net: eaten - burned, target, left },
    week: { budget: weekBudget, eaten: Math.round(calc.totalFood), burned: Math.round(calc.totalBurn), left: weekLeft },
    entriesToday: entriesOn(state.entries, today).map((e) => ({ id: e.id, name: e.label, calories: e.kcal, type: e.kind === "food" ? "food" : "exercise" })),
    short: `${dayPart[0].toUpperCase()}${dayPart.slice(1)}; ${weekPart}.`,
    message: `${dayPart}. Eaten so far today: ${fmt(eaten)}${burnPart}. ${weekPart[0].toUpperCase()}${weekPart.slice(1)}.${skipped}`,
    untrackedDays: calc.untracked,
  };
}

export { dateForDay };
