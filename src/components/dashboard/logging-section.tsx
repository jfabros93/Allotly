import { useState, type FormEvent } from "react";
import { ArrowUp, Loader2, X } from "lucide-react";
import { useAllotly } from "@/state/allotly-store";
import { fmt, num } from "@/lib/format";
import { dayNet } from "@/lib/week";
import { DayPills, inputCls } from "@/components/brand";
import { GrokHelp } from "@/components/grok-help";
import { cn } from "@/lib/utils";
import type { Entry } from "../../../shared/model.js";

const FOOD = [
  { label: "Vietnamese coffee", short: "Viet. coffee", cals: 250 },
  { label: "Meal", short: "Meal", cals: 600 },
  { label: "Snack", short: "Snack", cals: 200 },
];
const EXERCISE = [
  { label: "Lunch walk", cals: 150 },
  { label: "Gym", cals: 250 },
];

type Note = { kind: "added"; text: string; ids: string[] } | { kind: "error"; text: string } | null;

/** Type what you ate or did; numbers are read as-is, anything else is estimated by Grok. */
function PromptBox({ mobile }: { mobile: boolean }) {
  const { parseText, addItems, removeEntries, day } = useAllotly();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<Note>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    setNote(null);
    const r = await parseText(t);
    setBusy(false);
    if ("error" in r) { setNote({ kind: "error", text: r.error }); return; }
    const ids = addItems(r.items);
    setText("");
    setNote({
      kind: "added",
      ids,
      text: `Added to ${day}: ${r.items.map((i) => `${i.name} ${i.type === "exercise" ? "−" : ""}${fmt(i.calories)}`).join(", ")}${r.via === "grok" ? " (Grok's estimate)" : ""}`,
    });
  };

  return (
    <form onSubmit={submit} className="flex flex-col gap-1.5">
      <label htmlFor="log-prompt" className="text-xs text-[#475569]">What did you eat or do?</label>
      <div className="flex items-center gap-2 rounded-[12px] border border-[#cbd5e1] bg-white py-1 pr-1 pl-3 focus-within:ring-2 focus-within:ring-[#7c3aed]/40">
        <input
          id="log-prompt"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={mobile ? "lunch 600, or chicken burrito" : "lunch 600 · ran 2 miles · chicken burrito and a coke"}
          autoComplete="off"
          enterKeyHint="send"
          className="min-w-0 flex-1 border-none bg-transparent py-2 font-[inherit] text-base text-[#0f172a] outline-none"
        />
        <button
          type="submit"
          disabled={busy || !text.trim()}
          aria-label="Log it"
          className={cn("bg-brand flex shrink-0 items-center justify-center rounded-[9px] border-none text-white disabled:opacity-40", mobile ? "size-11" : "size-9")}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
        </button>
      </div>
      <div className="min-h-[18px] text-xs" role="status">
        {busy && <span className="text-[#475569]">Working out the calories…</span>}
        {!busy && note?.kind === "error" && <span className="text-[#b91c1c]">{note.text}</span>}
        {!busy && note?.kind === "added" && (
          <span className="text-[#15803d]">
            {note.text}.{" "}
            <button type="button" onClick={() => { removeEntries(note.ids); setNote(null); }} className="border-none bg-transparent p-0 text-xs text-[#475569] underline">
              Undo
            </button>
          </span>
        )}
        {!busy && !note && <span className="text-[#64748b]">Include the calories, or leave them out and Grok estimates.</span>}
      </div>
    </form>
  );
}

function ImportNotice() {
  const { importedCount, resolveImport } = useAllotly();
  if (importedCount === 0) return null;
  const btn = "min-h-9 rounded-lg border border-[#fcd34d] bg-white px-3 text-[13px] text-[#92400e]";
  return (
    <div className="flex flex-col gap-2 rounded-[10px] bg-[#fffbeb] px-3 py-2.5 text-xs leading-normal text-[#92400e]">
      <span>Day totals from the old version were carried into this week. If they're from an earlier week, remove them.</span>
      <div className="flex gap-2">
        <button type="button" className={btn} onClick={() => resolveImport(true)}>Keep them</button>
        <button type="button" className={btn} onClick={() => resolveImport(false)}>Remove them</button>
      </div>
    </div>
  );
}

function EntryRow({ e, mobile, onRemove }: { e: Entry; mobile: boolean; onRemove: () => void }) {
  return (
    <li className="flex items-center gap-2 border-b border-[#f1f5f9] last:border-b-0">
      <span className="min-w-0 flex-1 truncate text-sm text-[#0f172a]">{e.label}</span>
      {e.source === "grok" && <span className="rounded-full bg-[#ede9fe] px-2 py-0.5 text-[11px] font-medium text-[#5b21b6]">Grok</span>}
      <span className={cn("text-sm font-semibold tabular-nums", e.kind === "burn" ? "text-[#15803d]" : "text-[#0f172a]")}>
        {e.kind === "burn" ? "−" : ""}{fmt(e.kcal)}
      </span>
      <button
        type="button"
        aria-label={`Remove ${e.label}`}
        onClick={onRemove}
        className={cn("flex shrink-0 items-center justify-center border-none bg-transparent text-[#64748b]", mobile ? "size-11" : "size-8")}
      >
        <X className="size-4" />
      </button>
    </li>
  );
}

