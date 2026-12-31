"use client";

import { CalendarDays, Rows3 } from "lucide-react";
import { cn } from "@/lib/utils";

export type ViewMode = "single" | "multi";

/** 單日聚焦 / 多日總覽 的切換鈕 */
export function ViewModeToggle({
  value,
  onChange,
}: {
  value: ViewMode;
  onChange: (mode: ViewMode) => void;
}) {
  return (
    <div
      role="tablist"
      aria-label="行程檢視模式"
      className="inline-flex rounded-[999px] border border-line p-1 text-sm"
      style={{ background: "var(--surface-3)" }}
    >
      {(
        [
          { mode: "single", label: "單日", Icon: CalendarDays },
          { mode: "multi", label: "多日", Icon: Rows3 },
        ] as const
      ).map(({ mode, label, Icon }) => (
        <button
          key={mode}
          type="button"
          role="tab"
          aria-selected={value === mode}
          onClick={() => onChange(mode)}
          className={cn(
            "flex items-center gap-1.5 rounded-[999px] px-4 py-1.5 font-bold transition",
            value === mode
              ? "bg-surface text-ink shadow-[var(--shadow-1)]"
              : "text-ink-faint hover:text-ink-soft",
          )}
        >
          <Icon className="size-4" />
          {label}
        </button>
      ))}
    </div>
  );
}
