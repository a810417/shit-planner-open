/**
 * 行程之間的移動時間「估算」（純函式、不打網路，排程引擎與拖曳重排共用）。
 * 直線距離 × 1.3（街道繞行係數）→ 1.5 km 內當步行（4.5 km/h），更遠當搭車（市區 22 km/h + 叫車 / 停車 8 分）。
 * 畫面上顯示的實際路線時間另外用 OpenRouteService 查（map-actions.ts），這裡只負責排程時預留緩衝。
 */

import { haversineKm } from "@/lib/map/geo";

export type LatLng = { lat: number; lng: number };
export type TravelEstimate = { mode: "walk" | "car"; km: number; minutes: number };

const DETOUR = 1.3;
const WALK_MAX_KM = 1.5;
const WALK_KMH = 4.5;
const CAR_KMH = 22;
const HIGHWAY_KMH = 70;
const CITY_KM = 10;
const CAR_OVERHEAD_MIN = 8;

/** 兩項行程之間至少留這麼多（離開、找路、排隊點餐），就算隔壁也不無縫接軌 */
export const MIN_TRAVEL_BUFFER_MIN = 10;
/** 沒座標（例如通用「咖啡時間」佔位）時預設留的移動時間 */
export const DEFAULT_TRAVEL_BUFFER_MIN = 15;
/** 使用者期望的移動時間上限；超過就開始扣分，挑近一點的店 */
export const TRAVEL_TARGET_MIN = 15;

/** 開車分鐘數估算：前 10 公里用市區速度，之後用郊區 / 公路速度（跨城市才不會估出十幾小時） */
export function carMinutes(km: number): number {
  const city = Math.min(km, CITY_KM);
  return Math.max(3, Math.round((city / CAR_KMH + (km - city) / HIGHWAY_KMH) * 60));
}

export function estimateTravel(a: LatLng, b: LatLng): TravelEstimate {
  const km = haversineKm([a.lat, a.lng], [b.lat, b.lng]) * DETOUR;
  if (km <= WALK_MAX_KM) {
    return { mode: "walk", km, minutes: Math.max(1, Math.round((km / WALK_KMH) * 60)) };
  }
  return {
    mode: "car",
    km,
    minutes: CAR_OVERHEAD_MIN + carMinutes(km),
  };
}

/** 排程 / 重排要在兩項之間預留的分鐘數（5 分鐘為單位，至少 10 分） */
export function travelBufferMin(
  from: LatLng | null | undefined,
  to: LatLng | null | undefined,
): number {
  if (!from || !to) return DEFAULT_TRAVEL_BUFFER_MIN;
  const m = estimateTravel(from, to).minutes;
  return Math.max(MIN_TRAVEL_BUFFER_MIN, Math.ceil(m / 5) * 5);
}

/** 挑店時的距離懲罰：移動 ≤ 15 分不扣，之後每多 1 分鐘扣 2 分（口袋名單 tier 1 = 40 分，大約願意多走 15 分鐘） */
export function travelPenalty(from: LatLng | null | undefined, to: LatLng | null | undefined): number {
  if (!from || !to) return 0;
  const m = estimateTravel(from, to).minutes;
  return m <= TRAVEL_TARGET_MIN ? 0 : (m - TRAVEL_TARGET_MIN) * 2;
}
