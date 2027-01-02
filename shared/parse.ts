/**
 * Reads short log lines that already contain a number, with no AI involved:
 *   "lunch 600"   "250 cal coffee, snack 200"   "ran 2 miles"   "gym 300"
 * Anything it can't read with confidence returns null, and the caller can hand
 * the text to Grok for an estimate instead.
 */
export type ParsedItem = { name: string; calories: number; type: "food" | "exercise" };

const BURN_WORDS = /\b(burn(ed|t)?|work(ed)?\s?out|gym|run|ran|running|jog(ged|ging)?|walk(ed|ing)?|hike[ds]?|hiking|bike[ds]?|biking|cycl(ed|ing)|swam|swim(ming)?|lift(ed|ing)?|exercise[ds]?|cardio|treadmill|elliptical)\b/i;
const MILES = /(\d+(?:\.\d+)?)\s*(?:mi|mile|miles)\b/i;
const WITH_UNIT = /(\d[\d,]*(?:\.\d+)?)\s*(?:k?cal(?:ories|orie|s)?)\b/i;
const BARE_END = /^(.*?)[\s:=-]+(\d[\d,]*)$/;
const BARE_ONLY = /^(\d[\d,]*)$/;

const toNum = (s: string): number => parseFloat(s.replace(/,/g, ""));
const tidy = (s: string): string => s.replace(/\s+/g, " ").replace(/^[\s,.;:+-]+|[\s,.;:+-]+$/g, "").replace(/^(i\s+)?(had|ate|drank|did|logged?|add|for)\s+/i, "").trim();
const cap = (s: string): string => (s ? s[0].toUpperCase() + s.slice(1) : s);

export function parseQuick(text: string, weightLbs: number): ParsedItem[] | null {
  const chunks = text.split(/\n|,(?!\d{3}(?:\D|$))|;|\s+\+\s+|\s+and\s+|\s+&\s+/i).map((c) => c.trim()).filter(Boolean);
  if (chunks.length === 0 || chunks.length > 20) return null;
  const items: ParsedItem[] = [];
  for (const chunk of chunks) {
    const isBurn = BURN_WORDS.test(chunk);
    const unit = chunk.match(WITH_UNIT);
    const miles = chunk.match(MILES);
    let calories: number;
    let name: string;
    if (unit) {
      calories = toNum(unit[1]);
      name = tidy(chunk.replace(unit[0], " "));
    } else if (miles && isBurn && weightLbs > 0) {
      // Rough net cost per mile: about 0.72 x body weight running, 0.5 x walking.
      const walking = /\b(walk|hike|hiking)/i.test(chunk);
      calories = toNum(miles[1]) * weightLbs * (walking ? 0.5 : 0.72);
      name = tidy(chunk);
    } else {
      const only = chunk.match(BARE_ONLY);
      const end = chunk.match(BARE_END);
      if (only) { calories = toNum(only[1]); name = ""; }
      else if (end && toNum(end[2]) >= 50) { calories = toNum(end[2]); name = tidy(end[1]); }
      else return null;
    }
    if (!isFinite(calories) || calories <= 0 || calories > 10000) return null;
    items.push({ name: cap(name) || (isBurn ? "Exercise" : "Food"), calories: Math.round(calories), type: isBurn ? "exercise" : "food" });
  }
  return items;
}

const WEEKDAY = /\b(mon|tues|wednes|thurs|fri|satur|sun)day\b/i;
const YESTERDAY = /\b(?:yesterday(?:'s)?|last night)\b/gi;
const TODAY = /\b(?:today|tonight|this (?:morning|afternoon|evening))\b/gi;

/**
 * Like parseQuick, but also understands "yesterday lunch 600". Returns null for
 * days it can't place with confidence (weekday names, "2 days ago", or a mix of
 * days in one note) so the coach can work those out.
 */
export function parseQuickDay(text: string, weightLbs: number): { items: ParsedItem[]; day: "today" | "yesterday" } | null {
  if (WEEKDAY.test(text) || /\b(ago|last (?!night\b)\w+|tomorrow)\b/i.test(text)) return null;
  const past = text.match(YESTERDAY) !== null;
  const now = text.match(TODAY) !== null;
  if (past && now) return null;
  const rest = text.replace(YESTERDAY, " ").replace(TODAY, " ").replace(/\s+/g, " ").trim();
  const items = parseQuick(rest, weightLbs);
  return items ? { items, day: past ? "yesterday" : "today" } : null;
}
