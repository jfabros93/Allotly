/**
 * Rough calories burned, for logging a workout without looking anything up.
 * Uses standard MET intensity values minus 1, because the calories burned just
 * by being awake are already part of the daily budget.
 */
export type Activity = { id: string; label: string; unit: "min" | "miles"; met?: number; perMileLb?: number };

export const ACTIVITIES: Activity[] = [
  { id: "walk", label: "Walk", unit: "min", met: 3.5 },
  { id: "run", label: "Run", unit: "miles", perMileLb: 0.72 },
  { id: "weights", label: "Weights / gym", unit: "min", met: 5 },
  { id: "bike", label: "Bike", unit: "min", met: 6.8 },
  { id: "swim", label: "Swim", unit: "min", met: 6 },
  { id: "hike", label: "Hike", unit: "min", met: 6 },
  { id: "sport", label: "Basketball / sport", unit: "min", met: 6.5 },
];

export function estimateBurn(a: Activity, amount: number, weightLbs: number): number {
  if (!(amount > 0) || !(weightLbs > 0)) return 0;
  if (a.unit === "miles") return Math.round(amount * weightLbs * (a.perMileLb ?? 0));
  return Math.round(((a.met ?? 1) - 1) * (weightLbs / 2.2046) * (amount / 60));
}
