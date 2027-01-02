import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { DAYS, type DayLog, type Plan, type Settings, type WeekCalc, type WeighIn } from "@/lib/week";
import { num, todayStr } from "@/lib/format";
import { dateForDay, dayNameOf, weekStartOf } from "../../shared/dates.js";
import {
  applyOp, applyOps, emptyState, entriesOn, makeEntry, normalizeState, weekView,
  type Entry, type EntryKind, type Op, type State,
} from "../../shared/model.js";
import type { ParsedItem } from "../../shared/parse.js";
import { usualsFor, type Usual } from "../../shared/usuals.js";

const CACHE_KEY = "allotly-v2";
const V1_KEY = "dynamic-calorie-counter-v1";
const V1_DONE_KEY = "allotly-v1-migrated";
const PASSCODE_KEY = "allotly-passcode";
const POLL_MS = 60_000;

export type SyncStatus = "saved" | "syncing" | "offline";
export type CoachMessage = { role: "user" | "assistant"; content: string };
export type CoachLogged = { id: string; name: string; calories: number; type: "food" | "exercise"; date: string };
export type CoachResult = { reply: string; logged: CoachLogged[]; removed: string[]; sources: string[] } | { error: string; needsKey?: boolean };

type Store = {
  settings: Settings;
  /** Day totals for the current week, derived from the entries. */
  logs: Record<string, DayLog>;
  weighins: WeighIn[];
  plan: Plan | null;
  shifts: Record<string, number>;
  /** The selected day of the current week, "Mon".."Sun". */
  day: string;
  /** The selected day as a date. */
  date: string;
  today: string;
  weekStart: string;
  dayEntries: Entry[];
  entries: Entry[];
  usuals: Record<EntryKind, Usual[]>;
  updateEntry: (id: string, patch: { label?: string; kcal?: number }) => void;
  /** Put removed entries back exactly as they were. */
  restoreEntries: (list: Entry[]) => void;
  /** Day totals carried over from the old version of the app that still need a keep/remove answer. */
  importedCount: number;
  calc: WeekCalc;
  calPerMile: number;
  syncStatus: SyncStatus;
  showPasscodePrompt: boolean;
  hasShifts: boolean;
  setDay: (d: string) => void;
  setField: (key: keyof Settings, v: string) => void;
  addEntry: (kind: EntryKind, kcal: number, label: string) => string[];
  /** Adds to the selected day unless a date is given. */
  addItems: (items: ParsedItem[], onDate?: string) => string[];
  /** Calories left today (not the selected day). */
  leftToday: number;
  /** True when this browser is connected to the server (a passcode is saved). */
  canSync: boolean;
  /** Speech to text for the coach's microphone. */
  transcribe: (audio: Blob) => Promise<{ text: string } | { error: string }>;
  askCoach: (messages: CoachMessage[]) => Promise<CoachResult>;
  removeEntries: (ids: string[]) => void;
  clearDay: (d: string) => void;
  clearWeek: () => void;
  resolveImport: (keep: boolean) => void;
  addWeighin: (date: string, weight: string) => boolean;
  removeWeighin: (date: string) => void;
  setPlan: (p: Plan | null) => void;
  nudge: (d: string, delta: number) => void;
  evenOut: () => void;
  submitPasscode: (code: string) => void;
  continueOffline: () => void;
};

const Ctx = createContext<Store | null>(null);

export function useAllotly(): Store {
  const s = useContext(Ctx);
  if (!s) throw new Error("useAllotly must be used inside <AllotlyProvider>");
  return s;
}

