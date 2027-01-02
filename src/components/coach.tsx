import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowUp, Mic, Sparkles, Volume2, VolumeX, X } from "lucide-react";
import { canRecord, speak, stopSpeaking, unlockSpeech, useRecorder } from "@/hooks/use-voice";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useAllotly, type CoachLogged, type CoachMessage } from "@/state/allotly-store";
import { useIsMobile } from "@/hooks/use-mobile";
import { fmt, num } from "@/lib/format";
import { parseQuickDay, type ParsedItem } from "../../shared/parse.js";
import { addDays } from "../../shared/dates.js";
import { cn } from "@/lib/utils";

type Msg = { id: number; role: "user" | "assistant"; content: string; logged?: CoachLogged[]; removedIds?: string[]; sources?: string[]; error?: boolean };
type CoachApi = { open: (text?: string) => void; talk: () => void };

const Ctx = createContext<CoachApi | null>(null);
export function useCoach(): CoachApi {
  const c = useContext(Ctx);
  if (!c) throw new Error("useCoach must be used inside <CoachProvider>");
  return c;
}

/** Space taken by the on-screen keyboard, so the chat box can sit right above it. */
function useKeyboardInset(active: boolean): { inset: number; height: number | null } {
  const [v, setV] = useState<{ inset: number; height: number | null }>({ inset: 0, height: null });
  useEffect(() => {
    const vv = window.visualViewport;
    if (!active || !vv) { setV({ inset: 0, height: null }); return; }
    const update = () => setV({ inset: Math.max(0, window.innerHeight - vv.height - vv.offsetTop), height: vv.height });
    update();
    vv.addEventListener("resize", update);
    vv.addEventListener("scroll", update);
    return () => { vv.removeEventListener("resize", update); vv.removeEventListener("scroll", update); };
  }, [active]);
  return v;
}

const STORE_KEY = "allotly-coach";
const MUTE_KEY = "allotly-coach-muted";
const readMuted = (): boolean => { try { return window.localStorage.getItem(MUTE_KEY) === "1"; } catch { return false; } };
const SUGGESTIONS = ["How much do I have left today?", "What can I eat for about 500 calories?"];

/** Today's conversation only: a new day starts with a clean chat. */
const loadChat = (today: string): Msg[] => {
  try {
    const raw = JSON.parse(window.localStorage.getItem(STORE_KEY) ?? "null") as { day?: string; messages?: Msg[] } | null;
    return raw?.day === today && Array.isArray(raw.messages) ? raw.messages : [];
  } catch { return []; }
};

/** What was just logged, each with its own remove button. */
function LoggedChips({ items, removed, onRemove }: { items: CoachLogged[]; removed: string[]; onRemove: (id: string) => void }) {
  return (
    <div className="mt-2 flex flex-col gap-1.5">
      {items.map((l) => {
        const gone = removed.includes(l.id);
        return (
          <div key={l.id} className={cn("flex min-h-11 items-center gap-2 rounded-xl bg-white pl-3 text-sm", gone && "text-[#64748b] line-through")}>
            <span className="min-w-0 flex-1 truncate">{l.name}</span>
            <span className={cn("font-semibold tabular-nums", !gone && l.type === "exercise" && "text-[#15803d]")}>{l.type === "exercise" ? "−" : ""}{fmt(l.calories)}</span>
            {gone ? <span className="w-3" /> : (
              <button type="button" aria-label={`Remove ${l.name}`} onClick={() => onRemove(l.id)} className="flex size-11 shrink-0 items-center justify-center border-none bg-transparent text-[#64748b]"><X className="size-4" /></button>
            )}
          </div>
        );
      })}
    </div>
  );
}

const hostOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return ""; } };

