/**
 * 口袋名單（Phase 8）型別與分類對應。
 */

import type { ItineraryCategory } from "@/lib/types";

export type PlaceCategory =
  | "restaurant"
  | "brunch"
  | "cafe"
  | "dessert"
  | "bakery"
  | "bar"
  | "street_food"
  | "attraction"
  | "shopping"
  | "hotel"
  | "beauty"
  | "other";

/**
 * 粗分類（bucket）。DB 存 place_category 細分類；UI 篩選 / 排程判斷用這個粗的。
 * 對應 5 大類：food / cafe / spot / hotel / other。
 */
export type PlaceBucket = "food" | "cafe" | "spot" | "hotel" | "other";

export type MealSlot =
  | "breakfast"
  | "lunch"
  | "dinner"
  | "afternoon_tea"
  | "coffee_break"
  | "anytime";

export const MEAL_SLOT_LABELS: Record<MealSlot, string> = {
  breakfast: "早餐",
  lunch: "午餐",
  dinner: "晚餐",
  afternoon_tea: "下午茶",
  coffee_break: "咖啡 / 休憩",
  anytime: "隨時",
};

/** saved_lists 資料列（Phase 8 v2：自訂清單） */
export type SavedList = {
  id: string;
  user_id: string;
  title: string;
  description: string | null;
  color: string | null;
  icon: string | null;
  is_default: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type OpeningHours = {
  /** IANA 時區，例：Asia/Tokyo */
  tz?: string;
  /** 每週營業時段，key 為 mon..sun，值為 [["11:00","14:30"], ...] */
  weekly?: Partial<Record<
    "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun",
    [string, string][]
  >>;
  /** 固定公休的星期（0=日 .. 6=六） */
  closed_wdays?: number[];
  /** 例外日 */
  exceptions?: { date: string; closed?: boolean; hours?: [string, string][] }[];
};

/** saved_places 資料列 */
export type SavedPlace = {
  id: string;
  user_id: string;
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
  avg_cost: number | null;
  priority: number;
  visited: boolean;
  visited_at: string | null;
  user_rating: number | null;
  notes: string | null;
  source_url: string | null;
  external_place_id: string | null;
  photo_url: string | null;
  geo_pending: boolean;
  created_at: string;
  updated_at: string;

  // ── Phase 8 v2（0005_phase8_custom_lists_and_spots.sql）──────────
  list_id: string | null;
  raw_types: string[];
  place_kind: "poi" | "custom_pin";
  import_batch_id: string | null;
  dedupe_key: string | null;
  /** 「也算」的分類（migration 0012） */
  also_categories?: PlaceCategory[];
  /** 這間店在哪些清單（saved_place_lists，頁面載入時合併進來；第一個不一定是主清單） */
  list_ids?: string[];
};

type CategoryMeta = {
  label: string;
  emoji: string;
  /** 粗分類 */
  bucket: PlaceBucket;
  /** 收藏當下自動預帶的 meal_slots */
  defaultSlots: MealSlot[];
  /** 排程時對應到哪個 itinerary_category */
  itineraryCategory: ItineraryCategory;
  /** 預設停留分鐘數 */
  defaultDurationMin: number;
};

export const CATEGORY_META: Record<PlaceCategory, CategoryMeta> = {
  restaurant: {
    label: "餐廳",
    emoji: "🍽️",
    bucket: "food",
    defaultSlots: ["lunch", "dinner"],
    itineraryCategory: "dining",
    defaultDurationMin: 90,
  },
  brunch: {
    label: "早午餐",
    emoji: "🥐",
    bucket: "food",
    defaultSlots: ["breakfast", "lunch"],
    itineraryCategory: "dining",
    defaultDurationMin: 75,
  },
  cafe: {
    label: "咖啡廳",
    emoji: "☕",
    bucket: "cafe",
    defaultSlots: ["coffee_break", "afternoon_tea"],
    itineraryCategory: "cafe",
    defaultDurationMin: 45,
  },
  dessert: {
    label: "甜點店",
    emoji: "🍰",
    bucket: "cafe",
    defaultSlots: ["afternoon_tea", "coffee_break"],
    itineraryCategory: "dessert",
    defaultDurationMin: 45,
  },
  bakery: {
    label: "烘焙 / 麵包",
    emoji: "🥖",
    bucket: "cafe",
    defaultSlots: ["breakfast", "coffee_break"],
    itineraryCategory: "dessert",
    defaultDurationMin: 30,
  },
  bar: {
    label: "酒吧 / 居酒屋",
    emoji: "🍶",
    bucket: "food",
    defaultSlots: ["dinner"],
    itineraryCategory: "dining",
    defaultDurationMin: 90,
  },
  street_food: {
    label: "小吃 / 夜市",
    emoji: "🍢",
    bucket: "food",
    defaultSlots: ["lunch", "dinner", "anytime"],
    itineraryCategory: "dining",
    defaultDurationMin: 60,
  },
  attraction: {
    label: "景點",
    emoji: "📍",
    bucket: "spot",
    defaultSlots: ["anytime"],
    itineraryCategory: "spot",
    defaultDurationMin: 90,
  },
  shopping: {
    label: "購物",
    emoji: "🛍️",
    bucket: "spot",
    defaultSlots: ["anytime"],
    itineraryCategory: "spot",
    defaultDurationMin: 60,
  },
  beauty: {
    label: "美容 / 按摩",
    emoji: "💆",
    bucket: "spot",
    defaultSlots: ["anytime"],
    itineraryCategory: "beauty",
    defaultDurationMin: 90,
  },
  hotel: {
    label: "飯店 / 住宿",
    emoji: "🏨",
    bucket: "hotel",
    defaultSlots: ["anytime"],
    itineraryCategory: "accommodation",
    defaultDurationMin: 60,
  },
  other: {
    label: "其他",
    emoji: "⭐",
    bucket: "other",
    defaultSlots: ["anytime"],
    itineraryCategory: "spot",
    defaultDurationMin: 60,
  },
};

export const PLACE_CATEGORY_ORDER: PlaceCategory[] = [
  "restaurant",
  "brunch",
  "cafe",
  "dessert",
  "bakery",
  "bar",
  "street_food",
  "attraction",
  "shopping",
  "beauty",
  "hotel",
  "other",
];

/** 細分類 → 粗分類 */
export function bucketOf(cat: PlaceCategory): PlaceBucket {
  return (CATEGORY_META[cat] ?? CATEGORY_META.other).bucket;
}

export const PLACE_BUCKET_LABELS: Record<PlaceBucket, string> = {
  food: "美食",
  cafe: "咖啡 / 甜點",
  spot: "景點 / 購物",
  hotel: "住宿",
  other: "其他",
};

export const ALL_MEAL_SLOTS: MealSlot[] = [
  "breakfast",
  "lunch",
  "dinner",
  "afternoon_tea",
  "coffee_break",
  "anytime",
];
