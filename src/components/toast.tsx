import { createContext, useCallback, useContext, useRef, useState, type ReactNode } from "react";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

type Toast = { id: number; text: string; undo?: () => void };
const Ctx = createContext<(text: string, undo?: () => void) => void>(() => {});
export const useToast = () => useContext(Ctx);

/** One short confirmation at a time, with Undo when the action can be undone. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<Toast | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isMobile = useIsMobile();
  const show = useCallback((text: string, undo?: () => void) => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: Date.now(), text, undo });
    timer.current = setTimeout(() => setToast(null), 6000);
  }, []);
  return (
    <Ctx.Provider value={show}>
      {children}
      <div
        role="status"
        className={cn("pointer-events-none fixed inset-x-0 z-40 flex justify-center px-4", isMobile ? "top-[max(12px,env(safe-area-inset-top))]" : "bottom-6")}
      >
        {toast && (
          <div key={toast.id} className="bg-ink pointer-events-auto flex min-h-12 max-w-full items-center gap-2 rounded-xl pr-2 pl-4 text-sm text-white shadow-[0_8px_24px_rgba(15,23,42,0.25)]">
            <span className="min-w-0 truncate">{toast.text}</span>
            {toast.undo && (
              <button
                type="button"
                onClick={() => { toast.undo?.(); setToast(null); }}
                className="min-h-11 shrink-0 border-none bg-transparent px-3 text-sm font-semibold text-[#c4b5fd]"
              >
                Undo
              </button>
            )}
          </div>
        )}
      </div>
    </Ctx.Provider>
  );
}
