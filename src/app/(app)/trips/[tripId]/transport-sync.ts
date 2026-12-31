import type { requireUser } from "@/lib/auth";
import type { ItineraryCategory, TransportLeg, TransportMode } from "@/lib/types";
import {
  afterRideMin,
  gluedAfter,
  pushAfterTransport,
  overlapsTransport,
  roleOf,
  transportItems,
  type DayItem,
  type LinkedTransport,
} from "@/lib/itinerary/linked-transport";
import { positionByTime } from "@/lib/itinerary/reflow";

type Db = Awaited<ReturnType<typeof requireUser>>["supabase"];

export type SyncResult = { error?: string; dates: string[]; moved: number; overlaps: number };

type Row = DayItem & {
  date: string | null;
  title: string;
  sort_order: number;
  category: ItineraryCategory;
};
const COLS =
  "id, date, title, category, start_time, end_time, duration_minutes, sort_order, latitude, longitude, trip_transport_id";

/**
 * 讓逐日行程跟班次一致：沒有就新增、有就原地改（保留使用者填的費用），多的刪掉，後面的項目順延。
 * prev = 改之前的班次，用來認出行程裡哪一筆是哪一段。
 */
export async function syncTransport(
  supabase: Db,
  tripId: string,
  transportId: string,
  prev?: LinkedTransport,
): Promise<SyncResult> {
  const fail = (error: string): SyncResult => ({ error, dates: [], moved: 0, overlaps: 0 });
  const [{ data: t }, { data: linked, error: readErr }] = await Promise.all([
    supabase.from("trip_transports").select("mode, legs").eq("id", transportId).eq("trip_id", tripId).maybeSingle(),
    supabase.from("itinerary_items").select(COLS).eq("trip_id", tripId).eq("trip_transport_id", transportId).returns<Row[]>(),
  ]);
  if (!t || readErr) return fail("找不到這個班次，請重新整理再試。");
  const next: LinkedTransport = {
    mode: t.mode as TransportMode,
    legs: Array.isArray(t.legs) ? (t.legs as TransportLeg[]) : [],
  };
  const want = transportItems(next);
  const old = linked ?? [];
  const oldItems = transportItems(prev ?? next);
  const dates = [...new Set([...want.map((w) => w.date), ...old.map((o) => o.date).filter((d): d is string => !!d)])];

  // 改之前的樣子：哪些項目緊跟在這班車後面
  const readDay = async (date: string) =>
    (
      await supabase
        .from("itinerary_items")
        .select(COLS)
        .eq("trip_id", tripId)
        .eq("date", date)
        .order("sort_order", { ascending: true })
        .returns<Row[]>()
    ).data ?? [];
  const glued = new Map<string, Set<string>>();
  const oldGap = afterRideMin((prev ?? next).mode);
  // 這天原本就有這班車的話，記住車後面接的是哪一項：換成別的班次也要維持「車後面」
  const followedBy = new Map<string, string | null>();
  for (const d of dates) {
    const day = await readDay(d);
    glued.set(d, gluedAfter(day, transportId, oldGap));
    const at = day.map((i) => i.trip_transport_id).lastIndexOf(transportId);
    if (at >= 0) followedBy.set(d, day[at + 1]?.id ?? null);
  }

  const used = new Set<string>();
  const fresh = new Set<string>();
  for (const w of want) {
    const hit = old.find((o) => !used.has(o.id) && roleOf(o, prev ?? next) === w.role);
    const oldTitle = oldItems.find((x) => x.role === w.role)?.title;
    const time = {
      date: w.date,
      start_time: w.start_time,
      end_time: w.end_time,
      duration_minutes: w.duration_minutes,
    };
    if (hit) {
      used.add(hit.id);
      if (hit.date !== w.date) fresh.add(hit.id);
      // 使用者自己改過的名稱不要蓋掉
      const title = hit.title === oldTitle ? { title: w.title } : {};
      const { error } = await supabase
        .from("itinerary_items")
        .update({ ...time, ...title })
        .eq("id", hit.id)
        .eq("trip_id", tripId);
      if (error) return fail("行程沒有更新成功，請再試一次。");
      continue;
    }
    // 以前自動編排放的同一班車（當時沒有記連結）→ 直接認領，不要變成兩筆
    const { data: orphan } = await supabase
      .from("itinerary_items")
      .select("id")
      .eq("trip_id", tripId)
      .eq("date", w.date)
      .eq("category", "transport")
      .eq("start_time", w.start_time)
      .eq("source", "auto")
      .is("trip_transport_id", null)
      .limit(1);
    const adopt = orphan?.[0]?.id as string | undefined;
    const { data: made, error } = adopt
      ? await supabase
          .from("itinerary_items")
          .update({ ...time, title: w.title, trip_transport_id: transportId })
          .eq("id", adopt)
          .eq("trip_id", tripId)
          .select("id")
          .single()
      : await supabase
          .from("itinerary_items")
          .insert({
            trip_id: tripId,
            ...time,
            title: w.title,
            category: "transport",
            sort_order: 9999,
            source: "auto",
            trip_transport_id: transportId,
          })
          .select("id")
          .single();
    if (error || !made) return fail("班次沒有放進行程，請再試一次。");
    fresh.add(made.id as string);
  }
  const extra = old.filter((o) => !used.has(o.id)).map((o) => o.id);
  if (extra.length > 0) {
    await supabase.from("itinerary_items").delete().eq("trip_id", tripId).in("id", extra);
  }

  let moved = 0;
  let overlaps = 0;
  const gap = afterRideMin(next.mode);
  for (const d of dates) {
    let day = await readDay(d);
    // 新放進來的依時間插入；只是改時間的維持原本前後順序（車後面的行程還是在車後面）
    for (const id of day.filter((i) => fresh.has(i.id)).map((i) => i.id)) {
      const byId = new Map(day.map((i) => [i.id, i]));
      if (followedBy.has(d)) {
        const rest = day.filter((i) => i.id !== id);
        const at = rest.findIndex((i) => i.id === followedBy.get(d));
        rest.splice(at < 0 ? rest.length : at, 0, byId.get(id)!);
        day = rest;
      } else {
        day = positionByTime(day, id).map((x) => byId.get(x)!);
      }
    }
    const { updates } = pushAfterTransport(day, transportId, glued.get(d) ?? new Set(), gap);
    const times = new Map(updates.map(({ id, ...u }) => [id, u]));
    moved += updates.length;
    const writes = day.flatMap((it, idx) => {
      const patch = { ...(it.sort_order !== idx ? { sort_order: idx } : {}), ...times.get(it.id) };
      return Object.keys(patch).length === 0
        ? []
        : [supabase.from("itinerary_items").update(patch).eq("id", it.id).eq("trip_id", tripId)];
    });
    if ((await Promise.all(writes)).some((r) => r.error)) {
      return fail("班次已更新，但後面的時間沒有全部順延，請檢查當天行程。");
    }
    const after = day.map((i) => ({ ...i, ...times.get(i.id) }));
    const hit = overlapsTransport(after);
    overlaps += after.filter((i) => hit.has(i.id) && i.category !== "transport").length;
  }
  return { dates: want.map((w) => w.date), moved, overlaps };
}

/** 刪班次（或會連帶刪班次的區段）之前，先把行程裡對應的項目拿掉 */
export async function removeTransportItems(supabase: Db, tripId: string, ids: string[]): Promise<boolean> {
  if (ids.length === 0) return true;
  const { error } = await supabase
    .from("itinerary_items")
    .delete()
    .eq("trip_id", tripId)
    .in("trip_transport_id", ids);
  return !error;
}

/** 給使用者看的結果說明 */
export function syncMessage(r: SyncResult): string {
  if (r.error) return r.error;
  const days = [...new Set(r.dates)].map((d) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`);
  return [
    `已放進 ${days.join("、")} 的行程`,
    r.moved > 0 ? `調整了 ${r.moved} 個項目的時間` : "",
    r.overlaps > 0 ? `有 ${r.overlaps} 個項目跟班次重疊，請到當天調整` : "",
  ]
    .filter(Boolean)
    .join("，");
}
