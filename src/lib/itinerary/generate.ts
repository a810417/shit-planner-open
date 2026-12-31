import type { FlightLeg, ItineraryCategory, TransportLeg } from "@/lib/types";
import { checkOpen } from "@/lib/places/opening";
import { haversineKm } from "@/lib/map/geo";
import type { OpeningHours } from "@/lib/places/types";
import type {
  GenerateInput,
  ItineraryItemDraft,
  ItineraryPlan,
  PlanNote,
  SpotSeed,
} from "./types";
import {
  focusForDate,
  type FocusType,
  LAYOVER_ENTRY_MIN,
  LAYOVER_MIN_USABLE,
  LAYOVER_RETURN_MIN,
  isLayoverRegionId,
  transportBuffers,
} from "./types";
import { iataOf } from "@/lib/flights/airport-cities";
import {
  DEFAULT_TRAVEL_BUFFER_MIN,
  travelBufferMin,
  travelPenalty,
} from "./travel";

// ── 時間工具（一律以「距午夜的分鐘數」計算）────────────────────────────
function toMin(hhmm: string): number {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(hhmm));
  if (!m) return 0;
  return Math.min(1439, Math.max(0, Number(m[1]) * 60 + Number(m[2])));
}

function fromMin(min: number): string {
  const v = Number.isFinite(min)
    ? Math.min(1439, Math.max(0, Math.round(min)))
    : 0;
  return `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
}

/** 拆 "2026-09-01T09:30" → { date, min }；時分超出 00:00–23:59 的無效字串回 null */
export function splitDateTime(s?: string): { date: string; min: number } | null {
  if (!s) return null;
  const m = /^(\d{4}-\d{2}-\d{2})[T ]([01]\d|2[0-3]):([0-5]\d)/.exec(s);
  if (!m) return null;
  return { date: m[1], min: Number(m[2]) * 60 + Number(m[3]) };
}

function eachDate(start: string, end: string): string[] {
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return [];
  const out: string[] = [];
  for (
    let d = new Date(s);
    d <= e && out.length < 90;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

/** 區間金額取平均折衷；單值原樣；無法解析回 null */
export function parseCost(cost?: number | string | null): number | null {
  if (cost == null) return null;
  if (typeof cost === "number") return Number.isFinite(cost) ? cost : null;
  const range = /^\s*(\d+(?:\.\d+)?)\s*[-~–]\s*(\d+(?:\.\d+)?)\s*$/.exec(cost);
  if (range) return Math.round((Number(range[1]) + Number(range[2])) / 2);
  const single = /^\s*(\d+(?:\.\d+)?)\s*$/.exec(cost);
  return single ? Number(single[1]) : null;
}

// ── Phase 8：分層候選 + 加權挑選 + 營業時間硬篩 ─────────────────────────
type Cat = SpotSeed["category"];
type MealKey = "breakfast" | "lunch" | "dinner";

function oh(s: SpotSeed): OpeningHours | null {
  return (s.openingHours as OpeningHours | null | undefined) ?? null;
}

function normPop(pop?: number): number {
  return Math.min(1, Math.max(0, (pop ?? 0) / 3));
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  let inter = 0;
  for (const x of a) if (b.has(x)) inter++;
  return inter / (a.size + b.size - inter);
}

/** 候選分數 0–100，越高越先排。sourceTier 權重最重。 */
function scoreCandidate(s: SpotSeed, themeTags: Set<string>): number {
  const tier = s.tier ?? 0.5;
  // trip_place_prefs 的 bump：想去程度因子 +0.5
  const priority = Math.min(
    1,
    Math.max(0, (s.priority ?? 0) / 3 + (s.bumped ? 0.5 : 0)),
  );
  const rating =
    s.userRating != null ? s.userRating / 5 : normPop(s.popularity);
  const tagMatch = jaccard(
    new Set((s.tags ?? []).map((t) => t.toLowerCase())),
    themeTags,
  );
  return 40 * tier + 8 * priority + 6 * rating + 10 * tagMatch;
}

/** pin 的店永遠排在最前面，其次才照分數。 */
function sortByScore(list: SpotSeed[], themeTags: Set<string>): SpotSeed[] {
  return [...list].sort((a, b) => {
    if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
    return scoreCandidate(b, themeTags) - scoreCandidate(a, themeTags);
  });
}

// 正餐 / 點心的代表時段（營業時間預先判定用）
const MEAL_SLOT_TIME: Record<MealKey, [number, number]> = {
  breakfast: [8 * 60 + 30, 10 * 60],
  lunch: [12 * 60, 13 * 60 + 30],
  dinner: [18 * 60 + 30, 20 * 60],
};
const SNACK_SLOT_TIME: Record<"cafe" | "dessert", [number, number]> = {
  cafe: [15 * 60, 15 * 60 + 45],
  dessert: [15 * 60 + 30, 16 * 60 + 15],
};
const SNACK_CAP_PER_DAY = 2;

function mealKeysFor(s: SpotSeed): MealKey[] {
  const all: MealKey[] = ["breakfast", "lunch", "dinner"];
  const ms = s.mealSlots ?? [];
  if (ms.length === 0) return ["lunch", "dinner"];
  if (ms.includes("anytime")) return all;
  const picked = all.filter((k) => ms.includes(k));
  return picked.length > 0 ? picked : ["lunch", "dinner"];
}

/**
 * 換天 pre-pass：先決定每個口袋名單餐飲點落在哪一天的哪個時段
 * （考慮營業時間；當天不營業就順延到下一個有開的日子）。
 */
function prePlacePocket(
  pocket: SpotSeed[],
  dates: string[],
  themeTags: Set<string>,
  regionOf?: (date: string) => string | undefined,
) {
  const mealAssign = new Map<string, SpotSeed>(); // `${date}#${mealKey}`
  const snackAssign = new Map<string, SpotSeed[]>(); // `${date}#cafe` | `${date}#dessert`
  const notes: PlanNote[] = [];
  const assignedIds = new Set<string>();

  const label = (s: SpotSeed) => s.title;
  // 這個候選點標了 regionId 的話，只考慮它自己 Region 涵蓋的日期（沒 regionOf/沒 regionId 就不篩）
  const regionOk = (s: SpotSeed, date: string) =>
    s.regionId === undefined || !regionOf || regionOf(date) === undefined || regionOf(date) === s.regionId;

  // 正餐
  // 同一間店可能有多個分類（多個候選共用 placeId）：已經分配過的就不再分配到別的時段
  const taken = (s: SpotSeed) => assignedIds.has(s.placeId ?? label(s));

  for (const s of sortByScore(pocket.filter((p) => p.category === "dining"), themeTags)) {
    if (taken(s)) continue;
    const keys = mealKeysFor(s);
    let placed = false;
    let sawFull = false;
    for (const date of dates) {
      if (!regionOk(s, date)) continue;
      for (const k of keys) {
        const mk = `${date}#${k}`;
        if (mealAssign.has(mk)) {
          sawFull = true;
          continue;
        }
        const [a, b] = MEAL_SLOT_TIME[k];
        if (checkOpen(oh(s), date, a, b) === "closed") continue;
        mealAssign.set(mk, s);
        assignedIds.add(s.placeId ?? label(s));
        placed = true;
        break;
      }
      if (placed) break;
    }
    if (!placed) {
      notes.push({
        kind: sawFull ? "unplaced" : "closed",
        slot: "dining",
        message: sawFull
          ? `「${label(s)}」的合適餐別這幾天都排滿了，這趟先沒排進去`
          : `「${label(s)}」在這趟每天的餐別時段都不營業，已略過`,
      });
    }
  }

  // 咖啡 / 甜點
  for (const cat of ["cafe", "dessert"] as const) {
    const zh = cat === "cafe" ? "咖啡" : "甜點";
    for (const s of sortByScore(pocket.filter((p) => p.category === cat), themeTags)) {
      if (taken(s)) continue;
      const [a, b] = SNACK_SLOT_TIME[cat];
      let placed = false;
      let sawFull = false;
      for (const date of dates) {
        if (!regionOk(s, date)) continue;
        const key = `${date}#${cat}`;
        const q = snackAssign.get(key) ?? [];
        if (q.length >= SNACK_CAP_PER_DAY) {
          sawFull = true;
          continue;
        }
        if (checkOpen(oh(s), date, a, b) === "closed") continue;
        q.push(s);
        snackAssign.set(key, q);
        assignedIds.add(s.placeId ?? label(s));
        placed = true;
        break;
      }
      if (!placed) {
        notes.push({
          kind: sawFull ? "unplaced" : "closed",
          slot: cat,
          message: sawFull
            ? `「${label(s)}」沒有空的${zh}時段，這趟先沒排進去`
            : `「${label(s)}」在這趟每天都不營業，已略過`,
        });
      }
    }
  }

  // 景點：想去程度高（≥2）或有營業時間限制的口袋名單景點，先鎖定到有開的那天
  const spotAssign = new Map<string, SpotSeed[]>(); // key = date
  const [sw0, sw1] = [10 * 60, 17 * 60];
  const SPOT_CAP_PER_DAY = 4;
  for (const s of sortByScore(
    pocket.filter((p) => p.category === "spot"),
    themeTags,
  )) {
    if (!s.pinned && (s.priority ?? 0) < 2 && oh(s) == null) continue;
    if (taken(s)) continue;
    let placed = false;
    let sawFull = false;
    for (const date of dates) {
      if (!regionOk(s, date)) continue;
      const q = spotAssign.get(date) ?? [];
      if (q.length >= SPOT_CAP_PER_DAY) {
        sawFull = true;
        continue;
      }
      if (checkOpen(oh(s), date, sw0, sw1) === "closed") continue;
      q.push(s);
      spotAssign.set(date, q);
      assignedIds.add(s.placeId ?? label(s));
      placed = true;
      break;
    }
    if (!placed) {
      notes.push({
        kind: sawFull ? "unplaced" : "closed",
        slot: "spot",
        message: sawFull
          ? `「${label(s)}」這幾天景點時段都排滿了，這趟先沒鎖定`
          : `「${label(s)}」在這趟每天都不營業，已略過`,
      });
    }
  }

  return { mealAssign, snackAssign, spotAssign, notes, assignedIds };
}

