import type { SpotSeed, SpotSource } from "@/lib/itinerary/types";
import { cached } from "@/lib/external/svc";
import { fetchOverpassSpots } from "./overpass";
import tokyo from "./data/tokyo.json";
import osaka from "./data/osaka.json";
import kyoto from "./data/kyoto.json";
import taipei from "./data/taipei.json";
import seoul from "./data/seoul.json";

const CURATED: Record<string, SpotSeed[]> = {
  tokyo: tokyo as unknown as SpotSeed[],
  osaka: osaka as unknown as SpotSeed[],
  kyoto: kyoto as unknown as SpotSeed[],
  taipei: taipei as unknown as SpotSeed[],
  seoul: seoul as unknown as SpotSeed[],
};

/** 目的地字串（含中英日韓寫法）對應到精選資料的 key */
const ALIASES: { match: string[]; key: string }[] = [
  { match: ["東京", "tokyo", "とうきょう"], key: "tokyo" },
  { match: ["大阪", "osaka", "おおさか"], key: "osaka" },
  { match: ["京都", "kyoto", "きょうと"], key: "kyoto" },
  { match: ["台北", "臺北", "taipei"], key: "taipei" },
  { match: ["首爾", "首尔", "漢城", "seoul", "서울"], key: "seoul" },
];

/**
 * 取某目的地的景點清單。先比對精選資料；沒有就退回免費的 OpenStreetMap（best-effort）。
 * source 讓 UI 能標示資料來源（精選 / OpenStreetMap / 無）。
 */
export async function getSpots(
  destination: string,
): Promise<{ spots: SpotSeed[]; source: SpotSource }> {
  const norm = destination.trim().toLowerCase();

  for (const { match, key } of ALIASES) {
    if (match.some((m) => norm.includes(m.toLowerCase()))) {
      return { spots: CURATED[key], source: "curated" };
    }
  }

  // OSM 查詢很重、公用伺服器名額少：同一個目的地的結果全站共用 7 天
  const osm = await cached(`spots:${norm}`, 7 * 86400, () =>
    fetchOverpassSpots(destination),
  );
  if (osm.length > 0) return { spots: osm, source: "osm" };

  return { spots: [], source: "none" };
}
