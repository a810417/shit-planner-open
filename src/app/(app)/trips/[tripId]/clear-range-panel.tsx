"use client";

import { useState, useTransition } from "react";
import { Loader2, Trash2 } from "lucide-react";
import { cn } from "@/lib/utils";
import { clearItineraryRange } from "./actions";

/** 把 YYYY-MM-DD 轉成「第 N 天 · M/D」的顯示標籤 */
function dayLabel(date: string, index: number): string {
  const [, m, d] = date.split("-");
  return `第 ${index + 1} 天 · ${Number(m)}/${Number(d)}`;
}

export function ClearRangePanel({
  tripId,
  tripDays,
}: {
  tripId: string;
  tripDays: string[];
}) {
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);

  if (tripDays.length === 0) return null;

  function toggle(date: string) {
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(date)) next.delete(date);
      else next.add(date);
      return next;
    });
  }

  function run(dates: string[], confirmLabel: string) {
    if (dates.length === 0) return;
    const ok = window.confirm(
      `確定清除${confirmLabel}的行程項目？此動作無法復原。`,
    );
    if (!ok) return;
    setMsg(null);
    const fd = new FormData();
    fd.set("tripId", tripId);
    for (const d of dates) fd.append("dates", d);
    start(async () => {
      const res = await clearItineraryRange(fd);
      if ("error" in res) {
        setMsg(res.error);
      } else {
        setMsg(`已清除 ${res.deleted} 筆項目`);
        setPicked(new Set());
      }
    });
  }

  return (
    <div className="rounded-[20px] border border-line bg-card p-3.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-sm font-bold text-ink-soft"
      >
        <span className="inline-flex items-center gap-1.5">
          <Trash2 className="size-4" />
          重設 / 局部清除行程
        </span>
        <span className="text-xs font-medium text-ink-faint">
          {open ? "收起" : "展開"}
        </span>
      </button>

      {open && (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {tripDays.map((d, i) => (
              <button
                key={d}
                type="button"
                onClick={() => toggle(d)}
                className={cn(
                  "rounded-[999px] border px-3 py-1.5 text-xs font-bold transition",
                  picked.has(d)
                    ? "border-brand bg-brand text-white"
                    : "border-line bg-surface text-ink-soft hover:border-brand",
                )}
              >
                {dayLabel(d, i)}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={pending || picked.size === 0}
              onClick={() =>
                run(
                  Array.from(picked),
                  `所選的 ${picked.size} 天`,
                )
              }
              className="inline-flex items-center gap-1.5 rounded-[999px] bg-[var(--coral)] px-4 py-2 text-xs font-bold text-white transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {pending ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              清除所選天數
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => run(tripDays, "整趟行程")}
              className="rounded-[999px] border border-line px-4 py-2 text-xs font-bold text-ink-faint transition hover:border-[var(--coral)] hover:text-[var(--coral)] disabled:cursor-not-allowed disabled:opacity-50"
            >
              全域重設（清空整趟）
            </button>
          </div>

          {msg && (
            <p className="text-xs font-medium text-ink-faint">{msg}</p>
          )}
        </div>
      )}
    </div>
  );
}
