"use server";

import type { LinkedTransport } from "@/lib/itinerary/linked-transport";
import { removeTransportItems, syncMessage, syncTransport } from "./transport-sync";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { geocodeText } from "@/lib/places/geocode";
import { daySeq, planStopInsert } from "@/lib/itinerary/stops";
import { timezoneAt } from "@/lib/timezone";
import { trySlot } from "@/lib/external/svc";
import type { TransportDirection, TransportLeg, TransportMode } from "@/lib/types";

function str(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

const VALID_MODES: TransportMode[] = ["flight", "rail", "bus", "ferry", "car", "other"];
const VALID_DIRECTIONS: TransportDirection[] = ["internal", "departing", "arriving"];
const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

export type RegionRow = {
  id: string;
  trip_id: string;
  seq: number;
  label: string;
  city: string;
  country_code: string | null;
  timezone: string;
  anchor_lat: number | null;
  anchor_lng: number | null;
  start_date: string;
  end_date: string;
  currency_hint: string | null;
};

/** 這趟行程的區域分段（Region），依 seq 排序 */
export async function listTripRegions(tripId: string): Promise<RegionRow[]> {
  const { supabase } = await requireUser();
  if (!tripId) return [];
  const { data } = await supabase
    .from("trip_regions")
    .select(
      "id, trip_id, seq, label, city, country_code, timezone, anchor_lat, anchor_lng, start_date, end_date, currency_hint",
    )
    .eq("trip_id", tripId)
    .order("start_date", { ascending: true })
    .returns<RegionRow[]>();
  return data ?? [];
}

/** 新增／更新一個 Region；city 會自動免費地理編碼取錨點座標 */
export async function upsertTripRegion(
  formData: FormData,
): Promise<{ error?: string; id?: string }> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  const id = str(formData, "id") || null;
  const label = str(formData, "label").slice(0, 80);
  const city = str(formData, "city").slice(0, 120);
  const countryCode = str(formData, "countryCode").slice(0, 2).toUpperCase() || null;
  const timezone = str(formData, "timezone").slice(0, 60) || "Asia/Taipei";
  const startDate = str(formData, "startDate");
  const endDate = str(formData, "endDate");
  const currencyHintRaw = str(formData, "currencyHint").toUpperCase();
  const currencyHint = /^[A-Z]{3}$/.test(currencyHintRaw) ? currencyHintRaw : null;

  if (!tripId || !label || !city || !isDate(startDate) || !isDate(endDate)) {
    return { error: "請填寫完整的區段名稱、城市與起訖日期。" };
  }
  if (endDate < startDate) return { error: "結束日期不能早於開始日期。" };

  const seq = daySeq(startDate);
  const geo = await geocodeText(city).catch(() => null);

  const payload = {
    trip_id: tripId,
    seq,
    label,
    city,
    country_code: countryCode,
    timezone,
    anchor_lat: geo?.lat ?? null,
    anchor_lng: geo?.lng ?? null,
    start_date: startDate,
    end_date: endDate,
    currency_hint: currencyHint,
  };

  let resultId: string | undefined;
  let dbError: string | undefined;
  if (id) {
    const { data, error } = await supabase
      .from("trip_regions")
      .update(payload)
      .eq("id", id)
      .eq("trip_id", tripId)
      .select("id")
      .maybeSingle();
    dbError = error?.message;
    resultId = data?.id;
  } else {
    const { data, error } = await supabase
      .from("trip_regions")
      .insert(payload)
      .select("id")
      .maybeSingle();
    dbError = error?.message;
    resultId = data?.id;
  }
  if (dbError) {
    if (dbError.includes("trip_regions_no_overlap") || dbError.includes("exclude")) {
      return { error: "這段日期跟另一個已設定的區段重疊，請調整日期。" };
    }
    return { error: dbError };
  }

  revalidatePath(`/trips/${tripId}`);
  return { id: resultId };
}

/**
 * 「中途去別的地方」：只填地點與日期，自動把行程切成好幾段
 * （東京 1/20–1/24 + 越後湯澤 1/21–1/22 → 東京 · 越後湯澤 · 東京）。
 */
