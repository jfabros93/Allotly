/**
 * Calendar-date helpers. Dates are plain "YYYY-MM-DD" strings and all the math
 * is done in UTC, so results never depend on the machine's time zone.
 */
import { DAYS } from "./week.js";

export const DEFAULT_TZ = "America/Los_Angeles";

export const isYmd = (s: unknown): s is string =>
  typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(`${s}T00:00:00Z`));

const toUtc = (ymd: string): Date => new Date(`${ymd}T00:00:00Z`);
const fromUtc = (d: Date): string => d.toISOString().slice(0, 10);

export const addDays = (ymd: string, n: number): string => {
  const d = toUtc(ymd);
  d.setUTCDate(d.getUTCDate() + n);
  return fromUtc(d);
};

/** 0 = Mon … 6 = Sun */
export const dayIndexOf = (ymd: string): number => (toUtc(ymd).getUTCDay() + 6) % 7;
export const dayNameOf = (ymd: string): string => DAYS[dayIndexOf(ymd)];

/** The Monday of the week that contains this date. */
export const weekStartOf = (ymd: string): string => addDays(ymd, -dayIndexOf(ymd));

/** The date of "Mon".."Sun" inside the week that starts on weekStart. */
export const dateForDay = (weekStart: string, day: string): string => addDays(weekStart, Math.max(0, DAYS.indexOf(day)));

export const isValidTz = (tz: unknown): tz is string => {
  if (typeof tz !== "string" || !tz) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
};

/** Today's date in a given IANA time zone. */
export const todayInTz = (tz: string | undefined, now: Date = new Date()): string => {
  const zone = isValidTz(tz) ? tz : DEFAULT_TZ;
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
};

/**
 * Turn what a person (or a bot) says into a date: "today", "yesterday",
 * a day name like "tue", or "YYYY-MM-DD". Day names mean the most recent such
 * day, today included. Future dates and anything older than 30 days are refused.
 */
export const resolveDate = (input: unknown, today: string): { date: string } | { error: string } => {
  if (input === undefined || input === null || input === "") return { date: today };
  if (typeof input !== "string") return { error: "date must be a string" };
  const s = input.trim().toLowerCase();
  if (s === "today" || s === "now") return { date: today };
  if (s === "yesterday") return { date: addDays(today, -1) };
  const idx = DAYS.findIndex((d) => s.startsWith(d.toLowerCase()));
  if (idx >= 0 && /^[a-z]+$/.test(s)) {
    const back = (dayIndexOf(today) - idx + 7) % 7;
    return { date: addDays(today, -back) };
  }
  if (isYmd(s)) {
    if (s > today) return { error: `${s} is in the future (today is ${today})` };
    if (s < addDays(today, -30)) return { error: `${s} is more than 30 days ago` };
    return { date: s };
  }
  return { error: `could not read the date "${input}". Use today, yesterday, a day name, or YYYY-MM-DD` };
};
