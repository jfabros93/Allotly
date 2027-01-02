import { useState, type FormEvent, type ReactNode } from "react";
import { ChevronDown, Dumbbell, MoreHorizontal, Utensils, X } from "lucide-react";
import { useAllotly } from "@/state/allotly-store";
import { fmt, num } from "@/lib/format";
import { DAYS, isLogged } from "@/lib/week";
import { DayPills, inputCls } from "@/components/brand";
import { GrokHelp } from "@/components/grok-help";
import { useToast } from "@/components/toast";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { cn } from "@/lib/utils";
import type { Entry, EntryKind } from "../../../shared/model.js";
import { ACTIVITIES, estimateBurn } from "../../../shared/exercise.js";

const primary = "bg-brand flex min-h-11 items-center justify-center gap-1.5 rounded-[10px] border-none px-4 text-sm font-semibold text-white disabled:opacity-40";
const secondary = "flex min-h-11 items-center justify-center gap-1.5 rounded-[10px] border border-[#cbd5e1] bg-white px-4 text-sm font-medium text-[#0f172a]";

/** Add and remove with a confirmation that can be undone. */
function useLogActions() {
  const { addEntry, removeEntries, restoreEntries, day } = useAllotly();
  const toast = useToast();
  return {
    add: (kind: EntryKind, kcal: number, label: string) => {
      const ids = addEntry(kind, kcal, label);
      if (ids.length) toast(`${label} ${kind === "burn" ? "−" : ""}${fmt(kcal)} added to ${day}`, () => removeEntries(ids));
    },
    remove: (list: Entry[], text: string) => {
      removeEntries(list.map((e) => e.id));
      toast(text, () => restoreEntries(list));
    },
  };
}

function ImportNotice() {
  const { importedCount, resolveImport } = useAllotly();
  if (importedCount === 0) return null;
  return (
    <div className="flex flex-col gap-2.5 rounded-[14px] bg-[#fffbeb] p-4 text-[13px] leading-normal text-[#92400e]">
      <span>Day totals from the old version were carried into this week. If they're from an earlier week, remove them.</span>
      <div className="flex gap-2">
        {([["Keep them", true], ["Remove them", false]] as const).map(([label, keep]) => (
          <button key={label} type="button" onClick={() => resolveImport(keep)} className="min-h-11 rounded-lg border border-[#fcd34d] bg-white px-3 text-[13px] text-[#92400e]">{label}</button>
        ))}
      </div>
    </div>
  );
}

/** Tap an entry to fix its name or calories. Coach estimates are often close, not exact. */
function EntryRow({ e }: { e: Entry }) {
  const { updateEntry } = useAllotly();
  const { remove } = useLogActions();
  const [edit, setEdit] = useState<{ label: string; kcal: string } | null>(null);

  if (edit) {
    const valid = num(edit.kcal) > 0 && num(edit.kcal) <= 10000;
    const save = (ev: FormEvent) => {
      ev.preventDefault();
      if (!valid) return;
      updateEntry(e.id, { label: edit.label, kcal: Math.round(num(edit.kcal)) });
      setEdit(null);
    };
    return (
      <li className="border-b border-[#f1f5f9] py-2 last:border-b-0">
        <form onSubmit={save} className="flex flex-col gap-2">
          <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-2">
            <input aria-label="Name" className={inputCls} value={edit.label} onChange={(x) => setEdit({ ...edit, label: x.target.value })} />
            <input aria-label="Calories" inputMode="numeric" autoFocus className={inputCls} value={edit.kcal} onChange={(x) => setEdit({ ...edit, kcal: x.target.value })} />
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={!valid} className={primary}>Save</button>
            <button type="button" onClick={() => setEdit(null)} className={secondary}>Cancel</button>
          </div>
        </form>
      </li>
    );
  }
  return (
    <li className="flex items-center border-b border-[#f1f5f9] last:border-b-0">
      <button
        type="button"
        aria-label={`Edit ${e.label}, ${e.kcal} calories`}
        onClick={() => setEdit({ label: e.label, kcal: String(e.kcal) })}
        className="flex min-h-11 min-w-0 flex-1 items-center gap-2 border-none bg-transparent p-0 text-left"
      >
        <span className="min-w-0 flex-1 truncate text-sm text-[#0f172a]">{e.label}</span>
        {e.source === "grok" && <span className="rounded-full bg-[#ede9fe] px-2 py-0.5 text-[11px] font-medium text-[#5b21b6]">Estimate</span>}
        <span className={cn("text-sm font-semibold tabular-nums", e.kind === "burn" ? "text-[#15803d]" : "text-[#0f172a]")}>{e.kind === "burn" ? "−" : ""}{fmt(e.kcal)}</span>
      </button>
      <button type="button" aria-label={`Remove ${e.label}`} onClick={() => remove([e], `${e.label} removed`)} className="flex size-11 shrink-0 items-center justify-center border-none bg-transparent text-[#64748b]">
        <X className="size-4" />
      </button>
    </li>
  );
}

