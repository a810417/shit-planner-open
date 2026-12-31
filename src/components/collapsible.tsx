"use client";

import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/utils";

/** 可折疊區塊：標題列點一下展開 / 收起。收合時可在標題旁顯示 subtitle 摘要。 */
export function Collapsible({
  title,
  subtitle,
  children,
  defaultOpen = false,
  id,
}: {
  title: string;
  subtitle?: ReactNode;
  children: ReactNode;
  defaultOpen?: boolean;
  id?: string;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div id={id} className="tide-card overflow-hidden !p-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-5 py-4 text-left text-sm font-bold text-ink"
      >
        <span className="shrink-0">{title}</span>
        {subtitle != null && !open && (
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-ink-faint">
            {subtitle}
          </span>
        )}
        <ChevronDown
          className={cn(
            "ml-auto size-4 shrink-0 text-ink-faint transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open && <div className="border-t border-line p-5">{children}</div>}
    </div>
  );
}