const ls = {
  get: (k: string): string | null => { try { return window.localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { window.localStorage.setItem(k, v); } catch { /* storage unavailable */ } },
  del: (k: string) => { try { window.localStorage.removeItem(k); } catch { /* storage unavailable */ } },
};

const isBlank = (s: State) => s.rev === 0 && s.entries.length === 0 && s.weighins.length === 0;

/** Data from the old version that has not been moved over yet, if any. */
const readV1 = (): unknown => {
  if (ls.get(V1_DONE_KEY)) return null;
  try { return JSON.parse(ls.get(V1_KEY) ?? "null"); } catch { return null; }
};

/** What this browser last knew: the saved copy plus changes that haven't reached the server. */
const readCache = (): { base: State; pending: Op[] } => {
  const today = todayStr();
  try {
    const raw = JSON.parse(ls.get(CACHE_KEY) ?? "null") as { base?: unknown; pending?: Op[] } | null;
    if (raw?.base) return { base: normalizeState(raw.base, today), pending: Array.isArray(raw.pending) ? raw.pending : [] };
  } catch { /* fall through */ }
  const v1 = readV1();
  return { base: v1 ? normalizeState(v1, today) : emptyState(), pending: [] };
};

/** Typing in a field sends one op per keystroke; keep only the latest of each kind. */
const pushOp = (pending: Op[], op: Op, inFlight: number): Op[] => {
  // Never merge into an op that is already on its way to the server.
  const last = pending.length > inFlight ? pending[pending.length - 1] : undefined;
  if (last && op.op === "setSettings" && last.op === "setSettings") {
    return [...pending.slice(0, -1), { op: "setSettings", patch: { ...last.patch, ...op.patch } }];
  }
  if (last && op.op === "setShifts" && last.op === "setShifts" && last.weekStart === op.weekStart) {
    return [...pending.slice(0, -1), op];
  }
  return [...pending, op];
};

export function AllotlyProvider({ children }: { children: ReactNode }) {
  const initial = useRef(readCache());
  const baseRef = useRef<State>(initial.current.base);
  const pendingRef = useRef<Op[]>(initial.current.pending);
  const busyRef = useRef(false);
  /** How many ops at the front of the queue are in a request right now. */
  const inFlightRef = useRef(0);
  const flushTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tzChecked = useRef(false);

  const [state, setState] = useState<State>(() => applyOps(baseRef.current, pendingRef.current));
  const [today, setToday] = useState<string>(todayStr());
  const [day, setDay] = useState<string>(dayNameOf(todayStr()));
  const [showPasscodePrompt, setShowPasscodePrompt] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>("saved");

  const publish = useCallback(() => {
    setState(applyOps(baseRef.current, pendingRef.current));
    ls.set(CACHE_KEY, JSON.stringify({ base: baseRef.current, pending: pendingRef.current }));
  }, []);

  /** Send a request to the server. Returns the new saved state, or null if it didn't work. */
  const call = useCallback(async (init?: { body: unknown }): Promise<State | null> => {
    const passcode = ls.get(PASSCODE_KEY);
    if (!passcode) return null;
    try {
      const res = await fetch("/api/state", {
        method: init ? "POST" : "GET",
        headers: { "X-Allotly-Passcode": passcode, ...(init ? { "Content-Type": "application/json" } : {}) },
        body: init ? JSON.stringify(init.body) : undefined,
      });
      if (res.status === 401) {
        ls.del(PASSCODE_KEY);
        setShowPasscodePrompt(true);
        setSyncStatus("offline");
        return null;
      }
      if (!res.ok) { setSyncStatus("offline"); return null; }
      const data = (await res.json()) as { state?: unknown };
      return normalizeState(data.state, todayStr());
    } catch {
      setSyncStatus("offline");
      return null;
    }
  }, []);

  /** Push waiting changes (if any), otherwise just fetch the latest. One request at a time. */
  const sync = useCallback(async () => {
    if (busyRef.current || !ls.get(PASSCODE_KEY)) return;
    busyRef.current = true;
    let ok = false;
    try {
      const batch = pendingRef.current;
      inFlightRef.current = batch.length;
      if (batch.length > 0) setSyncStatus("syncing");
      let server = await call(batch.length > 0 ? { body: { ops: batch } } : undefined);
      if (!server) return;
      const sent = batch.length;

      // First contact with an empty server: move this browser's data up, once.
      if (isBlank(server) && sent === 0) {
        const v1 = readV1();
        const local = v1 ?? (isBlank(baseRef.current) ? null : baseRef.current);
        if (local) server = (await call({ body: { import: local, ops: [] } })) ?? server;
      }
      ls.set(V1_DONE_KEY, "1");

      baseRef.current = server;
      pendingRef.current = pendingRef.current.slice(sent);
      publish();
      setSyncStatus("saved");
      ok = true;
    } finally {
      inFlightRef.current = 0;
      busyRef.current = false;
      // Changes made while the request was out go next. After a failure, wait
      // for the next check (once a minute, or when the app is opened again).
      if (ok && pendingRef.current.length > 0) scheduleFlush();
    }
  }, [call, publish]);

  const syncRef = useRef(sync);
  syncRef.current = sync;
  function scheduleFlush() {
    if (flushTimer.current) clearTimeout(flushTimer.current);
    flushTimer.current = setTimeout(() => { void syncRef.current(); }, 400);
  }

  const dispatch = useCallback((op: Op) => {
    if (ls.get(PASSCODE_KEY)) {
      pendingRef.current = pushOp(pendingRef.current, op, inFlightRef.current);
      setSyncStatus("syncing");
      scheduleFlush();
    } else {
      // No sync set up: this browser's copy is the saved copy.
      baseRef.current = applyOp(baseRef.current, op);
    }
    publish();
  }, [publish]);

  // First load, then keep up with changes made elsewhere (another device, or the bot).
  useEffect(() => {
    if (!ls.get(PASSCODE_KEY)) setShowPasscodePrompt(true);
    else void sync();
    const tick = () => {
      const now = todayStr();
      setToday((prev) => {
        if (prev !== now) setDay(dayNameOf(now)); // a new day (or week) started while the app was open
        return now;
      });
      if (document.visibilityState === "visible") void syncRef.current();
    };
    const timer = setInterval(tick, POLL_MS);
    window.addEventListener("focus", tick);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", tick);
      document.removeEventListener("visibilitychange", tick);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The server needs to know the time zone to work out "today" when the bot logs something.
  useEffect(() => {
    if (tzChecked.current || syncStatus !== "saved" || !ls.get(PASSCODE_KEY) || baseRef.current.rev === 0) return;
    tzChecked.current = true;
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && state.settings.tz !== tz) dispatch({ op: "setSettings", patch: { tz } });
  }, [syncStatus, state.settings.tz, dispatch]);

  const view = useMemo(() => weekView(state, today), [state, today]);
  const { weekStart, logs, plan, shifts, calc } = view;
  const date = dateForDay(weekStart, day);
  const dayEntries = useMemo(() => entriesOn(state.entries, date), [state.entries, date]);
  const importedCount = useMemo(
    () => state.entries.filter((e) => e.source === "import" && weekStartOf(e.date) === weekStart).length,
    [state.entries, weekStart],
  );

  const usuals = useMemo(() => ({ food: usualsFor(state.entries, "food"), burn: usualsFor(state.entries, "burn") }), [state.entries]);

  const addEntries = (list: { kind: EntryKind; kcal: number; label: string }[], onDate: string = date): string[] => {
    const now = Date.now();
    const entries = list
      .filter((e) => e.kcal > 0)
      .map((e, i) => makeEntry({ date: onDate, kind: e.kind, kcal: e.kcal, label: e.label, source: "app", at: now + i }));
    if (entries.length) dispatch({ op: "addEntries", entries });
    return entries.map((e) => e.id);
  };

  /** Wait until everything typed here has reached the server, so the coach sees it. */
  const settle = async () => {
    for (let i = 0; i < 40 && (busyRef.current || pendingRef.current.length > 0); i++) {
      if (busyRef.current) { await new Promise((r) => setTimeout(r, 100)); continue; }
      const before = pendingRef.current.length;
      await syncRef.current();
      if (pendingRef.current.length >= before) return; // not getting through; don't hang
    }
  };

  const askCoach = async (messages: CoachMessage[]): Promise<CoachResult> => {
    const passcode = ls.get(PASSCODE_KEY);
    if (!passcode) return { error: "The coach needs sync turned on. Reload and enter your passcode." };
    try {
      await settle();
      const res = await fetch("/api/coach", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Allotly-Passcode": passcode },
        body: JSON.stringify({ messages }),
      });
      const data = (await res.json()) as { reply?: string; logged?: CoachLogged[]; removed?: string[]; sources?: string[]; error?: string; needsKey?: boolean };
      if (!res.ok || !data.reply) return { error: data.error ?? "The coach didn't answer. Try again.", needsKey: data.needsKey };
      // The coach logs on the server; pull the result in.
      await syncRef.current();
      return { reply: data.reply, logged: data.logged ?? [], removed: data.removed ?? [], sources: data.sources ?? [] };
    } catch {
      return { error: "Couldn't reach the coach. Check your connection and try again." };
    }
  };

  const transcribe = async (audio: Blob): Promise<{ text: string } | { error: string }> => {
    const passcode = ls.get(PASSCODE_KEY);
    if (!passcode) return { error: "Voice needs sync turned on. Reload and enter your passcode." };
    try {
      const res = await fetch("/api/transcribe", {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "X-Audio-Type": audio.type, "X-Allotly-Passcode": passcode },
        body: audio,
      });
      const data = (await res.json()) as { text?: string; error?: string };
      if (!res.ok) return { error: data.error ?? "Couldn't turn that into text. Try again, or type it." };
      return { text: data.text ?? "" };
    } catch {
      return { error: "Couldn't reach the server. Check your connection and try again." };
    }
  };

  const todayDay = dayNameOf(today);
  const leftToday = Math.round(calc.targetFor(todayDay) - (num(logs[todayDay]?.food ?? "") - num(logs[todayDay]?.burn ?? "")));

  const nudge = (d: string, delta: number) => {
    const others = calc.upcoming.filter((x) => x !== d);
    if (others.length === 0) return;
    const next: Record<string, number> = {};
    calc.upcoming.forEach((x) => { next[x] = shifts[x] || 0; });
    next[d] += delta;
    others.forEach((x) => { next[x] -= delta / others.length; });
    dispatch({ op: "setShifts", weekStart, shifts: next });
  };

  const store: Store = {
    settings: state.settings, logs, weighins: state.weighins, plan, shifts,
    day, date, today, weekStart, dayEntries, entries: state.entries, usuals, importedCount, calc,
    calPerMile: num(state.settings.weight) * 0.72,
    syncStatus, showPasscodePrompt,
    hasShifts: calc.upcoming.some((d) => Math.abs(shifts[d] || 0) > 0.5),
    setDay: (d) => { if (DAYS.includes(d)) setDay(d); },
    setField: (key, v) => dispatch({ op: "setSettings", patch: { [key]: v } }),
    addEntry: (kind, kcal, label) => addEntries([{ kind, kcal, label }]),
    addItems: (items, onDate) => addEntries(items.map((i) => ({ kind: i.type === "exercise" ? "burn" : "food", kcal: i.calories, label: i.name })), onDate),
    leftToday,
    canSync: !!ls.get(PASSCODE_KEY),
    askCoach,
    transcribe,
    updateEntry: (id, patch) => dispatch({ op: "updateEntry", id, patch }),
    restoreEntries: (list) => dispatch({ op: "addEntries", entries: list }),
    removeEntries: (ids) => ids.forEach((id) => dispatch({ op: "deleteEntry", id })),
    clearDay: (d) => dispatch({ op: "clearDay", date: dateForDay(weekStart, d) }),
    clearWeek: () => {
      if (!window.confirm("Clear this week? This removes every entry from Monday to Sunday and your plan. Earlier weeks are kept.")) return;
      dispatch({ op: "clearWeek", weekStart });
    },
    resolveImport: (keep) => dispatch({ op: "resolveImport", weekStart, keep }),
    addWeighin: (d, weight) => {
      if (num(weight) <= 0 || d === "") return false;
      dispatch({ op: "setWeighin", date: d, weight });
      return true;
    },
    removeWeighin: (d) => dispatch({ op: "removeWeighin", date: d }),
    setPlan: (p) => dispatch({ op: "setPlan", weekStart, plan: p }),
    nudge,
    evenOut: () => dispatch({ op: "setShifts", weekStart, shifts: {} }),
    submitPasscode: (code) => {
      if (!code.trim()) return;
      ls.set(PASSCODE_KEY, code.trim());
      setShowPasscodePrompt(false);
      void sync();
    },
    continueOffline: () => { setShowPasscodePrompt(false); setSyncStatus("offline"); },
  };

  return <Ctx.Provider value={store}>{children}</Ctx.Provider>;
}
