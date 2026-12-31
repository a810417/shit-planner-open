/**
 * 打免費公用服務一律走這裡：依網址自動判斷是哪個服務，先跟全站排隊預約時段、等到了才送出。
 * 排太久（預設 20 秒）就不送，回傳 null，呼叫端改用備援資料 —— 網站不會卡住、也不會違反對方的用量規定。
 *
 * 間隔依各服務的使用規定抓保守值：
 *  - Nominatim：規定全站 ≤ 1 次 / 秒 → 1.1 秒
 *  - Overpass：同 IP 約 2 個並發名額、查詢常要數秒 → 2.5 秒
 *  - Wikivoyage（Wikimedia）：要求序列化、別狂打 → 0.25 秒
 *  - OpenRouteService：免費方案 40 次 / 分 → 1.6 秒
 *  - 國土地理院地址查詢、zipcloud 郵遞區號查詢：沒有公告上限，保守抓 0.5 秒
 *  - Transitous：志工經營，別連續狂打 → 1 秒（每日總量另外在 transit/transitous.ts 控管）
 */

import { reserveSlot } from "./svc";

type Service = "nominatim" | "overpass" | "wikivoyage" | "ors" | "transitous" | "gsi" | "zipcloud";

const INTERVAL_MS: Record<Service, number> = {
  nominatim: 1100,
  overpass: 2500,
  wikivoyage: 250,
  ors: 1600,
  transitous: 1000,
  gsi: 500,
  zipcloud: 500,
};

function serviceOf(url: string): Service | null {
  let host = "";
  try {
    host = new URL(url).hostname;
  } catch {
    return null;
  }
  if (host === "nominatim.openstreetmap.org") return "nominatim";
  if (host === "overpass-api.de") return "overpass";
  if (host.endsWith("wikivoyage.org")) return "wikivoyage";
  if (host === "api.openrouteservice.org") return "ors";
  if (host === "zipcloud.ibsnet.co.jp") return "zipcloud";
  if (host === "msearch.gsi.go.jp") return "gsi";
  if (host === "api.transitous.org") return "transitous";
  return null;
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * 跟 fetch 一樣，但會先排隊。排不到（隊伍太長）回傳 null。
 * 不在清單上的網址直接 fetch（例如 Google Maps 連結展開）。
 */
export async function limitedFetch(
  url: string,
  init?: RequestInit,
  maxWaitMs = 20000,
): Promise<Response | null> {
  const service = serviceOf(url);
  if (service) {
    const wait = await reserveSlot(`api:${service}`, INTERVAL_MS[service], maxWaitMs);
    if (wait < 0) return null;
    if (wait > 0) await sleep(wait);
  }
  return fetch(url, init);
}
