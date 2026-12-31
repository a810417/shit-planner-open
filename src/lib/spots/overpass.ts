import { overpassQuery } from "./overpass-client";
import { limitedFetch } from "@/lib/external/limited-fetch";
import type { SpotSeed } from "@/lib/itinerary/types";
import { API_USER_AGENT } from "@/lib/net";
import { inferCategory } from "@/lib/places/classify";
import { CATEGORY_META } from "@/lib/places/types";
import { parseOsmOpeningHours } from "@/lib/places/osm-hours";
import type { SpotTheme } from "./themes";

const UA = API_USER_AGENT;

type NominatimHit = {
  boundingbox?: [string, string, string, string]; // [south, north, west, east]
};

type OverpassElement = {
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
  tags?: Record<string, string>;
};

/** 目的地字串 → Overpass 用的 bbox 字串 `south,west,north,east`；查不到回 null。 */
async function geocodeBBox(destination: string): Promise<string | null> {
  const geoRes = await limitedFetch(
    `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(
      destination,
    )}`,
    { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) },
  );
  if (!geoRes || !geoRes.ok) return null;
  const hits = (await geoRes.json()) as NominatimHit[];
  const bb = hits?.[0]?.boundingbox;
  if (!bb) return null;
  const [south, north, west, east] = bb.map(Number);
  if ([south, north, west, east].some((n) => !Number.isFinite(n))) return null;
  return `${south},${west},${north},${east}`;
}

function igSearchLink(name: string): string {
  return `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(
    name,
  )}`;
}

/**
 * 依主題抓某目的地的當地景點（給「主題探索」區塊用）。
 * 用 Nominatim 取範圍框 + Overpass 依主題 tag 查詢，帶 wikidata / wikipedia 的排前面。
 * best-effort、免金鑰、免綁卡，失敗回空陣列。
 */
export async function fetchThemedSpots(
  destination: string,
  theme: SpotTheme,
): Promise<SpotSeed[]> {
  try {
    const bbox = await geocodeBBox(destination);
    if (!bbox) return [];

    const body = theme.filters.map((f) => `${f}(${bbox});`).join("\n      ");
    const query = `[out:json][timeout:25];(
      ${body}
    );out center 120;`;

    const data = await overpassQuery<{ elements?: OverpassElement[] }>(query, 25000);
    if (!data) return [];

    const seen = new Set<string>();
    const spots: SpotSeed[] = [];
    for (const el of data.elements ?? []) {
      const name = (
        el.tags?.["name:zh"] ||
        el.tags?.name ||
        el.tags?.["name:en"] ||
        ""
      ).trim();
      const lat = el.lat ?? el.center?.lat;
      const lng = el.lon ?? el.center?.lon;
      if (!name || lat == null || lng == null) continue;
      // 同名（不分大小寫）或幾乎同座標的視為重複，OSM 常把同一景點拆成 node + way
      const dedupeKey = `${name.toLowerCase()}@${lat.toFixed(4)},${lng.toFixed(4)}`;
      if (seen.has(name.toLowerCase()) || seen.has(dedupeKey)) continue;
      seen.add(name.toLowerCase());
      seen.add(dedupeKey);
      const hasWiki = Boolean(el.tags?.wikidata || el.tags?.wikipedia);
      spots.push({
        title: name,
        category: "spot",
        lat,
        lng,
        socialLink: igSearchLink(name),
        durationMinutes: 90,
        popularity: hasWiki ? 2 : 1,
        // OSM 的 opening_hours 標籤：有的話帶上，排程才能避開已打烊的時段
        openingHours: el.tags?.opening_hours
          ? (parseOsmOpeningHours(el.tags.opening_hours) ?? undefined)
          : undefined,
      });
    }
    spots.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
    return spots.slice(0, 30);
  } catch {
    return [];
  }
}

/** 從 OSM tags 反推「主分類標籤」（class=type），給 inferCategory 用 */
function primaryTag(
  tags: Record<string, string>,
): { cls: string | null; type: string | null } {
  for (const key of ["amenity", "shop", "tourism", "historic", "leisure", "natural"]) {
    if (tags[key]) return { cls: key, type: tags[key] };
  }
  return { cls: null, type: null };
}

/** SpotSeed.category 只收 spot/cafe/dessert/dining；其餘（住宿/購物/其他）一律退回 spot */
const ALLOWED_CATS = new Set(["spot", "cafe", "dessert", "dining"]);