/** 連鎖店品牌鍵：把分店標記（信義店 / 站前門市 / (二號店) / - Shibuya）以後的字砍掉再正規化。 */
function brandKey(title: string): string {
  let t = title.split(/[·|(（\-–—]| - /)[0].trim();
  t = t.replace(
    /\s*(分?店|門市|旗艦店|本館|新館|[0-9０-９]+號店|branch|store|shop)\s*$/i,
    "",
  );
  return t.toLowerCase().replace(/\s+/g, "");
}

/** 依分數排序的候選清單，pick 後標記已用，一趟不重複；可帶當日時段做營業硬篩。 */
/** 18:00 之後的咖啡 / 甜點 / 景點 / 美容，營業時間不明就不排（夜生活例外：酒吧本來就晚上開） */
const EVENING_KNOWN_OPEN_MIN = 18 * 60;
const EVENING_NEEDS_HOURS: ReadonlySet<Cat> = new Set(["cafe", "dessert", "spot", "beauty"]);

class Picker {
  private used = new Set<string>();
  private brands = new Set<string>();
  private byCat = new Map<Cat, SpotSeed[]>();
  private score = new Map<SpotSeed, number>();

  constructor(spots: SpotSeed[], themeTags: Set<string>) {
    for (const s of spots) {
      const list = this.byCat.get(s.category) ?? [];
      list.push(s);
      this.byCat.set(s.category, list);
      this.score.set(s, scoreCandidate(s, themeTags) + (s.pinned ? 1000 : 0));
    }
    for (const [, list] of this.byCat) {
      list.sort((a, b) => this.score.get(b)! - this.score.get(a)!);
    }
  }

  private keyOf(s: SpotSeed): string {
    return s.placeId ?? `${s.category}:${s.title}`;
  }

  pick(
    cat: Cat,
    slot?: string,
    when?: { date: string; startMin: number; endMin: number },
    geoGuard?: { near: { lat: number; lng: number } | null; maxKm: number },
    regionId?: string,
    /** 嚴格時段：候選的 mealSlots 一定要含 slot（購物用，避免挑到博物館） */
    strictSlot = false,
  ): SpotSeed | undefined {
    const list = this.byCat.get(cat);
    if (!list) return undefined;
    const eveningStrict =
      when != null && when.startMin >= EVENING_KNOWN_OPEN_MIN && EVENING_NEEDS_HOURS.has(cat);
    // 不再「照分數挑第一個」：所有過了硬篩的候選裡，挑「分數 − 距離懲罰」最高的，
    // 避免為了高分的店長途折返（見 travel.ts 的 travelPenalty）
    let best: { s: SpotSeed; v: number; bk: string } | undefined;
    for (const s of list) {
      if (this.used.has(this.keyOf(s))) continue;
      // 轉機城市硬篩（雙向嚴格）：轉機城市的候選只能排進該轉機時段，
      // 轉機時段也只能用該城市的候選 —— 不能把清邁的店排進新加坡，反之亦然
      if (isLayoverRegionId(regionId) || isLayoverRegionId(s.regionId)) {
        if (s.regionId !== regionId) continue;
      }
      // Region 硬篩：候選點標了 regionId 的話，只能排進同一個 Region 涵蓋的日子
      else if (
        regionId !== undefined &&
        s.regionId !== undefined &&
        s.regionId !== regionId
      ) {
        continue;
      }
      if (strictSlot && slot && !s.mealSlots?.includes(slot)) continue;
      if (
        slot &&
        s.mealSlots &&
        s.mealSlots.length > 0 &&
        !s.mealSlots.includes(slot) &&
        !s.mealSlots.includes("anytime")
      ) {
        continue;
      }
      if (when) {
        const open = checkOpen(oh(s), when.date, when.startMin, when.endMin);
        if (open === "closed") continue;
        if (eveningStrict && open !== "open") continue;
      }
      // 地理繞路硬篩：相對前一個有座標的點太遠就跳過（pin 例外）
      if (
        !s.pinned &&
        geoGuard?.near &&
        s.lat != null &&
        s.lng != null &&
        haversineKm(
          [geoGuard.near.lat, geoGuard.near.lng],
          [s.lat, s.lng],
        ) > geoGuard.maxKm
      ) {
        continue;
      }
      // 連鎖店去重：同品牌一趟只排一次（pin 的例外，使用者明確要）
      const bk = brandKey(s.title);
      if (!s.pinned && bk.length >= 2 && this.brands.has(bk)) continue;

      const v =
        this.score.get(s)! -
        (s.pinned || s.lat == null || s.lng == null
          ? 0
          : travelPenalty(geoGuard?.near, { lat: s.lat, lng: s.lng }));
      if (!best || v > best.v) best = { s, v, bk };
    }
    if (!best) return undefined;
    this.used.add(this.keyOf(best.s));
    if (best.bk.length >= 2) this.brands.add(best.bk);
    return best.s;
  }

  /** pre-pass 已指派的口袋名單店，把品牌也記進去，避免 Picker 再挑同連鎖。 */
  reserveBrand(title: string) {
    const bk = brandKey(title);
    if (bk.length >= 2) this.brands.add(bk);
  }

  private assignedBrand = new Map<string, string>();

  /** pre-pass 已指派給某天的店：先標成已用（含同一間店的其他分類候選），當天沒用到再 release */
  markAssigned(s: SpotSeed) {
    const key = this.keyOf(s);
    this.used.add(key);
    const bk = brandKey(s.title);
    if (bk.length >= 2 && !this.brands.has(bk)) {
      this.brands.add(bk);
      this.assignedBrand.set(key, bk);
    }
  }

  /** 當天沒用到的預先指派店，放回候選池給後面幾天 */
  release(s: SpotSeed) {
    const key = this.keyOf(s);
    this.used.delete(key);
    const bk = this.assignedBrand.get(key);
    if (bk) {
      this.brands.delete(bk);
      this.assignedBrand.delete(key);
    }
  }

  /** 同一間店在另一個分類的候選（多分類：咖啡廳也算甜點） */
  twinOf(s: SpotSeed, cat: Cat): SpotSeed | undefined {
    if (!s.placeId) return undefined;
    return this.byCat.get(cat)?.find((x) => x.placeId === s.placeId);
  }

  has(cat: Cat): boolean {
    const list = this.byCat.get(cat);
    if (!list) return false;
    return list.some((s) => !this.used.has(this.keyOf(s)));
  }
}

type PlanCtx = {
  date: string;
  picker: Picker;
  mealAssign: Map<string, SpotSeed>;
  snackAssign: Map<string, SpotSeed[]>;
  spotAssign: Map<string, SpotSeed[]>;
  notes: PlanNote[];
  sort: { n: number };
  out: ItineraryItemDraft[];
  /** 上一個有座標的項目位置（地理繞路硬篩用；會隨排程推進更新） */
  lastCoord: { lat: number; lng: number } | null;
  /** 繞路上限（km）；> 這個距離的候選會被跳過 */
  maxDetourKm: number;
  /** 這天屬於哪個 Region（Phase D）；undefined = 沒有 Region 概念 */
  regionId?: string;
  /** 使用者指定這天想排的類型（空 = 原本的排法） */
  focus: ReadonlySet<FocusType>;
  /** 正在放哪個班次的項目 */
  transportId?: string;
};

const MEALS = [
  { title: "早餐", slot: "breakfast" as MealKey, start: 8 * 60 + 30, dur: 90 },
  { title: "午餐", slot: "lunch" as MealKey, start: 12 * 60, dur: 90 },
  { title: "晚餐", slot: "dinner" as MealKey, start: 18 * 60 + 30, dur: 90 },
] as const;
const LUNCH_START = MEALS[1].start;
const DINNER_START = MEALS[2].start;

const SPOT_DUR = 100;
const SNACK_DUR = 45;

function pushDraft(
  ctx: PlanCtx,
  start: number,
  end: number,
  title: string,
  category: ItineraryCategory,
  extra?: {
    cost?: number | null;
    socialLink?: string | null;
    lat?: number | null;
    lng?: number | null;
    source?: "auto" | "pocket";
    sourcePlaceId?: string | null;
  },
) {
  ctx.out.push({
    date: ctx.date,
    startTime: fromMin(start),
    endTime: fromMin(end),
    durationMinutes: Math.max(1, Math.round(end - start)),
    title,
    category,
    estimatedCost: extra?.cost ?? null,
    socialLink: extra?.socialLink ?? null,
    latitude: extra?.lat ?? null,
    longitude: extra?.lng ?? null,
    sortOrder: ctx.sort.n++,
    source: extra?.source ?? "auto",
    sourcePlaceId: extra?.sourcePlaceId ?? null,
    transportId: ctx.transportId,
  });
  if (extra?.lat != null && extra?.lng != null) {
    ctx.lastCoord = { lat: extra.lat, lng: extra.lng };
  }
}

/** 繞路硬篩的距離上限：繞路容忍值 ×3，且至少 6km（資料稀疏的城市不要太嚴） */
function geoBoundKm(maxDetourKm: number): number {
  return Math.max(6, (maxDetourKm || 2.5) * 3);
}

function seedExtra(s: SpotSeed) {
  return {
    cost: parseCost(s.cost),
    socialLink: s.socialLink ?? null,
    lat: s.lat ?? null,
    lng: s.lng ?? null,
    source: (s.source ?? (s.tier === 1 ? "pocket" : "auto")) as "auto" | "pocket",
    sourcePlaceId: s.placeId ?? null,
  };
}

type Step = "spot" | "cafe" | "dessert" | "beauty" | "shopping";
const STEP_DUR: Record<Step, number> = {
  spot: 100,
  cafe: 45,
  dessert: 45,
  beauty: 90,
  shopping: 120,
};
/** 放不下時先砍誰：數字越大越先被拿掉（= FOCUS_TYPES 的順序） */
const STEP_PRIORITY: Record<Step, number> = {
  beauty: 1,
  cafe: 2,
  dessert: 3,
  spot: 4,
  shopping: 5,
};

/**
 * 這段空檔的「食譜」：依時段（上午 / 下午 / 晚上）與使用者選的類型決定要排哪些項目、什麼順序。
 * 都沒選類型時 = 原本的排法：上午「景點 + 咖啡」、下午「(景點) + 咖啡 + 甜點」。
 * 食譜排完剩下的時間一律用景點補。
 */
function recipeFor(
  focus: ReadonlySet<FocusType>,
  period: "morning" | "afternoon" | "evening",
  wantSnacks: boolean,
  room: number,
): Step[] {
  if (period === "evening") return [];
  if (period === "morning") {
    if (!wantSnacks) return [];
    // 選了咖啡：早餐後先來一杯（保證上午有 1 間），再去景點；只選景點：上午全排景點
    if (focus.has("cafe")) return ["cafe", "spot"];
    if (focus.has("spot")) return ["spot", "spot"];
    return ["spot", "cafe"];
  }

  // 下午
  const main: Step[] = [];
  const snacks: Step[] = [];
  if (focus.has("beauty")) main.push("beauty");
  if (wantSnacks) {
    if (focus.has("cafe")) snacks.push("cafe", "cafe");
    if (focus.has("dessert")) snacks.push("dessert", "dessert");
    if (!focus.has("cafe") && !focus.has("dessert")) {
      snacks.push(...(focus.has("spot") ? (["cafe"] as Step[]) : (["cafe", "dessert"] as Step[])));
    }
  }
  const shopping: Step[] = focus.has("shopping") ? ["shopping"] : [];

  // 放不下就照優先順序砍（購物 → 景點 → 甜點 → 咖啡 → 美容）
  let chosen = [...main, ...snacks, ...shopping];
  // 每一項都要加上前往的移動時間（估 15 分）
  const total = (xs: Step[]) =>
    xs.reduce((a, x) => a + STEP_DUR[x] + DEFAULT_TRAVEL_BUFFER_MIN, 0);
  while (chosen.length > 0 && total(chosen) > room) {
    let worst = 0;
    for (let i = 1; i < chosen.length; i++) {
      if (STEP_PRIORITY[chosen[i]] >= STEP_PRIORITY[chosen[worst]]) worst = i;
    }
    chosen = chosen.filter((_, i) => i !== worst);
  }
  const has = (x: Step) => chosen.includes(x);
  const keptSnacks = chosen.filter((x) => x === "cafe" || x === "dessert");

  // 時間順序：(景點) → 美容 → 第一份點心 → 購物 → 其餘點心；前面還放得下景點就先排一個
  const ordered: Step[] = [
    ...(has("beauty") ? (["beauty"] as Step[]) : []),
    ...keptSnacks.slice(0, 1),
    ...(has("shopping") ? (["shopping"] as Step[]) : []),
    ...keptSnacks.slice(1),
  ];
  if (room - total(ordered) >= STEP_DUR.spot + DEFAULT_TRAVEL_BUFFER_MIN) {
    ordered.unshift("spot");
  }
  return ordered;
}

/**
 * 把 [gapStart, gapEnd] 這段空檔依食譜填滿（見 recipeFor），剩下的時間用景點補。
 * 咖啡 / 甜點找不到店用通用佔位；美容 / 購物找不到就跳過並提醒（不塞空殼）。
 * 回傳是否真的放進了點心（給外層計數，每天最多 maxSnackSets 組）。
 */
function fillGap(
  ctx: PlanCtx,
  gapStart: number,
  gapEnd: number,
  wantSnacks: boolean,
): boolean {
  const period =
    gapStart < LUNCH_START ? "morning" : gapStart < DINNER_START ? "afternoon" : "evening";
  let c = gapStart;
  const room = () => gapEnd - c;
  const guard = () => ({ near: ctx.lastCoord, maxKm: geoBoundKm(ctx.maxDetourKm) });

  /** 換天 pre-pass 指派給今天的口袋名單店：挑離目前位置最近的那間（不是照指派順序） */
  const takeNearest = (q: SpotSeed[] | undefined): SpotSeed | undefined => {
    if (!q || q.length === 0) return undefined;
    let bi = 0;
    let bv = Infinity;
    q.forEach((s, i) => {
      const v =
        s.lat != null && s.lng != null
          ? travelPenalty(ctx.lastCoord, { lat: s.lat, lng: s.lng }) +
            travelBufferMin(ctx.lastCoord, { lat: s.lat, lng: s.lng }) / 100
          : 0;
      if (v < bv) {
        bv = v;
        bi = i;
      }
    });
    return q.splice(bi, 1)[0];
  };

  /** 先走到那裡（移動緩衝），再開始這一項；放得下至少 minDur 才排 */
  const placeAt = (
    s: SpotSeed | undefined,
    dur: number,
    minDur: number,
    title: string,
    category: ItineraryCategory,
  ): boolean => {
    const buf = travelBufferMin(
      ctx.lastCoord,
      s?.lat != null && s?.lng != null ? { lat: s.lat, lng: s.lng } : null,
    );
    const start = c + buf;
    if (gapEnd - start < minDur) return false;
    const end = start + Math.min(dur, gapEnd - start);
    pushDraft(ctx, start, end, title, category, s ? seedExtra(s) : undefined);
    c = end;
    return true;
  };

  const placeSpot = (): boolean => {
    if (room() < 45 + 10) return false;
    // 先放 pre-pass 鎖定到今天的口袋名單景點
    const preQ = ctx.spotAssign.get(ctx.date);
    if (preQ && preQ.length > 0) {
      const s = takeNearest(preQ)!;
      if (!placeAt(s, s.durationMinutes ?? SPOT_DUR, 45, s.title, "spot")) {
        preQ.unshift(s);
        return false;
      }
      return true;
    }
    if (!ctx.picker.has("spot")) return false;
    // slot = sightseeing：只標了 shopping 的網路購物候選不會被當一般景點用
    const s = ctx.picker.pick(
      "spot",
      "sightseeing",
      { date: ctx.date, startMin: c, endMin: c + SPOT_DUR },
      guard(),
      ctx.regionId,
    );
    if (!s) return false;
    return placeAt(s, s.durationMinutes ?? SPOT_DUR, 45, s.title, "spot");
  };

  const placeSnack = (
    cat: "cafe" | "dessert",
    slot: string,
    fallbackTitle: string,
    category: ItineraryCategory,
  ): boolean => {
    if (room() < SNACK_DUR + 10) return false;
    const preQ = ctx.snackAssign.get(`${ctx.date}#${cat}`);
    // 多分類：今天被預先指派到「另一種點心」、但也算這一種的店（例：咖啡廳也算甜點），這裡也能用
    const other = ctx.snackAssign.get(`${ctx.date}#${cat === "cafe" ? "dessert" : "cafe"}`);
    const twinQ = (other ?? []).filter((x) => ctx.picker.twinOf(x, cat));
    const twinPick = !(preQ && preQ.length > 0) && twinQ.length > 0 ? takeNearest(twinQ) : undefined;
    if (twinPick && other) other.splice(other.indexOf(twinPick), 1);
    const s =
      preQ && preQ.length > 0
        ? takeNearest(preQ)
        : twinPick
          ? twinPick
          : ctx.picker.pick(
            cat,
            slot,
            { date: ctx.date, startMin: c, endMin: c + SNACK_DUR },
            guard(),
            ctx.regionId,
          );
    return placeAt(s, SNACK_DUR, 30, s ? s.title : fallbackTitle, category);
  };

  const placeFocus = (kind: "beauty" | "shopping"): boolean => {
    const dur = STEP_DUR[kind];
    if (room() < Math.min(dur, 60)) return false;
    const s =
      kind === "beauty"
        ? ctx.picker.pick(
            "beauty",
            "beauty",
            { date: ctx.date, startMin: c, endMin: c + dur },
            guard(),
            ctx.regionId,
          )
        : ctx.picker.pick(
            "spot",
            "shopping",
            { date: ctx.date, startMin: c, endMin: c + dur },
            guard(),
            ctx.regionId,
            true,
          );
    if (!s) {
      ctx.notes.push({
        kind: "info",
        date: ctx.date,
        message:
          kind === "beauty"
            ? "這天附近找不到營業中的按摩 / 美容店，先跳過（可以把想去的店加進口袋名單）。"
            : "這天附近找不到適合逛街的商場 / 市集，先跳過（可以把想去的店加進口袋名單）。",
      });
      return false;
    }
    return placeAt(s, s.durationMinutes ?? dur, 60, s.title, kind === "beauty" ? "beauty" : "spot");
  };

  let snacksPlaced = false;
  for (const step of recipeFor(ctx.focus, period, wantSnacks, room())) {
    if (step === "spot") placeSpot();
    else if (step === "cafe") {
      if (placeSnack("cafe", "coffee_break", "咖啡時間", "cafe")) snacksPlaced = true;
    } else if (step === "dessert") {
      if (placeSnack("dessert", "afternoon_tea", "甜點時間", "dessert")) snacksPlaced = true;
    } else placeFocus(step);
  }
  while (placeSpot()) {
    /* 用剩下的景點把空檔補滿 */
  }
  return snacksPlaced;
}

const NIGHT_START = 20 * 60; // 晚餐 18:30–20:00 之後
const DAY_LAST_MIN = 23 * 60 + 59;
export const EARLY_FLIGHT_MIN = 11 * 60; // 隔天這之前起飛 → 前一晚不排夜生活

/**
 * 夜生活：晚餐後從 start 開始排。light = 1 間（先找酒吧，沒有就找深夜咖啡）；
 * owl = 再加 1 間（先找夜店，沒有就再一間酒吧），排到 23:59。
 * 只挑「營業時間不明（酒吧類本來就晚上開）或確定開著」的店；都找不到就不排、給提醒，不塞空殼。
 */
function planNight(ctx: PlanCtx, start: number, mode: "light" | "owl") {
  const guard = () => ({ near: ctx.lastCoord, maxKm: geoBoundKm(ctx.maxDetourKm) });
  const pickNight = (slot: string, from: number, to: number) =>
    ctx.picker.pick(
      "nightlife",
      slot,
      { date: ctx.date, startMin: from, endMin: to },
      guard(),
      ctx.regionId,
    );
  let c = start;

  const firstEnd = Math.min(DAY_LAST_MIN, c + 120);
  const first =
    pickNight("bar", c, firstEnd) ??
    pickNight("late_night", c, firstEnd) ??
    ctx.picker.pick(
      "cafe",
      "late_night",
      { date: ctx.date, startMin: c, endMin: Math.min(DAY_LAST_MIN, c + 90) },
      guard(),
      ctx.regionId,
    );
  if (!first) {
    ctx.notes.push({
      kind: "info",
      date: ctx.date,
      message:
        "這晚附近找不到確定營業到深夜的酒吧 / 咖啡廳，夜生活先不排（可從口袋名單加）。",
    });
    return;
  }
  c += travelBufferMin(ctx.lastCoord, first.lat != null && first.lng != null ? { lat: first.lat, lng: first.lng } : null);
  const d1 = Math.min(first.durationMinutes ?? 120, DAY_LAST_MIN - c);
  pushDraft(
    ctx,
    c,
    c + d1,
    first.title,
    first.category === "cafe" ? "cafe" : "nightlife",
    seedExtra(first),
  );
  c += d1;

  if (mode !== "owl" || DAY_LAST_MIN - c < 60) return;
  const second =
    pickNight("club", c + 15, DAY_LAST_MIN) ?? pickNight("late_night", c + 15, DAY_LAST_MIN);
  if (second) {
    c += travelBufferMin(
      ctx.lastCoord,
      second.lat != null && second.lng != null ? { lat: second.lat, lng: second.lng } : null,
    ); // 換場
    if (DAY_LAST_MIN - c >= 45) {
      pushDraft(ctx, c, DAY_LAST_MIN, second.title, "nightlife", seedExtra(second));
    }
  }
}

/**
 * 排一天：正餐固定時段（落在時間窗內才排）+ 空檔穿插點心與景點。
 * maxSnackSets：最多幾組「咖啡 + 甜點」（整天 2 組；轉機小旅行時間短，1 組就好，其餘排景點）。
 * mealShiftMin：正餐開始時間最多可往後挪幾分鐘來塞進時間窗（整天 0 = 固定時段；
 * 轉機小旅行 60，例如 12:30 才進市區，午餐就從 12:30 開始，而不是整段沒有正餐）。
 */
function planDay(
  ctx: PlanCtx,
  windowStart: number,
  windowEnd: number,
  maxSnackSets = 2,
  mealShiftMin = 0,
) {
  if (windowEnd - windowStart < 45) return;

  const fitting = MEALS.map((m) => {
    let start = m.start;
    // 往後挪：時間窗開始得晚一點，正餐跟著延後（≤ mealShiftMin）
    if (start < windowStart && windowStart - start <= mealShiftMin) start = windowStart;
    // 往前挪（只在允許彈性時，例如轉機清晨 06:50 進市區）：一進市區就先吃早餐，
    // 不要空等到 08:30、也不要先喝咖啡再吃早餐
    if (
      mealShiftMin > 0 &&
      m.slot === "breakfast" &&
      start > windowStart &&
      windowStart >= 6 * 60
    ) {
      start = windowStart;
    }
    return { ...m, start };
  }).filter((m) => m.start >= windowStart && m.start + m.dur <= windowEnd);

  let prev = windowStart;
  let snackSets = 0;

  for (const meal of fitting) {
    if (meal.start > prev) {
      // 早餐之前不排點心（先喝咖啡再吃早餐不合常理）
      const wantSnacks =
        meal.slot !== "breakfast" &&
        snackSets < maxSnackSets &&
        prev < DINNER_START;
      // 正餐前預留移動時間，前一段不要排到剛好 12:00 才結束
      if (fillGap(ctx, prev, meal.start - DEFAULT_TRAVEL_BUFFER_MIN, wantSnacks)) {
        snackSets++;
      }
    }
    // 先看換天 pre-pass 的指派，再看即時候選（帶當日營業硬篩），都沒有才排通用餐別
    const pre = ctx.mealAssign.get(`${ctx.date}#${meal.slot}`);
    if (pre) ctx.mealAssign.delete(`${ctx.date}#${meal.slot}`);
    const r =
      pre ??
      ctx.picker.pick(
        "dining",
        meal.slot,
        {
          date: ctx.date,
          startMin: meal.start,
          endMin: meal.start + meal.dur,
        },
        { near: ctx.lastCoord, maxKm: geoBoundKm(ctx.maxDetourKm) },
        ctx.regionId,
      );
    if (r) {
      pushDraft(
        ctx,
        meal.start,
        meal.start + meal.dur,
        `${meal.title} · ${r.title}`,
        "dining",
        seedExtra(r),
      );
    } else {
      pushDraft(ctx, meal.start, meal.start + meal.dur, meal.title, "dining");
    }
    prev = meal.start + meal.dur;
  }

  if (windowEnd - prev >= 45) {
    const wantSnacks = snackSets < maxSnackSets && prev < DINNER_START;
    fillGap(ctx, prev, windowEnd, wantSnacks);
  }
}

/** 分鐘數 → " · 2h15m"（轉機停留時間標註用） */
function fmtGap(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return ` · ${h ? `${h}h` : ""}${m || !h ? `${m}m` : ""}`;
}

// ── Phase D：把 FlightLeg / TransportLeg 兩種形狀正規化成同一種，
//    讓「出發側」「抵達側」的推項目邏輯可以同時服務航班、Region 銜接、跨行程銜接 ──

type NormLeg = {
  dep: { date: string; min: number } | null;
  arr: { date: string; min: number } | null;
  label: string;
  stopLabel?: string;
};

const MODE_EMOJI: Record<string, string> = {
  flight: "✈️",
  rail: "🚄",
  bus: "🚌",
  ferry: "⛴️",
  car: "🚗",
  other: "🚏",
};

function normalizeLegs(
  legs: (FlightLeg | TransportLeg)[],
  mode: string,
): NormLeg[] {
  const emoji = MODE_EMOJI[mode] ?? "🚏";
  return legs.map((seg) => {
    const s = seg as FlightLeg & TransportLeg;
    const from = s.departAirport ?? s.departPoint ?? "?";
    const to = s.arriveAirport ?? s.arrivePoint ?? "?";
    const ref = s.flightNo ?? s.refNo;
    return {
      dep: splitDateTime(s.departAt),
      arr: splitDateTime(s.arriveAt),
      label: `${emoji} ${from} → ${to}${ref ? ` · ${ref}` : ""}`,
      stopLabel: to,
    };
  });
}

/** 出發側報到時間（第一段的出發時間 − 緩衝）；沒有第一段出發時間就回 null（不套用） */
function computeReportMin(legs: NormLeg[], bufferMin: number): number | null {
  const first = legs[0];
  if (!first?.dep) return null;
  return Math.max(0, first.dep.min - bufferMin);
}

/** 推「報到 + 逐段運具 + 轉乘停留」項目（出發側，可能多段轉乘） */
function pushDepartureLegs(
  ctx: PlanCtx,
  legs: NormLeg[],
  reportMin: number,
  reportLabel: string,
  /** 同日轉乘停留時先問這個（轉機城市小旅行）；回 true 表示已經排好，不再推「轉乘停留」 */
  onStop?: (arrMin: number, depMin: number, stopLabel?: string) => boolean,
) {
  const first = legs[0];
  if (!first?.dep) return;
  pushDraft(ctx, reportMin, Math.min(1439, first.dep.min), reportLabel, "transport");
  for (let i = 0; i < legs.length; i++) {
    const leg = legs[i];
    if (leg.dep) {
      const segEnd = leg.arr && leg.arr.date === leg.dep.date ? leg.arr.min : 1439;
      pushDraft(ctx, leg.dep.min, Math.max(leg.dep.min + 1, segEnd), leg.label, "transport");
    }
    const next = legs[i + 1];
    if (leg.arr && next?.dep && next.dep.date === leg.arr.date && next.dep.min > leg.arr.min) {
      if (onStop?.(leg.arr.min, next.dep.min, leg.stopLabel)) continue;
      pushDraft(
        ctx,
        leg.arr.min,
        next.dep.min,
        `轉乘停留${leg.stopLabel ? ` · ${leg.stopLabel}` : ""}${fmtGap(next.dep.min - leg.arr.min)}`,
        "transport",
      );
    }
  }
}

/** 推「抵達」項目（抵達側，只看最後一段的抵達時間），回傳壓縮後的可用時間起點 */
function pushArrivalLegs(
  ctx: PlanCtx,
  legs: NormLeg[],
  bufferMin: number,
  arriveLabel: string,
): number | null {
  const last = legs[legs.length - 1];
  if (!last?.arr) return null;
  const startAt = Math.min(1439, last.arr.min + bufferMin);
  pushDraft(ctx, Math.max(0, last.arr.min), startAt, arriveLabel, "transport");
  return startAt;
}

/**
 * 一鍵行程排程引擎（純函式）。輸出 { drafts, notes }，不碰 DB。
 * 餐飲 / 咖啡 / 甜點會先從分層候選池（口袋名單 → 精選 → OSM）依加權分數挑，並考慮營業時間；
 * 口袋名單店當天不營業會由 pre-pass 順延到有開的日子（「換天」），都排不進去就記進 notes。
 * 航班連動（支援轉機多航段）：見各分支註解。
 */
export function generateItineraryPlan(input: GenerateInput): ItineraryPlan {
  const { startDate, endDate, destination, flightInfo, spots, options } = input;
  const allDates = eachDate(startDate, endDate);
  if (allDates.length === 0) return { drafts: [], notes: [] };
  // 局部編排：只重排 scopeDates 這個子集；不影響 firstDate/lastDate（航班邏輯要看整趟行程的頭尾）
  const scoped = input.scopeDates
    ? allDates.filter((d) => input.scopeDates!.has(d))
    : allDates;
  // 沒有人在的日子不排
  const emptyDates = scoped.filter((d) => input.dayWindows?.get(d) === null);
  const dates = scoped.filter((d) => !emptyDates.includes(d));
  const emptyNotes: PlanNote[] = emptyDates.map((date) => ({
    kind: "info",
    date,
    message: "這天沒有人在，先不排行程。",
  }));
  if (dates.length === 0) return { drafts: [], notes: emptyNotes };

  const winStart = toMin(options.dayStart);
  const winEnd = toMin(options.dayEnd);
  const themeTags = new Set((input.themeTags ?? []).map((t) => t.toLowerCase()));

  // Region 解析：沒有 regions 時 regionOf 永遠回 undefined（零回歸）
  const regions = input.regions ?? [];
  const regionOf = (date: string): string | undefined =>
    regions.find((r) => date >= r.startDate && date <= r.endDate)?.id;
  const regionLabelOf = (date: string): string =>
    regions.find((r) => date >= r.startDate && date <= r.endDate)?.destination ??
    destination;

  // 轉機城市的口袋名單店不進換天 pre-pass（pre-pass 只認整天的日期，會排錯城市）；
  // 它們仍在 Picker 裡，靠 tier 權重在轉機時段優先被挑中
  const pocket = spots.filter(
    (s) => s.tier === 1 && !isLayoverRegionId(s.regionId),
  );
  const { mealAssign, snackAssign, spotAssign, notes } =
    prePlacePocket(pocket, dates, themeTags, regionOf);
  notes.push(...emptyNotes);

  // 已被 pre-pass 指派的口袋名單店不再進 Picker（避免同店被排兩次）
  // Picker 收全部候選；pre-pass 已指派的先標成已用，當天沒用到會 release 回來（見每天最後）
  const pickerSeeds = spots;
  const spotSeeds = pickerSeeds
    .filter((s) => s.category === "spot")
    .sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  const otherSeeds = pickerSeeds.filter((s) => s.category !== "spot");
  const picker = new Picker([...spotSeeds, ...otherSeeds], themeTags);

  // pre-pass 已指派的口袋名單店：標成已用 + 記品牌，避免 Picker 再挑到同一間 / 同連鎖
  for (const s of mealAssign.values()) picker.markAssigned(s);
  for (const list of snackAssign.values()) for (const s of list) picker.markAssigned(s);
  for (const list of spotAssign.values()) for (const s of list) picker.markAssigned(s);

  const out: ItineraryItemDraft[] = [];
  const outSegs = flightInfo.outbound;
  const inSegs = flightInfo.inbound;
  const planFrom = flightInfo.planFrom;

  const outFirstDep = splitDateTime(outSegs[0]?.departAt);
  const outFinalArr = splitDateTime(outSegs[outSegs.length - 1]?.arriveAt);
  const inFirstDep = splitDateTime(inSegs[0]?.departAt);

  const firstDate = allDates[0];
  const lastDate = allDates[allDates.length - 1];

  // ── 轉機城市小旅行 ────────────────────────────────────────────────
  // 同日轉機停留夠久時：入境 → 市區排餐飲 / 景點 → 回機場報到。
  // 用獨立的子 ctx（regionId = layover:XXX、起點 = 城市中心、清空換天指派），
  // 共用 out / sort / picker，所以時間軸、排序、已用過的店都接得起來。
  const layoverByIata = new Map(
    (options.layoverTrips === false ? [] : input.layovers ?? []).map((l) => [
      l.iata,
      l,
    ]),
  );
  const tryLayoverTrip = (
    ctx: PlanCtx,
    arrMin: number,
    depMin: number,
    stopLabel?: string,
  ): boolean => {
    const iata = iataOf(stopLabel);
    const lay = iata ? layoverByIata.get(iata) : undefined;
    if (!lay) return false;
    const cityStart = arrMin + LAYOVER_ENTRY_MIN;
    const cityEnd = depMin - LAYOVER_RETURN_MIN;
    if (cityEnd - cityStart < LAYOVER_MIN_USABLE) return false;

    pushDraft(
      ctx,
      arrMin,
      cityStart,
      `🛬 抵達${lay.airportName}（${lay.iata}）· 入境 → ${lay.city}市區`,
      "transport",
    );
    const sub: PlanCtx = {
      ...ctx,
      regionId: lay.regionId,
      lastCoord: lay.center,
      mealAssign: new Map(),
      snackAssign: new Map(),
      spotAssign: new Map(),
      // 轉機小旅行用預設排法，不套使用者為整趟 / 當天選的類型
      focus: new Set(),
    };
    planDay(sub, cityStart, cityEnd, 1, 60);
    pushDraft(
      ctx,
      cityEnd,
      depMin,
      `${lay.city}市區 → ${lay.airportName} · 報到轉機`,
      "transport",
    );
    notes.push({
      kind: "info",
      date: ctx.date,
      message: `${lay.city}轉機停留${fmtGap(depMin - arrMin).replace(" · ", " ")}，排了一段市區小旅行（${fromMin(cityStart)}–${fromMin(cityEnd)}）。出關前請確認簽證 / 入境規定，以及行李是否直掛。`,
    });
    return true;
  };

  // ── Phase D：Region / 跨行程銜接交通索引 ──────────────────────────
  // 跟上面 flight_info（outSegs/inSegs）完全並行、互不干擾；沒有 trip_transports
  // 資料的行程（今天所有既有行程）這段永遠是空陣列，等於沒有這段程式碼。
  type IndexedTransport = {
    id?: string;
    legs: NormLeg[];
    mode: string;
    fromRegionId?: string;
    toRegionId?: string;
  };
  const departuresByDate = new Map<string, IndexedTransport[]>();
  const arrivalsByDate = new Map<string, IndexedTransport[]>();
  const fusedByDate = new Map<string, IndexedTransport[]>(); // internal 且同日出發抵達

  for (const t of input.transports ?? []) {
    const legs = normalizeLegs(t.legs, t.mode);
    const dep = legs[0]?.dep ?? null;
    const arr = legs[legs.length - 1]?.arr ?? null;
    const sameDayInternal = t.direction === "internal" && dep && arr && dep.date === arr.date;

    if (sameDayInternal && dep) {
      const list = fusedByDate.get(dep.date) ?? [];
      list.push({
        id: t.id,
        legs,
        mode: t.mode,
        fromRegionId: t.fromRegionId,
        toRegionId: t.toRegionId,
      });
      fusedByDate.set(dep.date, list);
      continue;
    }
    if (t.direction !== "arriving" && dep) {
      const list = departuresByDate.get(dep.date) ?? [];
      list.push({ id: t.id, legs, mode: t.mode });
      departuresByDate.set(dep.date, list);
    }
    if (t.direction !== "departing" && arr) {
      const list = arrivalsByDate.get(arr.date) ?? [];
      list.push({ id: t.id, legs, mode: t.mode });
      arrivalsByDate.set(arr.date, list);
    }
  }

  /** 同一天換城市：候選改用那個城市的，附近搜尋從市中心重新開始；換天指派只屬於當天原本的城市 */
  const switchRegion = (ctx: PlanCtx, regionId: string | undefined) => {
    if (regionId === undefined || regionId === ctx.regionId) return;
    ctx.regionId = regionId;
    ctx.lastCoord = regions.find((r) => r.id === regionId)?.center ?? null;
    const own = regionId === regionOf(ctx.date);
    ctx.mealAssign = own ? mealAssign : new Map();
    ctx.snackAssign = own ? snackAssign : new Map();
    ctx.spotAssign = own ? spotAssign : new Map();
  };

  for (const date of dates) {
    // 單日錨點覆寫：有指定的話，這天的繞路篩選中心從這個座標開始（而不是飄的 null）
    const anchor = input.dayAnchors?.get(date);
    const dayRegionId = regionOf(date);
    const ctx: PlanCtx = {
      date,
      picker,
      mealAssign,
      snackAssign,
      spotAssign,
      notes,
      sort: { n: 0 },
      out,
      lastCoord: anchor ? { lat: anchor.lat, lng: anchor.lng } : null,
      maxDetourKm: options.maxDetourKm ?? 2.5,
      regionId: dayRegionId,
      focus: focusForDate(options, date),
    };

    // 多人行程：第一個人到之前、最後一個人離開之後不排
    const group = input.dayWindows?.get(date);
    let s = Math.max(winStart, Math.min(1439, group?.start ?? 0));
    let e = Math.min(winEnd, Math.max(0, group?.end ?? 1439));

    if (planFrom === "origin" && date === firstDate && outFirstDep) {
      const report = Math.max(0, outFirstDep.min - options.checkinBufferMin);
      const originAp = outSegs[0]?.departAirport;
      pushDraft(
        ctx,
        report,
        Math.min(1439, outFirstDep.min),
        `前往機場報到${originAp ? `（${originAp}）` : ""}`,
        "transport",
      );

      for (let i = 0; i < outSegs.length; i++) {
        const seg = outSegs[i];
        const d = splitDateTime(seg.departAt);
        const a = splitDateTime(seg.arriveAt);
        const lbl = `${seg.departAirport ?? "?"} → ${seg.arriveAirport ?? "?"}${
          seg.flightNo ? ` · ${seg.flightNo}` : ""
        }`;
        if (d) {
          const segEnd = a && a.date === d.date ? a.min : 1439;
          pushDraft(ctx, d.min, Math.max(d.min + 1, segEnd), lbl, "transport");
        }
        const next = outSegs[i + 1];
        const nd = next ? splitDateTime(next.departAt) : null;
        if (
          a &&
          nd &&
          nd.date === a.date &&
          nd.min > a.min &&
          !tryLayoverTrip(ctx, a.min, nd.min, seg.arriveAirport)
        ) {
          pushDraft(
            ctx,
            a.min,
            nd.min,
            `轉機停留${seg.arriveAirport ? ` · ${seg.arriveAirport}` : ""}${fmtGap(
              nd.min - a.min,
            )}`,
            "transport",
          );
        }
      }

      if (outFinalArr && outFinalArr.date === firstDate) {
        s = Math.max(
          s,
          Math.min(1439, outFinalArr.min + options.airportBufferMin),
        );
      } else {
        s = e;
      }
    } else if (outFinalArr && date === outFinalArr.date && outFinalArr.min < winEnd) {
      // 抵達當天若有同日長轉機（例：清晨到新加坡、下午飛清邁），先排轉機城市小旅行，
      // 再接下一段航班；沒有的話跟以前一樣，只從最後抵達開始算
      const legs = normalizeLegs(outSegs, "flight");
      for (let i = 0; i < legs.length - 1; i++) {
        const leg = legs[i];
        const next = legs[i + 1];
        if (
          leg.arr?.date === date &&
          next.dep?.date === date &&
          next.dep.min > leg.arr.min &&
          tryLayoverTrip(ctx, leg.arr.min, next.dep.min, leg.stopLabel)
        ) {
          const segEnd =
            next.arr && next.arr.date === date ? next.arr.min : 1439;
          pushDraft(
            ctx,
            next.dep.min,
            Math.max(next.dep.min + 1, segEnd),
            next.label,
            "transport",
          );
        }
      }
      const cityStart = pushArrivalLegs(
        ctx,
        normalizeLegs(outSegs, "flight"),
        options.airportBufferMin,
        `抵達 ${destination}，機場 → 市區`,
      );
      if (cityStart != null) s = Math.max(s, cityStart);
    }

    // ── Phase D：Region / 跨行程銜接的「抵達」──跟上面 flight_info 並行，互不干擾 ──
    for (const t of arrivalsByDate.get(date) ?? []) {
      ctx.transportId = t.id;
      const cityStart = pushArrivalLegs(
        ctx,
        t.legs,
        transportBuffers(t.mode, options).arrive,
        `${MODE_EMOJI[t.mode] ?? "🚏"} 抵達 ${regionLabelOf(date)}`,
      );
      ctx.transportId = undefined;
      if (cityStart != null) s = Math.max(s, cityStart);
    }

    // ── Phase D：同日出發又抵達的內部銜接（例如早上搭新幹線去湯澤、傍晚回東京）──
    // 出發前的時間排「出發城市」、抵達後排「抵達城市」；一天可以有多段（當天來回）。
    const fused = [...(fusedByDate.get(date) ?? [])].sort(
      (a, b) => (a.legs[0]?.dep?.min ?? 0) - (b.legs[0]?.dep?.min ?? 0),
    );
    for (const t of fused) {
      const buf = transportBuffers(t.mode, options);
      const report = computeReportMin(t.legs, buf.board);
      if (report == null) continue;
      switchRegion(ctx, t.fromRegionId);
      planDay(ctx, s, Math.min(e, report), 2, s > winStart ? 60 : 0);
      ctx.transportId = t.id;
      pushDepartureLegs(ctx, t.legs, report, `${MODE_EMOJI[t.mode] ?? "🚏"} 前往下一站`);
      ctx.transportId = undefined;
      const last = t.legs[t.legs.length - 1];
      s = last?.arr
        ? Math.max(s, Math.min(1439, last.arr.min + buf.arrive))
        : e;
      switchRegion(ctx, t.toRegionId);
    }

    // 既有：inbound（回真正的家）──改用共用的 pushDepartureLegs，順便修掉「回程沒處理轉機」的既有 bug
    let departLegs: NormLeg[] | null = null;
    let departReport: number | null = null;
    if (inFirstDep && date === lastDate) {
      const legs = normalizeLegs(inSegs, "flight");
      const report = computeReportMin(legs, options.checkinBufferMin);
      if (report != null) {
        e = Math.min(e, report);
        departLegs = legs;
        departReport = report;
      }
    }

    // ── Phase D：Region / 跨行程銜接的「出發」──晚點（planDay 之後）再實際推項目，
    // 順序才會跟一天的時間軸一致（沿用既有 inbound 的做法：先算壓縮量，最後才 push）。
    const transportDepartures: { id?: string; legs: NormLeg[]; report: number; label: string }[] = [];
    for (const t of departuresByDate.get(date) ?? []) {
      const report = computeReportMin(t.legs, transportBuffers(t.mode, options).board);
      if (report == null) continue;
      e = Math.min(e, report);
      transportDepartures.push({
        id: t.id,
        legs: t.legs,
        report,
        label: `${MODE_EMOJI[t.mode] ?? "🚏"} 前往下一站`,
      });
    }

    if (s > e) {
      notes.push({
        kind: "info",
        date,
        message: "這天扣掉抵達、離開或轉乘的時間後太趕，沒有安排其他行程。",
      });
      s = e;
    }

    // 夜生活：這天時間窗至少到晚餐結束、沒有要離開、隔天也不是一早的班機，
    // 就把白天行程收在晚餐，之後改排酒吧 / 夜店
    const nightMode = ctx.focus.has("nightlife")
      ? options.nightlife === "owl"
        ? "owl"
        : "light"
      : "off";
    const nextDate = allDates[allDates.indexOf(date) + 1];
    const earlyFlightNext =
      group?.earlyLeaveNext ||
      (inFirstDep != null &&
        nextDate === inFirstDep.date &&
        inFirstDep.min < EARLY_FLIGHT_MIN);
    const doNight =
      nightMode !== "off" &&
      !departLegs &&
      !group?.allLeave &&
      transportDepartures.length === 0 &&
      !earlyFlightNext &&
      e >= NIGHT_START;
    if (doNight) {
      if (s < NIGHT_START) planDay(ctx, s, NIGHT_START, 2, fused.length > 0 ? 60 : 0);
      planNight(ctx, Math.max(s, NIGHT_START), nightMode);
    } else {
      if (nightMode !== "off" && earlyFlightNext) {
        notes.push({
          kind: "info",
          date,
          message: "隔天一早要搭飛機，這晚先不排夜生活，早點休息。",
        });
      }
      planDay(ctx, s, e, 2, fused.length > 0 ? 60 : 0);
    }

    if (departLegs && departReport != null) {
      pushDepartureLegs(
        ctx,
        departLegs,
        departReport,
        `市區 → 機場，準備登機（${destination}）`,
        (arrMin, depMin, stop) => tryLayoverTrip(ctx, arrMin, depMin, stop),
      );
    }
    for (const d of transportDepartures) {
      ctx.transportId = d.id;
      pushDepartureLegs(ctx, d.legs, d.report, d.label);
      ctx.transportId = undefined;
    }

    // 預先指派給今天、卻沒排進去的口袋名單店（例如那天選了別的類型、時間不夠）→ 放回候選池給後面幾天
    for (const k of [`${date}#cafe`, `${date}#dessert`]) {
      for (const x of snackAssign.get(k) ?? []) picker.release(x);
      snackAssign.delete(k);
    }
    for (const x of spotAssign.get(date) ?? []) picker.release(x);
    spotAssign.delete(date);
    for (const slot of ["breakfast", "lunch", "dinner"]) {
      const x = mealAssign.get(`${date}#${slot}`);
      if (x) picker.release(x);
      mealAssign.delete(`${date}#${slot}`);
    }
  }

  // 收尾：正餐用了幾個通用時段（有口袋名單餐廳可挑時才提醒）
  const pocketDiningCount = pocket.filter((p) => p.category === "dining").length;
  const genericMeals = out.filter(
    (d) => d.category === "dining" && d.source === "auto",
  ).length;
  if (pocketDiningCount > 0 && genericMeals > 0) {
    notes.push({
      kind: "generic_meal",
      message: `有 ${genericMeals} 個正餐時段沒排到口袋名單餐廳，用了通用時段（可再手動換）`,
    });
  }

  return { drafts: out, notes };
}
