/**
 * 夜生活候選（酒吧 / 夜店 / live bar / 深夜咖啡），全部免費、免金鑰：
 *
 *  1. Wikivoyage（維基旅遊）城市頁的「Drink」段落 —— 旅人共同編寫的推薦清單，當作「熱門度」訊號。
 *     很多條目附營業時間（例：19:00-02:00 daily）與座標；沒座標的用 Nominatim 補查（有額度）。
 *     大城市（曼谷、東京）的推薦寫在分區子頁，主頁不夠時會往下抓幾個分區。
 *  2. OpenStreetMap（Overpass）的 bar / pub / nightclub / biergarten，
 *     以及 opening_hours 顯示開到 22:00 之後的咖啡廳 —— Wikivoyage 不夠時才補。
 *
 * 只收「確定是夜間營業」的店：酒吧 / 夜店本來就是晚上開，營業時間不明也收；
 * 咖啡廳一定要看得到營業到深夜才收（不然晚上 9 點排一間 6 點就關的咖啡廳）。
 *
 * mealSlots 用來讓排程引擎分辨：late_night（都有）、bar（酒吧類）、club（夜店類）。
 */

import { cached } from "@/lib/external/svc";
import { haversineKm } from "@/lib/map/geo";
import { parseOsmOpeningHours } from "@/lib/places/osm-hours";
import type { OpeningHours } from "@/lib/places/types";
import type { SpotSeed } from "@/lib/itinerary/types";
import {
  fetchWikivoyageSection,
  geocodeVenue,
  opensLate,
  parseFreeHours,
  resolveCity,
  sleep,
  type CityInfo,
} from "./wikivoyage";
import { overpassQuery } from "./overpass-client";

export { opensLate, parseFreeHours } from "./wikivoyage";

const MAX_KM_FROM_CENTER = 25;
const GEOCODE_BUDGET = 5; // 沒座標的 Wikivoyage 條目，最多補查幾間（Nominatim 1 req/s）

type Kind = "bar" | "club" | "cafe";


// ── 分類 / 營業時間（純函式）───────────────────────────────────────────

const CLUB_RE = /night\s?club|\bclub(bing)?\b|disco|\bdj\b|dance/i;
/** 成人娛樂場所：不自動排進行程 */
const ADULT_RE =
  /go-?go|girlie|red.?light|\badult\b|strip\s?(club|bar)|hostess|soapland|erotic|ladyboy show|ping.?pong show/i;
/** 特定客群的店：照收，但排在一般推薦後面（使用者自己的口袋名單不受影響） */
const NICHE_RE = /\bgay\b|lgbt|lesbian|queer|sapphic/i;
const BAR_RE =
  /\bbars?\b|\bpubs?\b|brew|beer|cocktail|wine|lounge|jazz|live music|izakaya|speakeasy|tap\s?room|sake|rooftop|whisk(e)?y|gin\b|taproom|biergarten/i;
const CAFE_RE = /caf[eé]|coffee|tea\s?house|teahouse|espresso|roaster/i;

/** 由小節標題 + 名稱 + 說明判斷是酒吧 / 夜店 / 咖啡；都不像就回 null（不收） */
export function classifyNightlife(
  heading: string,
  name: string,
  content: string,
): Kind | null {
  const text = `${name} ${content}`;
  if (ADULT_RE.test(heading) || ADULT_RE.test(text)) return null;
  if (CLUB_RE.test(heading) || CLUB_RE.test(text)) return "club";
  if (BAR_RE.test(name)) return "bar";
  if (CAFE_RE.test(name)) return "cafe";
  if (CAFE_RE.test(heading)) return "cafe";
  if ((BAR_RE.test(heading) || /nightlife|drink/i.test(heading)) && !CAFE_RE.test(text)) {
    return "bar";
  }
  if (BAR_RE.test(text)) return "bar";
  if (CAFE_RE.test(text)) return "cafe";
  return null;
}

