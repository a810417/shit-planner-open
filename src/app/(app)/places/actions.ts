"use server";

import { trySlot } from "@/lib/external/svc";
import { todayInTaipei } from "@/lib/utils";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import {
  ALL_MEAL_SLOTS,
  CATEGORY_META,
  PLACE_CATEGORY_ORDER,
  type MealSlot,
  type OpeningHours,
  type PlaceCategory,
} from "@/lib/places/types";
import {
  expandShortLink,
  isGoogleMapsUrl,
  isShortLink,
  parseGoogleMapsUrl,
} from "@/lib/places/gmaps";
import { geocodeText, reverseGeocode } from "@/lib/places/geocode";
import { locateParsedLink } from "@/lib/places/locate";
import { inferCategory } from "@/lib/places/classify";
import {
  extractGoogleListId,
  fetchGoogleList,
  inferListCategory,
} from "@/lib/places/gmaps-list";
import {
  parseImportPayload,
  type RawImportEntry,
} from "@/lib/places/import";
import { fetchOsmOpeningHours } from "@/lib/places/osm-lookup";
import { safeHttpUrl } from "@/lib/url";

function str(fd: FormData, k: string) {
  return String(fd.get(k) ?? "").trim();
}
function numOrNull(fd: FormData, k: string) {
  const v = str(fd, k);
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}
function isCategory(v: string): v is PlaceCategory {
  return (PLACE_CATEGORY_ORDER as string[]).includes(v);
}

export type ResolvedPlace = {
  name?: string;
  lat?: number;
  lng?: number;
  address?: string;
  regionKey?: string;
  externalPlaceId?: string;
  sourceUrl?: string;
  note?: string;
  /** 免費來源推斷的分類（Nominatim class/type + 店名關鍵字） */
  category?: PlaceCategory;
  rawTypes?: string[];
  /** false = 靠兜底猜的，UI 提示使用者確認 */
  categoryConfident?: boolean;
};

type OsmHint = { osmClass: string | null; osmType: string | null } | null;

function withCategory(
  out: ResolvedPlace,
  geo: OsmHint,
  hint: string | undefined,
): ResolvedPlace {
  const r = inferCategory({
    osmClass: geo?.osmClass,
    osmType: geo?.osmType,
    hint,
  });
  return {
    ...out,
    category: r.category,
    rawTypes: r.rawTypes,
    categoryConfident: r.confident,
  };
}

/**
 * 解析單一輸入（不含 auth 檢查）：Google Maps 連結 → parse 店名 / 座標 / place_id；
 * 一般文字 → 當地址 / 店名去 Nominatim 查。順帶推斷分類。
 * 批次匯入與單筆表單共用。
 */
async function resolveRaw(input: string): Promise<ResolvedPlace> {
  const raw = input.trim();
  if (!raw) return {};

  if (isGoogleMapsUrl(raw)) {
    const full = isShortLink(raw) ? await expandShortLink(raw) : raw;
    const p = parseGoogleMapsUrl(full);
    const out: ResolvedPlace = {
      name: p.name,
      lat: p.lat,
      lng: p.lng,
      externalPlaceId: p.placeId,
      sourceUrl: safeHttpUrl(raw) ?? undefined,
    };
    let geo: OsmHint = null;
    if (out.lat != null && out.lng != null) {
      const rev = await reverseGeocode(out.lat, out.lng);
      if (rev) {
        out.address = rev.displayName;
        out.regionKey = rev.regionKey ?? undefined;
        geo = rev;
      }
    } else {
      const hit = await locateParsedLink(p, 2);
      if (hit) {
        const rev = await reverseGeocode(hit.lat, hit.lng);
        out.lat = hit.lat;
        out.lng = hit.lng;
        out.name = out.name ?? hit.name;
        out.address = hit.address ?? rev?.displayName;
        out.regionKey = rev?.regionKey ?? undefined;
        geo = rev;
        if (hit.precision === "area") out.note = "這是大概位置，請在地圖上確認一下。";
      } else {
        out.note = "連結裡沒有座標，也查不到，請手動補經緯度。";
      }
    }
    return withCategory(out, geo, out.name);
  }

  // 一般文字：當地址 / 店名查
  const geo = await geocodeText(raw);
  if (!geo) {
    return withCategory(
      { name: raw, note: "查不到這個地點，請手動補經緯度。" },
      null,
      raw,
    );
  }
  return withCategory(
    {
      name: raw,
      lat: geo.lat,
      lng: geo.lng,
      address: geo.displayName,
      regionKey: geo.regionKey ?? undefined,
    },
    geo,
    raw,
  );
}

/** 表單「解析」按鈕用（需登入）。 */
export async function resolvePlaceInput(input: string): Promise<ResolvedPlace> {
  await requireUser();
  return resolveRaw(input);
}

export type OsmHoursResponse = {
  weekly?: Record<string, [string, string][]>;
  closedWdays?: number[];
  raw?: string;
  matchedName?: string;
  error?: string;
};

