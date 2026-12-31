"use server";

import { trySlot } from "@/lib/external/svc";
import { todayInTaipei } from "@/lib/utils";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import type {
  Accommodation,
  FlightInfo,
  ItineraryCategory,
  TransportLeg,
} from "@/lib/types";
import {
  normalizeAccommodations,
  normalizeFlightInfo,
  stayForDate,
} from "@/lib/types";
import { buildTripMembers, groupDayWindows, type DayWindow } from "@/lib/trip-members";
import {
  EARLY_FLIGHT_MIN,
  generateItineraryPlan,
  parseCost,
  splitDateTime,
} from "@/lib/itinerary/generate";
import type {
  GenerateOptions,
  LayoverContext,
  PlanNote,
  RegionContext,
  ResolvedTransport,
  SpotSeed,
  SpotSource,
} from "@/lib/itinerary/types";
import {
  FOCUS_TYPES,
  type FocusType,
  focusForDate,
  LAYOVER_ENTRY_MIN,
  LAYOVER_MIN_USABLE,
  LAYOVER_RETURN_MIN,
} from "@/lib/itinerary/types";
import { getSpots } from "@/lib/spots";
import { getNightlifeSpots } from "@/lib/spots/nightlife";
import { getBeautySpots, getShoppingSpots } from "@/lib/spots/activities";
import { getCandidatePlaces } from "@/lib/places/candidates";
import { geocodeText } from "@/lib/places/geocode";
import { isGoogleMapsUrl } from "@/lib/places/gmaps";
import { airportCity } from "@/lib/flights/airport-cities";
import { fillStopGaps } from "@/lib/itinerary/stops";
import { haversineKm } from "@/lib/map/geo";
import { positionByTime, reflowDay } from "@/lib/itinerary/reflow";
import { travelPenalty } from "@/lib/itinerary/travel";
import {
  retimeLegs,
  roleOf,
  transportItems,
  type LinkedTransport,
} from "@/lib/itinerary/linked-transport";
import { syncTransport } from "./transport-sync";
import type { ItineraryItemDraft } from "@/lib/itinerary/types";
import type { TransportMode } from "@/lib/types";
import { locateStayInput, lookupStay, type StayLookup } from "@/lib/places/locate";
import { checkOpen } from "@/lib/places/opening";
import type { OpeningHours } from "@/lib/places/types";
import { safeHttpUrl } from "@/lib/url";

const CATEGORIES: ItineraryCategory[] = [
  "dining",
  "cafe",
  "dessert",
  "spot",
  "accommodation",
  "transport",
  "nightlife",
  "beauty",
];

