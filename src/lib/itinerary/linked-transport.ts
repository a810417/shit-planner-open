/**
 * 班次（trip_transports）→ 逐日行程項目。純函式，手動選班次、換班次、自動編排都走這裡，
 * 所以同一個班次在行程裡永遠是同一種樣子，也不會重複。
 * 項目用 itinerary_items.trip_transport_id 指回班次。
 */

import type { TransportLeg, TransportMode } from "@/lib/types";
import { fromMin, toMin, type ReflowItem } from "./reflow";
import { travelBufferMin } from "./travel";
import { DEFAULT_GENERATE_OPTIONS, transportBuffers } from "./types";

export type LinkedTransport = { mode: TransportMode; legs: TransportLeg[] };

/** board = 提早到機場；ride = 搭車（跨夜時是出發那天）；arrival = 跨夜抵達那天；exit = 入境 / 進市區 */
export type TransportRole = "board" | "ride" | "arrival" | "exit";

export type TransportItem = {
  role: TransportRole;
  date: string;
  start_time: string;
  end_time: string | null;
  duration_minutes: number | null;
  title: string;
};

const EMOJI: Record<TransportMode, string> = {
  flight: "✈️",
  rail: "🚄",
  bus: "🚌",
  ferry: "⛴️",
  car: "🚗",
  other: "🚏",
};
const DAY_END = 1439;
/** 飛機要提早報到、抵達後要入境；其他交通工具留在前後的空檔就好，不另外列 */
const FLIGHT_BUFFER = DEFAULT_GENERATE_OPTIONS;

const split = (dt?: string) =>
  dt && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(dt)
    ? { date: dt.slice(0, 10), min: toMin(dt.slice(11, 16))! }
    : null;

/** 幾月幾日 */
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

export function transportItems(t: LinkedTransport): TransportItem[] {
  const first = t.legs[0];
  const last = t.legs[t.legs.length - 1];
  const dep = split(first?.departAt);
  if (!dep) return [];
  const found = split(last?.arriveAt);
  // 抵達早於出發 = 資料有誤，當作沒填
  const arr =
    found && (found.date > dep.date || (found.date === dep.date && found.min > dep.min)) ? found : null;
  const refs = [...new Set(t.legs.map((l) => l.refNo).filter(Boolean))].join(" → ");
  const name = `${EMOJI[t.mode] ?? "🚏"} ${first.departPoint ?? "?"} → ${last.arrivePoint ?? "?"}`;
  const title = `${name}${refs ? ` · ${refs}` : ""}`.slice(0, 180);
  const item = (role: TransportRole, date: string, s: number, e: number | null, label: string): TransportItem => ({
    role,
    date,
    start_time: fromMin(s),
    end_time: e == null ? null : fromMin(e),
    duration_minutes: e == null ? null : Math.max(1, e - s),
    title: label,
  });

  const out: TransportItem[] = [];
  if (t.mode === "flight" && dep.min > 0) {
    out.push(item("board", dep.date, Math.max(0, dep.min - FLIGHT_BUFFER.checkinBufferMin), dep.min, `前往機場報到（${first.departPoint ?? "機場"}）`));
  }
  if (arr && arr.date > dep.date) {
    out.push(item("ride", dep.date, dep.min, DAY_END, `${title}（${md(arr.date)} ${fromMin(arr.min)} 到）`));
    // 剛好半夜 0 點到就不用再列一筆
    if (arr.min > 0) out.push(item("arrival", arr.date, 0, arr.min, `${title}（抵達）`));
  } else {
    out.push(item("ride", dep.date, dep.min, arr?.min ?? null, title));
  }
  if (t.mode === "flight" && arr && arr.min < DAY_END) {
    out.push(item("exit", arr.date, arr.min, Math.min(DAY_END, arr.min + FLIGHT_BUFFER.airportBufferMin), `入境、前往市區（${last.arrivePoint ?? "機場"}）`));
  }
  return out;
}

/** 這個行程項目是班次的哪一部分；對不上（使用者改過或舊資料）回 null */
export function roleOf(
  item: { date: string | null; start_time: string | null },
  t: LinkedTransport,
): TransportRole | null {
  return (
    transportItems(t).find(
      (x) => x.date === item.date && x.start_time === item.start_time?.slice(0, 5),
    )?.role ?? null
  );
}

/**
 * 在行程裡直接改了班次的時間 → 換算回班次資料。轉乘的中間時間對不上時，整段併成一段。
 */