/** Where a looked-up number came from. */
function Sources({ urls }: { urls: string[] }) {
  const list = urls.filter((u) => /^https?:\/\//.test(u) && hostOf(u));
  if (list.length === 0) return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 text-[13px] text-[#475569]">
      <span>Source:</span>
      {list.map((u) => (
        <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center text-[#4338ca] underline underline-offset-2">{hostOf(u)}</a>
      ))}
    </div>
  );
}

/** Dots, plus a line of text if the answer is taking a while (usually a web search). */
function Thinking() {
  const [slow, setSlow] = useState(false);
  useEffect(() => { const t = setTimeout(() => setSlow(true), 4000); return () => clearTimeout(t); }, []);
  return (
    <div className="flex justify-start">
      <div className="flex items-center gap-1 rounded-2xl rounded-bl-md bg-[#f1f5f9] px-4 py-3.5" role="status" aria-label="Coach is thinking">
        {[0, 1, 2].map((i) => <span key={i} className="size-1.5 animate-bounce rounded-full bg-[#64748b]" style={{ animationDelay: `${i * 120}ms` }} />)}
        {slow && <span className="ml-2 text-[13px] text-[#475569]">Still working on it…</span>}
      </div>
    </div>
  );
}

function Bubble({ m, onRemove }: { m: Msg; onRemove: (id: string) => void }) {
  const mine = m.role === "user";
  return (
    <div className={cn("flex", mine ? "justify-end" : "justify-start")}>
      <div
        className={cn(
          "max-w-[85%] rounded-2xl px-3.5 py-2.5 text-[15px] leading-snug whitespace-pre-wrap",
          mine ? "bg-brand rounded-br-md text-white" : "rounded-bl-md bg-[#f1f5f9] text-[#0f172a]",
          m.error && "bg-[#fef2f2] text-[#991b1b]",
        )}
      >
        {m.content}
        {m.logged && m.logged.length > 0 && <LoggedChips items={m.logged} removed={m.removedIds ?? []} onRemove={onRemove} />}
        {m.sources && m.sources.length > 0 && <Sources urls={m.sources} />}
      </div>
    </div>
  );
}

export function CoachProvider({ children }: { children: ReactNode }) {
  const { today, leftToday, settings, addItems, askCoach, removeEntries, usuals, transcribe } = useAllotly();
  const isMobile = useIsMobile();
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState<Msg[]>(() => loadChat(today));
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [muted, setMuted] = useState(readMuted);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const openRef = useRef(open);
  openRef.current = open;
  /** Opened by the mic: leave the keyboard down. */
  const byVoice = useRef(false);
  const nextId = useRef(Date.now());
  const inputRef = useRef<HTMLInputElement>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const kb = useKeyboardInset(open && isMobile);
  const messagesRef = useRef(messages);
  messagesRef.current = messages;

  useEffect(() => {
    try { window.localStorage.setItem(STORE_KEY, JSON.stringify({ day: today, messages: messages.slice(-40) })); } catch { /* storage unavailable */ }
  }, [messages, today]);
  // A new day: yesterday's chat no longer describes today's budget.
  useEffect(() => { setMessages(loadChat(today)); }, [today]);
  useEffect(() => { if (open) endRef.current?.scrollIntoView({ block: "end" }); }, [messages, busy, open]);

  const push = (m: Omit<Msg, "id">) => setMessages((prev) => [...prev, { ...m, id: nextId.current++ }]);

  const markRemoved = (ids: string[]) => {
    if (ids.length) setMessages((prev) => prev.map((m) => (m.logged?.some((l) => ids.includes(l.id)) ? { ...m, removedIds: [...(m.removedIds ?? []), ...ids] } : m)));
  };
  const removeLogged = (id: string) => { removeEntries([id]); markRemoved([id]); };

  /** Log items whose calories are already known, and say so in the chat. */
  const logNow = (items: ParsedItem[], when: "today" | "yesterday"): string => {
    const onDate = when === "yesterday" ? addDays(today, -1) : today;
    const ids = addItems(items, onDate);
    const left = leftToday - items.reduce((n, i) => n + (i.type === "exercise" ? -i.calories : i.calories), 0);
    const content = when === "yesterday" ? "Logged for yesterday." : `Logged. ${left >= 0 ? `${fmt(left)} left today.` : `${fmt(-left)} over today's target.`}`;
    push({
      role: "assistant",
      content,
      logged: items.map((i, n) => ({ id: ids[n] ?? String(n), name: i.name, calories: i.calories, type: i.type, date: onDate })),
    });
    return content;
  };

  /** Read an answer aloud, but only if it was asked by voice and the chat is still open. */
  const sayIf = (spoken: boolean, line: string) => { if (spoken && !mutedRef.current && openRef.current) speak(line); };

  const send = useCallback(async (raw: string, spoken = false) => {
    const content = raw.trim();
    if (!content || busy) return;
    setText("");
    push({ role: "user", content });

    // Notes that already carry the calories ("lunch 600") are logged on the spot, no AI needed.
    const quick = parseQuickDay(content, num(settings.weight));
    if (quick) { sayIf(spoken, logNow(quick.items, quick.day)); return; }

    setBusy(true);
    const history: CoachMessage[] = [...messagesRef.current.filter((m) => !m.error).map((m) => ({ role: m.role, content: m.logged?.length ? `${m.content} (${m.logged.map((l) => `${l.name} ${l.calories}`).join(", ")})` : m.content })), { role: "user" as const, content }].slice(-12);
    const r = await askCoach(history);
    setBusy(false);
    if ("error" in r) {
      push({ role: "assistant", content: r.error, error: true });
      sayIf(spoken, r.error);
    } else {
      markRemoved(r.removed);
      push({ role: "assistant", content: r.reply, logged: r.logged, sources: r.sources });
      sayIf(spoken, r.reply);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busy, settings.weight, today, leftToday, addItems, askCoach]);

  const [hearing, setHearing] = useState(false);
  const sendRef = useRef(send);
  sendRef.current = send;
  const problem = (content: string) => push({ role: "assistant", content, error: true });
  const rec = useRecorder(async (audio) => {
    setHearing(true);
    const r = await transcribe(audio);
    setHearing(false);
    if (!openRef.current) return; // closed while it was working: don't log behind their back
    if ("error" in r) { problem(r.error); return; }
    const said = r.text.replace(/[.!\s]+$/, "");
    if (!said) problem("I didn't catch that. Tap the mic and try again.");
    else void sendRef.current(said, true);
  }, problem);

  const talk = () => {
    if (busy || hearing || rec.recording) return;
    stopSpeaking();
    if (!mutedRef.current) unlockSpeech();
    inputRef.current?.blur();
    void rec.start();
  };
  const talkRef = useRef(talk);
  talkRef.current = talk;
  const changeOpen = (o: boolean) => {
    setOpen(o);
    if (!o) { byVoice.current = false; rec.cancel(); stopSpeaking(); }
  };
  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    if (next) stopSpeaking();
    try { window.localStorage.setItem(MUTE_KEY, next ? "1" : "0"); } catch { /* storage unavailable */ }
  };

  const api = useMemo<CoachApi>(() => ({
    talk: () => { byVoice.current = true; setOpen(true); talkRef.current(); },
    open: (initial) => {
      setOpen(true);
      if (initial?.trim()) void send(initial);
    },
  }), [send]);

  // "/" opens the coach from anywhere, unless you're already typing somewhere.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey) return;
      if (el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable)) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const submit = (e: FormEvent) => { e.preventDefault(); void send(text); };

  return (
    <Ctx.Provider value={api}>
      {children}
      <Sheet open={open} onOpenChange={changeOpen}>
        <SheetContent
          side={isMobile ? "bottom" : "right"}
          onOpenAutoFocus={(e) => { e.preventDefault(); if (!byVoice.current) inputRef.current?.focus(); }}
          style={isMobile && kb.height ? { bottom: kb.inset, height: Math.round(kb.height * (kb.inset > 0 ? 0.96 : 0.88)) } : undefined}
          className={cn("flex flex-col gap-0 p-0 font-sans", isMobile ? "h-[88dvh] rounded-t-[20px]" : "w-[440px] sm:max-w-[440px]")}
        >
          <SheetHeader className="border-b border-[#e5e7eb] px-4 py-3.5">
            <SheetTitle className="flex items-center gap-2 text-base">
              <span className="bg-brand flex size-7 items-center justify-center rounded-lg text-white"><Sparkles className="size-4" /></span>
              Coach
              {canRecord() && (
                <button type="button" onClick={toggleMute} aria-pressed={!muted} aria-label={muted ? "Read answers aloud" : "Stop reading answers aloud"} className="mr-8 -my-2 ml-auto flex size-11 items-center justify-center border-none bg-transparent text-[#475569]">
                  {muted ? <VolumeX className="size-[18px]" /> : <Volume2 className="size-[18px]" />}
                </button>
              )}
            </SheetTitle>
            <SheetDescription className="text-[13px] text-[#475569]">
              {leftToday >= 0 ? `${fmt(leftToday)} calories left today` : `${fmt(-leftToday)} over today's target`}
            </SheetDescription>
          </SheetHeader>

          <div className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto px-4 py-4" aria-live="polite">
            {messages.length === 0 && (
              <div className="my-auto flex flex-col gap-3 text-center">
                <div className="text-lg font-bold text-[#0f172a]">What did you eat?</div>
                <div className="text-sm leading-normal text-[#475569]">
                  Type it or tap the mic and say it. I'll work out the calories and log it. You can also ask about a food before you eat it.
                </div>
                <div className="mt-1 text-xs text-[#64748b]">Your usuals</div>
                <div className="flex flex-wrap justify-center gap-2">
                  {usuals.food.slice(0, 3).map((u) => (
                    <button key={u.label} type="button" onClick={() => logNow([{ name: u.label, calories: u.kcal, type: "food" }], "today")} className="min-h-11 max-w-full truncate rounded-full border border-[#ddd6fe] bg-[#f5f3ff] px-3.5 text-sm text-[#5b21b6]">
                      + {u.label} {fmt(u.kcal)}
                    </button>
                  ))}
                </div>
                <div className="mt-1 flex flex-col gap-2">
                  {SUGGESTIONS.map((s) => (
                    <button key={s} type="button" onClick={() => void send(s)} className="min-h-11 rounded-xl border border-[#e2e8f0] bg-white px-3 text-sm text-[#0f172a]">
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {messages.map((m) => <Bubble key={m.id} m={m} onRemove={removeLogged} />)}
            {(busy || hearing) && <Thinking />}
            <div ref={endRef} />
          </div>

          <form onSubmit={submit} className="border-t border-[#e5e7eb] bg-white px-3 pt-3 pb-[max(12px,env(safe-area-inset-bottom))]">
            {rec.recording ? (
              <div className="flex items-center gap-2" role="status">
                <button type="button" onClick={rec.cancel} className="min-h-[54px] rounded-[14px] border border-[#cbd5e1] bg-white px-4 text-sm text-[#334155]">Cancel</button>
                <div className="flex min-h-[54px] min-w-0 flex-1 items-center gap-2.5 rounded-[14px] bg-[#f5f3ff] px-3.5 text-sm font-medium text-[#5b21b6]">
                  <span className="bg-brand size-3 shrink-0 rounded-full transition-transform duration-75" style={{ transform: `scale(${1 + rec.level})` }} />
                  Listening…
                </div>
                <button type="button" onClick={rec.finish} className="bg-brand min-h-[54px] rounded-[14px] border-none px-5 text-sm font-semibold text-white">Done</button>
              </div>
            ) : (
            <div className="flex items-center gap-2 rounded-[14px] border border-[#cbd5e1] bg-white py-1 pr-1 pl-3.5 focus-within:ring-2 focus-within:ring-[#7c3aed]/40">
              <input
                ref={inputRef}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="2 eggs and toast, a latte…"
                aria-label="Message the coach"
                autoComplete="off"
                enterKeyHint="send"
                className="min-w-0 flex-1 border-none bg-transparent py-2.5 font-[inherit] text-base text-[#0f172a] outline-none"
              />
              {!text.trim() && canRecord() ? (
                <button type="button" onClick={talk} disabled={busy || hearing} aria-label="Talk to the coach" className="bg-brand flex size-11 shrink-0 items-center justify-center rounded-[11px] border-none text-white disabled:opacity-40">
                  <Mic className="size-[18px]" />
                </button>
              ) : (
                <button type="submit" disabled={busy || hearing || !text.trim()} aria-label="Send" className="bg-brand flex size-11 shrink-0 items-center justify-center rounded-[11px] border-none text-white disabled:opacity-40">
                  <ArrowUp className="size-[18px]" />
                </button>
              )}
            </div>
            )}
          </form>
        </SheetContent>
      </Sheet>
    </Ctx.Provider>
  );
}

/** One tap to type, or one tap on the mic to start talking. */
export function CoachLauncher({ className }: { className?: string }) {
  const { open, talk } = useCoach();
  return (
    <div className={cn("flex min-h-14 w-full items-center rounded-2xl border border-[#ddd6fe] bg-white pr-2 shadow-[0_1px_2px_rgba(15,23,42,0.04)]", className)}>
      <button type="button" onClick={() => open()} className="flex min-h-14 min-w-0 flex-1 items-center gap-3 border-none bg-transparent pl-4 text-left">
        <span className="bg-brand flex size-9 shrink-0 items-center justify-center rounded-[10px] text-white"><Sparkles className="size-[18px]" /></span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-[15px] font-semibold text-[#0f172a]">What did you eat?</span>
          <span className="truncate text-xs text-[#64748b]">The coach finds the calories and logs it.</span>
        </span>
      </button>
      {canRecord() && (
        <button type="button" onClick={talk} aria-label="Talk to the coach" className="flex size-11 shrink-0 items-center justify-center rounded-[11px] border-none bg-[#f5f3ff] text-[#5b21b6]">
          <Mic className="size-5" />
        </button>
      )}
    </div>
  );
}

/** Desktop: always-there button in the corner. */
export function CoachFab() {
  const { open } = useCoach();
  return (
    <button
      type="button"
      onClick={() => open()}
      className="bg-brand fixed right-6 bottom-6 z-20 flex h-14 items-center gap-2 rounded-full border-none px-5 text-[15px] font-semibold text-white shadow-[0_8px_24px_rgba(91,33,182,0.35)]"
    >
      <Sparkles className="size-5" />
      Ask Coach
    </button>
  );
}
