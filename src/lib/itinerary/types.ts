import type { DayWindow } from "@/lib/trip-members";
import type {
  FlightInfo,
  ItineraryCategory,
  TransportDirection,
  TransportLeg,
  TransportMode,
} from "@/lib/types";

/** 精選 / OSM / 口袋名單的候選種子資料 */
export type SpotSeed = {
  title: string;
  category: Extract<
    ItineraryCategory,
    "spot" | "cafe" | "dessert" | "dining" | "nightlife" | "beauty"
  >;
  lat?: number;
  lng?: number;
  socialLink?: string;
  /** 單值或區間字串（例："800-1200"）；區間會取平均 */
  cost?: number | string;
  /** 建議停留分鐘數 */
  durationMinutes?: number;
  /** 熱度分數，越大越前面 */
  popularity?: number;

  // ── Phase 8：口袋名單分層排程 ──────────────────────────
  /** 來源層級：1 口袋名單 / 0.5 精選 / 0.25 OSM（未給預設 0.5） */
  tier?: number;
  /** 對應的 saved_places.id（口袋名單來源才有） */
  placeId?: string;
  /** 適合時段：breakfast/lunch/dinner/afternoon_tea/coffee_break/anytime */
  mealSlots?: string[];
  /** 想去程度 0–3 */
  priority?: number;
  /** 擁有者自評 1–5 */
  userRating?: number;
  /** 標籤（tagMatch 用） */
  tags?: string[];
  /** 收藏者顯示名稱 */
  ownerName?: string;
  /** 營業時間（P3 硬篩用），結構見 lib/places/types.ts 的 OpeningHours */
  openingHours?: unknown;
  /** 寫進 itinerary_items.source */
  source?: "pocket" | "auto";
  /** 來自哪個自訂清單（摘要用） */
  listId?: string;
  listTitle?: string;
  /** trip_place_prefs：這趟強制排入 */
  pinned?: boolean;
  /** trip_place_prefs：這趟加權 */
  bumped?: boolean;
  /**
   * Phase D：這個候選點屬於哪個 Region（trip_regions.id）。undefined = 沒有 Region
   * 概念的一般候選（今天的行為）；設定了的話，只有該 Region 涵蓋的日期才會被排入，
   * 避免東京的候選被排到名古屋那幾天。
   */
  regionId?: string;
};

/** 排程摘要 / fallback 說明（P3） */
export type PlanNote = {
  kind:
    | "moved"
    | "closed"
    | "generic_meal"
    | "generic_spot"
    | "unplaced"
    | "info";
  date?: string;
  /** breakfast | lunch | dinner | coffee | dessert | spot */
  slot?: string;
  message: string;
};

export type ItineraryPlan = {
  drafts: ItineraryItemDraft[];
  notes: PlanNote[];
};

export type SpotSource = "curated" | "osm" | "none";

/** 排程引擎輸出的單筆草稿（尚未寫入 DB） */
export type ItineraryItemDraft = {
  date: string; // YYYY-MM-DD
  startTime: string; // HH:mm
  endTime: string; // HH:mm
  durationMinutes: number;
  title: string;
  category: ItineraryCategory;
  estimatedCost: number | null;
  socialLink: string | null;
  latitude: number | null;
  longitude: number | null;
  sortOrder: number;
  /** 'pocket' = 來自口袋名單；預設 'auto' */
  source?: "auto" | "pocket";
  sourcePlaceId?: string | null;
  /** 由哪個班次（ResolvedTransport.id）產生；寫入前會換成 linked-transport 的統一格式 */
  transportId?: string;
};

