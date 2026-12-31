"use server";

import { allowViewer } from "@/lib/guest";
import { polylineKm, type LatLng } from "@/lib/map/geo";
import { carMinutes, estimateTravel } from "@/lib/itinerary/travel";
import { limitedFetch } from "@/lib/external/limited-fetch";
import { cached } from "@/lib/external/svc";

export type DayRoute = {
  /** 折線座標 [lat, lng][]；route 模式為實際道路幾何，straight 模式即原始停留點 */
  line: LatLng[];
  distanceKm: number;
  /** 行車時間（分鐘）；straight 模式為 null */
  durationMin: number | null;
  mode: "route" | "straight";
};

type OrsGeoJson = {
  features?: {
    geometry?: { coordinates?: [number, number][] };
    properties?: { summary?: { distance?: number; duration?: number } };
  }[];
};

function straight(points: LatLng[]): DayRoute {
  return {
    line: points,
    distanceKm: Number(polylineKm(points).toFixed(2)),
    durationMin: null,
    mode: "straight",
  };
}

/**
 * 取某一天停留點的路線。優先打 OpenRouteService（免費、免綁卡，key 在後端）；
 * 沒 key 或呼叫失敗時，退回直線連點 + Haversine 估距。
 */
export async function fetchDayRoute(points: LatLng[]): Promise<DayRoute> {
  // 分享頁的訪客也能看路線（依 IP 限速）；限速時退回直線，不影響畫面
  if (!(await allowViewer("route"))) return straight(points.slice(0, 50));

  if (points.length < 2) {
    return { line: points, distanceKm: 0, durationMin: null, mode: "straight" };
  }

  const key = process.env.OPENROUTESERVICE_API_KEY;
  if (!key) return straight(points);
  const cacheKey = points
    .slice(0, 50)
    .map(([a, b]) => `${Number(a).toFixed(5)},${Number(b).toFixed(5)}`)
    .join("|");
  // 路線全站共用 7 天
  return cached(`route:${cacheKey}`, 7 * 86400, () => orsRoute(points, key));
}

async function orsRoute(points: LatLng[], key: string): Promise<DayRoute> {

  try {
    const res = await limitedFetch(
      "https://api.openrouteservice.org/v2/directions/driving-car/geojson",
      {
        method: "POST",
        headers: {
          Authorization: key,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          coordinates: points.slice(0, 50).map(([lat, lng]) => [lng, lat]),
        }),
        signal: AbortSignal.timeout(12000),
      },
    );
    if (!res || !res.ok) return straight(points);

    const data = (await res.json()) as OrsGeoJson;
    const feature = data.features?.[0];
    const coords = feature?.geometry?.coordinates;
    if (!coords || coords.length === 0) return straight(points);

    const summary = feature?.properties?.summary;
    return {
      line: coords.map(([lng, lat]) => [lat, lng] as LatLng),
      distanceKm: summary?.distance
        ? Number((summary.distance / 1000).toFixed(2))
        : Number(polylineKm(points).toFixed(2)),
      durationMin: summary?.duration
        ? Math.round(summary.duration / 60)
        : null,
      mode: "route",
    };
  } catch {
    return straight(points);
  }
}

// ── 行程之間的移動時間（步行 + 開車，一天各打一次 ORS）────────────────

export type LegMode = { minutes: number; km: number };
export type DayLeg = {
  walk: LegMode;
  car: LegMode;
  /** route = OpenRouteService 實際道路；estimate = 直線距離估算（沒 key / 查詢失敗） */
  source: "route" | "estimate";
};


type OrsMatrix = { durations?: (number | null)[][]; distances?: (number | null)[][] };

/**
 * ORS 距離矩陣：sources = 第 0..n-2 點、destinations = 第 1..n-1 點，取對角線 = 相鄰兩點。
 * （directions API 要開逐步導航才會回每段時間，資料量大很多，所以用 matrix。）
 */
async function orsSegments(
  profile: "foot-walking" | "driving-car",
  points: LatLng[],
  key: string,
): Promise<LegMode[] | null> {
  try {
    const n = points.length;
    const res = await limitedFetch(`https://api.openrouteservice.org/v2/matrix/${profile}`, {
      method: "POST",
      headers: { Authorization: key, "Content-Type": "application/json" },
      body: JSON.stringify({
        locations: points.map(([lat, lng]) => [lng, lat]),
        sources: Array.from({ length: n - 1 }, (_, i) => i),
        destinations: Array.from({ length: n - 1 }, (_, i) => i + 1),
        metrics: ["duration", "distance"],
      }),
      signal: AbortSignal.timeout(12000),
    });
    if (!res || !res.ok) return null;
    const m = (await res.json()) as OrsMatrix;
    const out: LegMode[] = [];
    for (let i = 0; i < n - 1; i++) {
      const d = m.durations?.[i]?.[i];
      const km = m.distances?.[i]?.[i];
      if (d == null || km == null) return null;
      out.push({
        minutes: Math.max(1, Math.round(d / 60)),
        km: Number((km / 1000).toFixed(2)),
      });
    }
    return out;
  } catch {
    return null;
  }
}

/**
 * 一天裡相鄰停留點之間的移動時間（步行 / 開車都給，畫面自己挑建議方式）。
 * 回傳長度 = points.length - 1。ORS 免費額度 2000 次 / 日，結果快取 6 小時。
 */
export async function fetchDayLegs(points: LatLng[]): Promise<DayLeg[]> {
  // 分享頁的訪客也能看移動時間（依 IP 限速）；限速時回空，畫面會用直線估算
  if (!(await allowViewer("legs"))) return [];
  const pts = points
    .filter(
      (p) =>
        Array.isArray(p) &&
        Number.isFinite(p[0]) &&
        Number.isFinite(p[1]) &&
        Math.abs(p[0]) <= 90 &&
        Math.abs(p[1]) <= 180,
    )
    .slice(0, 40);
  if (pts.length < 2 || pts.length !== points.length) return [];

  const cacheKey = pts.map(([a, b]) => `${a.toFixed(5)},${b.toFixed(5)}`).join("|");
  // 同一組停留點的移動時間全站共用 7 天（ORS 每日額度有限）
  return cached(`legs:${cacheKey}`, 7 * 86400, () => computeLegs(pts));
}

async function computeLegs(pts: LatLng[]): Promise<DayLeg[]> {

  const estimate = (i: number): DayLeg => {
    const a = { lat: pts[i][0], lng: pts[i][1] };
    const b = { lat: pts[i + 1][0], lng: pts[i + 1][1] };
    const km = estimateTravel(a, b).km;
    return {
      walk: { minutes: Math.max(1, Math.round((km / 4.5) * 60)), km: Number(km.toFixed(2)) },
      car: {
        minutes: carMinutes(km),
        km: Number(km.toFixed(2)),
      },
      source: "estimate",
    };
  };

  const key = process.env.OPENROUTESERVICE_API_KEY;
  let legs: DayLeg[];
  if (!key) {
    legs = pts.slice(1).map((_, i) => estimate(i));
  } else {
    const [walk, car] = await Promise.all([
      orsSegments("foot-walking", pts, key),
      orsSegments("driving-car", pts, key),
    ]);
    legs = pts.slice(1).map((_, i) => {
      const e = estimate(i);
      if (!walk && !car) return e;
      return {
        walk: walk?.[i] ?? e.walk,
        car: car?.[i] ?? e.car,
        source: "route",
      };
    });
  }
  return legs;
}
