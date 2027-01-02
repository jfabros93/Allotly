import { describe, expect, it } from "vitest";
import { addDays, dayIndexOf, resolveDate, todayInTz, weekStartOf } from "../shared/dates.js";
import { applyOp, applyOps, emptyState, logsForWeek, makeEntry, migrateV1, normalizeState, summarize, weekView } from "../shared/model.js";
import { parseQuick, parseQuickDay } from "../shared/parse.js";
import { usualsFor } from "../shared/usuals.js";
import { ACTIVITIES, estimateBurn } from "../shared/exercise.js";

const SAT = "2026-12-26"; // a Saturday
const MON = "2026-12-21";

describe("dates", () => {
  it("finds the Monday of a week", () => {
    expect(weekStartOf(SAT)).toBe(MON);
    expect(weekStartOf(MON)).toBe(MON);
    expect(weekStartOf("2026-12-27")).toBe(MON); // Sunday belongs to the same week
    expect(weekStartOf("2026-12-28")).toBe("2026-12-28");
    expect(dayIndexOf(SAT)).toBe(5);
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });
  it("knows what day it is in the user's time zone, not the server's", () => {
    const lateEvening = new Date("2026-12-27T05:30:00Z"); // 9:30pm Sat in Los Angeles
    expect(todayInTz("America/Los_Angeles", lateEvening)).toBe(SAT);
    expect(todayInTz("UTC", lateEvening)).toBe("2026-12-27");
    expect(todayInTz("not/a-zone", lateEvening)).toBe(SAT); // falls back to the default zone
  });
  it("reads dates the way people say them", () => {
    expect(resolveDate(undefined, SAT)).toEqual({ date: SAT });
    expect(resolveDate("Yesterday", SAT)).toEqual({ date: "2026-12-25" });
    expect(resolveDate("tue", SAT)).toEqual({ date: "2026-12-22" });
    expect(resolveDate("saturday", SAT)).toEqual({ date: SAT });
    expect(resolveDate("sunday", SAT)).toEqual({ date: "2026-12-20" }); // most recent Sunday, never a future one
    expect(resolveDate("2026-12-24", SAT)).toEqual({ date: "2026-12-24" });
    expect("error" in resolveDate("2026-12-30", SAT)).toBe(true);
    expect("error" in resolveDate("2026-10-01", SAT)).toBe(true);
    expect("error" in resolveDate("next week", SAT)).toBe(true);
  });
});

