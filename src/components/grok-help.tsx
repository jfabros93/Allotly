import { useState } from "react";
import { Check, Copy, Sparkles } from "lucide-react";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { useIsMobile } from "@/hooks/use-mobile";
import { cn } from "@/lib/utils";

function CopyRow({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      setTimeout(() => setDone(false), 1500);
    } catch { /* clipboard blocked: the text is selectable */ }
  };
  return (
    <div className="flex items-center gap-2 rounded-[10px] border border-[#e2e8f0] bg-[#f8fafc] py-1 pr-1 pl-3">
      <code className="min-w-0 flex-1 text-[13px] break-all text-[#0f172a] select-all">{value}</code>
      <button type="button" onClick={copy} aria-label="Copy" className="flex size-11 shrink-0 items-center justify-center rounded-lg border-none bg-transparent text-[#475569]">
        {done ? <Check className="size-4 text-[#16a34a]" /> : <Copy className="size-4" />}
      </button>
    </div>
  );
}

const STEPS: { title: string; body: string }[] = [
  { title: "Add a custom connector", body: "In Grok, open Connectors, choose New connector, then Custom. With a Grok bot, just tell it: \"Add this MCP server\" and give it the address below." },
  { title: "Give it your key", body: "When it asks for a key or header, use  Authorization: Bearer  followed by your Allotly passcode. If it only takes an address, add  ?key=  and your passcode to the end." },
  { title: "Talk to it", body: "\"I had a chicken burrito and a coke.\" Grok estimates the calories, logs them here, and tells you what's left today." },
];

/** A button that opens the "connect Grok" instructions. */
export function GrokHelp({ className }: { className?: string }) {
  const [open, setOpen] = useState(false);
  const isMobile = useIsMobile();
  const url = `${window.location.origin}/api/mcp`;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={cn("inline-flex items-center gap-1.5 rounded-lg border border-[#ddd6fe] bg-[#f5f3ff] px-3 text-[13px] font-medium text-[#5b21b6]", className)}
      >
        <Sparkles className="size-3.5" />
        Connect your Grok app
      </button>
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side={isMobile ? "bottom" : "right"} className="max-h-[90dvh] overflow-y-auto font-sans">
          <SheetHeader>
            <SheetTitle>Connect your Grok app</SheetTitle>
            <SheetDescription>Optional. The coach here already does this; connect Grok too if you also want to log from the Grok app or a Grok bot.</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 px-4 pb-6">
            <CopyRow value={url} />
            <ol className="m-0 flex list-none flex-col gap-3.5 p-0">
              {STEPS.map((s, i) => (
                <li key={s.title} className="flex gap-3">
                  <span className="bg-brand flex size-6 shrink-0 items-center justify-center rounded-full text-xs font-bold text-white">{i + 1}</span>
                  <div>
                    <div className="text-sm font-semibold text-[#0f172a]">{s.title}</div>
                    <div className="mt-0.5 text-[13px] leading-normal text-[#475569]">{s.body}</div>
                  </div>
                </li>
              ))}
            </ol>
            <p className="m-0 rounded-[10px] bg-[#f8fafc] px-3 py-2.5 text-xs leading-normal text-[#475569]">
              It can also answer "how much do I have left?", undo its last entry, and save a weigh-in. Entries it adds show up here within a minute, marked Grok.
            </p>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
