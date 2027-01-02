import { useAllotly } from "@/state/allotly-store";
import { fmt } from "@/lib/format";
import { FLOOR } from "@/lib/week";

/** Planned-week and floor notices, shown under the hero when they apply. */
export function Notices() {
  const { calc, day, plan } = useAllotly();
  const floorHit = calc.rawTargetFor(day) < FLOOR;
  if (!plan && !floorHit) return null;
  return (
    <div className="flex flex-col gap-3">
      {plan && (
        <div className="rounded-[14px] bg-gradient-to-br from-[#f5f3ff] to-[#eff6ff] p-4 text-[13px] leading-normal text-[#475569]">
          <b className="text-[#0f172a]">Planned week. </b>
          {plan.day} is your planned big day{plan.cals > 0 ? `, about ${fmt(plan.cals)} calories` : ""}.{" "}
          {Object.keys(plan.others).map((d) => `${d} ${fmt(plan.others[d])}`).join(", ")} are held so everything else rolls into {plan.day}.
          {plan.miles > 0 ? ` Plan on about ${plan.miles} miles of running before then.` : ""} Any run or walk you log adds to {plan.day} too.
        </div>
      )}
      {floorHit && (
        <div className="rounded-[14px] bg-[#fffbeb] p-4 text-[13px] leading-normal text-[#92400e]">
          <b>Floor reached. </b>
          Making up the full overage would mean eating under {fmt(FLOOR)} a day, so the target holds at {fmt(FLOOR)}. Add a run or walk to close the gap, and accept a slightly smaller loss this week.
        </div>
      )}
    </div>
  );
}
