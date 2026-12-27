import { SidebarTrigger } from "@/components/ui/sidebar";
import { Separator } from "@/components/ui/separator";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";
import { SyncDot } from "@/components/brand";
import { useAllotly } from "@/state/allotly-store";
import { shortDate } from "@/lib/format";

export function SiteHeader({ page, onHome }: { page: string; onHome: () => void }) {
  const { syncStatus, weekStart } = useAllotly();
  return (
    <header className="sticky top-0 z-10 flex h-16 shrink-0 items-center gap-3 border-b border-[#e5e7eb] bg-white px-6">
      <SidebarTrigger className="-ml-2 size-9" aria-label="Toggle sidebar" />
      <Separator orientation="vertical" className="data-[orientation=vertical]:h-4" />
      <Breadcrumb>
        <BreadcrumbList className="text-sm">
          <BreadcrumbItem>
            <BreadcrumbLink href="#" onClick={(e) => { e.preventDefault(); onHome(); }} className="text-[#64748b] no-underline">Allotly</BreadcrumbLink>
          </BreadcrumbItem>
          <BreadcrumbSeparator />
          <BreadcrumbItem>
            <BreadcrumbPage className="font-medium text-[#0f172a]">{page}</BreadcrumbPage>
          </BreadcrumbItem>
        </BreadcrumbList>
      </Breadcrumb>
      <div className="ml-auto flex items-center gap-4">
        <SyncDot status={syncStatus} className="text-[13px]" />
        <span className="text-[13px] text-[#64748b]">Week of {shortDate(weekStart).replace(/^\w+, /, "")}</span>
      </div>
    </header>
  );
}