describe("entries and weeks", () => {
  const food = (date: string, kcal: number, id?: string) => makeEntry({ id, date, kind: "food", kcal, label: "x" });
  const burn = (date: string, kcal: number) => makeEntry({ date, kind: "burn", kcal, label: "run" });

  it("adds the same entry only once, so a retried request can't double count", () => {
    const e = food(SAT, 600, "abc12345");
    const s = applyOps(emptyState(), [{ op: "addEntries", entries: [e] }, { op: "addEntries", entries: [e] }]);
    expect(s.entries).toHaveLength(1);
  });
  it("rejects entries that make no sense", () => {
    const bad = [{ ...food(SAT, 1), kcal: -5 }, { ...food(SAT, 1), kcal: 999999 }, { ...food(SAT, 1), date: "soon" }, { ...food(SAT, 1), kind: "magic" }] as never[];
    expect(applyOp(emptyState(), { op: "addEntries", entries: bad }).entries).toHaveLength(0);
  });
  it("totals a week from its entries and leaves empty days blank", () => {
    const s = applyOp(emptyState(), { op: "addEntries", entries: [food(MON, 500), food(MON, 700), burn(MON, 200), burn(SAT, 150)] });
    const logs = logsForWeek(s.entries, MON);
    expect(logs.Mon).toEqual({ food: "1200", burn: "200" });
    expect(logs.Sat).toEqual({ food: "0", burn: "150" });
    expect(logs.Tue).toEqual({ food: "", burn: "" });
  });
  it("starts a fresh week by itself and keeps last week's entries", () => {
    const s = applyOp(emptyState(), { op: "addEntries", entries: [food(SAT, 2000)] });
    const thisWeek = weekView(s, SAT);
    const nextWeek = weekView(s, "2026-12-28");
    expect(thisWeek.calc.totalFood).toBe(2000);
    expect(nextWeek.calc.totalFood).toBe(0);
    expect(nextWeek.calc.remaining).toBeCloseTo(nextWeek.calc.weekly);
    expect(s.entries).toHaveLength(1);
  });
  it("keeps plans per week", () => {
    const plan = { day: "Sat", cals: 2400, others: { Fri: 1400 }, miles: 0, label: "party" };
    const s = applyOp(emptyState(), { op: "setPlan", weekStart: MON, plan });
    expect(weekView(s, SAT).plan).toEqual(plan);
    expect(weekView(s, "2026-12-29").plan).toBeNull();
  });
  it("summarizes today and the week consistently", () => {
    const s = applyOp(emptyState(), { op: "addEntries", entries: [food(MON, 1800), food(SAT, 900), burn(SAT, 300)] });
    const sum = summarize(s, SAT);
    expect(sum.day).toBe("Sat");
    expect(sum.today).toMatchObject({ eaten: 900, burned: 300, net: 600 });
    expect(sum.today.left).toBe(sum.today.target - 600);
    // Tue-Fri were never logged: each counts as an average day, not as zero.
    const { calc } = weekView(s, SAT);
    expect(calc.untracked).toEqual(["Tue", "Wed", "Thu", "Fri"]);
    expect(sum.week.left).toBe(Math.round(calc.weekly - (1800 + 900 - 300) - 4 * calc.dailyBudget));
    expect(sum.today.target).toBeLessThan(calc.dailyBudget * 2);
    expect(sum.message).toContain("Tue, Wed, Thu, Fri had nothing logged");
    expect(sum.message).toContain("left today (Sat)");
  });
});

describe("moving old data over", () => {
  const v1 = {
    settings: { weight: "188", ft: "5", inch: "9", age: "33", goal: "2", activity: "1.375" },
    logs: { Mon: { food: "2630", burn: "0" }, Tue: { food: "870", burn: "137" }, Wed: { food: "", burn: "" } },
    weighins: [{ date: "2026-11-12", weight: "188" }, { date: "2026-11-10", weight: "190" }],
    plan: { day: "Sat", cals: 0, others: { Thu: 1400 }, miles: 0, label: "Knott's Berry Farm birthday" },
    shifts: { Sun: 100 },
  };
  it("turns weekday totals into dated entries and asks before trusting them", () => {
    const s = migrateV1(v1, SAT);
    expect(s.settings.weight).toBe("188");
    expect(s.entries.map((e) => [e.date, e.kind, e.kcal, e.source])).toEqual([
      [MON, "food", 2630, "import"], ["2026-12-22", "food", 870, "import"], ["2026-12-22", "burn", 137, "import"],
    ]);
    expect(s.weighins.map((w) => w.date)).toEqual(["2026-11-10", "2026-11-12"]);
    expect(s.plans).toEqual({}); // the old plan was for a week that has passed
    expect(applyOp(s, { op: "resolveImport", weekStart: MON, keep: false }).entries).toHaveLength(0);
    expect(applyOp(s, { op: "resolveImport", weekStart: MON, keep: true }).entries.every((e) => e.source === "app")).toBe(true);
  });
  it("accepts old data, new data, or junk", () => {
    expect(normalizeState(v1, SAT).v).toBe(2);
    expect(normalizeState(null, SAT).entries).toEqual([]);
    expect(normalizeState("junk", SAT).entries).toEqual([]);
    const v2 = applyOp(emptyState(), { op: "addEntries", entries: [makeEntry({ date: SAT, kind: "food", kcal: 100, label: "a" })] });
    expect(normalizeState(JSON.parse(JSON.stringify(v2)), SAT).entries).toHaveLength(1);
  });
});