function Card({ icon, title, total, children }: { icon: ReactNode; title: string; total: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-[18px] border border-[#e5e7eb] bg-white p-4 text-[#0f172a]">
      <div className="flex items-center gap-2">
        {icon}
        <h2 className="m-0 flex-1 text-[17px] font-bold">{title}</h2>
        <span className="text-[17px] font-bold tabular-nums">{total}</span>
      </div>
      {children}
    </section>
  );
}

function Entries({ list, empty }: { list: Entry[]; empty: string }) {
  if (list.length === 0) return <div className="text-[13px] text-[#64748b]">{empty}</div>;
  return <ul className="m-0 list-none p-0">{list.map((e) => <EntryRow key={e.id} e={e} />)}</ul>;
}

/** The dropdown of things logged most often, plus a way to type one in. */
function UsualsMenu({ kind, onManual }: { kind: EntryKind; onManual?: () => void }) {
  const { usuals } = useAllotly();
  const { add } = useLogActions();
  return (
    <Menu>
      <MenuTrigger asChild>
        <button type="button" className={cn(secondary, "flex-1")}>Add a usual <ChevronDown className="size-4 text-[#64748b]" /></button>
      </MenuTrigger>
      <MenuContent align="end">
        <MenuLabel>{kind === "food" ? "Foods you log most" : "Workouts you log most"}</MenuLabel>
        {usuals[kind].map((u) => (
          <MenuItem key={u.label} onSelect={() => add(kind, u.kcal, u.label)}>
            <span className="truncate">{u.label}</span>
            <span className={cn("shrink-0 tabular-nums", kind === "burn" ? "text-[#15803d]" : "text-[#475569]")}>{kind === "burn" ? "−" : ""}{fmt(u.kcal)}</span>
          </MenuItem>
        ))}
        {onManual && <><MenuSeparator /><MenuItem onSelect={onManual}>Type it in myself</MenuItem></>}
      </MenuContent>
    </Menu>
  );
}

function FoodCard({ list }: { list: Entry[] }) {
  const { day } = useAllotly();
  const { add } = useLogActions();
  const [manual, setManual] = useState<{ label: string; kcal: string } | null>(null);
  const valid = manual !== null && num(manual.kcal) > 0 && num(manual.kcal) <= 10000;
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (!manual || !valid) return;
    add("food", Math.round(num(manual.kcal)), manual.label.trim() || "Food");
    setManual(null);
  };
  return (
    <Card icon={<Utensils className="size-[18px] text-[#5b21b6]" aria-hidden />} title="Food" total={fmt(list.reduce((n, e) => n + e.kcal, 0))}>
      <Entries list={list} empty={`No food logged for ${day} yet.`} />
      {manual ? (
        <form onSubmit={save} className="flex flex-col gap-2">
          <div className="grid grid-cols-[minmax(0,1fr)_96px] gap-2">
            <input aria-label="Food name" placeholder="Food" autoFocus className={inputCls} value={manual.label} onChange={(e) => setManual({ ...manual, label: e.target.value })} />
            <input aria-label="Calories" placeholder="Calories" inputMode="numeric" className={inputCls} value={manual.kcal} onChange={(e) => setManual({ ...manual, kcal: e.target.value })} />
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={!valid} className={primary}>Add</button>
            <button type="button" onClick={() => setManual(null)} className={secondary}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="flex gap-2">
          <UsualsMenu kind="food" onManual={() => setManual({ label: "", kcal: "" })} />
        </div>
      )}
    </Card>
  );
}