export function LoggingSection({ variant }: { variant: "desktop" | "mobile" }) {
  const { day, setDay, logs, dayEntries, addEntry, removeEntries, clearDay, clearWeek, calc, calPerMile } = useAllotly();
  const [miles, setMiles] = useState("");
  const mobile = variant === "mobile";
  const net = dayNet(logs, day);
  const addRun = () => {
    if (num(miles) <= 0) return;
    addEntry("burn", Math.round(num(miles) * calPerMile), `Run ${num(miles)} mi`);
    setMiles("");
  };
  const chip = cn(
    "rounded-full border border-[#e2e8f0] bg-[#f8fafc] text-[13px] text-[#0f172a]",
    mobile ? "min-h-11 px-3" : "px-3 py-2",
  );
  const quiet = cn("rounded-lg border border-[#e2e8f0] bg-white px-3 text-[13px]", mobile ? "min-h-11" : "py-2");

  return (
    <div className={cn("bg-logging text-[#0f172a]", mobile ? "rounded-[18px] p-3.5" : "rounded-[20px] p-5")}>
      <div className={cn("flex items-end justify-between", mobile ? "px-1 pt-0.5 pb-3" : "px-1 pt-1 pb-3.5")}>
        <div>
          <div className={cn("font-semibold tracking-[0.08em] text-[#334155]", mobile ? "text-[11px]" : "text-xs")}>LOGGING</div>
          <div className={cn("font-extrabold", mobile ? "text-2xl" : "text-[28px]")}>{day}</div>
        </div>
        <div className={cn("text-[#334155]", mobile ? "text-xs" : "text-[13px]")}>
          {fmt(net)} net · target {fmt(calc.targetFor(day))}
        </div>
      </div>

      <div className={cn("flex flex-col rounded-xl bg-white text-[#0f172a]", mobile ? "gap-3 p-3" : "gap-3.5 rounded-[14px] p-4")}>
        <DayPills value={day} onChange={setDay} size={mobile ? "touch" : "md"} label="Day to log" />
        <ImportNotice />
        <PromptBox mobile={mobile} />

        <div className="flex flex-col gap-2">
          <div className="text-xs text-[#475569]">Quick add</div>
          <div className="flex flex-wrap items-center gap-2">
            {FOOD.map((f) => (
              <button key={f.label} type="button" className={chip} onClick={() => addEntry("food", f.cals, f.label)}>
                + {mobile ? f.short : f.label} {f.cals}
              </button>
            ))}
            {EXERCISE.map((x) => (
              <button key={x.label} type="button" className={cn(chip, "border-[#bbf7d0] bg-[#f0fdf4]")} onClick={() => addEntry("burn", x.cals, x.label)}>
                + {x.label} −{x.cals}
              </button>
            ))}
            <div className="flex items-center gap-1.5">
              <input
                aria-label="Miles run"
                placeholder="Miles"
                inputMode="decimal"
                value={miles}
                onChange={(e) => setMiles(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && addRun()}
                className={cn(inputCls, "w-[72px] rounded-full px-3", mobile ? "min-h-11 py-0" : "py-1.5 text-[13px]")}
              />
              <button type="button" onClick={addRun} className={cn("bg-brand rounded-full border-none px-3 text-[13px] font-semibold text-white", mobile ? "min-h-11" : "py-2")}>
                + Run
              </button>
            </div>
          </div>
          <div className="text-[11px] text-[#64748b]">Green adds back calories you burned. A run counts about {fmt(calPerMile)} per mile at your weight.</div>
        </div>

        <div className="flex flex-col gap-1">
          <div className="flex items-baseline justify-between text-xs text-[#475569]">
            <span>Logged on {day}</span>
            <span>{dayEntries.length > 0 ? `${dayEntries.length} ${dayEntries.length === 1 ? "entry" : "entries"}` : ""}</span>
          </div>
          {dayEntries.length === 0 ? (
            <div className="rounded-[10px] bg-[#f8fafc] px-3 py-3 text-[13px] text-[#64748b]">Nothing logged for {day} yet.</div>
          ) : (
            <ul className="m-0 list-none p-0">
              {dayEntries.map((e) => <EntryRow key={e.id} e={e} mobile={mobile} onRemove={() => removeEntries([e.id])} />)}
            </ul>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-[#e5e7eb] pt-3">
          <GrokHelp className={mobile ? "min-h-11" : "py-2"} />
          <span className="flex-1" />
          <button type="button" onClick={() => clearDay(day)} disabled={dayEntries.length === 0} className={cn(quiet, "text-[#b91c1c] disabled:opacity-40")}>
            Clear {day}
          </button>
          <button type="button" onClick={clearWeek} className={cn(quiet, "text-[#334155]")}>
            Clear week
          </button>
        </div>
      </div>
    </div>
  );
}
