/**
 * 日本地址 → 門牌座標。OpenStreetMap 幾乎沒有日本門牌，只找得到町名，
 * 所以先換成日文町名，再拿「日文町名 + 丁目番號」去問國土地理院的地址查詢（免費、免金鑰）。
 * 英文地址換日文：有郵遞區號就用郵遞區號（一碼對一個町，最準），沒有才用 Nominatim 的英文名核對。
 */

import { cached } from "@/lib/external/svc";
import { limitedFetch } from "@/lib/external/limited-fetch";
import { API_USER_AGENT } from "@/lib/net";
import { geocodeText } from "./geocode";

export type JapanHit = { lat: number; lng: number; exact: boolean; title: string };

const PREF = /(?:東京都|北海道|京都府|大阪府|[一-龠]{2,3}県)/;

function normalize(raw: string): string {
  return raw
    .normalize("NFKC")
    .replace(/[‐‑‒–—―−ー](?=\d)/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

export type JapanAddress =
  | { kind: "ja"; query: string }
  | { kind: "en"; town: string; block: string; zip: string | null };

/** 看得出是日本地址才處理，其他國家回 null（純函式） */
export function parseJapanAddress(raw: string): JapanAddress | null {
  const s = normalize(raw);

  // 日文：從都道府縣取到門牌號碼為止，後面的大樓 / 飯店名不要
  const ja = s.match(
    new RegExp(`${PREF.source}[^\\d,]*?\\d+(?:\\s*(?:丁目|番地|番|号|条|線|-|の)[^\\d\\s,]{0,3}\\d*)*`),
  );
  if (ja) return { kind: "ja", query: ja[0].replace(/\s+/g, "") };

  const inJapan = /\bJapan\b|日本|〒\s?\d{3}-\d{4}|\bChome\b/i.test(s);
  if (!inJapan) return null;
  const zip = s.match(/\b(\d{3})-(\d{4})\b/);
  const text = s
    .replace(/〒/g, " ")
    .replace(/\b\d{3}-\d{4}\b/g, " ")
    .replace(/,?\s*(?:\bJapan\b|日本)[、,]?/gi, " ")
    .trim();

  const m =
    text.match(/(\d+)\s*-?\s*Chome(?:\s*-?\s*(\d+(?:-\d+)*))?/i) ??
    text.match(/(?:^|\s)(\d+)-(\d+(?:-\d+)*)(?=[\s,]|$)/);
  if (!m || m.index == null) return null;
  const block = m[2] ? `${m[1]}丁目${m[2]}` : `${m[1]}丁目`;

  const clean = (t: string) =>
    t
      .split(",")
      .map((x) => x.replace(/\b(?:City|Ward|Prefecture)\b|-(?:ku|shi|to|fu|ken)\b/gi, "").replace(/\s+/g, " ").trim())
      .filter(Boolean);
  // 「Tokyo, Taito City, Ueno, 7 Chome-2-5 飯店名」大到小；「7 Chome-2-5 Ueno, Taito City, Tokyo」小到大
  const before = clean(text.slice(0, m.index));
  const after = clean(text.slice(m.index + m[0].length));
  const parts = before.length >= 2 ? before.reverse() : after;
  return parts.length > 0 ? { kind: "en", town: parts.join(", "), block, zip: zip ? zip[1] + zip[2] : null } : null;
}

/** 郵遞區號 → 日文町名；一碼對到好幾個町就不猜 */
function townFromZip(zip: string): Promise<string | null> {
  return cached(`geo:jpzip:${zip}`, 30 * 24 * 3600, async () => {
    try {
      const res = await limitedFetch(
        `https://zipcloud.ibsnet.co.jp/api/search?zipcode=${zip}`,
        { headers: { "User-Agent": API_USER_AGENT }, signal: AbortSignal.timeout(5000) },
      );
      if (!res?.ok) return null;
      const { results } = (await res.json()) as {
        results?: { address1: string; address2: string; address3: string }[] | null;
      };
      if (results?.length !== 1) return null;
      const [a] = results;
      const town = a.address3.replace(/（.*$/, "");
      return town && !/以下に掲載がない/.test(town) ? a.address1 + a.address2 + town : null;
    } catch {
      return null;
    }
  });
}

type Named = { display_name?: string; namedetails?: Record<string, string> };

const romaji = (v: string) =>
  v
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s*\d+-chome$/, "")
    .replace(/[^a-z0-9]/g, "");

/**
 * 從 Nominatim 的候選裡找英文名「完全等於」要找的町的那一個，組成日文町名（純函式）。
 * 不能直接用第一筆：查「Ueno」會先回到位在「東上野」的上野車站。
 */
export function townFromHits(town: string, hits: Named[]): string | null {
  const want = romaji(town.split(",")[0]);
  if (!want) return null;
  for (const h of hits) {
    if (romaji(h.namedetails?.["name:en"] ?? "") !== want) continue;
    const parts = (h.display_name ?? "").split(",").map((p) => p.trim());
    const pref = parts.findIndex((p) => new RegExp(`^${PREF.source}$`).test(p));
    if (pref < 1) continue;
    let k = pref;
    while (k > 1 && /[市区郡町村]$/.test(parts[k - 1])) k--;
    const name = parts[0].replace(/[\d一二三四五六七八九十]+丁目$/, "");
    return parts.slice(k, pref + 1).reverse().join("") + name;
  }
  return null;
}

function townFromName(town: string): Promise<string | null> {
  return cached(`geo:jptown:${town.toLowerCase()}`, 30 * 24 * 3600, async () => {
    try {
      const res = await limitedFetch(
        `https://nominatim.openstreetmap.org/search?format=jsonv2&namedetails=1&limit=8&countrycodes=jp&q=${encodeURIComponent(town)}`,
        { headers: { "User-Agent": API_USER_AGENT }, signal: AbortSignal.timeout(8000) },
      );
      return res?.ok ? townFromHits(town, (await res.json()) as Named[]) : null;
    } catch {
      return null;
    }
  });
}

type GsiFeature = {
  geometry?: { coordinates?: [number, number] };
  properties?: { title?: string };
};

function searchGsi(query: string): Promise<JapanHit | null> {
  return cached(`geo:gsi:${query}`, 30 * 24 * 3600, async () => {
    try {
      const res = await limitedFetch(
        `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(query)}`,
        { headers: { "User-Agent": API_USER_AGENT }, signal: AbortSignal.timeout(6000) },
      );
      if (!res?.ok) return null;
      const hit = ((await res.json()) as GsiFeature[])?.[0];
      const [lng, lat] = hit?.geometry?.coordinates ?? [];
      const title = hit?.properties?.title ?? "";
      if (typeof lat !== "number" || typeof lng !== "number") return null;
      // 都道府縣要一樣，避免對到別縣的同名町
      const pref = query.match(PREF)?.[0];
      if (!pref || !title.startsWith(pref)) return null;
      return { lat, lng, title, exact: /番/.test(title) };
    } catch {
      return null;
    }
  });
}

export async function locateJapanAddress(raw: string): Promise<JapanHit | null> {
  const a = parseJapanAddress(raw);
  if (!a) return null;
  if (a.kind === "ja") return searchGsi(a.query);

  const town = (a.zip && (await townFromZip(a.zip))) || (await townFromName(a.town));
  const hit = town ? await searchGsi(town + a.block) : null;
  if (hit) return hit;

  const area = await geocodeText(a.town);
  return area?.regionKey?.startsWith("jp/")
    ? { lat: area.lat, lng: area.lng, title: area.displayName, exact: false }
    : null;
}