export async function insertTripStop(
  formData: FormData,
): Promise<{ error?: string }> {
  const { supabase, user } = await requireUser();
  const tripId = str(formData, "tripId");
  const place = str(formData, "place").slice(0, 80);
  const start = str(formData, "startDate");
  const end = str(formData, "endDate");
  if (!tripId || !place || !isDate(start) || !isDate(end)) {
    return { error: "請填寫地點與起訖日期。" };
  }
  if (!(await trySlot(`stop:${user.id}`, 2000))) {
    return { error: "剛剛已經送出一次了，請等幾秒再試。" };
  }

  const { data: trip } = await supabase
    .from("trips")
    .select("destination, start_date, end_date")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip) return { error: "找不到行程。" };
  if (!trip.start_date || !trip.end_date) {
    return { error: "請先到「行程資料」設定整趟的開始與結束日期。" };
  }

  const existing = await listTripRegions(tripId);
  const plan = planStopInsert(
    existing.map((r) => ({ id: r.id, city: r.city, start: r.start_date, end: r.end_date })),
    { start, end },
    trip.start_date,
    trip.end_date,
  );
  if ("error" in plan) return plan;
  if (plan.deletes.length > 0) {
    const names = existing.filter((r) => plan.deletes.includes(r.id)).map((r) => r.label);
    return { error: `這段日期會整段蓋掉「${names.join("、")}」，請先刪除它再新增。` };
  }

  const cityRow = async (city: string) => {
    const geo = await geocodeText(city).catch(() => null);
    const cc = geo?.regionKey?.split("/")[0]?.toUpperCase() ?? "";
    const country = /^[A-Z]{2}$/.test(cc) && cc !== "XX" ? cc : null;
    return {
      label: city.slice(0, 80),
      city,
      country_code: country,
      timezone: (geo && timezoneAt(geo.lat, geo.lng)) || "Asia/Taipei",
      anchor_lat: geo?.lat ?? null,
      anchor_lng: geo?.lng ?? null,
    };
  };
  const base = plan.inserts.some((i) => !i.fromId) ? await cityRow(trip.destination) : null;
  const rows = plan.inserts.map((i) => {
    const src = existing.find((r) => r.id === i.fromId);
    return {
      ...(src
        ? {
            label: src.label,
            city: src.city,
            country_code: src.country_code,
            timezone: src.timezone,
            anchor_lat: src.anchor_lat,
            anchor_lng: src.anchor_lng,
          }
        : base!),
      trip_id: tripId,
      seq: daySeq(i.start),
      start_date: i.start,
      end_date: i.end,
    };
  });
  rows.push({
    ...(await cityRow(place)),
    trip_id: tripId,
    seq: daySeq(start),
    start_date: start,
    end_date: end,
  });

  // 先縮短舊的、再新增（資料庫不允許日期重疊）。中途失敗時空出來的日子會用行程預設目的地補，不會排錯
  for (const u of plan.updates) {
    const { error } = await supabase
      .from("trip_regions")
      .update({ start_date: u.start, end_date: u.end, seq: daySeq(u.start) })
      .eq("id", u.id)
      .eq("trip_id", tripId);
    if (error) return { error: "調整原本的日期失敗，請再試一次。" };
  }
  const { error } = await supabase.from("trip_regions").insert(rows);
  if (error) return { error: "新增地點失敗，請重新整理後再試一次。" };

  revalidatePath(`/trips/${tripId}`);
  return {};
}

const NO_ID = "00000000-0000-0000-0000-000000000000";
const isUuid = (v: string) => /^[0-9a-f-]{36}$/i.test(v);

export async function deleteTripRegion(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  const id = str(formData, "id");
  if (!tripId || !id) return;
  // 區段刪掉時班次會跟著刪，行程裡的那一筆也要一起拿掉
  const { data: gone } = await supabase
    .from("trip_transports")
    .select("id")
    .eq("trip_id", tripId)
    .or(`from_region_id.eq.${isUuid(id) ? id : NO_ID},to_region_id.eq.${isUuid(id) ? id : NO_ID}`);
  await removeTransportItems(supabase, tripId, (gone ?? []).map((g) => g.id as string));
  const { error } = await supabase
    .from("trip_regions")
    .delete()
    .eq("id", id)
    .eq("trip_id", tripId);
  if (error) throw new Error(error.message);
  revalidatePath(`/trips/${tripId}`);
}

export type TransportRow = {
  id: string;
  trip_id: string;
  direction: TransportDirection;
  from_region_id: string | null;
  to_region_id: string | null;
  peer_trip_id: string | null;
  mode: TransportMode;
  legs: TransportLeg[];
  transfer_date: string;
  /** 逐日行程裡有沒有這個班次 */
  inItinerary?: boolean;
};

/** 這趟行程的區域／跨行程銜接交通，依日期排序 */
export async function listTripTransports(tripId: string): Promise<TransportRow[]> {
  const { supabase } = await requireUser();
  if (!tripId) return [];
  const [{ data }, { data: linked }] = await Promise.all([
    supabase
      .from("trip_transports")
      .select(
        "id, trip_id, direction, from_region_id, to_region_id, peer_trip_id, mode, legs, transfer_date",
      )
      .eq("trip_id", tripId)
      .order("transfer_date", { ascending: true })
      .returns<TransportRow[]>(),
    supabase
      .from("itinerary_items")
      .select("trip_transport_id")
      .eq("trip_id", tripId)
      .not("trip_transport_id", "is", null),
  ]);
  const placed = new Set((linked ?? []).map((l) => l.trip_transport_id as string));
  return (data ?? []).map((r) => ({
    ...r,
    legs: Array.isArray(r.legs) ? r.legs : [],
    inItinerary: placed.has(r.id),
  }));
}

