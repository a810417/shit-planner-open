"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { trySlot } from "@/lib/external/svc";
import { reflowDay, toMin } from "@/lib/itinerary/reflow";
import { geocodeText } from "@/lib/places/geocode";
import { timezoneAt } from "@/lib/timezone";
import { addMinutes, type Place, type RouteOption, type RouteResult, type TimeMode } from "@/lib/transit/shared";
import {
  distanceKm,
  searchPlaces,
  searchTransit,
  toLocal,
  transitEnabled,
} from "@/lib/transit/transitous";
import { fetchDayLegs } from "./map-actions";

/** point = 座標已確定（行程項目 / 使用者從候選挑的）；near = 只知道大概在哪一帶，用文字去找 */
export type RouteEndpoint = {
  text: string;
  point?: { lat: number; lng: number } | null;
  near?: { lat: number; lng: number } | null;
};

const coord = (v: unknown): { lat: number; lng: number } | null => {
  const p = v as { lat?: unknown; lng?: unknown } | null | undefined;
  return typeof p?.lat === "number" &&
    typeof p.lng === "number" &&
    Math.abs(p.lat) <= 90 &&
    Math.abs(p.lng) <= 180
    ? { lat: p.lat, lng: p.lng }
    : null;
};

/** 離目的地城市這麼遠就當成同名的別處（例：雪梨行程搜到深圳的「雪梨歌劇院」模型） */
const NEAR_KM = 150;

async function resolve(e: RouteEndpoint): Promise<Place[]> {
  const text = String(e?.text ?? "").trim().slice(0, 100);
  const point = coord(e?.point);
  if (point) return [{ name: text || "選定地點", ...point, tz: null }];
  if (!text) return [];
  const near = coord(e?.near);
  const isNear = (p: Place) =>
    !near || distanceKm(p, { name: "", tz: null, ...near }) <= NEAR_KM;

  const found = transitEnabled() ? await searchPlaces(text, near) : [];
  const local = found.filter(isNear);
  if (local.length > 0) return local;
  // 找不到，或只找到遠方同名的 → 再用 OpenStreetMap 找一次（它認得比較多中文名稱）
  const geo = await geocodeText(text).catch(() => null);
  const osm: Place[] = geo ? [{ name: text, lat: geo.lat, lng: geo.lng, tz: null }] : [];
  return [...osm.filter(isNear), ...found, ...osm.filter((p) => !isNear(p))];
}

/** 兩地之間怎麼去：大眾運輸 / 步行 / 開車，依出發或抵達時間推算 */
export async function planRoute(input: {
  from: RouteEndpoint;
  to: RouteEndpoint;
  date: string;
  time: string;
  timeMode: TimeMode;
}): Promise<RouteResult> {
  const { user } = await requireUser();
  const timeMode: TimeMode =
    input?.timeMode === "arrive" || input?.timeMode === "now" ? input.timeMode : "depart";
  const date = String(input?.date ?? "");
  const time = String(input?.time ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Number.isNaN(Date.parse(date))) {
    return { error: "請選擇日期。" };
  }
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return { error: "請選擇時間。" };
  if (!(await trySlot(`route:${user.id}`, 2000))) {
    return { error: "查詢太頻繁了，請等幾秒再試。" };
  }

  const [froms, tos] = await Promise.all([resolve(input.from), resolve(input.to)]);
  const from = froms[0];
  const to = tos[0];
  if (!from) return { error: "找不到出發地，換個名稱試試（車站、飯店、景點、地址都可以）。" };
  if (!to) return { error: "找不到目的地，換個名稱試試（車站、飯店、景點、地址都可以）。" };
  if (distanceKm(from, to) < 0.03) return { error: "出發地和目的地是同一個地方。" };

  // 「現在出發」用出發地的當地時間；查不到時區就用使用者裝置的時間
  let local = `${date}T${time}`;
  if (timeMode === "now") {
    const tz = from.tz ?? timezoneAt(from.lat, from.lng);
    if (tz) local = toLocal(new Date().toISOString(), tz);
  }

  const arriveBy = timeMode === "arrive";
  const [transit, legs] = await Promise.all([
    transitEnabled() ? searchTransit(from, to, local, arriveBy) : null,
    fetchDayLegs([
      [from.lat, from.lng],
      [to.lat, to.lng],
    ]),
  ]);

  const direct = (kind: "walk" | "car", minutes: number): RouteOption => ({
    kind,
    departAt: arriveBy ? addMinutes(local, -minutes) : local,
    arriveAt: arriveBy ? local : addMinutes(local, minutes),
    minutes,
    transfers: 0,
    steps: [{ mode: kind, minutes }],
  });
  const leg = legs[0];
  return {
    from,
    to,
    otherFrom: froms.slice(1, 5),
    otherTo: tos.slice(1, 5),
    timeMode,
    transit: transit?.options ?? [],
    walk: leg && leg.walk.minutes <= 120 ? direct("walk", leg.walk.minutes) : null,
    car: leg ? direct("car", leg.car.minutes) : null,
    transitStatus: transit?.status ?? "off",
    referenceDate: transit?.referenceDate ?? null,
  };
}