/** 表單「從 OpenStreetMap 帶營業時間」按鈕用。best-effort，找不到就回 error 訊息。 */
export async function fetchPlaceHoursFromOsm(
  lat: number,
  lng: number,
  name: string,
): Promise<OsmHoursResponse> {
  await requireUser();
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || !name.trim()) {
    return { error: "要先有座標和店名才能查。" };
  }
  const r = await fetchOsmOpeningHours(lat, lng, name.trim());
  if (!r) {
    return { error: "OpenStreetMap 上查不到這家的營業時間，請手動填。" };
  }
  return {
    weekly: r.hours.weekly as Record<string, [string, string][]> | undefined,
    closedWdays: r.hours.closed_wdays,
    raw: r.raw,
    matchedName: r.matchedName,
  };
}

type PlaceFields = {
  name: string;
  place_category: PlaceCategory;
  meal_slots: MealSlot[];
  tags: string[];
  latitude: number | null;
  longitude: number | null;
  address: string | null;
  region_key: string | null;
  opening_hours: OpeningHours | null;
  avg_duration_min: number | null;
  price_level: number | null;
  priority: number;
  user_rating: number | null;
  notes: string | null;
  source_url: string | null;
  external_place_id: string | null;
  visited: boolean;
  geo_pending: boolean;
  list_id: string | null;
  place_kind: "poi" | "custom_pin";
  raw_types: string[];
  dedupe_key: string | null;
  also_categories: PlaceCategory[];
};

function slugForKey(s: string): string {
  return s
    .toLowerCase()
    .replace(/\s+/g, "")
    .replace(/[^\p{L}\p{N}]/gu, "")
    .slice(0, 40);
}

async function readFields(fd: FormData): Promise<PlaceFields | { error: string }> {
  const name = str(fd, "name");
  if (!name) return { error: "請輸入店名。" };

  const catRaw = str(fd, "placeCategory");
  const place_category: PlaceCategory = isCategory(catRaw) ? catRaw : "other";

  const slots = fd
    .getAll("mealSlots")
    .map(String)
    .filter((s): s is MealSlot => (ALL_MEAL_SLOTS as string[]).includes(s));
  const meal_slots =
    slots.length > 0 ? slots : CATEGORY_META[place_category].defaultSlots;

  const tags = str(fd, "tags")
    .split(/[,，、\s]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 12);

  let latitude = numOrNull(fd, "latitude");
  let longitude = numOrNull(fd, "longitude");
  let region_key = str(fd, "regionKey") || null;
  const address = str(fd, "address") || null;

  // 沒座標但有地址 → 試著補
  if ((latitude == null || longitude == null) && address) {
    const geo = await geocodeText(address);
    if (geo) {
      latitude = geo.lat;
      longitude = geo.lng;
      region_key = region_key ?? geo.regionKey;
    }
  }
  // 有座標但沒 region_key → 反查補（best-effort，失敗不擋）
  if (latitude != null && longitude != null && !region_key) {
    const rev = await reverseGeocode(latitude, longitude);
    region_key = rev?.regionKey ?? null;
  }

  const priorityRaw = numOrNull(fd, "priority") ?? 0;
  const priority = Math.min(3, Math.max(0, Math.round(priorityRaw)));

  const listIds = readListIds(fd);
  const list_id = listIds[0] ?? (str(fd, "listId") || null);
  // 「也算」的分類：去掉主分類、住宿（住宿走另一套邏輯），最多 5 個
  const also_categories = [
    ...new Set(
      fd
        .getAll("alsoCategories")
        .map(String)
        .filter(
          (c): c is PlaceCategory =>
            isCategory(c) && c !== place_category && c !== "hotel",
        ),
    ),
  ].slice(0, 5);
  const place_kind: "poi" | "custom_pin" =
    str(fd, "placeKind") === "custom_pin" ? "custom_pin" : "poi";
  const raw_types = str(fd, "rawTypes")
    .split(/[\s,]+/)
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 8);
  const external_place_id = str(fd, "externalPlaceId") || null;
  const dedupe_key =
    external_place_id ??
    (latitude != null && longitude != null
      ? `${slugForKey(name)}|${latitude.toFixed(3)}|${longitude.toFixed(3)}`
      : null);

  const closedWdaysRaw = str(fd, "closedWdays");
  const closedWdays = closedWdaysRaw
    ? closedWdaysRaw
        .split(",")
        .map((n) => Number(n))
        .filter((n) => Number.isInteger(n) && n >= 0 && n <= 6)
    : [];

  let weekly: OpeningHours["weekly"] | undefined;
  const HHMM = /^\d{2}:\d{2}$/;
  try {
    const raw = JSON.parse(str(fd, "weeklyHours") || "{}") as Record<
      string,
      [string, string][]
    >;
    const clean: Record<string, [string, string][]> = {};
    for (const [k, rows] of Object.entries(raw)) {
      if (!["sun", "mon", "tue", "wed", "thu", "fri", "sat"].includes(k)) continue;
      const valid = (Array.isArray(rows) ? rows : [])
        .filter(
          (r) => Array.isArray(r) && HHMM.test(r[0]) && HHMM.test(r[1]) && r[0] < r[1],
        )
        .map((r) => [r[0], r[1]] as [string, string]);
      if (valid.length > 0) clean[k] = valid;
    }
    if (Object.keys(clean).length > 0)
      weekly = clean as OpeningHours["weekly"];
  } catch {
    weekly = undefined;
  }

  const opening_hours: OpeningHours | null =
    closedWdays.length > 0 || weekly
      ? {
          ...(closedWdays.length > 0 ? { closed_wdays: closedWdays } : {}),
          ...(weekly ? { weekly } : {}),
        }
      : null;

  return {
    name,
    place_category,
    meal_slots,
    tags,
    latitude,
    longitude,
    address,
    region_key,
    opening_hours,
    avg_duration_min:
      numOrNull(fd, "avgDurationMin") ??
      CATEGORY_META[place_category].defaultDurationMin,
    price_level: numOrNull(fd, "priceLevel"),
    priority,
    user_rating: numOrNull(fd, "userRating"),
    notes: str(fd, "notes") || null,
    source_url: safeHttpUrl(str(fd, "sourceUrl")),
    external_place_id,
    visited: str(fd, "visited") === "on" || str(fd, "visited") === "true",
    geo_pending: latitude == null || longitude == null,
    list_id,
    place_kind,
    raw_types,
    dedupe_key,
    also_categories,
  };
}

