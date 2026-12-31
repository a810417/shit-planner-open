/**
 * 資料庫 row 型別（對應 supabase/migrations/0001_phase1_init.sql）。
 * 只手寫 Phase 2 會用到的表；之後有需要再補或改用 supabase gen types。
 */

export type MemberRole = "admin" | "member";

export type ItineraryCategory =
  | "dining"
  | "cafe"
  | "dessert"
  | "spot"
  | "accommodation"
  | "transport"
  /** 夜生活：酒吧 / 夜店 / live bar / 深夜咖啡（migration 0010） */
  | "nightlife"
  /** 美容：按摩 / SPA / 美容 / 美甲（migration 0011） */
  | "beauty";

export type Profile = {
  id: string;
  email: string | null;
  full_name: string | null;
  avatar_url: string | null;
  updated_at: string;
};

export type Group = {
  id: string;
  name: string;
  created_by: string | null;
  created_at: string;
};

export type GroupMember = {
  id: string;
  group_id: string;
  user_id: string;
  role: MemberRole;
  joined_at: string;
};

/** 群組成員 + 帶出的 profile（列表顯示用） */
export type GroupMemberWithProfile = GroupMember & {
  profile: Pick<Profile, "id" | "email" | "full_name" | "avatar_url"> | null;
};

/** 單段航班（轉機時一個方向會有多段） */
export type FlightLeg = {
  airline?: string;
  flightNo?: string;
  departAirport?: string;
  arriveAirport?: string;
  /** ISO datetime-local 字串，例：2026-09-01T09:30 */
  departAt?: string;
  arriveAt?: string;
};

/** destination = 從抵達當地開始規劃；origin = 從出發地集合開始規劃 */
export type FlightPlanFrom = "destination" | "origin";

export type FlightInfo = {
  outbound: FlightLeg[];
  inbound: FlightLeg[];
  planFrom: FlightPlanFrom;
};

/**
 * 把 DB 讀出來的 flight_info 正規化成 FlightInfo。
 * 相容舊格式：`{}`、`{ outbound: {leg}, inbound: {leg} }`（單段物件）。
 */
export function normalizeFlightInfo(raw: unknown): FlightInfo {
  const toLegs = (v: unknown): FlightLeg[] => {
    if (Array.isArray(v)) {
      return v.filter((x): x is FlightLeg => Boolean(x) && typeof x === "object");
    }
    if (v && typeof v === "object" && Object.keys(v as object).length > 0) {
      return [v as FlightLeg];
    }
    return [];
  };
  const o = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    outbound: toLegs(o.outbound),
    inbound: toLegs(o.inbound),
    planFrom: o.planFrom === "origin" ? "origin" : "destination",
  };
}

/** 一筆住宿 */
export type Accommodation = {
  name?: string;
  address?: string;
  checkIn?: string;
  checkOut?: string;
  lat?: number;
  lng?: number;
  /** 座標精準度：exact = 地點本身；area = 只到區域中心（地址在 OSM 查不到門牌） */
  precision?: "exact" | "area";
  /** 使用者貼的 Google Maps 連結（有的話，給「在 Google Maps 確認」用） */
  mapUrl?: string;
};

/** 住宿資料來自前端 JSON，存進 DB 前逐欄清洗（長度、型別、座標範圍） */
export function normalizeAccommodations(raw: unknown): Accommodation[] {
  if (!Array.isArray(raw)) return [];
  const s = (v: unknown, max: number) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
  const date = (v: unknown) =>
    typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : undefined;
  const num = (v: unknown, lim: number) =>
    typeof v === "number" && Number.isFinite(v) && Math.abs(v) <= lim
      ? v
      : undefined;
  return raw.slice(0, 20).flatMap((r): Accommodation[] => {
    if (!r || typeof r !== "object") return [];
    const o = r as Record<string, unknown>;
    const lat = num(o.lat, 90);
    const lng = num(o.lng, 180);
    const hasGeo = lat != null && lng != null;
    const mapUrl = s(o.mapUrl, 2048);
    return [
      {
        name: s(o.name, 200),
        address: s(o.address, 500),
        checkIn: date(o.checkIn),
        checkOut: date(o.checkOut),
        lat: hasGeo ? lat : undefined,
        lng: hasGeo ? lng : undefined,
        precision:
          hasGeo && (o.precision === "exact" || o.precision === "area")
            ? o.precision
            : undefined,
        mapUrl: mapUrl && /^https?:\/\//i.test(mapUrl) ? mapUrl : undefined,
      },
    ];
  });
}

export type Trip = {
  id: string;
  group_id: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  flight_info: FlightInfo;
  accommodation_info: Accommodation[];
  /** ISO 4217 幣別代碼；行程內金額的計價單位（migration 0006，舊資料可能 undefined） */
  currency?: string;
  /** 多行程串接（Phase F，migration 0009）；沒串接就是 null/undefined */
  chain_id?: string | null;
  chain_seq?: number | null;
  created_at: string;
};

/** 多行程串接的容器；純排序 + 命名，不含日期/地點（那些都在各自的 trips 列上） */
export type TripChain = {
  id: string;
  name: string;
  created_by: string | null;
  created_at: string;
};