export type GenerateOptions = {
  /** 每日最早開始（HH:mm） */
  dayStart: string;
  /** 每日最晚結束（HH:mm） */
  dayEnd: string;
  /** 抵達後機場 → 市區緩衝（分鐘） */
  airportBufferMin: number;
  /** 起飛前登機緩衝（分鐘） */
  checkinBufferMin: number;
  /** replace：清掉已排日期項目重排；fill：只補目前沒有任何項目的日子 */
  mode: "replace" | "fill";
  /** 是否把「已造訪」的口袋名單店也排進去（預設 false） */
  includeVisited: boolean;
  /** 口袋名單不足時，可否讓最愛店家間隔重複排（預設 false，P4 才實作間隔規則） */
  allowRevisit: boolean;
  /** 餐飲點相對當天路線可繞路上限（km）（P3 fallback 用） */
  maxDetourKm: number;
  /**
   * 只參考這些自訂清單的口袋名單（空 / undefined = 全部）。
   * 由 Server Action 讀取後傳給 getCandidatePlaces；純函式引擎本身不使用。
   */
  selectedListIds?: string[];
  /**
   * 爆量預選：只參考這些口袋名單店 id（空 / undefined = 全部）。
   * 同樣只在 Server Action 層使用。
   */
  selectedPlaceIds?: string[];
  /**
   * 局部編排範圍（Phase 9 / Itinerary v3）：只重排/清除這些日期，undefined = 整趟行程
   * （今天的行為）。不連續的天也可以（例如只選第 2、7 天）。
   */
  scopeDates?: string[];
  /**
   * 單日錨點覆寫（Phase 9）：這幾天排程時，候選點以這個地標為圓心去找
   * （只影響繞路篩選中心，不影響候選查詢用的目的地字串）。
   * Server Action 會把 label 地理編碼後存進 trip_day_plans，之後的重排會自動沿用。
   */
  dayAnchors?: { date: string; label: string }[];
  /**
   * 轉機城市小旅行：同一天的轉機停留夠久（扣掉入境 / 回機場後可用 ≥ 3 小時）時，
   * 在轉機城市排餐飲 / 景點。undefined 視同 true（預設開）。
   */
  layoverTrips?: boolean;
  /**
   * 夜生活：off = 不排（預設）；light = 晚餐後一間酒吧 / 深夜咖啡（20:00 起約 2 小時）；
   * owl = 再加一間夜店 / live bar，排到 23:59。隔天一早要搭飛機的晚上不排。
   */
  nightlife?: NightlifeMode;
  /**
   * 使用者想排的行程類型（最優先）：all = 整趟每天都套用；byDate = 指定某幾天（優先於 all）。
   * 選了的類型會先保留時段，店家先從口袋名單挑，沒有才用網路推薦（Wikivoyage / OSM）。
   * 都沒選 = 原本的排法。夜生活的強度看 nightlife（light / owl）。
   */
  focus?: { all?: FocusType[]; byDate?: Record<string, FocusType[]> };
};

export type NightlifeMode = "off" | "light" | "owl";

/** 使用者可以指定「這天想排」的類型；順序 = 放不下時的優先順序 */
export const FOCUS_TYPES = [
  "beauty",
  "cafe",
  "dessert",
  "spot",
  "shopping",
  "nightlife",
] as const;
export type FocusType = (typeof FOCUS_TYPES)[number];

export const FOCUS_META: Record<FocusType, { emoji: string; label: string }> = {
  beauty: { emoji: "💆", label: "美容" },
  cafe: { emoji: "☕", label: "咖啡" },
  dessert: { emoji: "🍰", label: "甜點" },
  spot: { emoji: "📍", label: "景點" },
  shopping: { emoji: "🛍️", label: "購物" },
  nightlife: { emoji: "🍸", label: "夜生活" },
};

/** 某天實際要套用的類型（byDate 優先，其次 all；舊版只開 nightlife 的行為視為每天都選夜生活） */
export function focusForDate(
  options: GenerateOptions,
  date: string,
): Set<FocusType> {
  const list = options.focus?.byDate?.[date] ?? options.focus?.all ?? [];
  const set = new Set<FocusType>(list);
  if (!options.focus && (options.nightlife === "light" || options.nightlife === "owl")) {
    set.add("nightlife");
  }
  return set;
}

/** 已解析好座標的單日錨點（純函式引擎用；由 Server Action 從 trip_day_plans 組好傳入） */
export type ResolvedDayAnchor = { lat: number; lng: number };

/** 行程的區域／基地分段（純函式引擎用；由 Server Action 從 trip_regions 組好傳入） */
export type RegionContext = {
  /** 同一個城市的多段共用同一個 id（東京 → 湯澤 → 東京，兩段東京吃同一批候選、不重複排） */
  id: string;
  /** 候選查詢用的目的地字串（= trip_regions.city） */
  destination: string;
  /** 城市中心座標：同一天換城市後，從這裡開始找附近的店 */
  center?: { lat: number; lng: number } | null;
  startDate: string;
  endDate: string;
};