function cleanLeg(raw: unknown): TransportLeg | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const clip = (v: unknown, n: number): string | undefined =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, n) : undefined;
  const isDT = (v: unknown): v is string =>
    typeof v === "string" &&
    /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d/.test(v);
  const leg: TransportLeg = {
    carrier: clip(r.carrier, 60),
    refNo: clip(r.refNo, 40),
    departPoint: clip(r.departPoint, 80),
    arrivePoint: clip(r.arrivePoint, 80),
    departAt: isDT(r.departAt) ? r.departAt : undefined,
    arriveAt: isDT(r.arriveAt) ? r.arriveAt : undefined,
  };
  return leg;
}

/** 新增／更新一筆銜接交通；legs 是 client 端組好的 JSON 字串（TransportLeg[]） */
export async function upsertTripTransport(
  formData: FormData,
): Promise<{ error?: string; id?: string; message?: string }> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  const id = str(formData, "id") || null;
  const direction = str(formData, "direction");
  const mode = str(formData, "mode");
  const fromRegionId = str(formData, "fromRegionId") || null;
  const toRegionId = str(formData, "toRegionId") || null;
  const legsRaw = str(formData, "legs");

  if (!tripId) return { error: "缺少行程資訊。" };
  if (!VALID_DIRECTIONS.includes(direction as TransportDirection)) {
    return { error: "無效的銜接方向。" };
  }
  if (!VALID_MODES.includes(mode as TransportMode)) {
    return { error: "無效的交通方式。" };
  }

  let legsParsed: unknown;
  try {
    legsParsed = JSON.parse(legsRaw || "[]");
  } catch {
    return { error: "航段資料格式錯誤。" };
  }
  if (!Array.isArray(legsParsed) || legsParsed.length === 0) {
    return { error: "至少要有一段行程。" };
  }
  const legs = legsParsed
    .map(cleanLeg)
    .filter((l): l is TransportLeg => l !== null)
    .slice(0, 10);
  if (legs.length === 0 || !legs[0].departAt) {
    return { error: "請至少填第一段的出發時間。" };
  }
  const transferDate = legs[0].departAt!.slice(0, 10);

  if (direction === "internal" && (!fromRegionId || !toRegionId)) {
    return { error: "同行程內銜接需要選擇「從哪個區段」跟「到哪個區段」。" };
  }

  const payload = {
    trip_id: tripId,
    direction,
    mode,
    from_region_id: direction === "arriving" ? null : fromRegionId,
    to_region_id: direction === "departing" ? null : toRegionId,
    peer_trip_id: null as string | null,
    legs,
    transfer_date: transferDate,
  };

  // 換班次時要知道原本是哪一班，才認得出行程裡對應的項目
  let prev: LinkedTransport | undefined;
  if (id) {
    const { data } = await supabase
      .from("trip_transports")
      .select("mode, legs")
      .eq("id", id)
      .eq("trip_id", tripId)
      .maybeSingle();
    if (!data) return { error: "找不到這個班次，請重新整理再試。" };
    prev = { mode: data.mode as TransportMode, legs: Array.isArray(data.legs) ? data.legs : [] };
  }

  let resultId: string | undefined;
  let dbError: string | undefined;
  if (id) {
    const { data, error } = await supabase
      .from("trip_transports")
      .update(payload)
      .eq("id", id)
      .eq("trip_id", tripId)
      .select("id")
      .maybeSingle();
    dbError = error?.message;
    resultId = data?.id;
  } else {
    const { data, error } = await supabase
      .from("trip_transports")
      .insert(payload)
      .select("id")
      .maybeSingle();
    dbError = error?.message;
    resultId = data?.id;
  }
  if (dbError || !resultId) return { error: "班次沒有儲存成功，請再試一次。" };

  const synced = await syncTransport(supabase, tripId, resultId, prev);
  revalidatePath(`/trips/${tripId}`);
  return { id: resultId, message: syncMessage(synced) };
}

/** 班次還沒在行程裡（以前存的，或在行程裡被刪掉）→ 放進去 */
export async function placeTransport(
  tripId: string,
  transportId: string,
): Promise<{ error?: string; message?: string }> {
  const { supabase } = await requireUser();
  const res = await syncTransport(supabase, String(tripId), String(transportId));
  revalidatePath(`/trips/${tripId}`);
  return res.error ? { error: res.error } : { message: syncMessage(res) };
}

export async function deleteTripTransport(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  const id = str(formData, "id");
  if (!tripId || !id) return;
  if (!(await removeTransportItems(supabase, tripId, [id]))) {
    throw new Error("班次沒有刪除成功，請再試一次。");
  }
  const { error } = await supabase
    .from("trip_transports")
    .delete()
    .eq("id", id)
    .eq("trip_id", tripId);
  if (error) throw new Error(error.message);
  revalidatePath(`/trips/${tripId}`);
}