export function retimeLegs(
  legs: TransportLeg[],
  departAt: string,
  arriveAt: string | undefined,
): TransportLeg[] {
  const first = legs[0] ?? {};
  const last = legs[legs.length - 1] ?? first;
  if (legs.length > 1 && arriveAt && first.arriveAt && last.departAt) {
    if (departAt < first.arriveAt && arriveAt > last.departAt) {
      return legs.map((l, i) => ({
        ...l,
        ...(i === 0 ? { departAt } : {}),
        ...(i === legs.length - 1 ? { arriveAt } : {}),
      }));
    }
  }
  const refs = [...new Set(legs.map((l) => l.refNo).filter(Boolean))].join(" → ").slice(0, 40);
  return [
    {
      carrier: first.carrier,
      refNo: refs || undefined,
      departPoint: first.departPoint,
      arrivePoint: last.arrivePoint,
      departAt,
      arriveAt,
    },
  ];
}

export type DayItem = ReflowItem & { trip_transport_id?: string | null };

const endOf = (i: DayItem) => {
  const s = toMin(i.start_time);
  if (s == null) return null;
  const e = toMin(i.end_time);
  return e != null && e > s ? e : Math.min(DAY_END, s + (i.duration_minutes ?? 60));
};
const coord = (i: DayItem) =>
  i.latitude != null && i.longitude != null ? { lat: i.latitude, lng: i.longitude } : null;
const isFixed = (i: DayItem) => i.category === "transport" || i.category === "accommodation";

function gapBetween(a: DayItem, b: DayItem, afterRide: number): number {
  return a.category === "transport" ? afterRide : travelBufferMin(coord(a), coord(b));
}

/** 班次抵達後多久能開始玩：飛機已經有「入境」那一筆，不再另外加 */
export function afterRideMin(mode: TransportMode): number {
  return mode === "flight" ? 0 : transportBuffers(mode, FLIGHT_BUFFER).arrive;
}

/** 緊接在前一項後面的項目：班次改早 / 改晚時要一起移動 */
export function gluedAfter(items: DayItem[], transportId: string, afterRide: number): Set<string> {
  const out = new Set<string>();
  const at = items.findIndex((i) => i.trip_transport_id === transportId);
  if (at < 0) return out;
  for (let k = at + 1; k < items.length; k++) {
    const prevEnd = endOf(items[k - 1]);
    const s = toMin(items[k].start_time);
    if (isFixed(items[k])) continue;
    if (prevEnd == null || s == null) break;
    if (s - prevEnd > gapBetween(items[k - 1], items[k], afterRide) + 5) break;
    out.add(items[k].id);
  }
  return out;
}

/**
 * 班次放好之後，把它後面的項目往後順延；前面的不動。
 * 原本就有空檔的不硬往前拉，只有「緊接著班次」的（glued）會跟著提早或延後。
 * 排不進當天的保留原時間並回報，由畫面標成重疊。
 */
export function pushAfterTransport(
  items: DayItem[],
  transportId: string,
  glued: ReadonlySet<string>,
  afterRide: number,
): { updates: { id: string; start_time: string; end_time: string }[]; overflow: string[] } {
  const updates: { id: string; start_time: string; end_time: string }[] = [];
  const overflow: string[] = [];
  const at = items.findIndex((i) => i.trip_transport_id === transportId);
  if (at < 0) return { updates, overflow };

  let cursor = endOf(items[at]) ?? 0;
  let prev = items[at];
  for (const it of items.slice(at + 1)) {
    const s = toMin(it.start_time);
    if (s == null) continue;
    const e = endOf(it)!;
    if (isFixed(it)) {
      cursor = Math.max(cursor, e);
      prev = it;
      continue;
    }
    const earliest = cursor + gapBetween(prev, it, afterRide);
    const start = glued.has(it.id) ? earliest : Math.max(s, earliest);
    const end = start + (e - s);
    if (end > DAY_END) {
      overflow.push(it.id);
      continue;
    }
    if (start !== s) updates.push({ id: it.id, start_time: fromMin(start), end_time: fromMin(end) });
    cursor = end;
    prev = it;
  }
  return { updates, overflow };
}

/** 照實際時間看，跟交通重疊的項目 */
export function overlapsTransport(items: DayItem[]): Set<string> {
  const out = new Set<string>();
  const timed = items.filter((i) => toMin(i.start_time) != null);
  for (const t of timed.filter((i) => i.category === "transport")) {
    const [s, e] = [toMin(t.start_time)!, endOf(t)!];
    for (const i of timed) {
      if (i.id === t.id || isFixed(i)) continue;
      if (toMin(i.start_time)! < e && endOf(i)! > s) {
        out.add(i.id);
        out.add(t.id);
      }
    }
  }
  return out;
}
