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
  findGoogleMapsUrl,
  isShortLink,
  parseGoogleMapsUrl,
  type GmapsParsed,
} from "./gmaps";
import { haversineKm } from "@/lib/map/geo";
import { locateJapanAddress } from "./japan-address";
import { s2CellToLatLng } from "./s2";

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
    // 歐洲寫法門牌在路名後面：「Alameda dos Oceanos 82a, Lisboa」→ 去掉 82a
    [noHouseNo.replace(/^([^\d,，]+?)\s+\d+[A-Za-z]?(?=\s*[,，])/, "$1"), "area"],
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
  const jp = await locateJapanAddress(address);
  if (jp) {
    return { lat: jp.lat, lng: jp.lng, precision: jp.exact ? "exact" : "area", address: jp.title };
  }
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

/** 連結文字「店名, 地址…」的店名；開頭是郵遞區號 / 門牌的就不猜 */
function nameFromText(text?: string): string | undefined {
  if (!text) return undefined;
  const [first, ...rest] = text.split(/[,，]/);
  const name = first.trim();
  return rest.length > 0 && name && !/^[〒\d]/.test(name) ? name.slice(0, 100) : undefined;
}

const squash = (v: string) => v.normalize("NFKC").toLowerCase().replace(/[\s\p{P}]+/gu, "");

/** 代碼座標偶爾會偏掉幾公里，查到的地點在這個距離內才算同一個地方 */
const SAME_PLACE_KM = 5;

/**
 * 連結沒有座標時：用連結裡的店名 / 地址去查，再用地點代碼換算的大概位置核對，
 * 避免查到別的城市的同名店家。都查不到就用大概位置（標成 area）。
 */
export async function locateParsedLink(
  p: GmapsParsed,
  maxTries = 4,
): Promise<LocateResult | null> {
  const rough = p.placeId ? s2CellToLatLng(p.placeId.split(":")[0]) : null;
  const name = p.name ?? nameFromText(p.text);
  const near = (g: LocateResult) =>
    !rough || haversineKm([rough.lat, rough.lng], [g.lat, g.lng]) <= SAME_PLACE_KM;

  // 只有店名、也沒有代碼能核對：查到的名稱對得上才用（「新上野飯店」會查到北京的別家飯店）
  if (p.text && !rough && !/[,，\d]/.test(p.text)) {
    const g = await geocodeText(p.text);
    const found = squash(g?.displayName.split(",")[0] ?? "");
    const want = squash(p.text);
    return g && found && (found.includes(want) || want.includes(found)) && found.length >= 2
      ? { lat: g.lat, lng: g.lng, precision: "area", name, address: g.displayName }
      : null;
  }

  // 「店名, 街道門牌, 城市」：店名常讓地圖查不到，先只用門牌查
  const street = nameFromText(p.text) ? p.text!.replace(/^[^,，]*[,，]\s*/, "") : "";
  if (/\d/.test(street)) {
    const g = await locateAddress(street, 2);
    if (g && near(g)) return { ...g, name, address: street };
  }

  if (p.text) {
    const hit = await locateAddress(p.text, maxTries);
    // 有代碼可以核對而且對得上才算準；沒得核對就當大概位置
    if (hit && near(hit) && (hit.precision === "exact" || !rough)) {
      return { ...hit, precision: rough ? hit.precision : "area", name, address: p.name ? hit.address : p.text };
    }
  }
  if (!rough) return null;
  return { ...rough, precision: "area", name, address: p.name ? undefined : p.text };
}

export type StayLookup = {
  result: LocateResult | null;
  /** 找不到位置，但連結裡看得出店名：請使用者再補地址 */
  linkName?: string;
  mapUrl?: string;
};

/** 連結、地址、或兩個一起貼都吃 */
export async function lookupStay(input: string): Promise<StayLookup> {
  const raw = input.trim().slice(0, 2048);
  if (!raw) return { result: null };

  const link = findGoogleMapsUrl(raw);
  if (!link) return { result: await locateAddress(raw) };

  const p = parseGoogleMapsUrl(isShortLink(link) ? await expandShortLink(link) : link);
  if (p.lat != null && p.lng != null) {
    const rev = await reverseGeocode(p.lat, p.lng);
    return {
      result: {
        lat: p.lat,
        lng: p.lng,
        precision: "exact",
        name: p.name,
        address: rev?.displayName || undefined,
        mapUrl: link,
      },
    };
  }

  // 連結旁邊還有貼地址（有數字才像地址）→ 地址通常比較準
  const beside = raw.replace(link, " ").replace(/\s+/g, " ").trim();
  const typed = /\d/.test(beside) ? await locateAddress(beside) : null;
  if (typed?.precision === "exact") {
    return { result: { ...typed, name: p.name, address: beside, mapUrl: link } };
  }
  const hit = (await locateParsedLink(p)) ?? (typed && { ...typed, name: p.name, address: beside });
  if (hit) return { result: { ...hit, mapUrl: link } };
  return { result: null, linkName: p.name ?? p.text, mapUrl: link };
}

/** 只要座標結果時用這支；查不到回 null */
export async function locateStayInput(input: string): Promise<LocateResult | null> {
  return (await lookupStay(input)).result;
}
