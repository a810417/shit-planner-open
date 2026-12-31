/**
 * 行程時間重排（純函式，前後端共用）：拖曳 / 新增 / 刪除 / 編輯之後，
 * 讓同一天的項目時間跟著順序與耗時「順勢」調整。
 *
 * 規則：
 *  - 固定項目（交通 / 住宿，或這次使用者親手改過時間的項目 = pinned）時間不動。
 *  - 其他項目依排序接續：上一項結束 + 移動時間（依兩地距離估算，至少 10 分、沒座標 15 分；
 *    交通項目本身就是移動，前後不另外加），長度 = duration_minutes（沒有就用原本起訖，再沒有 60 分）。
 *  - 當天起點 = 當天所有項目裡最早的開始時間（第一項被拖走也不會讓整天往後跑）。
 *  - 固定項目前面的空檔自然保留（例如回機場報到前）；接續項目若撞到後面的固定項目，標成 conflict。
 *  - 當天沒有任何項目有時間 → 不動（使用者可能刻意只排順序）。
 */

import type { ItineraryCategory } from "@/lib/types";
import { travelBufferMin } from "./travel";

export type ReflowItem = {
  id: string;
  category: ItineraryCategory;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number | null;
  latitude?: number | null;
  longitude?: number | null;
};

export type ReflowUpdate = {
  id: string;
  start_time: string;
  end_time: string;
  duration_minutes: number;
};

const FIXED_CATEGORIES: ReadonlySet<ItineraryCategory> = new Set([
  "transport",
  "accommodation",
]);
const DEFAULT_DUR = 60;
const DAY_END = 23 * 60 + 59;

export function toMin(t: string | null | undefined): number | null {
  if (!t) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  if (!m) return null;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number.isFinite(v) ? v : null;
}

export function fromMin(v: number): string {
  const c = Math.max(0, Math.min(DAY_END, Math.round(v)));
  return `${String(Math.floor(c / 60)).padStart(2, "0")}:${String(c % 60).padStart(2, "0")}`;
}

function durationOf(it: ReflowItem): number {
  if (it.duration_minutes != null && it.duration_minutes > 0) {
    return Math.round(it.duration_minutes);
  }
  const s = toMin(it.start_time);
  const e = toMin(it.end_time);
  if (s != null && e != null && e > s) return e - s;
  return DEFAULT_DUR;
}

/**
 * 依排序重算一天的時間。回傳「有變動」的項目（沒變就不在裡面）與撞到固定項目的 id。
 * items 必須已經是該天的最終順序。
 */
export function reflowDay(
  items: ReflowItem[],
  pinnedIds: ReadonlySet<string> = new Set(),
): { updates: ReflowUpdate[]; conflicts: string[] } {
  const starts = items
    .map((i) => toMin(i.start_time))
    .filter((v): v is number => v != null);
  if (starts.length === 0) return { updates: [], conflicts: [] };

  const isFixed = (i: ReflowItem) =>
    toMin(i.start_time) != null &&
    (FIXED_CATEGORIES.has(i.category) || pinnedIds.has(i.id));

  let cursor = Math.min(...starts);
  let prev: ReflowItem | null = null;
  const coordOf = (i: ReflowItem | null) =>
    i && i.latitude != null && i.longitude != null
      ? { lat: i.latitude, lng: i.longitude }
      : null;
  const updates: ReflowUpdate[] = [];
  const conflicts: string[] = [];
  const placed: { id: string; start: number; end: number; fixed: boolean }[] = [];

  for (const it of items) {
    const dur = durationOf(it);
    let start: number;
    let end: number;
    if (isFixed(it)) {
      start = toMin(it.start_time)!;
      end = toMin(it.end_time) ?? start + dur;
      if (end <= start) end = Math.min(DAY_END, start + dur);
      cursor = Math.max(cursor, end);
    } else {
      // 跟上一項之間留移動時間（上一項是交通就不用再加；當天第一項從起點開始）
      const gap =
        prev && prev.category !== "transport"
          ? travelBufferMin(coordOf(prev), coordOf(it))
          : 0;
      start = Math.min(DAY_END, cursor + gap);
      end = Math.min(DAY_END, start + dur);
      cursor = end;
      const next = fromMin(start);
      const nextEnd = fromMin(end);
      if (
        it.start_time?.slice(0, 5) !== next ||
        it.end_time?.slice(0, 5) !== nextEnd ||
        it.duration_minutes !== dur
      ) {
        updates.push({
          id: it.id,
          start_time: next,
          end_time: nextEnd,
          duration_minutes: dur,
        });
      }
    }
    placed.push({ id: it.id, start, end, fixed: isFixed(it) });
    prev = it;
  }

  // 接續項目撞到後面的固定項目 → 標衝突（兩邊都標，讓使用者知道哪裡重疊）
  for (let i = 0; i < placed.length - 1; i++) {
    const a = placed[i];
    const b = placed[i + 1];
    if (a.end > b.start) {
      conflicts.push(a.id);
      if (b.fixed) conflicts.push(b.id);
    }
  }
  return { updates, conflicts: [...new Set(conflicts)] };
}

/**
 * 使用者親手設定了時間的項目（新增 / 編輯）：依它的開始時間插回當天順序中
 * （穩定排序：時間相同時放在原本同時間項目之後），回傳新的 id 順序。
 */
export function positionByTime(
  items: ReflowItem[],
  targetId: string,
): string[] {
  const target = items.find((i) => i.id === targetId);
  const t = toMin(target?.start_time);
  const rest = items.filter((i) => i.id !== targetId);
  if (!target || t == null) return items.map((i) => i.id);
  // 插在第一個「開始時間晚於它」的項目前面；沒時間的項目視為排在最後
  let idx = rest.findIndex((i) => {
    const s = toMin(i.start_time);
    return s == null || s > t;
  });
  if (idx === -1) idx = rest.length;
  return [...rest.slice(0, idx).map((i) => i.id), targetId, ...rest.slice(idx).map((i) => i.id)];
}
