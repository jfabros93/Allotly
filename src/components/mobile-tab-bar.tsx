import { CalendarDays, Flag, Sparkles, Sun, TrendingUp, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

export type MobileTab = "today" | "week" | "plan" | "weight";

const TABS: { key: MobileTab; label: string; icon: LucideIcon }[] = [
  { key: "today", label: "Today", icon: Sun },
  { key: "week", label: "Week", icon: CalendarDays },
  { key: "plan", label: "Plan", icon: Flag },
  { key: "weight", label: "Weight", icon: TrendingUp },
];

export function MobileTabBar({ tab, onChange, onCoach }: { tab: MobileTab; onChange: (t: MobileTab) => void; onCoach: () => void }) {
  const tabButton = (t: (typeof TABS)[number]) => {
    const on = t.key === tab;
    return (
      <button
        key={t.key}
        type="button"
        aria-current={on ? "page" : undefined}
        onClick={() => onChange(t.key)}
        className={cn(
          "flex min-h-11 flex-col items-center justify-center gap-1 border-none bg-transparent text-[11px]",
          on ? "font-semibold text-[#2563eb]" : "text-[#64748b]",
        )}
      >
        <t.icon className="size-[22px]" strokeWidth={2} aria-hidden />
        {t.label}
      </button>
    );
  };
  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 z-30 grid h-[calc(66px+max(18px,env(safe-area-inset-bottom)))] grid-cols-5 border-t border-[#e5e7eb] bg-white pb-[max(18px,env(safe-area-inset-bottom))]"
    >
      {TABS.slice(0, 2).map(tabButton)}
      <div className="flex items-start justify-center">
        <button
          type="button"
          onClick={onCoach}
          aria-label="Open coach to log food or ask a question"
          className="bg-brand -mt-5 flex size-[60px] flex-col items-center justify-center rounded-full border-4 border-white text-white shadow-[0_6px_18px_rgba(91,33,182,0.35)]"
        >
          <Sparkles className="size-6" aria-hidden />
        </button>
      </div>
      {TABS.slice(2).map(tabButton)}
    </nav>
  );
}