/** 表單勾選的清單（可多選；第一個當主清單 list_id） */
function readListIds(fd: FormData): string[] {
  return [
    ...new Set(
      fd
        .getAll("listIds")
        .map(String)
        .filter((v) => /^[0-9a-f-]{36}$/i.test(v)),
    ),
  ].slice(0, 20);
}

type Supa = Awaited<ReturnType<typeof requireUser>>["supabase"];

/** 只留下「真的是這個使用者的」清單 id（前端傳來的 id 不可信） */
async function ownListIds(supabase: Supa, userId: string, ids: string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const { data } = await supabase
    .from("saved_lists")
    .select("id")
    .eq("user_id", userId)
    .in("id", ids);
  const ok = new Set((data ?? []).map((r) => r.id as string));
  return ids.filter((id) => ok.has(id));
}

/** 表單的清單選擇 → 驗證過的 [主清單, ...其他]；都不合法就用預設清單 */
async function resolveFormLists(
  supabase: Supa,
  userId: string,
  fd: FormData,
  fallback: string | null,
): Promise<string[]> {
  const wanted = readListIds(fd);
  const raw = wanted.length > 0 ? wanted : fallback ? [fallback] : [];
  const own = await ownListIds(supabase, userId, raw);
  return own.length > 0 ? own : [await getOrCreateDefaultList()];
}

/** 把某間店的清單歸屬同步成 listIds（多的刪掉、少的補上）；RLS 會擋掉不是自己的清單 */
async function syncPlaceLists(
  supabase: Supa,
  userId: string,
  placeId: string,
  listIds: string[],
): Promise<void> {
  if (listIds.length === 0) return;
  await supabase
    .from("saved_place_lists")
    .delete()
    .eq("place_id", placeId)
    .not("list_id", "in", `(${listIds.join(",")})`);
  await supabase.from("saved_place_lists").upsert(
    listIds.map((list_id) => ({ place_id: placeId, list_id, user_id: userId })),
    { onConflict: "place_id,list_id", ignoreDuplicates: true },
  );
}

/** 找使用者口袋名單裡同一間店（同 dedupe_key），順便帶出它在哪些清單 */
async function findDuplicate(
  supabase: Supa,
  userId: string,
  dedupeKey: string | null,
  exceptId?: string,
): Promise<{ id: string; name: string; lists: string[] } | null> {
  if (!dedupeKey) return null;
  let q = supabase
    .from("saved_places")
    .select("id, name, list:saved_lists(title)")
    .eq("user_id", userId)
    .eq("dedupe_key", dedupeKey)
    .limit(1);
  if (exceptId) q = q.neq("id", exceptId);
  const { data } = await q.maybeSingle();
  if (!data) return null;
  const { data: m } = await supabase
    .from("saved_place_lists")
    .select("list:saved_lists(title)")
    .eq("place_id", data.id);
  const titleOf = (x: unknown) =>
    (Array.isArray(x) ? x[0] : x) as { title?: string } | null | undefined;
  const lists = [
    ...new Set(
      [titleOf(data.list)?.title, ...(m ?? []).map((r) => titleOf(r.list)?.title)].filter(
        (t): t is string => !!t,
      ),
    ),
  ];
  return { id: data.id, name: data.name, lists };
}

