/**
 * 免金鑰地理編碼（Nominatim / OpenStreetMap）。
 * 用在：口袋名單收藏時只給了地址 / 店名沒座標，或要反查 region_key。
 * best-effort，失敗回 null；請節制呼叫頻率（Nominatim 公用伺服器 1 req/s）。
 */

import { API_USER_AGENT } from "@/lib/net";
import { cached } from "@/lib/external/svc";
import { limitedFetch } from "@/lib/external/limited-fetch";

const UA = API_USER_AGENT;
const GEO_TTL = 30 * 24 * 3600;

export type GeoResult = {
  lat: number;
  lng: number;
  displayName: string;
  /** 例：jp/tokyo（countryCode/city，都小寫、空白換底線） */
  regionKey: string | null;
  /** [south, north, west, east]（有的話） */
  boundingBox: [number, number, number, number] | null;
  /** Nominatim 回傳的 category（class），例：amenity / tourism / shop；分類推斷用 */
  osmClass: string | null;
  /** Nominatim 回傳的 type，例：restaurant / hotel / museum */
  osmType: string | null;
};

type NominatimHit = {
  lat?: string;
  lon?: string;
  display_name?: string;
  address?: Record<string, string>;
  boundingbox?: [string, string, string, string];
  category?: string;
  type?: string;
};

function parseBBox(
  bb?: [string, string, string, string],
): [number, number, number, number] | null {
  if (!bb) return null;
  const n = bb.map(Number) as [number, number, number, number];
  return n.every((v) => Number.isFinite(v)) ? n : null;
}

function buildRegionKey(addr?: Record<string, string>): string | null {
  if (!addr) return null;
  const cc = (addr.country_code || "").toLowerCase();
  const city =
    addr.city ||
    addr.town ||
    addr.village ||
    addr.municipality ||
    addr.county ||
    addr.state ||
    "";
  if (!cc && !city) return null;
  const citySlug = city
    .toLowerCase()
    .replace(/[\s/]+/g, "_")
    .replace(/[^\p{L}\p{N}_-]/gu, "");
  return [cc || "xx", citySlug || "unknown"].join("/");
}

/** 依文字（地址或店名＋城市）查座標（全站快取 30 天，Nominatim 規定要快取） */
export function geocodeText(query: string): Promise<GeoResult | null> {
  const q = query.trim();
  if (!q) return Promise.resolve(null);
  return cached(`geo:q:${q.toLowerCase()}`, GEO_TTL, () => rawGeocodeText(q));
}

async function rawGeocodeText(query: string): Promise<GeoResult | null> {
  const q = query.trim();
  if (!q) return null;
  try {
    const res = await limitedFetch(
      `https://nominatim.openstreetmap.org/search?format=jsonv2&addressdetails=1&limit=1&q=${encodeURIComponent(
        q,
      )}`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) },
    );
    if (!res || !res.ok) return null;
    const hits = (await res.json()) as NominatimHit[];
    const h = hits?.[0];
    if (!h?.lat || !h?.lon) return null;
    const lat = Number(h.lat);
    const lng = Number(h.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
    return {
      lat,
      lng,
      displayName: h.display_name || q,
      regionKey: buildRegionKey(h.address),
      boundingBox: parseBBox(h.boundingbox),
      osmClass: h.category ?? null,
      osmType: h.type ?? null,
    };
  } catch {
    return null;
  }
}

/** 反查：已有座標，補 region_key / 顯示地址（全站快取 30 天） */
export function reverseGeocode(lat: number, lng: number): Promise<GeoResult | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return Promise.resolve(null);
  return cached(`geo:r:${lat.toFixed(5)},${lng.toFixed(5)}`, GEO_TTL, () =>
    rawReverseGeocode(lat, lng),
  );
}

async function rawReverseGeocode(
  lat: number,
  lng: number,
): Promise<GeoResult | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  try {
    const res = await limitedFetch(
      `https://nominatim.openstreetmap.org/reverse?format=jsonv2&addressdetails=1&lat=${lat}&lon=${lng}`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) },
    );
    if (!res || !res.ok) return null;
    const h = (await res.json()) as NominatimHit;
    return {
      lat,
      lng,
      displayName: h.display_name || "",
      regionKey: buildRegionKey(h.address),
      boundingBox: parseBBox(h.boundingbox),
      osmClass: h.category ?? null,
      osmType: h.type ?? null,
    };
  } catch {
    return null;
  }
}
