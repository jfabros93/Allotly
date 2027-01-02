/** "Your usuals": the things this person logs most, so they can be added again in one tap. */
import type { Entry, EntryKind } from "./model.js";

export type Usual = { label: string; kcal: number };

/** Shown until there is enough history to fill the list. */
const STARTERS: Record<EntryKind, Usual[]> = {
  food: [{ label: "Vietnamese coffee", kcal: 250 }, { label: "Meal", kcal: 600 }, { label: "Snack", kcal: 200 }],
  burn: [{ label: "Lunch walk", kcal: 150 }, { label: "Gym", kcal: 250 }],
};
const GENERIC = new Set(["food", "exercise"]);

/** Most-logged first, then most recent. Calories come from the latest time it was logged. */
export function usualsFor(entries: Entry[], kind: EntryKind, max = 8): Usual[] {
  const seen = new Map<string, { label: string; kcal: number; count: number; at: number }>();
  entries.forEach((e) => {
    const key = e.label.trim().toLowerCase();
    if (e.kind !== kind || e.source === "import" || e.label === "Carried over total" || GENERIC.has(key)) return;
    const cur = seen.get(key);
    if (!cur) seen.set(key, { label: e.label, kcal: e.kcal, count: 1, at: e.at });
    else {
      cur.count++;
      if (e.at >= cur.at) { cur.at = e.at; cur.kcal = e.kcal; cur.label = e.label; }
    }
  });
  const mine = [...seen.values()].sort((a, b) => b.count - a.count || b.at - a.at);
  const starters = STARTERS[kind].filter((s) => !seen.has(s.label.toLowerCase()));
  return [...mine, ...starters].slice(0, max).map(({ label, kcal }) => ({ label, kcal }));
}
