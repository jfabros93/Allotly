import type { ComponentProps } from "react";
import { DropdownMenu } from "radix-ui";
import { cn } from "@/lib/utils";

export const Menu = DropdownMenu.Root;
export const MenuTrigger = DropdownMenu.Trigger;

export function MenuContent({ className, ...props }: ComponentProps<typeof DropdownMenu.Content>) {
  return (
    <DropdownMenu.Portal>
      <DropdownMenu.Content
        sideOffset={6}
        collisionPadding={12}
        className={cn("z-50 max-h-[min(420px,var(--radix-dropdown-menu-content-available-height))] min-w-[240px] overflow-y-auto rounded-xl border border-[#e2e8f0] bg-white p-1.5 font-sans shadow-[0_12px_32px_rgba(15,23,42,0.16)]", className)}
        {...props}
      />
    </DropdownMenu.Portal>
  );
}

export function MenuItem({ className, ...props }: ComponentProps<typeof DropdownMenu.Item>) {
  return (
    <DropdownMenu.Item
      className={cn("flex min-h-11 cursor-pointer items-center justify-between gap-4 rounded-lg px-3 text-sm text-[#0f172a] outline-none data-[disabled]:opacity-40 data-[highlighted]:bg-[#f1f5f9]", className)}
      {...props}
    />
  );
}

export const MenuLabel = (p: ComponentProps<typeof DropdownMenu.Label>) => <DropdownMenu.Label className="px-3 pt-2 pb-1 text-xs text-[#64748b]" {...p} />;
export const MenuSeparator = () => <DropdownMenu.Separator className="my-1 h-px bg-[#e5e7eb]" />;
