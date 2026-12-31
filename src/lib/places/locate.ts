/**
 * 把使用者貼上的「Google Maps 連結」或「地址」換成座標（住宿定位用）。
 * 全程免費：連結只解析 URL 本身（不打 Google API），地址走 Nominatim。
 *
 * 地址在 OSM 上常常不完整（泰國等亞洲門牌尤其），所以用「由精到粗」的查詢階梯：
 * 完整地址 → 去掉非拉丁字 → 去掉門牌 → 只留後段行政區。查到哪一層就回報對應精準度，
 * 讓 UI 能提醒使用者「這只是區域中心，建議改貼 Google Maps 連結」。
 */

import { geocodeText, reverseGeocode } from "./geocode";
import {
  expandShortLink,
  isGoogleMapsUrl,
  isShortLink,
  parseGoogleMapsUrl,
} from "./gmaps";

/** exact = 地點本身（連結座標 / 完整地址命中）；area = 只到街道或行政區中心 */
export type GeoPrecision = "exact" | "area";

export type LocateResult = {
  lat: number;
  lng: number;
  precision: GeoPrecision;
  /** 從 Google Maps 連結解析出的地點名稱（有的話） */
  name?: string;
  /** 顯示用地址（地址查詢的命中結果 / 連結反查） */
  address?: string;
  /** 使用者貼的是 Google Maps 連結時，保留原連結（已確認是 Google 網域） */
  mapUrl?: string;
};

const NOMINATIM_GAP_MS = 1100; // Nominatim 公用伺服器 1 req/s

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

/**
 * 由精到粗的地址查詢清單（純函式，去重）。
 * 例：「1/51 Soi Lanna Villa, Tambon Chang Phueak, …, Chang Wat Chiang Mai 50300泰國」
 * → 完整 → 去掉「泰國」→ 去掉門牌「1/51」→ 去掉第一段（巷弄）→ 只留最後兩段。
 * 回傳 [query, precision]，前兩層命中算 exact，之後都是 area。
 */
export function buildAddressQueries(address: string): [string, GeoPrecision][] {
  const full = address.replace(/\s+/g, " ").trim();
  if (!full) return [];

  // 地址混了中文國名之類的非拉丁字 → 拿掉（OSM 泰國資料是泰文 / 英文）
  const latin = /[\p{Script=Latin}]/u.test(full)
    ? full
        .replace(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]+/gu, " ")
        .replace(/\s+/g, " ")
        .replace(/\s+,/g, ",")
        .trim()
    : full;
  // 泰國地址的行政區前綴（Tambon 分區 / Amphoe 縣 / Chang Wat 府 / 曼谷的 Khet、Khwaeng），
  // Nominatim 帶著它們反而查不到，「Chang Phueak, Mueang Chiang Mai」才會中
  const noAdminWords = latin
    .replace(/\b(Tambon|Amphoe|Chang Wat|Khet|Khwaeng|Province)\b\.?\s*/gi, "")
    .replace(/\s+,/g, ",")
    .replace(/\s+/g, " ")
    .trim();
  const noHouseNo = noAdminWords
    .replace(/^\s*[\d/\-–]+[A-Za-z]?\s*,?\s*/, "")
    .trim();
  const parts = noHouseNo
    .split(/[,，]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const list: [string, GeoPrecision][] = [
    [full, "exact"],
    [latin, "exact"],
    [noAdminWords, "exact"],
    [noHouseNo, "area"],
  ];
  if (parts.length > 2) list.push([parts.slice(1).join(", "), "area"]);
  if (parts.length > 3) list.push([parts.slice(-2).join(", "), "area"]);

  const seen = new Set<string>();
  return list.filter(([q]) => {
    const k = q.toLowerCase();
    if (!q || seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** 地址 → 座標（最多 maxTries 次 Nominatim，每次間隔 1.1s） */
export async function locateAddress(
  address: string,
  maxTries = 6,
): Promise<LocateResult | null> {
  const queries = buildAddressQueries(address).slice(0, maxTries);
  for (let i = 0; i < queries.length; i++) {
    if (i > 0) await sleep(NOMINATIM_GAP_MS);
    const [q, precision] = queries[i];
    const g = await geocodeText(q);
    if (g) {
      return { lat: g.lat, lng: g.lng, precision, address: g.displayName };
    }
  }
  return null;
}

/** 連結或地址都吃；查不到回 null */
export async function locateStayInput(
  input: string,
): Promise<LocateResult | null> {
  const raw = input.trim().slice(0, 2048);
  if (!raw) return null;

  if (isGoogleMapsUrl(raw)) {
    const full = isShortLink(raw) ? await expandShortLink(raw) : raw;
    const p = parseGoogleMapsUrl(full);
    const mapUrl = raw;
    if (p.lat != null && p.lng != null) {
      const rev = await reverseGeocode(p.lat, p.lng);
      return {
        lat: p.lat,
        lng: p.lng,
        precision: "exact",
        name: p.name,
        address: rev?.displayName || undefined,
        mapUrl,
      };
    }
    // 連結沒帶座標（少見）→ 退回用店名查
    if (p.name) {
      const g = await geocodeText(p.name);
      if (g) {
        return {
          lat: g.lat,
          lng: g.lng,
          precision: "area",
          name: p.name,
          address: g.displayName,
          mapUrl,
        };
      }
    }
    return null;
  }

  return locateAddress(raw);
}