function str(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

function numOrNull(formData: FormData, key: string) {
  const raw = str(formData, key);
  if (!raw) return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** 更新行程基本資料：目的地、起訖日期 */
export async function updateTripBasics(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  const destination = str(formData, "destination").slice(0, 200);
  const startDate = str(formData, "startDate") || null;
  const endDate = str(formData, "endDate") || null;
  if (!tripId || !destination) return;
  if (startDate && endDate && endDate < startDate) {
    throw new Error("結束日期不能早於開始日期。");
  }

  const patch: Record<string, string | null> = {
    destination,
    start_date: startDate,
    end_date: endDate,
  };
  const currency = str(formData, "currency").toUpperCase();
  if (/^[A-Z]{3}$/.test(currency)) patch.currency = currency;

  let { error } = await supabase.from("trips").update(patch).eq("id", tripId);
  // currency 欄需 migration 0006；還沒跑時退回不含它的更新
  if (error && /currency/.test(error.message)) {
    delete patch.currency;
    ({ error } = await supabase.from("trips").update(patch).eq("id", tripId));
  }
  if (error) throw new Error(error.message);

  revalidatePath(`/trips/${tripId}`);
  // 群組頁的行程清單也會顯示名稱與日期
  revalidatePath("/groups/[groupId]", "page");
}

/** 更新共用的住宿。knownJson = 使用者打開頁面時看到的版本，用來發現別人剛改過 */
export async function updateTripStays(
  _prev: { error?: string; ok?: string },
  formData: FormData,
): Promise<{ error?: string; ok?: string }> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  if (!tripId) return {};

  let accommodationInfo: Accommodation[] = [];
  let known = "";
  try {
    accommodationInfo = normalizeAccommodations(
      JSON.parse(str(formData, "accommodationInfo") || "[]"),
    );
    known = JSON.stringify(normalizeAccommodations(JSON.parse(str(formData, "known") || "[]")));
  } catch {
    return { error: "住宿資料格式有誤，請重新整理再試。" };
  }

  const isStale = async () => {
    const { data } = await supabase
      .from("trips")
      .select("accommodation_info")
      .eq("id", tripId)
      .maybeSingle();
    return JSON.stringify(normalizeAccommodations(data?.accommodation_info)) !== known;
  };
  const staleMsg = "有人剛剛改過住宿，為了不蓋掉對方的內容，請重新整理後再改一次。";
  if (await isStale()) return { error: staleMsg };

  // mapUrl 只收 Google Maps 連結（前端會拿它當 <a href>）
  for (const a of accommodationInfo) {
    if (a.mapUrl && !isGoogleMapsUrl(a.mapUrl)) a.mapUrl = undefined;
  }

  // 保險：有地址 / 連結但還沒定位的（例如打完字直接按儲存），存檔時補查。
  // 最多補 2 筆，避免 Nominatim 1 req/s 讓儲存卡太久；其餘留給前端的定位按鈕。
  let budget = 2;
  for (const a of accommodationInfo) {
    if (budget <= 0) break;
    if (a.lat != null || !(a.mapUrl || a.address)) continue;
    budget--;
    const geo = await locateStayInput(a.mapUrl || a.address || "");
    if (geo) {
      a.lat = geo.lat;
      a.lng = geo.lng;
      a.precision = geo.precision;
      a.name = a.name || geo.name;
    }
  }

  // 查地址可能花了幾秒，寫入前再確認一次
  if (await isStale()) return { error: staleMsg };
  const { error } = await supabase
    .from("trips")
    .update({ accommodation_info: accommodationInfo })
    .eq("id", tripId);
  if (error) return { error: "儲存失敗，請再試一次。" };

  revalidatePath(`/trips/${tripId}`);
  return { ok: "已儲存住宿。" };
}

/**
 * 住宿定位：使用者貼上 Google Maps 連結或地址後，前端呼叫這支拿座標。
 * 連結 → 解析 URL 內座標（精準）；地址 → Nominatim 由精到粗查（可能只到區域中心）。
 */
export async function locateStay(
  input: string,
): Promise<StayLookup & { busy?: boolean }> {
  const { user } = await requireUser();
  if (typeof input !== "string") return { result: null };
  if (!(await trySlot(`locate:${user.id}`, 2000))) return { result: null, busy: true };
  return lookupStay(input);
}

/** 刪除整個行程 */
export async function deleteTrip(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  const groupId = str(formData, "groupId");
  if (!tripId) return;

  const { error } = await supabase.from("trips").delete().eq("id", tripId);
  if (error) throw new Error(error.message);

  revalidatePath(`/groups/${groupId}`);
  redirect(groupId ? `/groups/${groupId}?view=list` : "/groups");
}

type ItemFields = {
  date: string | null;
  title: string;
  category: ItineraryCategory;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number | null;
  estimated_cost: number | null;
  social_link: string | null;
  latitude: number | null;
  longitude: number | null;
};

function readItemFields(formData: FormData): ItemFields | { error: string } {
  const title = str(formData, "title");
  if (!title) return { error: "請輸入項目名稱。" };

  const category = str(formData, "category") as ItineraryCategory;
  if (!CATEGORIES.includes(category)) return { error: "類別不正確。" };

  return {
    date: str(formData, "date") || null,
    title,
    category,
    start_time: str(formData, "startTime") || null,
    end_time: str(formData, "endTime") || null,
    duration_minutes: numOrNull(formData, "durationMinutes"),
    estimated_cost: numOrNull(formData, "estimatedCost"),
    social_link: safeHttpUrl(str(formData, "socialLink")),
    latitude: numOrNull(formData, "latitude"),
    longitude: numOrNull(formData, "longitude"),
  };
}

/**
 * 重排某幾天的時間（拖曳 / 新增 / 刪除 / 編輯之後呼叫），規則見 src/lib/itinerary/reflow.ts。
 * placeByTimeId：使用者親手設定時間的項目 → 先依時間插回順序、這次視為固定（pinned）。
 */
async function reflowDates(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  tripId: string,
  dates: (string | null)[],
  placeByTimeId?: string,
): Promise<void> {
  const real = [...new Set(dates.filter((d): d is string => !!d))];
  for (const date of real) {
    const { data } = await supabase
      .from("itinerary_items")
      .select(
        "id, category, start_time, end_time, duration_minutes, sort_order, latitude, longitude",
      )
      .eq("trip_id", tripId)
      .eq("date", date)
      .order("sort_order", { ascending: true });
    let items = data ?? [];
    if (items.length === 0) continue;

    const pinned = new Set<string>();
    const writes: PromiseLike<unknown>[] = [];
    if (placeByTimeId && items.some((i) => i.id === placeByTimeId)) {
      const order = positionByTime(items, placeByTimeId);
      const byId = new Map(items.map((i) => [i.id, i]));
      items = order.map((id) => byId.get(id)!);
      items.forEach((it, idx) => {
        if (it.sort_order !== idx) {
          writes.push(
            supabase
              .from("itinerary_items")
              .update({ sort_order: idx })
              .eq("id", it.id)
              .eq("trip_id", tripId),
          );
        }
      });
      pinned.add(placeByTimeId);
    }

    const { updates } = reflowDay(items, pinned);
    for (const u of updates) {
      writes.push(
        supabase
          .from("itinerary_items")
          .update({
            start_time: u.start_time,
            end_time: u.end_time,
            duration_minutes: u.duration_minutes,
          })
          .eq("id", u.id)
          .eq("trip_id", tripId),
      );
    }
    await Promise.all(writes);
  }
}

/** 新增一筆行程項目；sort_order 接在該日期現有項目最後 */
export async function addItineraryItem(formData: FormData): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  if (!tripId) return {};

  const fields = readItemFields(formData);
  if ("error" in fields) return { error: fields.error };

  let query = supabase
    .from("itinerary_items")
    .select("sort_order")
    .eq("trip_id", tripId)
    .order("sort_order", { ascending: false })
    .limit(1);
  query = fields.date
    ? query.eq("date", fields.date)
    : query.is("date", null);
  const { data: last } = await query.maybeSingle();

  const nextSort = (last?.sort_order ?? -1) + 1;

  const { data: inserted, error } = await supabase
    .from("itinerary_items")
    .insert({
      trip_id: tripId,
      sort_order: nextSort,
      ...fields,
    })
    .select("id")
    .single();
  if (error) return { error: "儲存失敗，請再試一次。" };

  // 有填開始時間 → 依時間插進當天順序；沒填 → 接在最後、時間順勢排在上一項之後
  await reflowDates(
    supabase,
    tripId,
    [fields.date],
    fields.start_time ? inserted?.id : undefined,
  );

  revalidatePath(`/trips/${tripId}`);
  return {};
}

/**
 * 編輯班次項目。時間沒動 → 回 null，照一般項目存；時間動了 → 改班次本身再同步回行程。
 */
async function updateLinkedItem(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  tripId: string,
  itemId: string,
  before: { date: string | null; start_time: string | null; end_time: string | null; trip_transport_id: string | null },
  fields: { date: string | null; start_time: string | null; end_time: string | null } & Record<string, unknown>,
): Promise<{ error?: string } | null> {
  const hm = (t: string | null) => t?.slice(0, 5) ?? null;
  const same =
    before.date === fields.date &&
    hm(before.start_time) === hm(fields.start_time) &&
    hm(before.end_time) === hm(fields.end_time);
  if (same) return null;

  const id = before.trip_transport_id!;
  const { data: t } = await supabase
    .from("trip_transports")
    .select("mode, legs")
    .eq("id", id)
    .eq("trip_id", tripId)
    .maybeSingle();
  if (!t) return null;
  const prev: LinkedTransport = {
    mode: t.mode as TransportMode,
    legs: Array.isArray(t.legs) ? (t.legs as TransportLeg[]) : [],
  };
  const items = transportItems(prev);
  const role = roleOf(before, prev);
  // 報到、入境這種附帶的時間可以自由調整
  if (role === "board" || role === "exit" || role === null) return null;
  if (items.some((i) => i.role === "arrival")) {
    return { error: "跨夜的班次請到「多地點行程」按「改時間」，兩天才會一起更新。" };
  }
  if (!fields.date || !fields.start_time) {
    return { error: "班次一定要有日期和出發時間。不搭這班的話，請到「多地點行程」刪除。" };
  }
  if (fields.end_time && hm(fields.end_time)! <= hm(fields.start_time)!) {
    return { error: "抵達時間要晚於出發時間。" };
  }
  const legs = retimeLegs(
    prev.legs,
    `${fields.date}T${hm(fields.start_time)}`,
    fields.end_time ? `${fields.date}T${hm(fields.end_time)}` : undefined,
  );
  const { error } = await supabase
    .from("trip_transports")
    .update({ legs, transfer_date: fields.date })
    .eq("id", id)
    .eq("trip_id", tripId);
  if (error) return { error: "班次沒有更新成功，請再試一次。" };
  const res = await syncTransport(supabase, tripId, id, prev);
  if (res.error) return { error: res.error };

  // 名稱、費用、連結照使用者填的存
  const { title, estimated_cost, social_link } = fields;
  await supabase
    .from("itinerary_items")
    .update({ title, estimated_cost, social_link })
    .eq("id", itemId)
    .eq("trip_id", tripId);
  return {};
}