export async function addSavedPlace(fd: FormData): Promise<{ error?: string }> {
  const { supabase, user } = await requireUser();
  const fields = await readFields(fd);
  if ("error" in fields) return { error: fields.error };

  // 擋重複：同一間店（Google 地點 ID 或 店名 + 座標）已經在口袋名單裡
  const dup = await findDuplicate(supabase, user.id, fields.dedupe_key);
  if (dup) {
    return {
      error: `「${dup.name}」已經在口袋名單裡了${
        dup.lists.length > 0 ? `（清單：${dup.lists.join("、")}）` : ""
      }，可以直接編輯那一筆，加上其他清單或分類。`,
    };
  }

  const listIds = await resolveFormLists(supabase, user.id, fd, fields.list_id);
  const { data, error } = await supabase
    .from("saved_places")
    .insert({ user_id: user.id, ...fields, list_id: listIds[0] })
    .select("id")
    .single();
  if (error) return { error: error.message };
  await syncPlaceLists(supabase, user.id, data.id, listIds);
  revalidatePath("/places");
  return {};
}

export async function updateSavedPlace(fd: FormData): Promise<{ error?: string }> {
  const { supabase, user } = await requireUser();
  const id = str(fd, "id");
  if (!id) return {};
  const fields = await readFields(fd);
  if ("error" in fields) return { error: fields.error };

  const listIds = await resolveFormLists(supabase, user.id, fd, fields.list_id);
  const { error } = await supabase
    .from("saved_places")
    .update({ ...fields, list_id: listIds[0] })
    .eq("id", id)
    .eq("user_id", user.id);
  if (error) return { error: error.message };
  await syncPlaceLists(supabase, user.id, id, listIds);
  revalidatePath("/places");
  return {};
}

export async function deleteSavedPlace(fd: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const id = str(fd, "id");
  if (!id) return;
  const { error } = await supabase.from("saved_places").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/places");
}

export async function toggleVisited(fd: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const id = str(fd, "id");
  const next = str(fd, "next") === "true";
  if (!id) return;
  const { error } = await supabase
    .from("saved_places")
    .update({
      visited: next,
      visited_at: next ? todayInTaipei() : null,
    })
    .eq("id", id);
  if (error) throw new Error(error.message);
  revalidatePath("/places");
}

// ── 自訂清單（saved_lists）──────────────────────────────────────────

/**
 * 確保使用者有一個「未分類」預設清單，回傳它的 id。
 * 順便把還沒歸類（list_id is null）的收藏掃進未分類（冪等，正常命中 0 列）。
 */
export async function getOrCreateDefaultList(): Promise<string> {
  const { supabase, user } = await requireUser();
  const { data: existing } = await supabase
    .from("saved_lists")
    .select("id")
    .eq("user_id", user.id)
    .eq("is_default", true)
    .maybeSingle();

  let id = existing?.id as string | undefined;
  if (!id) {
    const { data: created, error } = await supabase
      .from("saved_lists")
      .insert({
        user_id: user.id,
        title: "未分類",
        is_default: true,
        sort_order: 0,
      })
      .select("id")
      .single();
    if (error) throw new Error(error.message);
    id = created.id as string;
  }

  await supabase
    .from("saved_places")
    .update({ list_id: id })
    .eq("user_id", user.id)
    .is("list_id", null);

  return id;
}

