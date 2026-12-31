/**
 * 「使用者想排的類型」的網路候選（口袋名單沒有時才用，全部免費）：
 *  - 美容：Wikivoyage「Do」段落裡的按摩 / SPA / 美容推薦 → 不夠再用 OSM 的 shop=massage / beauty、leisure=spa
 *  - 購物：Wikivoyage「Buy」段落的商場 / 市集推薦 → 不夠再用 OSM 的 shop=mall / department_store、marketplace
 *
 * Wikivoyage 推薦 popularity = 3（當精選層），OSM = 1~2（補位）。
 * 美容嚴格排除成人性質的按摩店（東南亞很多），只要名稱 / 說明沾到相關字眼就不收。
 * mealSlots：美容 = ["beauty"]、購物 = ["shopping"]，排程引擎用「嚴格時段」挑，不會被拿去當一般景點以外的用途。
 */

import { cached } from "@/lib/external/svc";
import { haversineKm } from "@/lib/map/geo";
import type { SpotSeed } from "@/lib/itinerary/types";
import {
  fetchWikivoyageSection,
  geocodeVenue,
  parseFreeHours,
  resolveCity,
  sleep,
  type CityInfo,
  type WvListing,
} from "./wikivoyage";
import { overpassQuery } from "./overpass-client";
import { parseOsmOpeningHours } from "@/lib/places/osm-hours";
import type { OpeningHours } from "@/lib/places/types";

const MAX_KM_FROM_CENTER = 25;
const GEOCODE_BUDGET = 4;
const OSM_MIN = 6; // Wikivoyage 少於這個數量才用 OSM 補

const BEAUTY_RE =
  /massage|\bspa\b|reflexology|foot\s?(massage|care)|nail|beauty|facial|hammam|sauna|jjimjilbang|onsen|按摩|足療|エステ|マッサージ/i;
/** 成人性質：一律不收 */
const ADULT_RE =
  /happy\s?ending|soapland|nuru|body[\s-]?to[\s-]?body|\bb2b\b|erotic|go-?go|red.?light|brothel|escort|\badult\b|18\+|gentlemen|hostess|sexy|ladyboy|lady\s?boy|kinky|tantra/i;
const SHOP_RE =
  /mall|market|bazaar|plaza|department|shopping|arcade|outlet|walking street|night market|souvenir|craft|夜市|市集|商場/i;

const NOT_SHOP_RE =
  /super\s?market|grocer|convenience|7-?eleven|family\s?mart|pharmacy|drug\s?store|book|mini\s?mart|\btops\b|rimping/i;


function seed(
  name: string,
  kind: "beauty" | "shopping",
  lat: number,
  lng: number,
  hours: string | OpeningHours | null,
  popularity: number,
  link: string | null,
): SpotSeed {
  return {
    title: name,
    category: kind === "beauty" ? "beauty" : "spot",
    lat,
    lng,
    durationMinutes: kind === "beauty" ? 90 : 120,
    mealSlots: [kind],
    openingHours:
      (typeof hours === "string" ? parseFreeHours(hours) : hours) ?? undefined,
    popularity,
    socialLink:
      link ??
      `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(name)}`,
  };
}

type OverpassEl = {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

async function osmAround(city: CityInfo, filters: string[]): Promise<OverpassEl[]> {
  const around = `around:5000,${city.lat},${city.lng}`;
  const query = `[out:json][timeout:25];(${filters
    .map((f) => `nwr${f}["name"](${around});`)
    .join("")});out center 60;`;
  const data = await overpassQuery<{ elements?: OverpassEl[] }>(query);
  return data?.elements ?? [];
}

/**
 * OSM 沒有評分；用「資料完整度」當粗略的熱門度：有官網 / 營業時間 / 電話 / 連鎖品牌的店通常比較有在經營。
 * 1 ～ 2.75，永遠排在 Wikivoyage 推薦（3）後面。
 */
function osmPopularity(t: Record<string, string>): number {
  let p = 1;
  if (t.website || t["contact:website"]) p += 0.5;
  if (t.opening_hours) p += 0.5;
  if (t.phone || t["contact:phone"]) p += 0.25;
  if (t.brand || t["brand:wikidata"]) p += 0.25;
  if (t.wikipedia || t.wikidata) p += 0.25;
  return Math.min(2.75, p);
}

async function build(
  city: string,
  kind: "beauty" | "shopping",
): Promise<SpotSeed[]> {

  const info = await resolveCity(city);
  if (!info || !Number.isFinite(info.lat)) return [];
  const near = (lat: number, lng: number) =>
    haversineKm([info.lat, info.lng], [lat, lng]) <= MAX_KM_FROM_CENTER;

  const out: SpotSeed[] = [];
  const seen = new Set<string>();
  const add = (s: SpotSeed) => {
    const k = s.title.toLowerCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(s);
    }
  };

  const wants = (l: WvListing) => {
    const text = `${l.heading} ${l.name} ${l.content}`;
    if (ADULT_RE.test(text)) return false;
    // 美容只看小標題 / 店名：說明文字裡順口提到 massage 的瑜伽教室、公園不算
    if (kind === "beauty") return BEAUTY_RE.test(`${l.heading} ${l.name}`);
    // 購物也只看小標題 / 店名；超市、便利商店、書店、藥妝不算「逛街行程」
    const head = `${l.heading} ${l.name}`;
    return SHOP_RE.test(head) && !NOT_SHOP_RE.test(head) && !BEAUTY_RE.test(l.name);
  };

  const listings = (
    await fetchWikivoyageSection(info, kind === "beauty" ? "Do" : "Buy")
  ).filter(wants);
  let budget = GEOCODE_BUDGET;
  for (const l of listings) {
    let { lat, lng } = l;
    if ((lat == null || lng == null) && budget > 0) {
      budget--;
      await sleep(1100);
      const g = await geocodeVenue(l.name, info.en);
      if (g) ({ lat, lng } = g);
    }
    if (lat == null || lng == null || !near(lat, lng)) continue;
    add(seed(l.name, kind, lat, lng, l.hours, 3, l.url ?? null));
  }

  if (out.length < OSM_MIN) {
    const filters =
      kind === "beauty"
        ? ['["shop"~"^(massage|beauty)$"]', '["leisure"~"^(spa|sauna)$"]', '["amenity"="spa"]']
        : ['["shop"~"^(mall|department_store)$"]', '["amenity"="marketplace"]'];
    for (const el of await osmAround(info, filters)) {
      const t = el.tags ?? {};
      const name = t["name:en"] || t.name;
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (!name || lat == null || lng == null || !near(lat, lng)) continue;
      if (ADULT_RE.test(`${name} ${t.description ?? ""}`)) continue;
      add(
        seed(
          name,
          kind,
          lat,
          lng,
          t.opening_hours ? parseOsmOpeningHours(t.opening_hours) : null,
          osmPopularity(t),
          null,
        ),
      );
    }
  }

  out.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  return out;
}

/** 全站共用 3 天 */
export function getBeautySpots(city: string): Promise<SpotSeed[]> {
  return cached(`beauty:${city.trim().toLowerCase()}`, 3 * 86400, () => build(city, "beauty"));
}

export function getShoppingSpots(city: string): Promise<SpotSeed[]> {
  return cached(`shopping:${city.trim().toLowerCase()}`, 3 * 86400, () =>
    build(city, "shopping"),
  );
}