describe("reading typed notes without AI", () => {
  it("reads calories that are in the text", () => {
    expect(parseQuick("lunch 600", 190)).toEqual([{ name: "Lunch", calories: 600, type: "food" }]);
    expect(parseQuick("250 cal coffee, snack 200", 190)).toEqual([
      { name: "Coffee", calories: 250, type: "food" }, { name: "Snack", calories: 200, type: "food" },
    ]);
    expect(parseQuick("600", 190)).toEqual([{ name: "Food", calories: 600, type: "food" }]);
    expect(parseQuick("gym 300", 190)).toEqual([{ name: "Gym", calories: 300, type: "exercise" }]);
    expect(parseQuick("ran 2 miles", 190)).toEqual([{ name: "Ran 2 miles", calories: 274, type: "exercise" }]);
    expect(parseQuick("I had a burger 1,150 kcal", 190)).toEqual([{ name: "A burger", calories: 1150, type: "food" }]);
  });
  it("hands anything it isn't sure about to Grok instead of guessing", () => {
    expect(parseQuick("chicken burrito and a coke", 190)).toBeNull();
    expect(parseQuick("2 eggs", 190)).toBeNull(); // 2 is a count, not calories
    expect(parseQuick("12 wings", 190)).toBeNull();
    expect(parseQuick("lunch 600 and a cookie", 190)).toBeNull(); // one unknown item sends the whole note
    expect(parseQuick("", 190)).toBeNull();
  });
});

describe("which day a note is about", () => {
  it("logs yesterday's food to yesterday, without the word in the name", () => {
    for (const t of ["yesterday lunch 600", "lunch 600 yesterday", "Lunch yesterday 600"]) {
      expect(parseQuickDay(t, 190)).toEqual({ day: "yesterday", items: [{ name: "Lunch", calories: 600, type: "food" }] });
    }
    expect(parseQuickDay("lunch 600", 190)?.day).toBe("today");
  });
  it("leaves unclear days to the coach", () => {
    for (const t of ["monday lunch 600", "2 days ago lunch 600", "yesterday lunch 600, today snack 200", "last week pizza 900"]) expect(parseQuickDay(t, 190)).toBeNull();
  });
});

describe("usuals, exercise and corrections", () => {
  const e = (label: string, kcal: number, at: number, kind: "food" | "burn" = "food") => makeEntry({ date: SAT, kind, kcal, label, at });
  it("ranks what is logged most, with the latest calories, then starters", () => {
    const list = usualsFor([e("Pho", 600, 1), e("Bagel", 280, 2), e("pho", 650, 3), e("Food", 100, 4), e("Run 2 mi", 270, 5, "burn")], "food");
    expect(list.slice(0, 2)).toEqual([{ label: "pho", kcal: 650 }, { label: "Bagel", kcal: 280 }]);
    expect(list.map((u) => u.label)).toContain("Snack");
    expect(list.some((u) => u.label === "Food" || u.label.startsWith("Run"))).toBe(false);
  });
  it("estimates burn from time or distance and weight", () => {
    const by = (id: string) => ACTIVITIES.find((a) => a.id === id)!;
    expect(estimateBurn(by("run"), 2, 190)).toBe(274);
    expect(estimateBurn(by("walk"), 30, 190)).toBe(108);
    expect(estimateBurn(by("walk"), 0, 190)).toBe(0);
  });
  it("corrects an entry, and ignores nonsense", () => {
    const x = e("Latte", 190, 1);
    const s = applyOp(emptyState(), { op: "addEntries", entries: [x] });
    expect(applyOp(s, { op: "updateEntry", id: x.id, patch: { kcal: 120 } }).entries[0]).toMatchObject({ label: "Latte", kcal: 120, date: SAT });
    expect(applyOp(s, { op: "updateEntry", id: x.id, patch: { kcal: -5 } }).entries[0].kcal).toBe(190);
  });
});
