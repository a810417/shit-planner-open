"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { cn, todayInTaipei } from "@/lib/utils";

/**
 * 起訖日期：點開一次日曆，選完開始日自動接著選結束日，兩個都選完就收起來。
 * 也可以直接點結束日只改那一個。值用隱藏欄位送出，跟一般表單一樣。
 */

type Range = { start: string; end: string };
type Side = "start" | "end";

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const DAY = 86_400_000;

const utc = (d: string) => new Date(`${d}T00:00:00Z`);
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (d: string, n: number) => iso(utc(d).getTime() + n * DAY);

function addMonths(month: string, n: number): string {
  const d = utc(`${month}-01`);
  return iso(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, 1)).slice(0, 7);
}

function show(d: string): string {
  const x = utc(d);
  return `${x.getUTCFullYear()}/${x.getUTCMonth() + 1}/${x.getUTCDate()}（${WEEKDAYS[x.getUTCDay()]}）`;
}

export function DateRangeField({
  startLabel = "開始日期",
  endLabel = "結束日期",
  startName,
  endName,
  value,
  defaultValue,
  onChange,
  min,
  max,
  openAt,
  clearable = false,
  className,
}: {
  startLabel?: string;
  endLabel?: string;
  /** 有給才會產生隱藏欄位，跟著表單送出 */
  startName?: string;
  endName?: string;
  /** 由外面控制的值；不給就自己記住，從 defaultValue 開始 */
  value?: Range;
  defaultValue?: Range;
  onChange?: (v: Range) => void;
  min?: string;
  max?: string;
  /** 還沒選日期時，日曆先開在這一天的月份（例如行程開始日） */
  openAt?: string;
  /** 日期可以留空時，提供「清除」 */
  clearable?: boolean;
  className?: string;
}) {
  const [inner, setInner] = useState<Range>(defaultValue ?? { start: "", end: "" });
  const { start, end } = value ?? inner;
  const [side, setSide] = useState<Side | null>(null);
  const [month, setMonth] = useState("");
  // 方向鍵目前停在哪一天
  const [cursor, setCursor] = useState("");
  const root = useRef<HTMLDivElement>(null);
  const triggers = useRef<Record<Side, HTMLButtonElement | null>>({ start: null, end: null });
  const moveFocus = useRef(false);
  const panelId = useId();

  const outOfRange = (d: string) => Boolean((min && d < min) || (max && d > max));

  function update(next: Range) {
    if (!value) setInner(next);
    onChange?.(next);
  }

  function open(which: Side) {
    if (side === which) {
      setSide(null);
      return;
    }
    const today = todayInTaipei();
    const at = (which === "end" ? end || start : start || end) || openAt || (outOfRange(today) ? min : "") || today;
    setSide(which);
    setMonth(at.slice(0, 7));
    setCursor(at);
  }

  function close(back: Side) {
    setSide(null);
    triggers.current[back]?.focus();
  }

  function pick(d: string) {
    setCursor(d);
    // 選結束日時點到開始日之前 = 想重選開始日
    if (side === "start" || (start && d < start)) {
      update({ start: d, end: end && end >= d ? end : d });
      setSide("end");
      return;
    }
    update({ start: start || d, end: d });
    close("end");
  }

  function step(days: number) {
    const next = addDays(cursor, days);
    if (outOfRange(next)) return;
    moveFocus.current = true;
    setCursor(next);
    setMonth(next.slice(0, 7));
  }

  // 方向鍵換日子時，焦點跟著移過去
  useEffect(() => {
    if (!moveFocus.current) return;
    moveFocus.current = false;
    root.current?.querySelector<HTMLButtonElement>(`[data-date="${cursor}"]`)?.focus();
  }, [cursor]);

  // 點到外面就收起來。等 click 完成才收：太早收版面會往上跳，使用者按的按鈕就按空了
  useEffect(() => {
    if (!side) return;
    const onClick = (e: MouseEvent) => {
      if (root.current && !e.composedPath().includes(root.current)) setSide(null);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [side]);

  const trigger = (which: Side, label: string, date: string) => (
    <div className="min-w-0">
      <span className="text-xs font-bold text-ink-faint">{label}</span>
      <button
        ref={(el) => {
          triggers.current[which] = el;
        }}
        type="button"
        aria-label={`${label}：${date ? show(date) : "未選"}`}
        aria-expanded={side === which}
        aria-controls={side ? panelId : undefined}
        onClick={() => open(which)}
        className={cn("tide-field !rounded-[14px] !px-3 !py-2 text-left !text-sm", !date && "text-ink-faint")}
        style={
          side === which
            ? { borderColor: "var(--brand)", boxShadow: "0 0 0 4px var(--brand-tint)" }
            : undefined
        }
      >
        {date ? show(date) : "選日期"}
      </button>
    </div>
  );

  const first = month ? utc(`${month}-01`) : null;
  const blanks = first?.getUTCDay() ?? 0;
  const count = first ? utc(`${addMonths(month, 1)}-01`).getTime() - first.getTime() : 0;
  const days = Array.from({ length: Math.round(count / DAY) }, (_, i) => addDays(`${month}-01`, i));
  // 這個月有游標就停在游標，沒有就停在第一個能選的日子（Tab 才進得來）
  const tabStop = days.includes(cursor) ? cursor : days.find((d) => !outOfRange(d));

  return (
    <div
      ref={root}
      className={cn("space-y-2", className)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && side) {
          e.stopPropagation();
          close(side);
        }
      }}
    >
      {startName && <input type="hidden" name={startName} value={start} />}
      {endName && <input type="hidden" name={endName} value={end} />}
      <div className="grid grid-cols-2 gap-2.5">
        {trigger("start", startLabel, start)}
        {trigger("end", endLabel, end)}
      </div>

      {side && first && (
        <div
          id={panelId}
          role="group"
          aria-label="選擇日期"
          className="w-full max-w-sm space-y-2 rounded-[16px] border border-line bg-surface p-3 shadow-[var(--shadow-1)]"
        >
          <p role="status" className="text-xs font-bold text-brand-strong">
            {side === "start" ? `選${startLabel}` : `再選${endLabel}`}
          </p>
          <div className="flex items-center justify-between">
            <button
              type="button"
              aria-label="上個月"
              disabled={Boolean(min && month <= min.slice(0, 7))}
              onClick={() => setMonth(addMonths(month, -1))}
              className="rounded-full p-2 text-ink-soft transition hover:bg-surface-3 disabled:opacity-30"
            >
              <ChevronLeft className="size-4" />
            </button>
            <span className="text-sm font-bold text-ink" aria-live="polite">
              {first.getUTCFullYear()} 年 {first.getUTCMonth() + 1} 月
            </span>
            <button
              type="button"
              aria-label="下個月"
              disabled={Boolean(max && month >= max.slice(0, 7))}
              onClick={() => setMonth(addMonths(month, 1))}
              className="rounded-full p-2 text-ink-soft transition hover:bg-surface-3 disabled:opacity-30"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
          <div
            className="grid grid-cols-7 gap-y-1 text-center"
            onKeyDown={(e) => {
              const n = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
              if (n == null) return;
              e.preventDefault();
              step(n);
            }}
          >
            {WEEKDAYS.map((w) => (
              <span key={w} aria-hidden className="text-[11px] font-bold text-ink-faint">
                {w}
              </span>
            ))}
            {Array.from({ length: blanks }, (_, i) => (
              <span key={`b${i}`} />
            ))}
            {days.map((d) => {
              const edge = d === start || d === end;
              const between = Boolean(start && end && d > start && d < end);
              return (
                <button
                  key={d}
                  type="button"
                  data-date={d}
                  tabIndex={d === tabStop ? 0 : -1}
                  disabled={outOfRange(d)}
                  aria-label={show(d)}
                  aria-pressed={edge}
                  onFocus={() => setCursor(d)}
                  onClick={() => pick(d)}
                  className={cn(
                    "py-2 text-sm font-bold transition disabled:opacity-30",
                    edge ? "rounded-[12px]" : between ? "" : "rounded-[12px] enabled:hover:bg-surface-3",
                  )}
                  style={
                    edge
                      ? { background: "color-mix(in srgb, var(--brand-strong) 88%, #000)", color: "var(--brand-ink)" }
                      : { background: between ? "var(--brand-tint)" : undefined, color: "var(--ink)" }
                  }
                >
                  {Number(d.slice(8))}
                </button>
              );
            })}
          </div>
          {clearable && (start || end) && (
            <button
              type="button"
              onClick={() => {
                update({ start: "", end: "" });
                close("start");
              }}
              className="text-xs font-bold text-ink-faint hover:underline"
            >
              清除日期
            </button>
          )}
        </div>
      )}
    </div>
  );
}