/** 把選好的路線插在某個行程項目後面，當天後面的時間自動順延 */
export async function addRouteAfterItem(input: {
  tripId: string;
  afterItemId: string;
  title: string;
  departAt: string;
  arriveAt: string;
}): Promise<{ error?: string }> {
  const { supabase, user } = await requireUser();
  const dt = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/;
  const tripId = String(input?.tripId ?? "");
  const title = String(input?.title ?? "").trim().slice(0, 200);
  if (!tripId || !title || !dt.test(input.departAt) || !dt.test(input.arriveAt)) {
    return { error: "路線資料不完整，請重新查詢。" };
  }
  if (!(await trySlot(`route-add:${user.id}`, 1500))) {
    return { error: "剛剛已經送出一次了，請等幾秒再試。" };
  }

  const { data: after } = await supabase
    .from("itinerary_items")
    .select("id, date")
    .eq("id", input.afterItemId)
    .eq("trip_id", tripId)
    .maybeSingle();
  if (!after?.date) return { error: "找不到這個行程項目，請重新整理再試。" };
  const date = after.date as string;
  if (!input.departAt.startsWith(date)) {
    return { error: "這個班次不是當天的，請改選當天的時間再加入。" };
  }
  if (!input.arriveAt.startsWith(date)) {
    return { error: "這個班次隔天才到，沒辦法放進同一天，請改選早一點的班次。" };
  }

  const start = input.departAt.slice(11);
  const end = input.arriveAt.slice(11);
  const { data: inserted, error } = await supabase
    .from("itinerary_items")
    .insert({
      trip_id: tripId,
      date,
      title,
      category: "transport",
      start_time: start,
      end_time: end,
      duration_minutes: Math.max(1, toMin(end)! - toMin(start)!),
      sort_order: 9999,
    })
    .select("id")
    .single();
  if (error || !inserted) return { error: "儲存失敗，請再試一次。" };

  // 不能照開始時間排：等車時，下一個景點原本的時間可能比發車還早。固定放在前一項後面，再往後順延
  const { data } = await supabase
    .from("itinerary_items")
    .select("id, category, start_time, end_time, duration_minutes, sort_order, latitude, longitude")
    .eq("trip_id", tripId)
    .eq("date", date)
    .order("sort_order", { ascending: true });
  const rest = (data ?? []).filter((i) => i.id !== inserted.id);
  const added = (data ?? []).find((i) => i.id === inserted.id);
  const at = rest.findIndex((i) => i.id === after.id) + 1;
  if (added && at > 0) {
    const items = [...rest.slice(0, at), added, ...rest.slice(at)];
    const times = new Map(reflowDay(items).updates.map(({ id, ...u }) => [id, u]));
    const writes = items.flatMap((it, idx) => {
      const patch = {
        ...(it.sort_order !== idx ? { sort_order: idx } : {}),
        ...times.get(it.id),
      };
      return Object.keys(patch).length === 0
        ? []
        : [supabase.from("itinerary_items").update(patch).eq("id", it.id).eq("trip_id", tripId)];
    });
    const results = await Promise.all(writes);
    if (results.some((r) => r.error)) {
      revalidatePath(`/trips/${tripId}`);
      return { error: "交通已加入，但後面的時間沒有全部順延，請檢查一下當天行程。" };
    }
  }
  revalidatePath(`/trips/${tripId}`);
  return {};
}
