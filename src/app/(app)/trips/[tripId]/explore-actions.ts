"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import {
  getDestinationPhotos,
  type DestinationPhotoResult,
} from "@/lib/photos";
import { fetchThemedSpots } from "@/lib/spots/overpass";
import { getTheme } from "@/lib/spots/themes";
import { getOrCreateDefaultList } from "@/app/(app)/places/actions";
import { safeHttpUrl } from "@/lib/url";
import { allowViewer } from "@/lib/guest";

/** 行程頁最上方輪播用：取目的地代表圖。 */
export async function fetchDestinationPhotos(
  destination: string,
): Promise<DestinationPhotoResult> {
  // 分享頁（純預覽）的訪客也會用到：不用登入，但依 IP 限速
  if (!(await allowViewer("photos"))) return { photos: [], source: "none" };
  const q = destination.trim().slice(0, 100);
  if (!q) return { photos: [], source: "none" };
  return getDestinationPhotos(q);
}

export type ThemedSpot = {
  /** 前端 key 用（title 正規化） */
  id: string;
  title: string;
  lat: number;
  lng: number;
  mapUrl: string;
  socialLink: string;
};

export type ThemedSpotResult = {
  spots: ThemedSpot[];
  error?: string;
};

/** 依主題搜尋目的地當地景點。 */
export async function searchThemedSpots(
  destination: string,
  themeKey: string,
): Promise<ThemedSpotResult> {
  await requireUser();
  const q = destination.trim();
  if (!q) return { spots: [], error: "請先在基本資料填好目的地。" };

  const theme = getTheme(themeKey);
  if (!theme) return { spots: [], error: "主題不正確。" };

  const seeds = await fetchThemedSpots(q, theme);
  if (seeds.length === 0) {
    return {
      spots: [],
      error: `在「${q}」附近找不到「${theme.label}」類景點，換個主題或把目的地寫細一點試試。`,
    };
  }

  const spots: ThemedSpot[] = seeds
    .filter((s) => s.lat != null && s.lng != null)
    .map((s, i) => ({
      // 加序號確保 key 一定唯一（OSM 偶爾會有同名景點）
      id: `${themeKey}-${i}-${s.title}`,
      title: s.title,
      lat: s.lat as number,
      lng: s.lng as number,
      // 用「景點名 + 目的地」查 Google Maps（跟探索首頁「主題找靈感」同一套做法），
      // 比純座標更容易對到正確的地點名稱；免金鑰，純粹組公開搜尋網址。
      mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${s.title} ${q}`)}`,
      socialLink: s.socialLink ?? "",
    }));

  return { spots };
}

/**
 * 把一個主題景點加進行程的「未指定日期」欄（date = null）。
 * sort_order 接在現有未指定日期項目的最後。
 */
export async function addThemedSpotToItinerary(
  tripId: string,
  spot: { title: string; lat: number; lng: number; socialLink?: string },
): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  if (!tripId || !spot?.title) return { error: "缺少必要資訊。" };

  const { data: last } = await supabase
    .from("itinerary_items")
    .select("sort_order")
    .eq("trip_id", tripId)
    .is("date", null)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  const nextSort = (last?.sort_order ?? -1) + 1;

  const { error } = await supabase.from("itinerary_items").insert({
    trip_id: tripId,
    date: null,
    title: spot.title,
    category: "spot",
    start_time: null,
    end_time: null,
    duration_minutes: 90,
    estimated_cost: null,
    social_link: safeHttpUrl(spot.socialLink),
    latitude: Number.isFinite(spot.lat) ? spot.lat : null,
    longitude: Number.isFinite(spot.lng) ? spot.lng : null,
    sort_order: nextSort,
  });
  if (error) return { error: error.message };

  revalidatePath(`/trips/${tripId}`);
  return {};
}

/**
 * 把一個主題景點收進「口袋名單」（軟主題：把主題名塞進 tags，之後排程 tagMatch 會加權）。
 * 收進個人的「未分類」清單；同名同座標會去重。
 */
export async function saveThemedSpotToPocket(
  spot: { title: string; lat: number; lng: number; socialLink?: string; mapUrl?: string },
  themeKey: string,
): Promise<{ error?: string; duplicate?: boolean }> {
  const { supabase, user } = await requireUser();
  if (!spot?.title) return { error: "缺少景點名稱。" };
  const theme = getTheme(themeKey);
  const tags = theme ? [theme.label] : [];

  const lat = Number.isFinite(spot.lat) ? spot.lat : null;
  const lng = Number.isFinite(spot.lng) ? spot.lng : null;
  const dedupe_key =
    lat != null && lng != null
      ? `${spot.title.toLowerCase().replace(/\s+/g, "")}|${lat.toFixed(3)}|${lng.toFixed(3)}`
      : `${spot.title.toLowerCase().replace(/\s+/g, "")}|nogeo`;

  const { data: dup } = await supabase
    .from("saved_places")
    .select("id")
    .eq("user_id", user.id)
    .eq("dedupe_key", dedupe_key)
    .maybeSingle();
  if (dup) return { duplicate: true };

  const listId = await getOrCreateDefaultList();

  const { error } = await supabase.from("saved_places").insert({
    user_id: user.id,
    list_id: listId,
    name: spot.title,
    place_category: "attraction",
    meal_slots: ["anytime"],
    tags,
    latitude: lat,
    longitude: lng,
    avg_duration_min: 90,
    priority: 0,
    visited: false,
    source_url: safeHttpUrl(spot.mapUrl ?? spot.socialLink ?? null),
    raw_types: [`theme:${themeKey}`],
    place_kind: "poi",
    dedupe_key,
    geo_pending: lat == null || lng == null,
  });
  if (error) return { error: error.message };

  revalidatePath("/places");
  return {};
}
