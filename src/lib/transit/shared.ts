/** 路線規劃：前後端共用的型別與小函式（不打網路、不含任何國家專屬規則） */

import type { TransportMode } from "@/lib/types";

export const TRANSIT_SOURCES_URL = "https://transitous.org/sources/";

/** 起點 / 終點：可以是車站、飯店、景點、地址 */
export type Place = { name: string; lat: number; lng: number; tz: string | null; area?: string };

export type RouteStep = {
  /** walk = 步行；其他是交通工具種類（MOTIS 的 mode，例：SUBWAY / BUS / HIGHSPEED_RAIL） */
  mode: string;
  minutes: number;
  /** 以下只有搭車的步驟才有；時間都是當地時間 YYYY-MM-DDTHH:mm */
  line?: string;
  headsign?: string;
  operator?: string;
  operatorUrl?: string;
  from?: string;
  to?: string;
  departAt?: string;
  arriveAt?: string;
};

export type RouteOption = {
  kind: "transit" | "walk" | "car";
  departAt: string;
  arriveAt: string;
  minutes: number;
  transfers: number;
  steps: RouteStep[];
};

export type TimeMode = "now" | "depart" | "arrive";

export type RouteResult =
  | { error: string }
  | {
      from: Place;
      to: Place;
      /** 同名的其他地點，讓使用者改選 */
      otherFrom: Place[];
      otherTo: Place[];
      timeMode: TimeMode;
      transit: RouteOption[];
      walk: RouteOption | null;
      car: RouteOption | null;
      /** 沒有大眾運輸結果的原因；off = 功能還沒開放 */
      transitStatus: "ok" | "none" | "busy" | "off";
      /** 太遠的日期還沒有時刻表時，改用這天（同一個星期幾）的班次參考 */
      referenceDate: string | null;
    };

export function isRide(s: RouteStep): boolean {
  return s.mode !== "walk" && s.mode !== "car";
}

export function modeEmoji(mode: string): string {
  if (mode === "walk") return "🚶";
  if (mode === "car") return "🚗";
  if (mode.startsWith("HIGHSPEED")) return "🚄";
  if (mode === "SUBWAY" || mode === "METRO") return "🚇";
  if (mode === "TRAM") return "🚊";
  if (mode === "BUS" || mode === "COACH") return "🚌";
  if (mode === "FERRY") return "⛴️";
  if (mode === "AIRPLANE") return "✈️";
  if (/RAIL|SUBURBAN|LONG_DISTANCE/.test(mode)) return "🚆";
  return "🚏";
}

/** 整段路線歸成一種交通方式（存進行程用）：看搭最久的那一段 */
export function transportModeOf(o: RouteOption): TransportMode {
  if (o.kind === "car") return "car";
  const main = o.steps.filter(isRide).sort((a, b) => b.minutes - a.minutes)[0]?.mode ?? "";
  if (main === "BUS" || main === "COACH") return "bus";
  if (main === "FERRY") return "ferry";
  if (main === "AIRPLANE") return "flight";
  if (/RAIL|SUBURBAN|LONG_DISTANCE|SUBWAY|METRO|TRAM/.test(main)) return "rail";
  return "other";
}

/** 行程項目的標題，例：🚇 U5 → S7：Brandenburger Tor → Ostbahnhof */
export function routeTitle(o: RouteOption, from: string, to: string): string {
  const rides = o.steps.filter(isRide);
  if (rides.length === 0) {
    return `${modeEmoji(o.kind)} ${o.kind === "walk" ? "步行" : "開車"}：${from} → ${to}`.slice(0, 200);
  }
  const lines = rides.map((s) => s.line).join(" → ");
  return `${modeEmoji(rides[0].mode)} ${lines}：${rides[0].from} → ${rides[rides.length - 1].to}`.slice(0, 200);
}

const minuteOf = (dt: string) => Date.parse(`${dt}:00Z`) / 60000;

/** 多轉一次車，要能省下這麼多分鐘才值得 */
const TRANSFER_COST_MIN = 10;

/** 建議班次：幾點前到 → 越晚出門越好；其他 → 越早到越好。轉乘多的會扣分，同分挑總時間短的 */
export function bestOption(options: RouteOption[], mode: TimeMode): RouteOption | undefined {
  const cost = (o: RouteOption) =>
    (mode === "arrive" ? -minuteOf(o.departAt) : minuteOf(o.arriveAt)) +
    o.transfers * TRANSFER_COST_MIN;
  return [...options].sort((a, b) => cost(a) - cost(b) || a.minutes - b.minutes)[0];
}

/** 當地時間加減分鐘 */
export function addMinutes(dt: string, min: number): string {
  return new Date(Date.parse(`${dt}:00Z`) + min * 60000).toISOString().slice(0, 16);
}

/** 同一條路線（搭同樣的站到站）隔多久一班；資料不足回 null */
export function headway(options: RouteOption[], of: RouteOption | undefined): string | null {
  const key = (o: RouteOption) =>
    o.steps.filter(isRide).map((s) => `${s.from}>${s.to}`).join("|");
  if (!of || of.kind !== "transit") return null;
  const t = [
    ...new Set(options.filter((o) => key(o) === key(of)).map((o) => minuteOf(o.departAt))),
  ].sort((a, b) => a - b);
  if (t.length < 2) return null;
  const gaps = t.slice(1).map((x, i) => x - t[i]);
  const lo = Math.min(...gaps);
  const hi = Math.max(...gaps);
  // 間隔差太多就不是固定班距，只講有幾班
  if (hi > lo * 3) return `這時段查到 ${t.length} 班，間隔不固定`;
  return lo === hi ? `這時段約 ${lo} 分鐘一班` : `這時段約 ${lo}–${hi} 分鐘一班`;
}

export function googleMapsLink(a: Place, b: Place, mode: "transit" | "driving" | "walking" = "transit"): string {
  return (
    "https://www.google.com/maps/dir/?api=1" +
    `&origin=${a.lat},${a.lng}&destination=${b.lat},${b.lng}&travelmode=${mode}`
  );
}