/**
 * Region / 跨行程銜接交通（純函式引擎用；由 Server Action 從 trip_transports 組好傳入）。
 * internal：同一趟行程內的區域銜接，出發／抵達側都在這趟行程裡，各自套用。
 * departing：這趟行程在這裡結束，只套用出發側（抵達側是下一段行程自己的 arriving 記錄）。
 * arriving：這趟行程從這裡開始，只套用抵達側。
 */
export type ResolvedTransport = {
  id?: string;
  direction: TransportDirection;
  mode: TransportMode;
  legs: TransportLeg[];
  /** 出發 / 抵達城市（RegionContext.id）；同日移動時，出發前排出發城市、抵達後排抵達城市 */
  fromRegionId?: string;
  toRegionId?: string;
};

/** 各種交通工具要提早多久到、抵達後多久能開始玩（分鐘）；飛機沿用使用者設定的機場緩衝 */
export function transportBuffers(
  mode: string,
  options: Pick<GenerateOptions, "checkinBufferMin" | "airportBufferMin">,
): { board: number; arrive: number } {
  switch (mode) {
    case "flight":
      return { board: options.checkinBufferMin, arrive: options.airportBufferMin };
    case "ferry":
      return { board: 40, arrive: 20 };
    case "car":
      return { board: 0, arrive: 10 };
    default:
      return { board: 20, arrive: 15 }; // 鐵路 / 巴士 / 其他
  }
}

export const DEFAULT_GENERATE_OPTIONS: GenerateOptions = {
  dayStart: "08:30",
  dayEnd: "21:00",
  airportBufferMin: 60,
  checkinBufferMin: 150,
  mode: "replace",
  includeVisited: false,
  allowRevisit: false,
  maxDetourKm: 2.5,
  selectedListIds: undefined,
  layoverTrips: true,
  nightlife: "off",
};

/** 轉機城市小旅行的判斷參數（分鐘） */
export const LAYOVER_ENTRY_MIN = 90; // 抵達 → 入境 → 進市區
export const LAYOVER_RETURN_MIN = 150; // 市區 → 機場 → 報到轉機
export const LAYOVER_MIN_USABLE = 180; // 市區可用時間至少 3 小時才值得出關

/** 轉機城市（由 Server Action 依航班組好傳入；候選點用同一個 regionId 標記） */
export type LayoverContext = {
  iata: string;
  city: string;
  airportName: string;
  /** 以 "layover:" 開頭，跟 Phase D 的 Region id 分開 */
  regionId: string;
  /** 城市中心（繞路篩選起點）；查不到就 null */
  center: { lat: number; lng: number } | null;
};

export const isLayoverRegionId = (id?: string): boolean =>
  typeof id === "string" && id.startsWith("layover:");

export type GenerateInput = {
  startDate: string;
  endDate: string;
  destination: string;
  flightInfo: FlightInfo;
  spots: SpotSeed[];
  options: GenerateOptions;
  /** 這趟的主題標籤（tagMatch 用），可省略 */
  themeTags?: string[];
  /** 局部編排：只重排這個子集的日期，undefined = 整趟行程 */
  scopeDates?: Set<string>;
  /** 單日錨點覆寫（date → 已解析座標），undefined/沒有該天 = 不覆寫 */
  dayAnchors?: Map<string, ResolvedDayAnchor>;
  /** Phase D：行程的區域分段，undefined/空 = 沒有 Region（單目的地，今天的行為） */
  regions?: RegionContext[];
  /** Phase D：Region / 跨行程銜接交通，undefined/空 = 沒有（今天的行為） */
  transports?: ResolvedTransport[];
  /** 轉機城市小旅行：可排的轉機城市，undefined/空 = 不排（維持「轉機停留」區塊） */
  layovers?: LayoverContext[];
  /** 多人行程：每天整團能排的時間（最早到的人 → 最晚走的人）；null = 那天沒有人在，不排 */
  dayWindows?: Map<string, DayWindow | null>;
};