/**
 * 不在精選清單的目的地 → 用免費的 OpenStreetMap 資料補位：
 * Nominatim 取範圍框，Overpass 一次抓兩類：
 *   1. 帶 wikidata 標籤的景點（知名度近似，以有無 wikipedia 標籤粗略排序）
 *   2. 餐廳／咖啡廳／甜點烘焙店（不要求 wikidata——OSM 上的餐飲點幾乎都沒有，
 *      要求了等於永遠查不到，這也是先前「自動編排排不到店家」的根因）
 * 每筆用既有的 inferCategory()（跟口袋名單收藏同一套免費分類邏輯）判斷細分類，
 * 再用 CATEGORY_META 帶出對應的 itineraryCategory / mealSlots / 預設停留時間。
 * 全程免金鑰、免綁卡，best-effort，失敗回空陣列。
 */
export async function fetchOverpassSpots(
  destination: string,
): Promise<SpotSeed[]> {
  try {
    const geoRes = await limitedFetch(
      `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(
        destination,
      )}`,
      { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) },
    );
    if (!geoRes || !geoRes.ok) return [];
    const hits = (await geoRes.json()) as NominatimHit[];
    const bb = hits?.[0]?.boundingbox;
    if (!bb) return [];
    const [south, north, west, east] = bb.map(Number);
    if ([south, north, west, east].some((n) => !Number.isFinite(n))) return [];

    // 每個類別分開 union + 各自的 out 上限，避免像餐廳這種數量多的標籤把全部配額吃光，
    // 害甜點店這種本來就少的標籤一筆都擠不進來（這正是「甜點時間排不到店」的原因）。
    const bbox = `${south},${west},${north},${east}`;
    const query = `[out:json][timeout:25];
    (
      node["tourism"="attraction"]["wikidata"](${bbox});
      node["tourism"="viewpoint"]["wikidata"](${bbox});
      node["tourism"="museum"]["wikidata"](${bbox});
      node["historic"]["wikidata"](${bbox});
    );
    out body 80;
    (
      node["amenity"="restaurant"]["name"](${bbox});
      node["amenity"="fast_food"]["name"](${bbox});
    );
    out body 60;
    (
      node["amenity"="cafe"]["name"](${bbox});
      node["shop"="coffee"]["name"](${bbox});
    );
    out body 40;
    (
      node["amenity"="ice_cream"]["name"](${bbox});
      node["shop"="bakery"]["name"](${bbox});
      node["shop"="pastry"]["name"](${bbox});
      node["shop"="confectionery"]["name"](${bbox});
    );
    out body 40;`;

    const data = await overpassQuery<{ elements?: OverpassElement[] }>(query, 28000);
    if (!data) return [];

    const seen = new Set<string>();
    const spots: SpotSeed[] = [];
    for (const el of data.elements ?? []) {
      const name = el.tags?.["name:en"] || el.tags?.name;
      if (!name || seen.has(name) || el.lat == null || el.lon == null) continue;
      seen.add(name);

      const { cls, type } = primaryTag(el.tags ?? {});
      const inferred = inferCategory({ osmClass: cls, osmType: type, hint: name });
      const meta = CATEGORY_META[inferred.category];
      const category = (
        ALLOWED_CATS.has(meta.itineraryCategory) ? meta.itineraryCategory : "spot"
      ) as SpotSeed["category"];

      spots.push({
        title: name,
        category,
        lat: el.lat,
        lng: el.lon,
        socialLink: `https://www.instagram.com/explore/search/keyword/?q=${encodeURIComponent(
          name,
        )}`,
        durationMinutes: meta.defaultDurationMin,
        mealSlots: category === "spot" ? undefined : meta.defaultSlots,
        popularity: el.tags?.wikipedia ? 2 : 1,
        openingHours: el.tags?.opening_hours
          ? (parseOsmOpeningHours(el.tags.opening_hours) ?? undefined)
          : undefined,
      });
    }
    spots.sort((a, b) => (b.popularity ?? 0) - (a.popularity ?? 0));
    // 不用小上限再裁一次：大部分項目 popularity 同分，排序後裁切容易把「本來就靠後面
    // 抓到」的甜點類整批切掉，等於白做了上面分類別各自配額的修正。
    // 查詢本身四段 out 加總最多 220 筆，這裡只當防呆上限，正常情況不會真的裁到東西。
    return spots.slice(0, 220);
  } catch {
    return [];
  }
}
