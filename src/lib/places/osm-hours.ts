/**
 * OSM `opening_hours` 標籤的「常見子集」解析器 → 我們的 OpeningHours 結構。
 * 完整的 opening_hours 規格很複雜（月份 / 週次 / 日出日落 / 例外…），這裡只吃最常見的：
 *   24/7
 *   Mo-Fr 09:00-18:00
 *   Mo-Fr 08:00-12:00,13:00-17:00
 *   Mo-Fr 09:00-18:00; Sa 10:00-14:00; Su off
 *   Mo,We,Fr 09:00-17:00
 *   09:00-18:00                （沒寫星期 = 每天）
 * 看不懂的區塊直接略過（不讓整串失敗）。都解不出來 → 回 null，讓使用者手動填。
 */

import type { OpeningHours } from "./types";

const DAY_IDX: Record<string, number> = {
  su: 0, mo: 1, tu: 2, we: 3, th: 4, fr: 5, sa: 6,
};
// OpeningHours.weekly 的 key
const WKEY = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;

const TIME = /^([01]?\d|2[0-3]):[0-5]\d$/;

/** "Mo-Fr" / "Mo,We,Fr" / "Tu" → [1,2,3,4,5] */
function parseDays(token: string): number[] | null {
  const out = new Set<number>();
  for (const part of token.split(",")) {
    const seg = part.trim().toLowerCase();
    const range = /^([a-z]{2})-([a-z]{2})$/.exec(seg);
    if (range) {
      const a = DAY_IDX[range[1]];
      const b = DAY_IDX[range[2]];
      if (a == null || b == null) return null;
      for (let i = 0; i < 7; i++) {
        const d = (a + i) % 7;
        out.add(d);
        if (d === b) break;
      }
    } else if (DAY_IDX[seg] != null) {
      out.add(DAY_IDX[seg]);
    } else {
      return null;
    }
  }
  return [...out];
}

/** "09:00-18:00,13:00-17:00" → [["09:00","18:00"],...]；跨夜 (22:00-02:00) 夾到 23:59 */
function parseRanges(token: string): [string, string][] | null {
  const out: [string, string][] = [];
  for (const part of token.split(",")) {
    const m = /^(\d{1,2}:\d{2})\s*-\s*(\d{1,2}:\d{2})$/.exec(part.trim());
    if (!m || !TIME.test(m[1]) || !TIME.test(m[2])) return null;
    const a = m[1];
    const b = m[2] <= m[1] ? "23:59" : m[2]; // 跨夜先夾住，排程只看白天時段
    out.push([a, b]);
  }
  return out.length > 0 ? out : null;
}

export function parseOsmOpeningHours(spec: string): OpeningHours | null {
  const raw = (spec || "").trim();
  if (!raw) return null;
  if (/^24\/7$/i.test(raw)) {
    return {
      weekly: Object.fromEntries(
        WKEY.map((k) => [k, [["00:00", "23:59"]]]),
      ) as OpeningHours["weekly"],
    };
  }

  const weekly: Record<string, [string, string][]> = {};
  const closed = new Set<number>();
  let matchedAnything = false;

  for (const block of raw.split(";")) {
    const b = block.trim();
    if (!b) continue;
    // 跳過含月份 / 週次 / PH / SH / 日出日落 / 方括號 的複雜區塊
    if (/\b(ph|sh|week|easter|sunrise|sunset)\b|\[|\d{4}|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec/i.test(b)) {
      continue;
    }

    const offMatch = /^(.*?)\s*(off|closed)$/i.exec(b);
    if (offMatch) {
      const days = offMatch[1].trim() ? parseDays(offMatch[1].trim()) : null;
      if (days) {
        days.forEach((d) => closed.add(d));
        matchedAnything = true;
      }
      continue;
    }

    // <days> <ranges>  或  只有 <ranges>
    const parts = b.split(/\s+/);
    let days: number[] | null;
    let rangeToken: string;
    if (parts.length >= 2 && !/\d:\d/.test(parts[0])) {
      days = parseDays(parts[0]);
      rangeToken = parts.slice(1).join("");
    } else {
      days = [0, 1, 2, 3, 4, 5, 6];
      rangeToken = parts.join("");
    }
    if (!days) continue;
    const ranges = parseRanges(rangeToken);
    if (!ranges) continue;

    for (const d of days) {
      weekly[WKEY[d]] = ranges.map((r) => [...r] as [string, string]);
    }
    matchedAnything = true;
  }

  if (!matchedAnything) return null;

  const out: OpeningHours = {};
  if (Object.keys(weekly).length > 0)
    out.weekly = weekly as OpeningHours["weekly"];
  // 只把「有開的日子之外、且明確標 off」的算公休；避免把沒提到的日子誤當公休
  const closedList = [...closed].filter((d) => !weekly[WKEY[d]]);
  if (closedList.length > 0) out.closed_wdays = closedList.sort();
  return out.weekly || out.closed_wdays ? out : null;
}
