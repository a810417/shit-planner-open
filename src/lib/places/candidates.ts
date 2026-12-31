/**
 * 排程 L1：把「這趟行程所屬群組全體成員的口袋名單」轉成候選 SpotSeed（tier = 1）。
 * 過濾：已造訪（除非 includeVisited）、地理不屬於目的地、被這趟標 exclude 的、
 *       未選到的清單（selectedListIds）、飯店類（走住宿邏輯，不進自動排程）。
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import type { SpotSeed } from "@/lib/itinerary/types";
import {
  bucketOf,
  CATEGORY_META,
  type OpeningHours,
  type PlaceCategory,
} from "./types";
import { geocodeText } from "./geocode";

type CandidateRow = {
  id: string;
  owner_name: string | null;
  name: string;
  place_category: PlaceCategory;
  meal_slots: string[] | null;
  tags: string[] | null;
  latitude: number | null;
  longitude: number | null;
  region_key: string | null;
  opening_hours: OpeningHours | null;
  avg_duration_min: number | null;
  avg_cost: number | null;
  priority: number | null;
  visited: boolean;
  list_id: string | null;
  list_title: string | null;
  place_kind: string | null;
  raw_types: string[] | null;
  /** 0012 之後才有；還沒跑 migration 時是 undefined */
  also_categories?: PlaceCategory[] | null;
  list_ids?: string[] | null;
  list_titles?: string[] | null;
};

function inBBox(
  lat: number,
  lng: number,
  bb: [number, number, number, number],
  marginDeg = 0.25,
): boolean {
  const [s, n, w, e] = bb;
  return (
    lat >= s - marginDeg &&
    lat <= n + marginDeg &&
    lng >= w - marginDeg &&
    lng <= e + marginDeg
  );
}

export type CandidateResult = {
  seeds: SpotSeed[];
  /** 給排程摘要用：這趟目的地在口袋名單裡總共幾間（過濾前） */
  totalForRegion: number;
};

export async function getCandidatePlaces(
  supabase: SupabaseClient,
  tripId: string,
  destination: string,
  opts: {
    includeVisited: boolean;
    selectedListIds?: string[] | null;
    selectedPlaceIds?: string[] | null;
    /** 開了夜生活：口袋名單的「酒吧 / 居酒屋」改排在晚餐後（夜生活時段），不當晚餐用 */
    nightlife?: boolean;
  },
): Promise<CandidateResult> {
  const selected =
    opts.selectedListIds && opts.selectedListIds.length > 0
      ? opts.selectedListIds
      : null;

  const { data: rows, error } = await supabase.rpc("trip_candidate_places", {
    check_trip_id: tripId,
    selected_list_ids: selected,
  });
  if (error || !Array.isArray(rows) || rows.length === 0) {
    return { seeds: [], totalForRegion: 0 };
  }

  const [{ data: prefs }, geo] = await Promise.all([
    supabase
      .from("trip_place_prefs")
      .select("place_id, action")
      .eq("trip_id", tripId),
    geocodeText(destination).catch(() => null),
  ]);

  const prefBy = (a: string) =>
    new Set(
      (prefs ?? [])
        .filter((p) => p.action === a)
        .map((p) => p.place_id as string),
    );
  const excluded = prefBy("exclude");
  const pinned = prefBy("pin");
  const bumped = prefBy("bump");
  const destRegion = geo?.regionKey ?? null;
  const destBBox = geo?.boundingBox ?? null;

  const belongsToTrip = (r: CandidateRow): boolean => {
    if (r.latitude == null || r.longitude == null) return false;
    if (destRegion && r.region_key && r.region_key === destRegion) return true;
    if (destBBox && inBBox(r.latitude, r.longitude, destBBox)) return true;
    // 目的地查不到範圍時（Nominatim 失敗）→ 放行，交給後面的加權
    if (!destRegion && !destBBox) return true;
    return false;
  };

  const onlyPlaces =
    opts.selectedPlaceIds && opts.selectedPlaceIds.length > 0
      ? new Set(opts.selectedPlaceIds)
      : null;

  const notHotel = (rows as CandidateRow[]).filter(
    (r) =>
      bucketOf(r.place_category) !== "hotel" && // 飯店走住宿邏輯
      (!onlyPlaces || onlyPlaces.has(r.id)),
  );
  const forRegion = notHotel.filter(belongsToTrip);

  // pin 的店強制排入：跳過「屬於目的地」與「已造訪」兩道過濾（但仍不能是 exclude / hotel）
  const seeds: SpotSeed[] = notHotel
    .filter((r) => !excluded.has(r.id))
    .filter((r) => pinned.has(r.id) || belongsToTrip(r))
    .filter((r) => pinned.has(r.id) || opts.includeVisited || !r.visited)
    // 一間店可以有多個分類（主分類 + 也算）：每個分類各產生一個候選，但 placeId 相同，
    // 排程的「同一趟不重複」是用 placeId 判斷，所以咖啡時段用了它，甜點時段就不會再排一次
    .flatMap((r): SpotSeed[] => {
      const cats = [
        r.place_category,
        ...(r.also_categories ?? []).filter(
          (c) => c !== r.place_category && bucketOf(c) !== "hotel",
        ),
      ];
      return [...new Set(cats)].map((cat, i) => seedFor(r, cat, i === 0));
    });

  function seedFor(r: CandidateRow, cat: PlaceCategory, primary: boolean): SpotSeed {
    const meta = CATEGORY_META[cat] ?? CATEGORY_META.other;
    const asNight = opts.nightlife && cat === "bar";
    return {
      title: r.name,
      category: asNight ? "nightlife" : (meta.itineraryCategory as SpotSeed["category"]),
      lat: r.latitude ?? undefined,
      lng: r.longitude ?? undefined,
      cost: r.avg_cost ?? undefined,
      durationMinutes: r.avg_duration_min ?? meta.defaultDurationMin,
      mealSlots: asNight
        ? ["late_night", "bar"]
        : cat === "shopping"
          ? ["shopping", "anytime"] // 選了「購物」的日子優先挑；其他天照樣可當一般景點
          : cat === "beauty"
            ? ["beauty", "anytime"]
            : primary && r.meal_slots && r.meal_slots.length > 0
              ? r.meal_slots // 使用者自訂的時段只套用在主分類
              : meta.defaultSlots,
      priority: r.priority ?? 0,
      tags: r.tags ?? [],
      ownerName: r.owner_name ?? undefined,
      openingHours: r.opening_hours ?? undefined,
      tier: 1,
      placeId: r.id,
      source: "pocket",
      listId: r.list_id ?? undefined,
      listTitle: r.list_title ?? undefined,
      pinned: pinned.has(r.id),
      bumped: bumped.has(r.id),
    };
  }

  return { seeds, totalForRegion: forRegion.length };
}