function ExerciseCard({ list }: { list: Entry[] }) {
  const { day, settings } = useAllotly();
  const { add } = useLogActions();
  const [open, setOpen] = useState(false);
  const [id, setId] = useState(ACTIVITIES[0].id);
  const [amount, setAmount] = useState("");
  const a = ACTIVITIES.find((x) => x.id === id)!;
  const kcal = estimateBurn(a, num(amount), num(settings.weight));
  const save = (e: FormEvent) => {
    e.preventDefault();
    if (kcal <= 0 || kcal > 10000) return;
    add("burn", kcal, `${a.label} ${num(amount)} ${a.unit === "miles" ? "mi" : "min"}`);
    setAmount("");
    setOpen(false);
  };
  const total = list.reduce((n, e) => n + e.kcal, 0);
  return (
    <Card icon={<Dumbbell className="size-[18px] text-[#15803d]" aria-hidden />} title="Exercise" total={total > 0 ? `−${fmt(total)}` : "0"}>
      <Entries list={list} empty={`No exercise logged for ${day} yet.`} />
      {open ? (
        <form onSubmit={save} className="flex flex-col gap-2">
          <div className="grid grid-cols-[minmax(0,1fr)_112px] gap-2">
            <label className="flex flex-col gap-1 text-xs text-[#475569]">
              Activity
              <select className={cn(inputCls, "min-h-11")} value={id} onChange={(e) => setId(e.target.value)}>
                {ACTIVITIES.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#475569]">
              {a.unit === "miles" ? "Miles" : "Minutes"}
              <input autoFocus inputMode="decimal" className={cn(inputCls, "min-h-11")} value={amount} onChange={(e) => setAmount(e.target.value)} />
            </label>
          </div>
          <div className="text-[13px] text-[#475569]" aria-live="polite">
            {kcal > 0 ? <>About <b className="text-[#15803d]">{fmt(kcal)}</b> calories burned at {settings.weight} lbs</> : "Allotly estimates the calories from your weight."}
          </div>
          <div className="flex gap-2">
            <button type="submit" disabled={kcal <= 0 || kcal > 10000} className={primary}>Add</button>
            <button type="button" onClick={() => setOpen(false)} className={secondary}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="flex gap-2">
          <button type="button" onClick={() => setOpen(true)} className={cn(secondary, "flex-1")}>Add workout</button>
          <UsualsMenu kind="burn" />
        </div>
      )}
    </Card>
  );
}

/** One day's log: pick the day, then food and exercise each get their own card. */
export function LoggingSection({ variant }: { variant: "desktop" | "mobile" }) {
  const { day, setDay, today, date, logs, calc, dayEntries, clearWeek } = useAllotly();
  const { remove } = useLogActions();
  const mobile = variant === "mobile";
  const food = dayEntries.filter((e) => e.kind === "food");
  const burn = dayEntries.filter((e) => e.kind === "burn");
  // Days that haven't happened belong in Plan. One that already has entries stays reachable.
  const canLog = (d: string) => DAYS.indexOf(d) <= calc.todayIdx || isLogged(logs[d]);

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center gap-2">
        <div className="min-w-0 flex-1"><DayPills value={day} onChange={setDay} enabled={canLog} size={mobile ? "touch" : "md"} muted="bg-[#e2e8f0]" label="Day to log" /></div>
        <Menu>
          <MenuTrigger asChild>
            <button type="button" aria-label="More options" className="flex size-11 shrink-0 items-center justify-center rounded-[10px] border-none bg-transparent text-[#475569]"><MoreHorizontal className="size-5" /></button>
          </MenuTrigger>
          <MenuContent align="end">
            <MenuItem disabled={dayEntries.length === 0} onSelect={() => remove(dayEntries, `${day} cleared`)} className="text-[#b91c1c]">Clear {day}</MenuItem>
            <MenuItem onSelect={clearWeek} className="text-[#b91c1c]">Clear the whole week</MenuItem>
          </MenuContent>
        </Menu>
      </div>
      {date !== today && (
        <button type="button" onClick={() => setDay(DAYS[calc.todayIdx])} className="min-h-11 rounded-[10px] border border-[#ddd6fe] bg-[#f5f3ff] px-3 text-sm text-[#5b21b6]">
          You're viewing {day}. <b>Back to today</b>
        </button>
      )}
      <ImportNotice />
      <FoodCard list={food} />
      <ExerciseCard list={burn} />
      <GrokHelp className="min-h-11 self-start" />
    </div>
  );
}
