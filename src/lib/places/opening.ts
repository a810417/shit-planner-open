/**
 * 營業時間判定（P3 硬篩用）。
 * OpeningHours 結構見 lib/places/types.ts：
 *   { tz, weekly: { mon: [["11:00","14:30"],...], ... }, closed_wdays: [2], exceptions: [{date, closed|hours}] }
 * opening_hours 未知（null）→ 一律回「軟通過」（true），由加權分數去區分。
 */

import type { OpeningHours } from "./types";

const WDAY_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

function hhmmToMin(s: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(s);
  if (!m) return NaN;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** dateStr = YYYY-MM-DD → 0(日)..6(六)，以當地日期為準（時間固定中午避免時區跨日） */
export function weekdayOf(dateStr: string): number {
  const d = new Date(`${dateStr}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? 0 : d.getUTCDay();
}

function rangesFor(
  oh: OpeningHours,
  dateStr: string,
): [number, number][] | "closed" | "unknown" {
  const wd = weekdayOf(dateStr);

  const exc = oh.exceptions?.find((e) => e.date === dateStr);
  if (exc) {
    if (exc.closed) return "closed";
    if (exc.hours && exc.hours.length > 0) {
      return exc.hours.map(
        ([a, b]) => [hhmmToMin(a), hhmmToMin(b)] as [number, number],
      );
    }
  }

  if (oh.closed_wdays?.includes(wd)) return "closed";

  const weekly = oh.weekly?.[WDAY_KEYS[wd]];
  if (!weekly) return "unknown";
  if (weekly.length === 0) return "closed";
  // 跨午夜的時段（例：酒吧 19:00–02:00）→ 關門時間 +24h，才不會被當成「沒營業」
  return weekly.map(([a, b]) => {
    const s = hhmmToMin(a);
    const e = hhmmToMin(b);
    return [s, e <= s ? e + 1440 : e] as [number, number];
  });
}

export type OpenCheck = "open" | "closed" | "unknown";

/**
 * 這個地點在 dateStr 當天、[startMin, endMin] 這段時間是否營業。
 * flexMin：起點允許在營業開門前 flexMin 分鐘內（會被視為「稍等就開」）。
 */
export function checkOpen(
  oh: OpeningHours | null | undefined,
  dateStr: string,
  startMin: number,
  endMin: number,
  flexMin = 45,
): OpenCheck {
  if (!oh || (!oh.weekly && !oh.closed_wdays && !oh.exceptions)) return "unknown";
  const r = rangesFor(oh, dateStr);
  if (r === "closed") return "closed";
  if (r === "unknown") return "unknown";
  for (const [a, b] of r) {
    if (!Number.isFinite(a) || !Number.isFinite(b)) continue;
    // 起點在 [開門-flex, 關門] 內，且 slot 大致落得下（至少覆蓋一半）
    if (startMin >= a - flexMin && startMin < b) {
      const overlap = Math.min(endMin, b) - Math.max(startMin, a);
      if (overlap >= (endMin - startMin) / 2) return "open";
    }
  }
  return "closed";
}