export async function createList(fd: FormData): Promise<{ error?: string }> {
  const { supabase, user } = await requireUser();
  const title = str(fd, "title").slice(0, 60);
  if (!title) return { error: "請輸入清單名稱。" };
  const color = str(fd, "color") || null;

  const { data: top } = await supabase
    .from("saved_lists")
    .select("sort_order")
    .eq("user_id", user.id)
    .order("sort_order", { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from("saved_lists").insert({
    user_id: user.id,
    title,
    color,
    sort_order: (top?.sort_order ?? 0) + 1,
  });
  if (error) {
    return {
      error: /uniq_saved_lists_title/.test(error.message)
        ? "已經有同名的清單了。"
        : "儲存失敗，請再試一次。",
    };
  }
  revalidatePath("/places");
  return {};
}

export async function updateList(fd: FormData): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  const id = str(fd, "id");
  if (!id) return {};

  const patch: Record<string, string | null> = {};
  const title = str(fd, "title");
  if (title) patch.title = title.slice(0, 60);
  if (fd.has("color")) patch.color = str(fd, "color") || null;
  if (Object.keys(patch).length === 0) return {};

  const { error } = await supabase
    .from("saved_lists")
    .update(patch)
    .eq("id", id)
    .eq("is_default", false); // 不能改「未分類」
  if (error) {
    return {
      error: /uniq_saved_lists_title/.test(error.message)
        ? "已經有同名的清單了。"
        : "儲存失敗，請再試一次。",
    };
  }
  revalidatePath("/places");
  return {};
}

export async function deleteList(fd: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const id = str(fd, "id");
  if (!id) return;

  const fallback = await getOrCreateDefaultList();
  if (id === fallback) return; // 「未分類」不可刪

  await supabase
    .from("saved_places")
    .update({ list_id: fallback })
    .eq("user_id", user.id)
    .eq("list_id", id);

  const { error } = await supabase
    .from("saved_lists")
    .delete()
    .eq("id", id)
    .eq("is_default", false);
  if (error) throw new Error(error.message);
  revalidatePath("/places");
}

// ── 批次匯入 ────────────────────────────────────────────────────────

/** 前端確認卡用的一筆「待匯入」地點 */
export type StagedPlace = {
  name: string;
  category: PlaceCategory;
  lat: number | null;
  lng: number | null;
  address: string | null;
  regionKey: string | null;
  sourceUrl: string | null;
  externalPlaceId: string | null;
  rawTypes: string[];
  note: string | null;
  /** 沒座標 → 匯入後排程會略過，提示使用者補 */
  geoPending: boolean;
  /** 來自 Google 分享清單時 = 清單名稱；匯入時會建立 / 併入同名的口袋名單清單 */
  listTitle: string | null;
  /** 已經在口袋名單裡的同一間店：匯入時不重複新增，改成「加進這份清單 + 補上新分類」 */
  existing?: {
    name: string;
    lists: string[];
    category: PlaceCategory;
    alsoCategories: PlaceCategory[];
  } | null;
};

export type ImportPreview = {
  format: string;
  staged: StagedPlace[];
  /** 解析到但超過單次上限、這批沒處理的筆數 */
  overflow: number;
  /** 需要 Nominatim 但這次額度用完、只帶了店名沒座標的筆數 */
  needGeo: number;
  /** 成功讀取了幾個 Google 分享清單連結 */
  scrapedLists: number;
  /** 看起來是清單連結、但讀不到的個數（清單非公開 / Google 改版） */
  failedLists: number;
  /** 給使用者看的錯誤（正式環境 server 丟出的例外訊息會被 Next.js 隱藏，所以用回傳的） */
  error?: string;
};

const IMPORT_MAX = 40; // 單次最多處理（逐筆解析 / 查座標的一般項目）
const LIST_IMPORT_MAX = 200; // Google 清單的地點（座標現成、不打 Nominatim）
const COMMIT_MAX = IMPORT_MAX + LIST_IMPORT_MAX;
const MAX_LISTS_PER_IMPORT = 10;
const GEOCODE_BUDGET = 8; // 單次最多打幾次 Nominatim（1 req/s，控制在 ~9s 內）

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/** 展開後的網址是不是 Google「已儲存清單」 */
function looksLikeGoogleList(u: string): boolean {
  return extractGoogleListId(u) != null && !/\/maps\/place\//.test(u);
}

/**
 * 展開短網址；Google 分享清單連結直接換成「待匯入」地點（清單自帶精準座標，不打 Nominatim），
 * 其餘項目原樣交給 stageEntry。
 */
async function expandListEntries(entries: RawImportEntry[]): Promise<{
  entries: RawImportEntry[];
  listStaged: StagedPlace[];
  scrapedLists: number;
  failedLists: number;
}> {
  const out: RawImportEntry[] = [];
  const listStaged: StagedPlace[] = [];
  const seenListIds = new Set<string>();
  let scrapedLists = 0;
  let failedLists = 0;
  for (const e of entries) {
    if (!e.url || !isGoogleMapsUrl(e.url)) {
      out.push(e);
      continue;
    }
    const full = isShortLink(e.url) ? await expandShortLink(e.url) : e.url;
    if (!looksLikeGoogleList(full)) {
      out.push({ ...e, url: full });
      continue;
    }
    const listId = extractGoogleListId(full)!;
    if (seenListIds.has(listId)) continue;
    seenListIds.add(listId);
    if (seenListIds.size > MAX_LISTS_PER_IMPORT) {
      failedLists++;
      continue;
    }
    const list = await fetchGoogleList(listId);
    if (!list || list.places.length === 0) {
      failedLists++;
      continue;
    }
    scrapedLists++;
    const listCat = inferListCategory(list.title);
    for (const p of list.places) {
      listStaged.push({
        name: p.name,
        category: listCat ?? inferCategory({ hint: p.name }).category,
        lat: p.lat,
        lng: p.lng,
        address: null,
        regionKey: null,
        sourceUrl: p.sourceUrl,
        externalPlaceId: p.externalPlaceId,
        rawTypes: [],
        note: p.note,
        geoPending: false,
        listTitle: list.title,
      });
    }
  }
  return { entries: out, listStaged, scrapedLists, failedLists };
}

async function stageEntry(
  e: RawImportEntry,
  budget: { geo: number },
): Promise<StagedPlace | null> {
  const hintName = e.name?.trim();

  // 1) 有 Google Maps 連結 → 走既有解析（短網址展開在 resolveRaw 裡）
  if (e.url && isGoogleMapsUrl(e.url)) {
    // 連結內有座標就不會打 Nominatim；沒有的話 resolveRaw 會查一次
    const willGeocode = !/@-?\d+\.\d+,-?\d+\.\d+|!3d-?\d+\.\d+/.test(e.url);
    if (willGeocode && budget.geo <= 0) {
      return hintName
        ? {
            name: hintName,
            category: inferCategory({ hint: hintName }).category,
            lat: null,
            lng: null,
            address: null,
            regionKey: null,
            sourceUrl: e.url,
            externalPlaceId: null,
            rawTypes: [],
            note: e.note ?? null,
            geoPending: true,
            listTitle: null,
          }
        : null;
    }
    if (willGeocode) budget.geo--;
    const r = await resolveRaw(e.url);
    const name = (hintName || r.name || "").trim();
    if (!name) return null;
    return {
      name,
      category: r.category ?? "other",
      lat: r.lat ?? null,
      lng: r.lng ?? null,
      address: r.address ?? null,
      regionKey: r.regionKey ?? null,
      sourceUrl: e.url,
      externalPlaceId: r.externalPlaceId ?? null,
      rawTypes: r.rawTypes ?? [],
      note: e.note ?? null,
      geoPending: r.lat == null || r.lng == null,
      listTitle: null,
    };
  }

  // 2) 檔案已帶座標（GeoJSON / KML）→ 不打網路
  if (e.lat != null && e.lng != null) {
    if (!hintName) return null;
    return {
      name: hintName,
      category: inferCategory({ hint: hintName }).category,
      lat: e.lat,
      lng: e.lng,
      address: e.note ?? null,
      regionKey: null,
      sourceUrl: e.url ?? null,
      externalPlaceId: null,
      rawTypes: [],
      note: e.note ?? null,
      geoPending: false,
      listTitle: null,
    };
  }

  // 3) 只有店名 → Nominatim（受額度限制）
  if (hintName) {
    if (budget.geo <= 0) {
      return {
        name: hintName,
        category: inferCategory({ hint: hintName }).category,
        lat: null,
        lng: null,
        address: null,
        regionKey: null,
        sourceUrl: e.url ?? null,
        externalPlaceId: null,
        rawTypes: [],
        note: e.note ?? null,
        geoPending: true,
            listTitle: null,
      };
    }
    budget.geo--;
    const r = await resolveRaw(hintName);
    return {
      name: hintName,
      category: r.category ?? "other",
      lat: r.lat ?? null,
      lng: r.lng ?? null,
      address: r.address ?? null,
      regionKey: r.regionKey ?? null,
      sourceUrl: e.url ?? null,
      externalPlaceId: null,
      rawTypes: r.rawTypes ?? [],
      note: e.note ?? null,
      geoPending: r.lat == null || r.lng == null,
      listTitle: null,
    };
  }

  return null;
}

/** 匯入去重用的 key：Google 地點 ID 優先，否則「店名 slug + 座標到小數 3 位」 */
function importKeyOf(it: {
  name?: unknown;
  lat?: unknown;
  lng?: unknown;
  externalPlaceId?: unknown;
}): string | null {
  const name = typeof it.name === "string" ? it.name.trim() : "";
  if (!name) return null;
  const ext =
    typeof it.externalPlaceId === "string" && it.externalPlaceId.trim()
      ? it.externalPlaceId.trim().slice(0, 200)
      : null;
  if (ext) return ext;
  const lat = typeof it.lat === "number" ? it.lat : Number(it.lat);
  const lng = typeof it.lng === "number" ? it.lng : Number(it.lng);
  return Number.isFinite(lat) && Number.isFinite(lng) && it.lat != null && it.lng != null
    ? `${slugForKey(name)}|${lat.toFixed(3)}|${lng.toFixed(3)}`
    : `${slugForKey(name)}|nogeo`;
}

type ExistingPlace = {
  id: string;
  name: string;
  place_category: PlaceCategory;
  also_categories: PlaceCategory[];
  lists: string[];
};

/** 使用者口袋名單裡所有有 dedupe_key 的店 → key 對照（含所在清單名稱） */
async function loadExistingByKey(
  supabase: Supa,
  userId: string,
): Promise<Map<string, ExistingPlace>> {
  const [{ data: places }, { data: members }, { data: lists }] = await Promise.all([
    supabase
      .from("saved_places")
      .select("id, name, place_category, also_categories, list_id, dedupe_key")
      .eq("user_id", userId)
      .not("dedupe_key", "is", null),
    supabase.from("saved_place_lists").select("place_id, list_id").eq("user_id", userId),
    supabase.from("saved_lists").select("id, title").eq("user_id", userId),
  ]);
  const title = new Map((lists ?? []).map((l) => [l.id as string, l.title as string]));
  const listsOf = new Map<string, Set<string>>();
  for (const m of members ?? []) {
    const set = listsOf.get(m.place_id) ?? new Set<string>();
    set.add(m.list_id);
    listsOf.set(m.place_id, set);
  }
  const out = new Map<string, ExistingPlace>();
  for (const p of places ?? []) {
    const ids = new Set([...(p.list_id ? [p.list_id] : []), ...(listsOf.get(p.id) ?? [])]);
    out.set(p.dedupe_key as string, {
      id: p.id,
      name: p.name,
      place_category: p.place_category,
      also_categories: (p.also_categories ?? []) as PlaceCategory[],
      lists: [...ids].map((id) => title.get(id)).filter((t): t is string => !!t),
    });
  }
  return out;
}

/**
 * 解析貼上的文字或上傳的檔案，回傳「待匯入」清單（不寫 DB，讓前端確認 / 微調）。
 * FormData：text（貼上）或 file（Takeout CSV / GeoJSON / KML）。
 */
export async function importPlaces(fd: FormData): Promise<ImportPreview> {
  const { supabase, user } = await requireUser();
  // 每人限速：匯入會打 Google / Nominatim，同一個人 5 秒內只能送一次
  if (!(await trySlot(`import:${user.id}`, 5000))) {
    return {
      format: "",
      staged: [],
      overflow: 0,
      needGeo: 0,
      scrapedLists: 0,
      failedLists: 0,
      error: "剛剛才匯入過，請等幾秒再試一次。",
    };
  }

  const text = str(fd, "text");
  const file = fd.get("file");
  let content = text;
  let fileName: string | undefined;
  if (file instanceof File && file.size > 0) {
    content = await file.text();
    fileName = file.name;
  }

  const parsed = parseImportPayload(content, fileName);
  const { entries, listStaged, scrapedLists, failedLists } =
    await expandListEntries(parsed.entries);
  const format = scrapedLists > 0 ? "google-list" : parsed.format;
  const overflow =
    Math.max(0, entries.length - IMPORT_MAX) +
    Math.max(0, listStaged.length - LIST_IMPORT_MAX);
  const budget = { geo: GEOCODE_BUDGET };
  const staged: StagedPlace[] = listStaged.slice(0, LIST_IMPORT_MAX);

  let calls = 0;
  for (const e of entries.slice(0, IMPORT_MAX)) {
    const before = budget.geo;
    const s = await stageEntry(e, budget);
    if (budget.geo < before) {
      calls++;
      if (calls > 1) await sleep(1100); // Nominatim 1 req/s
    }
    if (s) staged.push(s);
  }

  // 標出已經在口袋名單的店，讓確認畫面講清楚「會新增 / 會更新」
  const existing = await loadExistingByKey(supabase, user.id);
  for (const s of staged) {
    const key = importKeyOf(s);
    const hit = key ? existing.get(key) : undefined;
    s.existing = hit
      ? {
          name: hit.name,
          lists: hit.lists,
          category: hit.place_category,
          alsoCategories: hit.also_categories,
        }
      : null;
  }

  return {
    format,
    staged,
    overflow,
    needGeo: staged.filter((s) => s.geoPending).length,
    scrapedLists,
    failedLists,
  };
}

/**
 * 依清單名稱找到（不分大小寫）或建立使用者的口袋名單清單，回傳 lower(title) → id。
 * 同名清單已存在就併入，不重複建立。
 */
async function resolveListsByTitle(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  userId: string,
  titles: string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (titles.length === 0) return map;
  const load = async () => {
    const { data } = await supabase
      .from("saved_lists")
      .select("id, title, sort_order")
      .eq("user_id", userId);
    return data ?? [];
  };
  let existing = await load();
  for (const l of existing) map.set(l.title.toLowerCase(), l.id);

  const missing = titles.filter((t) => !map.has(t.toLowerCase()));
  if (missing.length > 0) {
    let order = Math.max(0, ...existing.map((l) => l.sort_order ?? 0));
    const { error } = await supabase.from("saved_lists").insert(
      missing.map((title) => ({
        user_id: userId,
        title,
        sort_order: ++order,
      })),
    );
    // 同名衝突（例如同時匯入兩次）就當作已存在，重新讀一次
    if (error && !/uniq_saved_lists_title/.test(error.message)) {
      throw new Error(error.message);
    }
    existing = await load();
    for (const l of existing) map.set(l.title.toLowerCase(), l.id);
  }
  return map;
}

/**
 * 把前端確認 / 微調後的清單寫入 saved_places。
 * FormData：listId（沒有 listTitle 的項目匯入到這裡）、items（StagedPlace[] 的 JSON）。
 * 帶 listTitle 的項目（來自 Google 分享清單）匯入到同名清單，沒有就建立。
 */
export async function commitImport(
  fd: FormData,
): Promise<{ inserted: number; merged: number }> {
  const { supabase, user } = await requireUser();
  // 前端傳來的清單 id 要驗證是自己的，不是就退回預設清單
  const wantedList = str(fd, "listId");
  const listId =
    (wantedList ? (await ownListIds(supabase, user.id, [wantedList]))[0] : undefined) ??
    (await getOrCreateDefaultList());

  let items: StagedPlace[] = [];
  try {
    const parsed = JSON.parse(str(fd, "items") || "[]");
    if (Array.isArray(parsed)) items = parsed as StagedPlace[];
  } catch {
    throw new Error("匯入資料格式有誤。");
  }
  if (items.length === 0) return { inserted: 0, merged: 0 };

  const cleanTitle = (v: unknown) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, 60) : null;
  const titles = [
    ...new Set(
      items.map((it) => cleanTitle(it?.listTitle)).filter((t): t is string => !!t),
    ),
  ].slice(0, MAX_LISTS_PER_IMPORT);
  const listIdByTitle = await resolveListsByTitle(supabase, user.id, titles);

  // 去重 + 合併：已在口袋名單的店不重複新增，改成「加進這份清單 + 補上新分類」；
  // 同一批裡重複出現的（例：同一間店同時在咖啡清單和甜點清單）也合併成一筆
  const existing = await loadExistingByKey(supabase, user.id);

  const batchId = globalThis.crypto.randomUUID();
  const clean = (v: unknown, max = 500) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : null;
  const finiteOrNull = (v: unknown): number | null => {
    const n = typeof v === "number" ? v : Number(v);
    return Number.isFinite(n) ? n : null;
  };

  // key → 新增的那一筆（row）+ 它要進哪些清單
  const fresh = new Map<string, { row: Record<string, unknown>; lists: Set<string>; also: Set<PlaceCategory> }>();
  // 既有店家：id → 要加的清單 / 要補的分類
  const merge = new Map<string, { lists: Set<string>; also: Set<PlaceCategory>; base: ExistingPlace }>();

  for (const it of items.slice(0, COMMIT_MAX)) {
    const name = clean(it?.name, 200);
    if (!name) continue;
    const cat: PlaceCategory = isCategory(it?.category) ? it.category : "other";
    const lat = finiteOrNull(it?.lat);
    const lng = finiteOrNull(it?.lng);
    const extId = clean(it?.externalPlaceId, 200);
    const key = importKeyOf({ name, lat, lng, externalPlaceId: extId });
    if (!key) continue;
    const targetList =
      listIdByTitle.get(cleanTitle(it?.listTitle)?.toLowerCase() ?? "") ?? listId;

    const old = existing.get(key);
    if (old) {
      const m = merge.get(old.id) ?? { lists: new Set(), also: new Set(), base: old };
      m.lists.add(targetList);
      if (cat !== old.place_category && cat !== "hotel") m.also.add(cat);
      merge.set(old.id, m);
      continue;
    }
    const dup = fresh.get(key);
    if (dup) {
      dup.lists.add(targetList);
      if (cat !== dup.row.place_category && cat !== "hotel") dup.also.add(cat);
      continue;
    }

    fresh.set(key, {
      lists: new Set([targetList]),
      also: new Set(),
      row: {
        user_id: user.id,
        list_id: targetList,
        name,
        place_category: cat,
        meal_slots: CATEGORY_META[cat].defaultSlots,
        tags: [],
        latitude: lat,
        longitude: lng,
        address: clean(it?.address, 500),
        region_key: clean(it?.regionKey, 120),
        avg_duration_min: CATEGORY_META[cat].defaultDurationMin,
        priority: 0,
        visited: false,
        source_url: safeHttpUrl(typeof it?.sourceUrl === "string" ? it.sourceUrl : null),
        external_place_id: extId,
        raw_types: Array.isArray(it?.rawTypes)
          ? it.rawTypes.map(String).slice(0, 8)
          : [],
        place_kind: "poi",
        dedupe_key: key,
        import_batch_id: batchId,
        geo_pending: lat == null || lng == null,
      },
    });
  }

  const memberships: { place_id: string; list_id: string; user_id: string }[] = [];

  // 1) 新店：一次 insert，拿回 id 再掛清單
  if (fresh.size > 0) {
    const rows = [...fresh.values()].map((f) => ({
      ...f.row,
      also_categories: [...f.also].slice(0, 5),
    }));
    const { data: inserted, error } = await supabase
      .from("saved_places")
      .insert(rows)
      .select("id, dedupe_key");
    if (error) throw new Error(error.message);
    for (const r of inserted ?? []) {
      const f = fresh.get(r.dedupe_key as string);
      for (const l of f?.lists ?? []) {
        memberships.push({ place_id: r.id, list_id: l, user_id: user.id });
      }
    }
  }

  // 2) 既有店：補分類 + 掛上這次的清單
  for (const [id, m] of merge) {
    const also = [
      ...new Set([...m.base.also_categories, ...m.also]),
    ].filter((c) => c !== m.base.place_category).slice(0, 5);
    if (also.length !== m.base.also_categories.length) {
      await supabase.from("saved_places").update({ also_categories: also }).eq("id", id);
    }
    for (const l of m.lists) memberships.push({ place_id: id, list_id: l, user_id: user.id });
  }

  if (memberships.length > 0) {
    await supabase
      .from("saved_place_lists")
      .upsert(memberships, { onConflict: "place_id,list_id", ignoreDuplicates: true });
  }
  revalidatePath("/places");
  return { inserted: fresh.size, merged: merge.size };
}