export type ItineraryItem = {
  id: string;
  trip_id: string;
  date: string | null;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number | null;
  title: string;
  category: ItineraryCategory;
  estimated_cost: number | null;
  social_link: string | null;
  latitude: number | null;
  longitude: number | null;
  sort_order: number;
  created_at: string;
  /** Phase 8：auto | pocket | manual | flight（舊資料可能為 undefined） */
  source?: "auto" | "pocket" | "manual" | "flight";
  source_place_id?: string | null;
  /** 這筆是哪個班次（trip_transports）放進來的；改班次時會跟著更新 */
  trip_transport_id?: string | null;
};

export type Expense = {
  id: string;
  trip_id: string;
  paid_by: string | null;
  amount: number;
  description: string | null;
  split_members: string[];
  created_at: string;
};

export const CATEGORY_LABELS: Record<ItineraryCategory, string> = {
  dining: "正餐",
  cafe: "咖啡廳",
  dessert: "甜點店",
  spot: "景點",
  accommodation: "住宿",
  transport: "交通",
  nightlife: "夜生活",
  beauty: "美容",
};

/**
 * Ocean 風格的類別視覺：color 是實心點/強調色，tint 是淡色底，
 * 三個值都用會隨深色模式翻轉的 CSS 變數（見 globals.css）。
 * label 為雙語（中文 + 英文縮寫），呼應 Ocean 的「潛 DIVE」寫法。
 */
export const CATEGORY_STYLE: Record<
  ItineraryCategory,
  { color: string; tint: string; label: string }
> = {
  spot: { color: "var(--blue)", tint: "var(--blue-tint)", label: "景點 SEE" },
  dining: { color: "var(--coral)", tint: "var(--coral-tint)", label: "正餐 EAT" },
  cafe: { color: "var(--sun)", tint: "var(--sun-tint)", label: "咖啡 SIP" },
  dessert: { color: "var(--pink)", tint: "var(--pink-tint)", label: "甜點 SWEET" },
  accommodation: {
    color: "var(--brand)",
    tint: "var(--brand-tint)",
    label: "住宿 STAY",
  },
  transport: {
    color: "var(--brand-deep)",
    tint: "var(--brand-tint)",
    label: "交通 MOVE",
  },
  nightlife: {
    color: "var(--violet)",
    tint: "var(--violet-tint)",
    label: "夜生活 NIGHT",
  },
  beauty: {
    color: "var(--leaf)",
    tint: "var(--leaf-tint)",
    label: "美容 RELAX",
  },
};

export const ROLE_LABELS: Record<MemberRole, string> = {
  admin: "管理員",
  member: "成員",
};

// ── Itinerary v3：局部重排 / 彈性錨點 / 跨國多區域（migration 0007+，可選表）──

export type TransportMode = "flight" | "rail" | "bus" | "ferry" | "car" | "other";

/** 泛化自 FlightLeg：欄位語意相同，命名去掉「機場限定」的意涵 */
export type TransportLeg = {
  carrier?: string; // 航空公司／鐵路公司
  refNo?: string; // 班機號／車次
  departPoint?: string; // 機場代碼／車站名
  arrivePoint?: string;
  departAt?: string; // ISO datetime-local
  arriveAt?: string;
};

/** 行程的區域／基地分段（Segment）；沒有任何 row 的行程 = 單目的地行為不變 */
export type TripRegion = {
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

/** 單日錨點覆寫；沒有列的天 = 用該天所屬 Region（或 trip 預設）的目的地 */
export type TripDayPlan = {
  trip_id: string;
  date: string;
  region_id: string | null;
  anchor_label: string | null;
  anchor_lat: number | null;
  anchor_lng: number | null;
};

/**
 * internal = 同一趟行程內的區域銜接（from/to_region_id 都會有值）；
 * departing = 這趟行程在這裡結束，接去 peer_trip_id（下一段行程）；
 * arriving = 這趟行程從這裡開始，接自 peer_trip_id（上一段行程）。
 */
export type TransportDirection = "internal" | "departing" | "arriving";

/** Region 之間、或跨行程串接（含行程頭尾）的銜接交通 */
export type TripTransport = {
  id: string;
  trip_id: string;
  direction: TransportDirection;
  from_region_id: string | null;
  to_region_id: string | null;
  /** direction 為 departing/arriving 時，指向鏈上的下一/上一段行程；純供 UI 顯示，不影響權限 */
  peer_trip_id: string | null;
  mode: TransportMode;
  legs: TransportLeg[];
  transfer_date: string;
};

/**
 * 某天「早上從哪間住宿出發」：
 * 優先挑 checkIn < date ≤ checkOut（前一晚睡這間，含退房日早上）；
 * 沒有的話挑 checkIn === date（入住第一天，稍晚才到）。沒座標的住宿不算。
 */
export function stayForDate(
  stays: Accommodation[],
  date: string,
): { lat: number; lng: number } | null {
  const located = stays.filter(
    (s): s is Accommodation & { lat: number; lng: number } =>
      s.lat != null && s.lng != null,
  );
  const woke = located.find(
    (s) => s.checkIn && s.checkOut && s.checkIn < date && date <= s.checkOut,
  );
  const arriving = located.find((s) => s.checkIn === date);
  const pick = woke ?? arriving;
  return pick ? { lat: pick.lat, lng: pick.lng } : null;
}