/** 更新一筆行程項目 */
export async function updateItineraryItem(formData: FormData): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  const itemId = str(formData, "itemId");
  if (!tripId || !itemId) return {};

  const fields = readItemFields(formData);
  if ("error" in fields) return { error: fields.error };

  const { data: before } = await supabase
    .from("itinerary_items")
    .select("date, start_time, end_time, trip_transport_id")
    .eq("id", itemId)
    .eq("trip_id", tripId)
    .maybeSingle();

  // 班次放進來的項目：改時間 = 改班次，兩邊一起更新
  if (before?.trip_transport_id) {
    const linked = await updateLinkedItem(supabase, tripId, itemId, before, fields);
    if (linked) {
      revalidatePath(`/trips/${tripId}`);
      return linked;
    }
  }

  const { error } = await supabase
    .from("itinerary_items")
    .update(fields)
    .eq("id", itemId)
    .eq("trip_id", tripId);
  if (error) return { error: "儲存失敗，請再試一次。" };

  // 改過的項目依新時間歸位並固定，前後項目順勢調整；換了日期的話，原本那天也要補位
  await reflowDates(supabase, tripId, [fields.date], fields.start_time ? itemId : undefined);
  if (before?.date && before.date !== fields.date) {
    await reflowDates(supabase, tripId, [before.date]);
  }

  revalidatePath(`/trips/${tripId}`);
  return {};
}

/** 刪除一筆行程項目 */
export async function deleteItineraryItem(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  const itemId = str(formData, "itemId");
  if (!tripId || !itemId) return;

  const { data: before } = await supabase
    .from("itinerary_items")
    .select("date")
    .eq("id", itemId)
    .eq("trip_id", tripId)
    .maybeSingle();

  const { error } = await supabase
    .from("itinerary_items")
    .delete()
    .eq("id", itemId)
    .eq("trip_id", tripId);
  if (error) throw new Error(error.message);

  // 刪掉之後，後面的項目往前補位
  await reflowDates(supabase, tripId, [before?.date ?? null]);

  revalidatePath(`/trips/${tripId}`);
}

