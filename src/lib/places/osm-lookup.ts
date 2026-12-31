/**
 * 用免費的 Overpass API 找座標附近、名稱相符、且帶 opening_hours 標籤的 OSM 節點，
 * 把它的營業時間解析成我們的 OpeningHours。best-effort：慢 / 失敗 / 找不到 → 回 null。
 */

import { limitedFetch } from "@/lib/external/limited-fetch";
import { API_USER_AGENT } from "@/lib/net";
import type { OpeningHours } from "./types";
import { parseOsmOpeningHours } from "./osm-hours";

const ENDPOINT = "https://overpass-api.de/api/interpreter";

function norm(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\s\-_.,'’·]/g, "")
    .replace(/[（(].*?[)）]/g, "");
}

type OsmElem = {
  tags?: Record<string, string>;
  lat?: number;
  lon?: number;
  center?: { lat: number; lon: number };
};

export type OsmHoursResult = {
  hours: OpeningHours;
  raw: string;
  matchedName?: string;
};

export async function fetchOsmOpeningHours(
  lat: number,
  lng: number,
  name: string,
): Promise<OsmHoursResult | null> {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  const q = `[out:json][timeout:12];nwr(around:80,${lat},${lng})["opening_hours"];out tags center 40;`;

  try {
    const res = await limitedFetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": API_USER_AGENT,
      },
      body: "data=" + encodeURIComponent(q),
      signal: AbortSignal.timeout(15000),
    });
    if (!res || !res.ok) return null;
    const json = (await res.json()) as { elements?: OsmElem[] };
    const els = (json.elements ?? []).filter((e) => e.tags?.opening_hours);
    if (els.length === 0) return null;

    const target = norm(name);
    const scored = els
      .map((e) => {
        const nm = norm(
          e.tags?.["name:en"] || e.tags?.name || e.tags?.["name:ja"] || "",
        );
        let score = 0;
        if (nm && target) {
          if (nm === target) score = 3;
          else if (nm.includes(target) || target.includes(nm)) score = 2;
        }
        return { e, score };
      })
      .sort((a, b) => b.score - a.score);

    // 有名稱相符的就用它；完全沒相符時，只有唯一一筆才敢用
    const best =
      scored[0].score > 0
        ? scored[0].e
        : els.length === 1
          ? els[0]
          : null;
    if (!best) return null;

    const rawHours = best.tags!.opening_hours;
    const parsed = parseOsmOpeningHours(rawHours);
    if (!parsed) return null;

    return {
      hours: parsed,
      raw: rawHours,
      matchedName: best.tags?.name,
    };
  } catch {
    return null;
  }
}
