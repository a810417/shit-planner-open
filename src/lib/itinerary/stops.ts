/**
 * 多地點行程的日期切段（純函式）：東京 1/20–1/24，中途 1/21–1/22 去越後湯澤
 * → 東京 1/20 · 越後湯澤 1/21–1/22 · 東京 1/23–1/24。
 */

export type StopRange = { start: string; end: string };

export function shiftDate(date: string, days: number): string {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** 整數日序：當 trip_regions.seq 用（區段日期不重疊，所以不會撞號，順序也等於時間順序） */
export function daySeq(date: string): number {
  return Math.round(Date.parse(`${date}T00:00:00Z`) / 86_400_000);
}

/** 沒被涵蓋的日子用預設目的地補起來；完全沒有區段就回空陣列（單一目的地，維持原本行為） */
export function fillStopGaps<T extends StopRange>(
  stops: T[],
  base: Omit<T, "start" | "end">,
  tripStart: string,
  tripEnd: string,
): T[] {
  if (stops.length === 0) return [];
  const sorted = [...stops].sort((a, b) => a.start.localeCompare(b.start));
  const out: T[] = [];
  let cursor = tripStart;
  for (const s of sorted) {
    if (cursor < s.start) {
      out.push({ ...base, start: cursor, end: shiftDate(s.start, -1) } as T);
    }
    out.push(s);
    const next = shiftDate(s.end, 1);
    if (next > cursor) cursor = next;
  }
  if (cursor <= tripEnd) out.push({ ...base, start: cursor, end: tripEnd } as T);
  return out;
}

export type ExistingStop = StopRange & { id: string; city: string };

export type StopChanges = {
  deletes: string[];
  updates: (StopRange & { id: string })[];
  /** fromId：從哪一段切出來的（沿用它的城市設定）；沒有就是行程預設目的地 */
  inserts: (StopRange & { fromId?: string })[];
};

/** 在既有區段中間插入新的一站：重疊到的區段縮短或切成兩段，空白日子補預設目的地 */
export function planStopInsert(
  existing: ExistingStop[],
  stop: StopRange,
  tripStart: string,
  tripEnd: string,
): StopChanges | { error: string } {
  if (stop.end < stop.start) return { error: "結束日期不能早於開始日期。" };
  if (stop.start < tripStart || stop.end > tripEnd) {
    return { error: "日期要在這趟行程的範圍內。" };
  }
  if (stop.start === tripStart && stop.end === tripEnd) {
    return { error: "這段涵蓋了整趟行程，直接修改「行程資料」的目的地就可以了。" };
  }

  const out: StopChanges = { deletes: [], updates: [], inserts: [] };
  const kept: StopRange[] = [stop];
  for (const s of existing) {
    if (s.end < stop.start || s.start > stop.end) {
      kept.push(s);
      continue;
    }
    const left = s.start < stop.start ? { start: s.start, end: shiftDate(stop.start, -1) } : null;
    const right = s.end > stop.end ? { start: shiftDate(stop.end, 1), end: s.end } : null;
    if (left) out.updates.push({ id: s.id, ...left });
    if (right) {
      if (left) out.inserts.push({ fromId: s.id, ...right });
      else out.updates.push({ id: s.id, ...right });
    }
    if (!left && !right) out.deletes.push(s.id);
    for (const p of [left, right]) if (p) kept.push(p);
  }

  const covered = new Set(kept.map((k) => k.start));
  for (const g of fillStopGaps<StopRange>(kept, {}, tripStart, tripEnd)) {
    if (!covered.has(g.start)) out.inserts.push(g);
  }
  return out;
}