/** 展開 [from, to] 區間內每一天（含頭尾），上限 366 天，日期異常回空陣列 */
function expandDateRange(from: string, to: string): string[] {
  const out: string[] = [];
  const s = new Date(`${from}T00:00:00Z`);
  const e = new Date(`${to}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return out;
  for (
    let d = new Date(s);
    d <= e && out.length < 366;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/**
 * 局部／全域清除行程項目（不動 trip 本身）。
 * 傳 dates[]（不連續的天，例如只選第 2、7 天）或 dateFrom+dateTo（連續區間，
 * 全域重設就是傳整趟的 start_date/end_date）。兩者擇一，dates[] 優先。
 */
export async function clearItineraryRange(
  formData: FormData,
): Promise<{ deleted: number } | { error: string }> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  if (!tripId) return { error: "缺少行程資訊。" };

  const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);
  const rawDates = formData.getAll("dates").map(String).filter(isDate);
  const dateFrom = str(formData, "dateFrom");
  const dateTo = str(formData, "dateTo");

  let dates: string[];
  if (rawDates.length > 0) {
    dates = Array.from(new Set(rawDates)).slice(0, 366);
  } else if (isDate(dateFrom) && isDate(dateTo) && dateFrom <= dateTo) {
    dates = expandDateRange(dateFrom, dateTo);
  } else {
    return { error: "請選擇要清除的日期。" };
  }
  if (dates.length === 0) return { error: "請選擇要清除的日期。" };

  const { error, count } = await supabase
    .from("itinerary_items")
    .delete({ count: "exact" })
    .eq("trip_id", tripId)
    .in("date", dates);
  if (error) return { error: error.message };

  revalidatePath(`/trips/${tripId}`);
  return { deleted: count ?? 0 };
}

/**
 * 拖曳 / 「移到其他天」之後，把受影響的每一天依新順序重寫。
 * 每個 day 帶該天最終的 orderedIds；出現在某天清單裡的項目，其 date 一併設成那天
 * （date 為 null 代表「未指定日期」）。同天重排與跨天搬移共用這條路徑。
 */
export async function applyItineraryOrder(
  tripId: string,
  days: { date: string | null; orderedIds: string[] }[],
): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  if (!tripId || days.length === 0) return {};

  // 班次有固定日期，不能拖到別天（同一天調整前後順序可以）
  const target = new Map(days.flatMap((d) => d.orderedIds.map((id) => [id, d.date] as const)));
  const { data: linked } = await supabase
    .from("itinerary_items")
    .select("id, date")
    .eq("trip_id", tripId)
    .not("trip_transport_id", "is", null);
  if ((linked ?? []).some((i) => target.has(i.id) && target.get(i.id) !== i.date)) {
    return { error: "班次的日期是固定的，要換日期請到「多地點行程」換班次" };
  }

  const updates = days.flatMap((day) =>
    day.orderedIds.map((id, index) =>
      supabase
        .from("itinerary_items")
        .update({ sort_order: index, date: day.date })
        .eq("id", id)
        .eq("trip_id", tripId),
    ),
  );
  if (updates.length === 0) return {};

  const results = await Promise.all(updates);
  const failed = results.find((r) => r.error);
  if (failed?.error) return { error: failed.error.message };

  // 順序變了，時間跟著順勢調整（跨天搬移時，來源與目標兩天都會在 days 裡）
  await reflowDates(
    supabase,
    tripId,
    days.map((d) => d.date),
  );

  revalidatePath(`/trips/${tripId}`);
  return {};
}

/** 把排程引擎排的班次項目換成統一格式，依時間插回當天 */
function mergeTransportItems(
  drafts: ItineraryItemDraft[],
  transports: ResolvedTransport[],
  dates: string[],
): (ItineraryItemDraft & { isRide?: boolean })[] {
  if (transports.length === 0) return drafts;
  const days = new Map<string, (ItineraryItemDraft & { isRide?: boolean })[]>();
  for (const d of drafts) {
    if (d.transportId) continue;
    days.set(d.date, [...(days.get(d.date) ?? []), d]);
  }
  for (const t of transports) {
    if (!t.id) continue;
    for (const i of transportItems(t)) {
      if (!dates.includes(i.date)) continue;
      const day = days.get(i.date) ?? [];
      const at = day.findIndex((d) => d.startTime > i.start_time);
      day.splice(at < 0 ? day.length : at, 0, {
        date: i.date,
        startTime: i.start_time,
        endTime: i.end_time ?? i.start_time,
        durationMinutes: i.duration_minutes ?? 60,
        title: i.title,
        category: "transport",
        estimatedCost: null,
        socialLink: null,
        latitude: null,
        longitude: null,
        sortOrder: 0,
        source: "auto",
        transportId: t.id,
        isRide: i.role === "ride",
      });
      days.set(i.date, day);
    }
  }
  return [...days.values()].flatMap((day) => day.map((d, i) => ({ ...d, sortOrder: i })));
}

export type GenerateResult = {
  error?: string;
  created?: number;
  source?: SpotSource;
  /** 這次排程用到幾間口袋名單店 / 目的地在口袋名單裡總共幾間 */
  pocketUsed?: number;
  pocketTotal?: number;
  /** 這次實際用到的自訂清單名稱 */
  listsUsed?: string[];
  /** 排程過程的提醒（換天、公休略過、通用時段…） */
  fallbacks?: PlanNote[];
};

/** 一鍵排程面板用：這趟行程可參考的口袋名單清單（群組成員聯集） */
export async function listTripCandidateLists(
  tripId: string,
): Promise<{ id: string; title: string; ownerName: string; count: number }[]> {
  const { supabase } = await requireUser();
  if (!tripId) return [];
  const { data, error } = await supabase.rpc("trip_candidate_places", {
    check_trip_id: tripId,
    selected_list_ids: null,
  });
  if (error || !Array.isArray(data)) return [];

  const m = new Map<
    string,
    { id: string; title: string; ownerName: string; count: number }
  >();
  for (const r of data as {
    list_id: string | null;
    list_title: string | null;
    owner_name: string | null;
  }[]) {
    if (!r.list_id) continue;
    const cur = m.get(r.list_id);
    if (cur) cur.count++;
    else
      m.set(r.list_id, {
        id: r.list_id,
        title: r.list_title ?? "未分類",
        ownerName: r.owner_name ?? "成員",
        count: 1,
      });
  }
  return Array.from(m.values()).sort((a, b) => b.count - a.count);
}

/** 一鍵排程「爆量預選」用：這趟可參考的口袋名單店（不含飯店），給前端逐間勾。 */
export async function listTripCandidatePlaces(tripId: string): Promise<
  {
    id: string;
    name: string;
    category: string;
    listTitle: string;
    ownerName: string;
  }[]
> {
  const { supabase } = await requireUser();
  if (!tripId) return [];
  const { data, error } = await supabase.rpc("trip_candidate_places", {
    check_trip_id: tripId,
    selected_list_ids: null,
  });
  if (error || !Array.isArray(data)) return [];
  return (
    data as {
      id: string;
      name: string;
      place_category: string;
      list_title: string | null;
      owner_name: string | null;
    }[]
  )
    .filter((r) => r.place_category !== "hotel")
    .map((r) => ({
      id: r.id,
      name: r.name,
      category: r.place_category,
      listTitle: r.list_title ?? "未分類",
      ownerName: r.owner_name ?? "成員",
    }));
}

/**
 * 一鍵排行程：讀 trip → 取候選（口袋名單 L1 + 精選 / OSM）→ 跑排程引擎 → 寫入 itinerary_items。
 * mode = replace：先清掉該行程所有「已指定日期」的項目（未指定日期的保留）再寫。
 * mode = fill：只對目前完全沒有項目的日子產生。
 */
/** 把（可能被竄改的）client 選項收斂成安全範圍，避免 NaN 時間寫進 DB / 引擎崩潰。 */
/**
 * 航班裡「同一天抵達又出發、停留扣掉入境 / 回機場後仍 ≥ 3 小時」且機場在對照表上的轉機。
 * 引擎會再判斷一次（它才知道實際時間窗），這裡只決定要不要預先抓那個城市的候選。
 */
function findLongLayovers(
  flightInfo: FlightInfo,
): { iata: string; city: string; airport: string }[] {
  const out: { iata: string; city: string; airport: string }[] = [];
  const need = LAYOVER_ENTRY_MIN + LAYOVER_RETURN_MIN + LAYOVER_MIN_USABLE;
  for (const legs of [flightInfo.outbound, flightInfo.inbound]) {
    for (let i = 0; i < legs.length - 1; i++) {
      const a = splitDateTime(legs[i].arriveAt);
      const d = splitDateTime(legs[i + 1].departAt);
      if (!a || !d || a.date !== d.date || d.min - a.min < need) continue;
      const hit = airportCity(legs[i].arriveAirport);
      if (hit && !out.some((o) => o.iata === hit.iata)) out.push(hit);
    }
  }
  return out;
}

function sanitizeGenerateOptions(o: GenerateOptions): GenerateOptions {
  const hhmm = (v: unknown, fb: string) =>
    typeof v === "string" && /^([01]?\d|2[0-3]):[0-5]\d$/.test(v) ? v : fb;
  const clampInt = (v: unknown, lo: number, hi: number, fb: number) => {
    const n = Math.round(Number(v));
    return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : fb;
  };
  const strIds = (v: unknown, cap: number) =>
    Array.isArray(v)
      ? (v.filter((x) => typeof x === "string" && x.length <= 64).slice(
          0,
          cap,
        ) as string[])
      : undefined;
  const isDate = (v: unknown): v is string =>
    typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
  const scopeDates = Array.isArray(o.scopeDates)
    ? Array.from(new Set(o.scopeDates.filter(isDate))).slice(0, 366)
    : undefined;
  const dayAnchors = Array.isArray(o.dayAnchors)
    ? o.dayAnchors
        .filter(
          (a): a is { date: string; label: string } =>
            Boolean(a) &&
            typeof a === "object" &&
            isDate((a as { date?: unknown }).date) &&
            typeof (a as { label?: unknown }).label === "string" &&
            (a as { label: string }).label.trim().length > 0,
        )
        .map((a) => ({ date: a.date, label: a.label.trim().slice(0, 80) }))
        .slice(0, 30)
    : undefined;
  return {
    dayStart: hhmm(o.dayStart, "08:30"),
    dayEnd: hhmm(o.dayEnd, "21:00"),
    airportBufferMin: clampInt(o.airportBufferMin, 0, 600, 60),
    checkinBufferMin: clampInt(o.checkinBufferMin, 0, 1440, 150),
    mode: o.mode === "fill" ? "fill" : "replace",
    includeVisited: Boolean(o.includeVisited),
    allowRevisit: Boolean(o.allowRevisit),
    maxDetourKm: (() => {
      const n = Number(o.maxDetourKm);
      return Number.isFinite(n) && n > 0 ? Math.min(100, n) : 2.5;
    })(),
    selectedListIds: strIds(o.selectedListIds, 200),
    selectedPlaceIds: strIds(o.selectedPlaceIds, 1000),
    layoverTrips: o.layoverTrips !== false,
    nightlife:
      o.nightlife === "light" || o.nightlife === "owl" ? o.nightlife : "off",
    focus: (() => {
      const clean = (v: unknown): FocusType[] =>
        Array.isArray(v)
          ? FOCUS_TYPES.filter((t) => v.includes(t))
          : [];
      const f = o.focus;
      if (!f || typeof f !== "object") return undefined;
      const byDate: Record<string, FocusType[]> = {};
      if (f.byDate && typeof f.byDate === "object") {
        for (const [d, v] of Object.entries(f.byDate).slice(0, 366)) {
          if (isDate(d)) byDate[d] = clean(v);
        }
      }
      return { all: clean(f.all), byDate };
    })(),
    scopeDates: scopeDates && scopeDates.length > 0 ? scopeDates : undefined,
    dayAnchors: dayAnchors && dayAnchors.length > 0 ? dayAnchors : undefined,
  };
}

/**
 * 排程要看的時間：
 *  - 一個人的行程：用自己的航班（含轉機城市小旅行）。行程可能分享給別人看，所以不帶航班號碼。
 *  - 多人行程：看所有人的抵達 / 離開時間；航班是個人的，不寫進共用行程。
 *  - 還沒有人填、但有舊的共用航班 → 先照舊航班排。
 */
async function loadGroupTiming(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
  trip: { id: string; group_id: string; flight_info: unknown },
  dates: string[],
  opts: GenerateOptions,
): Promise<{ flightInfo: FlightInfo; dayWindows?: Map<string, DayWindow | null> }> {
  const none: FlightInfo = { outbound: [], inbound: [], planFrom: "destination" };
  const [{ data: members }, { data: schedules }, { data: mine }] = await Promise.all([
    supabase.from("group_members").select("user_id").eq("group_id", trip.group_id),
    supabase
      .from("trip_member_schedules")
      .select("user_id, start_date, end_date, arrive_at, leave_at")
      .eq("trip_id", trip.id),
    supabase
      .from("trip_member_flights")
      .select("flight_info")
      .eq("trip_id", trip.id)
      .eq("user_id", userId)
      .maybeSingle(),
  ]);
  const people = buildTripMembers(
    (members ?? []).map((m) => ({ id: m.user_id as string, name: "" })),
    schedules ?? [],
    userId,
  );
  const withoutNumbers = (f: FlightInfo): FlightInfo => ({
    ...f,
    outbound: f.outbound.map((l) => ({ ...l, flightNo: undefined })),
    inbound: f.inbound.map((l) => ({ ...l, flightNo: undefined })),
  });
  const nobodyFilled = people.every((p) => !p.schedule);
  if (people.length <= 1 || nobodyFilled) {
    const own = normalizeFlightInfo(mine?.flight_info ?? trip.flight_info);
    if (own.outbound.length > 0 || own.inbound.length > 0) {
      return { flightInfo: withoutNumbers(own) };
    }
  }
  if (nobodyFilled) return { flightInfo: none };
  return {
    flightInfo: none,
    dayWindows: groupDayWindows(
      people.map((p) => p.schedule),
      dates,
      {
        arrive: opts.airportBufferMin,
        leave: opts.checkinBufferMin,
        earlyBefore: EARLY_FLIGHT_MIN,
      },
    ),
  };
}

export async function generateItinerary(
  tripId: string,
  rawOpts: GenerateOptions,
): Promise<GenerateResult> {
  const { supabase, user } = await requireUser();
  if (!tripId) return { error: "缺少行程資訊。" };
  // 每人限速：自動編排會打很多外部服務，同一個人 8 秒內只能排一次（避免狂按拖垮全站額度）
  if (!(await trySlot(`gen:${user.id}`, 8000))) {
    return { error: "剛剛才排過，請等幾秒再試一次。" };
  }
  // 同一趟行程同時只讓一個人排，避免兩個人一起按、排出兩份重複的行程
  if (!(await trySlot(`gen-trip:${tripId}`, 15000))) {
    return { error: "團員剛剛才排過這趟行程，請等十幾秒，重新整理看看結果。" };
  }
  const opts = sanitizeGenerateOptions(rawOpts);

  const { data: trip, error: tripErr } = await supabase
    .from("trips")
    .select("id, group_id, destination, start_date, end_date, flight_info, accommodation_info")
    .eq("id", tripId)
    .maybeSingle();
  if (tripErr) return { error: tripErr.message };
  if (!trip) return { error: "找不到行程。" };
  if (!trip.start_date || !trip.end_date) {
    return { error: "請先設定行程的開始與結束日期。" };
  }

  const allTripDates = expandDateRange(trip.start_date, trip.end_date);
  const allTripDatesSet = new Set(allTripDates);

  // scopeDates 只認落在這趟行程範圍內的日期；全部不在範圍內就當沒指定（退回整趟）
  const scopeDates = opts.scopeDates
    ?.filter((d) => allTripDatesSet.has(d))
    .sort();
  const targetDates =
    scopeDates && scopeDates.length > 0 ? scopeDates : allTripDates;

  // 單日錨點：地理編碼（免費 Nominatim）成功的才 upsert 進 trip_day_plans；
  // 失敗的略過，不擋整次排程（best-effort，跟既有 OSM 帶入營業時間同一套原則）。
  const anchorNotes: PlanNote[] = [];
  if (opts.dayAnchors && opts.dayAnchors.length > 0) {
    const rows: {
      trip_id: string;
      date: string;
      anchor_label: string;
      anchor_lat: number;
      anchor_lng: number;
    }[] = [];
    for (const a of opts.dayAnchors) {
      if (!allTripDatesSet.has(a.date)) continue;
      const geo = await geocodeText(`${a.label} ${trip.destination}`);
      if (geo) {
        rows.push({
          trip_id: tripId,
          date: a.date,
          anchor_label: a.label,
          anchor_lat: geo.lat,
          anchor_lng: geo.lng,
        });
      } else {
        anchorNotes.push({
          kind: "info",
          date: a.date,
          message: `找不到「${a.label}」的座標，這天先不套用錨點。`,
        });
      }
    }
    if (rows.length > 0) {
      const { error: upErr } = await supabase
        .from("trip_day_plans")
        .upsert(rows, { onConflict: "trip_id,date" });
      if (upErr) return { error: upErr.message };
    }
  }

  const { data: dayPlanRows } = await supabase
    .from("trip_day_plans")
    .select("date, anchor_lat, anchor_lng")
    .eq("trip_id", tripId)
    .in("date", targetDates);
  const dayAnchors = new Map<string, { lat: number; lng: number }>();
  for (const r of dayPlanRows ?? []) {
    if (r.anchor_lat != null && r.anchor_lng != null) {
      dayAnchors.set(r.date, { lat: r.anchor_lat, lng: r.anchor_lng });
    }
  }

  // 住宿當預設錨點：沒手動設錨點的日子，從「那天早上醒來的住宿」出發挑附近的店。
  // 手動錨點（trip_day_plans）優先，不會被覆蓋。
  const manualAnchorDates = new Set(dayAnchors.keys());
  const stays = normalizeAccommodations(trip.accommodation_info);
  for (const date of targetDates) {
    if (dayAnchors.has(date)) continue;
    const stay = stayForDate(stays, date);
    if (stay) dayAnchors.set(date, { lat: stay.lat, lng: stay.lng });
  }

  const includeVisited = Boolean(opts.includeVisited);

  // 這次要排的日子裡，有沒有哪天選了某個類型（決定要不要多抓美容 / 購物 / 夜生活的候選）
  const wants = (t: FocusType) =>
    targetDates.some((d) => focusForDate(opts, d).has(t));

  // Phase D：Region（跨國多城）+ 跨區交通。沒有 trip_regions 列的行程完全不受影響
  // （regions 是空陣列，跟今天的單目的地行為逐位元組相同）。
  const [{ data: regionRows }, { data: transportRows }] = await Promise.all([
    supabase
      .from("trip_regions")
      .select("id, city, start_date, end_date, anchor_lat, anchor_lng")
      .eq("trip_id", tripId)
      .order("start_date", { ascending: true }),
    supabase
      .from("trip_transports")
      .select("id, direction, mode, legs, from_region_id, to_region_id")
      .eq("trip_id", tripId),
  ]);
  // 同城市的多段共用一個 id；沒被任何區段涵蓋的日子補上行程預設目的地，不會借用別城市的店
  const cityKey = (city: string) => `city:${city.trim().toLowerCase()}`;
  const regions: RegionContext[] = fillStopGaps(
    (regionRows ?? []).map((r) => ({
      city: r.city as string,
      start: r.start_date as string,
      end: r.end_date as string,
      center:
        r.anchor_lat != null && r.anchor_lng != null
          ? { lat: r.anchor_lat as number, lng: r.anchor_lng as number }
          : null,
    })),
    { city: trip.destination, center: null },
    trip.start_date,
    trip.end_date,
  ).map((r) => ({
    id: cityKey(r.city),
    destination: r.city,
    startDate: r.start,
    endDate: r.end,
    center: r.center,
  }));
  const uniqueRegions = regions.filter(
    (r, i) => regions.findIndex((x) => x.id === r.id) === i,
  );
  const regionKeyOfRow = new Map(
    (regionRows ?? []).map((r) => [r.id as string, cityKey(r.city as string)]),
  );
  // 住宿錨點如果離當天的城市很遠（換城市那天早上還在前一站），就改用當天城市的中心
  for (const date of targetDates) {
    const center = regions.find((r) => date >= r.startDate && date <= r.endDate)?.center;
    const anchor = dayAnchors.get(date);
    if (
      center &&
      anchor &&
      !manualAnchorDates.has(date) &&
      haversineKm([center.lat, center.lng], [anchor.lat, anchor.lng]) > 50
    ) {
      dayAnchors.set(date, center);
    }
  }
  const transports: ResolvedTransport[] = (transportRows ?? []).map((t) => ({
    id: t.id as string,
    direction: t.direction,
    mode: t.mode,
    legs: Array.isArray(t.legs) ? (t.legs as TransportLeg[]) : [],
    fromRegionId: regionKeyOfRow.get(t.from_region_id ?? ""),
    toRegionId: regionKeyOfRow.get(t.to_region_id ?? ""),
  }));

  // 有 Region 的話，逐一用各自的 city 查候選（口袋名單 + 精選/OSM），
  // 每筆候選標上 regionId，排程引擎才知道只能排進那個 Region 涵蓋的日期。
  // 沒有 Region 就維持原本「整趟一個 destination」查一次的寫法（零回歸）。
  let pocketSeeds: SpotSeed[] = [];
  let tieredBase: SpotSeed[] = [];
  let source: SpotSource = "none";
  let pocketTotalForRegion = 0;

  if (regions.length > 0) {
    const results = await Promise.all(
      uniqueRegions.map(async (r) => {
        const [pocket, base] = await Promise.all([
          getCandidatePlaces(supabase, tripId, r.destination, {
            includeVisited,
            selectedListIds: opts.selectedListIds ?? null,
            selectedPlaceIds: opts.selectedPlaceIds ?? null,
            nightlife: wants("nightlife"),
          }),
          getSpots(r.destination),
        ]);
        return { region: r, pocket, base };
      }),
    );
    for (const { region, pocket, base } of results) {
      pocketTotalForRegion += pocket.totalForRegion;
      for (const s of pocket.seeds) pocketSeeds.push({ ...s, regionId: region.id });
      for (const s of base.spots)
        tieredBase.push({
          ...s,
          regionId: region.id,
          tier: base.source === "curated" ? 0.5 : 0.25,
        });
      if (base.source !== "none") source = base.source;
    }
  } else {
    const [pocket, base] = await Promise.all([
      getCandidatePlaces(supabase, tripId, trip.destination, {
        includeVisited,
        selectedListIds: opts.selectedListIds ?? null,
        selectedPlaceIds: opts.selectedPlaceIds ?? null,
        nightlife: wants("nightlife"),
      }),
      getSpots(trip.destination),
    ]);
    source = base.source;
    pocketTotalForRegion = pocket.totalForRegion;
    pocketSeeds = pocket.seeds;
    tieredBase = base.spots.map((s) => ({
      ...s,
      tier: source === "curated" ? 0.5 : 0.25,
    }));
  }
  // 轉機城市小旅行：找出「同日、停留夠久、機場在對照表上」的轉機，預先抓那個城市的候選
  // （口袋名單 + 精選 / OSM），標上 regionId = layover:XXX，引擎只會把它們排進那段轉機時間。
  const { flightInfo, dayWindows } = await loadGroupTiming(supabase, user.id, trip, allTripDates, opts);
  const layovers: LayoverContext[] = [];
  const layoverSeeds: SpotSeed[] = [];
  if (opts.layoverTrips !== false) {
    const found = findLongLayovers(flightInfo).slice(0, 2);
    const results = await Promise.all(
      found.map(async (l) => {
        const [center, pocket, base] = await Promise.all([
          geocodeText(l.city).catch(() => null),
          getCandidatePlaces(supabase, tripId, l.city, {
            includeVisited,
            selectedListIds: opts.selectedListIds ?? null,
            selectedPlaceIds: null,
          }),
          getSpots(l.city),
        ]);
        return { l, center, pocket, base };
      }),
    );
    for (const { l, center, pocket, base } of results) {
      const regionId = `layover:${l.iata}`;
      layovers.push({
        iata: l.iata,
        city: l.city,
        airportName: l.airport,
        regionId,
        center: center ? { lat: center.lat, lng: center.lng } : null,
      });
      for (const s of pocket.seeds) layoverSeeds.push({ ...s, regionId });
      for (const s of base.spots)
        layoverSeeds.push({
          ...s,
          regionId,
          tier: base.source === "curated" ? 0.5 : 0.25,
        });
    }
  }

  // 夜生活：開了才抓（Wikivoyage 推薦 + OSM 酒吧；第一次查一個城市約 10–20 秒，之後快取 12h）。
  // Wikivoyage 推薦當精選層（0.5），OSM 補位當 0.25；有 Region 就逐一城市抓、標 regionId。
  const nightSeeds: SpotSeed[] = [];
  if (wants("nightlife")) {
    const cities =
      regions.length > 0
        ? uniqueRegions.map((r) => ({ city: r.destination, regionId: r.id as string | undefined }))
        : [{ city: trip.destination, regionId: undefined }];
    for (const { city, regionId } of cities) {
      const list = await getNightlifeSpots(city).catch(() => []);
      for (const s of list) {
        nightSeeds.push({
          ...s,
          regionId,
          tier: (s.popularity ?? 0) >= 3 ? 0.5 : 0.25,
        });
      }
    }
  }

  // 美容 / 購物：有哪天選了才抓網路推薦（口袋名單的美容 / 購物店本來就在 pocketSeeds 裡、優先）
  const activitySeeds: SpotSeed[] = [];
  for (const [type, fetcher] of [
    ["beauty", getBeautySpots],
    ["shopping", getShoppingSpots],
  ] as const) {
    if (!wants(type)) continue;
    const cities =
      regions.length > 0
        ? uniqueRegions.map((r) => ({ city: r.destination, regionId: r.id as string | undefined }))
        : [{ city: trip.destination, regionId: undefined }];
    for (const { city, regionId } of cities) {
      const list = await fetcher(city).catch(() => []);
      for (const s of list) {
        activitySeeds.push({
          ...s,
          regionId,
          tier: (s.popularity ?? 0) >= 3 ? 0.5 : 0.25,
        });
      }
    }
  }

  const spots = [
    ...pocketSeeds,
    ...tieredBase,
    ...layoverSeeds,
    ...nightSeeds,
    ...activitySeeds,
  ];

  const { drafts, notes } = generateItineraryPlan({
    startDate: trip.start_date,
    endDate: trip.end_date,
    destination: trip.destination,
    flightInfo,
    spots,
    options: {
      ...opts,
      includeVisited,
      allowRevisit: Boolean(opts.allowRevisit),
      maxDetourKm: opts.maxDetourKm ?? 2.5,
    },
    scopeDates: scopeDates && scopeDates.length > 0 ? new Set(scopeDates) : undefined,
    dayAnchors: dayAnchors.size > 0 ? dayAnchors : undefined,
    regions: regions.length > 0 ? regions : undefined,
    transports: transports.length > 0 ? transports : undefined,
    layovers: layovers.length > 0 ? layovers : undefined,
    dayWindows,
  });
  notes.unshift(...anchorNotes);

  // 班次一律用統一格式放（手動換班次時才對得起來），取代排程引擎自己排的那幾筆
  let toInsert = mergeTransportItems(drafts, transports, targetDates);
  // 使用者在班次項目上填過的費用，重排後要留著
  const { data: oldLinked } = await supabase
    .from("itinerary_items")
    .select("trip_transport_id, date, estimated_cost")
    .eq("trip_id", tripId)
    .not("trip_transport_id", "is", null);
  const costOf = new Map(
    (oldLinked ?? [])
      .filter((r) => r.estimated_cost != null)
      .map((r) => [`${r.trip_transport_id}|${r.date}`, r.estimated_cost as number]),
  );
  if (opts.mode === "replace") {
    // 沒指定 scope 時維持原本「整趟全清」的寫法（保證零回歸）；
    // 有 scope 時只清 targetDates 涵蓋的那幾天，其他天完全不動。
    const delQuery = supabase.from("itinerary_items").delete().eq("trip_id", tripId);
    const { error: delErr } =
      scopeDates && scopeDates.length > 0
        ? await delQuery.in("date", targetDates)
        : await delQuery.not("date", "is", null);
    if (delErr) return { error: delErr.message };
  } else {
    const { data: existing } = await supabase
      .from("itinerary_items")
      .select("date, trip_transport_id")
      .eq("trip_id", tripId)
      .not("date", "is", null);
    // 只有班次的日子還算空白：照班次排其他行程，班次本身重新放一次就不會重複
    const busy = new Set((existing ?? []).filter((r) => !r.trip_transport_id).map((r) => r.date));
    toInsert = toInsert.filter((d) => !busy.has(d.date));
    const refill = targetDates.filter((d) => !busy.has(d));
    if (refill.length > 0) {
      const { error } = await supabase
        .from("itinerary_items")
        .delete()
        .eq("trip_id", tripId)
        .in("date", refill)
        .not("trip_transport_id", "is", null);
      if (error) return { error: "整理班次失敗，請再試一次。" };
    }
  }

  const pocketUsedIds = new Set(
    toInsert
      .filter((d) => d.source === "pocket" && d.sourcePlaceId)
      .map((d) => d.sourcePlaceId as string),
  );
  const pocketUsed = pocketUsedIds.size;
  const listsUsed = Array.from(
    new Set(
      pocketSeeds
        .filter((s) => s.placeId && pocketUsedIds.has(s.placeId))
        .map((s) => s.listTitle)
        .filter((t): t is string => Boolean(t)),
    ),
  );

  if (toInsert.length === 0) {
    revalidatePath(`/trips/${tripId}`);
    return {
      created: 0,
      source,
      pocketUsed: 0,
      pocketTotal: pocketTotalForRegion,
      listsUsed,
      fallbacks: notes,
    };
  }

  const rows = toInsert.map((d) => ({
    trip_id: tripId,
    date: d.date,
    start_time: d.startTime,
    end_time: d.endTime,
    duration_minutes: d.durationMinutes,
    title: d.title,
    category: d.category,
    estimated_cost:
      d.estimatedCost ??
      (d.isRide ? costOf.get(`${d.transportId}|${d.date}`) ?? null : null),
    trip_transport_id: d.transportId ?? null,
    social_link: safeHttpUrl(d.socialLink),
    latitude: d.latitude,
    longitude: d.longitude,
    sort_order: d.sortOrder,
    source: d.source ?? "auto",
    source_place_id: d.sourcePlaceId ?? null,
  }));

  const { error: insErr } = await supabase.from("itinerary_items").insert(rows);
  if (insErr) return { error: insErr.message };

  revalidatePath(`/trips/${tripId}`);
  return {
    created: rows.length,
    source,
    pocketUsed,
    pocketTotal: pocketTotalForRegion,
    listsUsed,
    fallbacks: notes,
  };
}

// ── P4：微調互動（換一家 / pin / exclude / bump / 標為已造訪）──────────

function hhmmToMin(t: string | null): number | null {
  if (!t) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/**
 * 這趟行程對某口袋名單店的覆寫：pin（強制排入）/ exclude（這趟不要）/ bump（加權）/ clear（取消）。
 * 寫 trip_place_prefs（RLS：需為 trip 成員）。下次一鍵排程生效。
 */
export async function setPlacePref(fd: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const tripId = str(fd, "tripId");
  const placeId = str(fd, "placeId");
  const action = str(fd, "prefAction");
  if (!tripId || !placeId) return;

  if (action === "clear") {
    await supabase
      .from("trip_place_prefs")
      .delete()
      .eq("trip_id", tripId)
      .eq("place_id", placeId);
  } else if (action === "pin" || action === "exclude" || action === "bump") {
    await supabase.from("trip_place_prefs").upsert(
      { trip_id: tripId, place_id: placeId, action, set_by: user.id },
      { onConflict: "trip_id,place_id" },
    );
  }
  revalidatePath(`/trips/${tripId}`);
}

/** 從行程項目一鍵「標為已造訪」→ 同步回 saved_places（只會動到自己的，靠 RLS）。 */
export async function markItemVisited(fd: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const tripId = str(fd, "tripId");
  const placeId = str(fd, "placeId");
  const date = str(fd, "date") || null;
  if (!placeId) return;
  await supabase
    .from("saved_places")
    .update({
      visited: true,
      visited_at: date ?? todayInTaipei(),
    })
    .eq("id", placeId);
  if (tripId) revalidatePath(`/trips/${tripId}`);
  revalidatePath("/places");
}

export type SwapResult = {
  ok?: boolean;
  name?: string;
  exhausted?: boolean;
  error?: string;
};

/**
 * 「換一家」：把某個餐飲 / 咖啡 / 甜點 / 景點項目換成同類別的次佳候選。
 * 候選＝口袋名單 L1 + 精選 / OSM；排除：已 reject 過的、目前這家、這趟其他項目已排的、當天不營業的。
 * rejected：前端累積的「已看過不要」的 place id（逗號分隔），讓連按可以一直往下換。
 */
export async function swapItineraryItem(fd: FormData): Promise<SwapResult> {
  const { supabase } = await requireUser();
  const tripId = str(fd, "tripId");
  const itemId = str(fd, "itemId");
  const rejected = str(fd, "rejected")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (!tripId || !itemId) return { error: "缺少參數。" };

  const { data: item } = await supabase
    .from("itinerary_items")
    .select(
      "id, category, date, start_time, end_time, duration_minutes, title, source_place_id",
    )
    .eq("id", itemId)
    .eq("trip_id", tripId)
    .maybeSingle();
  if (!item) return { error: "找不到項目。" };
  if (!["dining", "cafe", "dessert", "spot"].includes(item.category)) {
    return { error: "這類項目不能換一家。" };
  }

  const { data: trip } = await supabase
    .from("trips")
    .select("destination")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip) return { error: "找不到行程。" };

  const [pocket, base] = await Promise.all([
    getCandidatePlaces(supabase, tripId, trip.destination, {
      includeVisited: true,
      selectedListIds: null,
    }),
    getSpots(trip.destination),
  ]);
  const tieredBase: SpotSeed[] = base.spots.map((s) => ({
    ...s,
    tier: base.source === "curated" ? 0.5 : 0.25,
  }));

  const { data: used } = await supabase
    .from("itinerary_items")
    .select("source_place_id")
    .eq("trip_id", tripId)
    .not("source_place_id", "is", null);
  const usedIds = new Set(
    (used ?? []).map((u) => u.source_place_id as string),
  );
  const rej = new Set([
    ...rejected,
    ...(item.source_place_id ? [item.source_place_id] : []),
  ]);

  const startMin = hhmmToMin(item.start_time) ?? 12 * 60;
  const endMin =
    hhmmToMin(item.end_time) ?? startMin + (item.duration_minutes ?? 60);

  // 換一家也要「就近」：以同一天前一個有座標的行程為起點，太遠的扣分（跟自動排程同一套 travelPenalty）
  let near: { lat: number; lng: number } | null = null;
  if (item.date) {
    const { data: dayRows } = await supabase
      .from("itinerary_items")
      .select("id, latitude, longitude, sort_order")
      .eq("trip_id", tripId)
      .eq("date", item.date)
      .order("sort_order", { ascending: true });
    const rows = dayRows ?? [];
    const idx = rows.findIndex((r) => r.id === item.id);
    for (let i = idx - 1; i >= 0; i--) {
      if (rows[i].latitude != null && rows[i].longitude != null) {
        near = { lat: rows[i].latitude, lng: rows[i].longitude };
        break;
      }
    }
  }
  const evening = startMin >= 18 * 60 && item.category !== "dining";
  const rank = (s: SpotSeed) =>
    40 * (s.tier ?? 0.5) +
    8 * Math.min(1, (s.priority ?? 0) / 3) +
    2 * ((s.userRating ?? 0) + (s.popularity ?? 0)) -
    (s.lat != null && s.lng != null ? travelPenalty(near, { lat: s.lat, lng: s.lng }) : 0);

  const cands = [...pocket.seeds, ...tieredBase]
    .filter((s) => s.category === item.category)
    .filter((s) => !s.placeId || (!rej.has(s.placeId) && !usedIds.has(s.placeId)))
    .filter((s) => {
      if (!item.date) return true;
      const open = checkOpen(
        s.openingHours as OpeningHours | null,
        item.date,
        startMin,
        endMin,
      );
      // 晚上（18:00 後）的咖啡 / 甜點 / 景點：營業時間不明就不換過去
      return open === "open" || (open === "unknown" && !evening);
    })
    .sort((a, b) => rank(b) - rank(a));

  const pick = cands[0];
  if (!pick) return { exhausted: true };

  // 正餐保留餐別前綴（"午餐 · 舊店" → "午餐 · 新店"；純 "早餐" → "早餐 · 新店"）
  let prefix = "";
  if (item.category === "dining") {
    const head = item.title.split(" · ")[0].trim();
    if (["早餐", "午餐", "晚餐"].includes(head)) prefix = head + " · ";
  }

  const { error } = await supabase
    .from("itinerary_items")
    .update({
      title: prefix + pick.title,
      estimated_cost: parseCost(pick.cost),
      social_link: safeHttpUrl(pick.socialLink),
      latitude: pick.lat ?? null,
      longitude: pick.lng ?? null,
      source: pick.tier === 1 ? "pocket" : "auto",
      source_place_id: pick.placeId ?? null,
    })
    .eq("id", itemId);
  if (error) return { error: error.message };

  revalidatePath(`/trips/${tripId}`);
  return { ok: true, name: pick.title };
}