function seedOf(
  name: string,
  kind: Kind,
  lat: number,
  lng: number,
  oh: OpeningHours | null,
  popularity: number,
  link: string | null,
): SpotSeed {
  return {
    title: name,
    category: kind === "cafe" ? "cafe" : "nightlife",
    lat,
    lng,
    durationMinutes: kind === "club" ? 150 : kind === "bar" ? 120 : 90,
    mealSlots:
      kind === "club"
        ? ["late_night", "club"]
        : kind === "bar"
          ? ["late_night", "bar"]
          : ["late_night", "coffee_break"],
    openingHours: oh ?? undefined,
    popularity,
    socialLink:
      link ??
      `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(name)}`,
  };
}

// ── OpenStreetMap ────────────────────────────────────────────────────

type OverpassEl = {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

async function fetchOsmNightlife(city: CityInfo): Promise<SpotSeed[]> {
  // 大城市查整個咖啡廳 + 酒吧太重會逾時；只查市中心 5km 內的酒吧類，深夜咖啡交給 Wikivoyage / 口袋名單
  const around = `around:5000,${city.lat},${city.lng}`;
  const query = `[out:json][timeout:25];
    nwr["amenity"~"^(bar|pub|nightclub|biergarten)$"]["name"](${around});
    out center 80;`;
  const data = await overpassQuery<{ elements?: OverpassEl[] }>(query);
  const out: SpotSeed[] = [];
  for (const el of data?.elements ?? []) {
    const t = el.tags ?? {};
    const name = t["name:en"] || t.name;
    const lat = el.lat ?? el.center?.lat;
    const lng = el.lon ?? el.center?.lon;
    if (!name || lat == null || lng == null) continue;
    const oh = t.opening_hours ? parseOsmOpeningHours(t.opening_hours) : null;
    const kind: Kind =
      t.amenity === "nightclub" ? "club" : t.amenity === "cafe" ? "cafe" : "bar";
    if (kind === "cafe" && !opensLate(oh)) continue;
    out.push(seedOf(name, kind, lat, lng, oh, t.wikipedia || t.wikidata ? 2 : 1, null));
  }
  return out;
}

// ── 對外 ──────────────────────────────────────────────────────────────

/**
 * 某個城市的夜生活候選。Wikivoyage 推薦 popularity = 3（排在 OSM 前面），OSM = 1~2。
 * 失敗 / 查不到就回空陣列（排程會略過夜生活時段、給提醒），不擋整次排程。
 */
export function getNightlifeSpots(city: string): Promise<SpotSeed[]> {
  // 全站共用 3 天：第一個人查清邁要 10–20 秒，之後大家都是即時
  return cached(`night:${city.trim().toLowerCase()}`, 3 * 86400, () => buildNightlife(city));
}

async function buildNightlife(city: string): Promise<SpotSeed[]> {

  const info = await resolveCity(city);
  if (!info || !Number.isFinite(info.lat)) return [];
  const near = (lat: number, lng: number) =>
    haversineKm([info.lat, info.lng], [lat, lng]) <= MAX_KM_FROM_CENTER;

  const seeds: SpotSeed[] = [];
  const seen = new Set<string>();
  const add = (s: SpotSeed) => {
    const k = s.title.toLowerCase();
    if (seen.has(k)) return;
    seen.add(k);
    seeds.push(s);
  };

  const listings = await fetchWikivoyageSection(info, "Drink");
  let budget = GEOCODE_BUDGET;
  for (const l of listings) {
    const kind = classifyNightlife(l.heading, l.name, l.content);
    if (!kind) continue;
    const oh = parseFreeHours(l.hours);
    if (kind === "cafe" && !opensLate(oh)) continue;
    let lat = l.lat;
    let lng = l.lng;
    if ((lat == null || lng == null) && budget > 0) {
      budget--;
      await sleep(1100);
      const g = await geocodeVenue(l.name, info.en);
      if (g) ({ lat, lng } = g);
    }
    if (lat == null || lng == null || !near(lat, lng)) continue;
    const niche = NICHE_RE.test(`${l.heading} ${l.name} ${l.content}`);
    add(seedOf(l.name, kind, lat, lng, oh, niche ? 1.5 : 3, l.url ?? null));
  }

  if (seeds.filter((s) => s.category === "nightlife").length < 8) {
    for (const s of await fetchOsmNightlife(info)) {
      if (s.lat != null && s.lng != null && near(s.lat, s.lng)) add(s);
    }
  }

  seeds.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
  return seeds;
}
