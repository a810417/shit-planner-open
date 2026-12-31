/**
 * 大眾運輸路線（Transitous，志工彙整各地業者公開時刻表的免費服務）。只在 server 端用。
 * 使用規定：https://transitous.org/api/ —— 必須開源、非商業、標示來源、帶聯絡方式，
 * 每天約 720 次以上要先聯絡他們。所以預設關閉（TRANSITOUS_ENABLED=1 才開），並控管每日總量。
 */

import { cached, reserveSlot } from "@/lib/external/svc";
import { limitedFetch } from "@/lib/external/limited-fetch";
import { haversineKm } from "@/lib/map/geo";
import { API_USER_AGENT } from "@/lib/net";
import { timezoneAt } from "@/lib/timezone";
import { safeHttpUrl } from "@/lib/url";
import { addMinutes, isRide, type Place, type RouteOption, type RouteStep } from "./shared";

const API = "https://api.transitous.org/api";

export function transitEnabled(): boolean {
  return process.env.TRANSITOUS_ENABLED === "1";
}

/** 某個時刻在某時區的當地時間 "YYYY-MM-DDTHH:mm" */
export function toLocal(iso: string, tz: string): string {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(new Date(iso))
      .map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

/** 當地時間 → UTC（算兩次，跨日光節約時間也對） */
export function localToUtc(local: string, tz: string): string {
  const want = Date.parse(`${local}:00Z`);
  let t = want;
  for (let i = 0; i < 2; i++) {
    t += want - Date.parse(`${toLocal(new Date(t).toISOString(), tz)}:00Z`);
  }
  return new Date(t).toISOString();
}

type RawPlace = {
  type?: string;
  name?: string;
  lat?: number;
  lon?: number;
  tz?: string;
  modes?: string[];
  areas?: { name?: string; default?: boolean }[];
};
type RawLeg = {
  mode?: string;
  displayName?: string;
  routeShortName?: string;
  routeLongName?: string;
  headsign?: string;
  agencyName?: string;
  agencyUrl?: string;
  duration?: number;
  startTime: string;
  endTime: string;
  from: { name?: string; tz?: string };
  to: { name?: string; tz?: string };
};
export type RawPlan = {
  itineraries?: { startTime: string; endTime: string; legs: RawLeg[] }[];
};

async function getJson<T>(path: string, params: Record<string, string>): Promise<T | null> {
  try {
    const res = await limitedFetch(`${API}${path}?${new URLSearchParams(params)}`, {
      headers: { "User-Agent": API_USER_AGENT },
      signal: AbortSignal.timeout(20000),
    });
    return res?.ok ? ((await res.json()) as T) : null;
  } catch {
    return null;
  }
}

/**
 * 全站用量上限：長期平均每 130 秒 1 次（約 665 次 / 天），平常沒用到的可以累積，一次最多連查 40 次左右。
 * 任何 24 小時內最多約 705 次，低於對方要求先聯絡的 720 次。
 * 做法：每查一次就把「下一個時段」往後推 130 秒，欠的時段超過 40 個就先停（回傳的等待時間不用真的等）。
 */
const BUDGET_INTERVAL_MS = 130_000;
const BUDGET_BURST = 40;
async function takeBudget(): Promise<boolean> {
  const wait = await reserveSlot(
    "transit:budget",
    BUDGET_INTERVAL_MS,
    (BUDGET_BURST - 1) * BUDGET_INTERVAL_MS,
  );
  return wait >= 0;
}

const validTz = (tz: string | undefined): string | null => {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat("en", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
};

/** 地點搜尋（車站 / 飯店 / 景點 / 地址），附當地時區；near = 目的地城市，讓附近的排前面 */
export async function searchPlaces(
  text: string,
  near: { lat: number; lng: number } | null,
): Promise<Place[]> {
  const q = text.trim().slice(0, 100);
  if (!q) return [];
  const params: Record<string, string> = { text: q };
  if (near) {
    params.place = `${near.lat.toFixed(2)},${near.lng.toFixed(2)}`;
    params.placeBias = "5";
  }
  const list = await cached(
    `transit:place:${params.place ?? ""}:${q.toLowerCase()}`,
    30 * 86400,
    () => getJson<RawPlace[]>("/v1/geocode", params),
  );
  return (list ?? [])
    .filter((s) => s.name && s.lat != null && s.lon != null)
    .map((s) => ({
      name: s.name!,
      lat: s.lat!,
      lng: s.lon!,
      tz: validTz(s.tz),
      area: s.areas?.find((a) => a.default)?.name,
    }));
}

/** 把服務回傳的路線整理成畫面要的樣子（時間都轉成當地時間） */
export function parsePlan(
  raw: RawPlan,
  q: { local: string; arriveBy: boolean; tz: string },
): RouteOption[] {
  const seen = new Set<string>();
  const out: RouteOption[] = [];
  for (const it of raw.itineraries ?? []) {
    const steps: RouteStep[] = [];
    for (const l of it.legs) {
      const minutes = Math.round((Date.parse(l.endTime) - Date.parse(l.startTime)) / 60000);
      if (l.mode === "WALK") {
        if (minutes >= 2) steps.push({ mode: "walk", minutes });
        continue;
      }
      steps.push({
        mode: l.mode ?? "OTHER",
        minutes,
        line: (l.displayName || l.routeShortName || l.routeLongName || l.agencyName || "大眾運輸").slice(0, 40),
        headsign: l.headsign?.slice(0, 60),
        operator: l.agencyName?.slice(0, 60),
        operatorUrl: safeHttpUrl(l.agencyUrl) ?? undefined,
        from: (l.from.name ?? "").slice(0, 80),
        to: (l.to.name ?? "").slice(0, 80),
        departAt: toLocal(l.startTime, validTz(l.from.tz) ?? q.tz),
        arriveAt: toLocal(l.endTime, validTz(l.to.tz) ?? q.tz),
      });
    }
    const rides = steps.filter(isRide);
    if (rides.length === 0) continue;

    // 出門 / 到達時間 = 第一段車之前、最後一段車之後的步行也算進去
    const ridesRaw = it.legs.filter((l) => l.mode !== "WALK");
    const lead = Math.round((Date.parse(ridesRaw[0].startTime) - Date.parse(it.startTime)) / 60000);
    const tail = Math.round(
      (Date.parse(it.endTime) - Date.parse(ridesRaw[ridesRaw.length - 1].endTime)) / 60000,
    );
    const departAt = addMinutes(rides[0].departAt!, -lead);
    const arriveAt = addMinutes(rides[rides.length - 1].arriveAt!, tail);

    // 服務有時會多給前一天 / 隔很久的班次，只留使用者問的那天
    if (q.arriveBy ? !arriveAt.startsWith(q.local.slice(0, 10)) : departAt > addMinutes(q.local, 1440)) {
      continue;
    }
    const key = rides.map((s) => `${s.line}@${s.departAt}`).join("|");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      kind: "transit",
      departAt,
      arriveAt,
      minutes: Math.round((Date.parse(it.endTime) - Date.parse(it.startTime)) / 60000),
      transfers: rides.length - 1,
      steps,
    });
  }
  return out.sort((a, b) => a.departAt.localeCompare(b.departAt));
}

/** 太遠或已過去的日期 → 接下來 7 天內同一個星期幾；本來就在 7 天內回 null */
export function referenceDateFor(date: string, today: string): string | null {
  const day = 86_400_000;
  const d = Date.parse(`${date}T00:00:00Z`);
  const t = Date.parse(`${today}T00:00:00Z`);
  const diff = Math.round((d - t) / day);
  if (diff >= 0 && diff <= 7) return null;
  const ahead = ((diff % 7) + 7) % 7 || 7;
  return new Date(t + ahead * day).toISOString().slice(0, 10);
}

/** 把參考日期的班次平移到使用者要的日期 */
export function shiftOptions(options: RouteOption[], from: string, to: string): RouteOption[] {
  const min = (Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 60000;
  return options.map((o) => ({
    ...o,
    departAt: addMinutes(o.departAt, min),
    arriveAt: addMinutes(o.arriveAt, min),
    steps: o.steps.map((s) => ({
      ...s,
      departAt: s.departAt && addMinutes(s.departAt, min),
      arriveAt: s.arriveAt && addMinutes(s.arriveAt, min),
    })),
  }));
}

export async function searchTransit(
  from: Place,
  to: Place,
  local: string,
  arriveBy: boolean,
): Promise<{ status: "ok" | "none" | "busy"; options: RouteOption[]; referenceDate: string | null }> {
  const at = arriveBy ? to : from;
  const tz = at.tz ?? timezoneAt(at.lat, at.lng);
  if (!tz) return { status: "none", options: [], referenceDate: null };

  const run = async (when: string): Promise<RouteOption[] | null> => {
    const params = {
      fromPlace: `${from.lat.toFixed(5)},${from.lng.toFixed(5)}`,
      toPlace: `${to.lat.toFixed(5)},${to.lng.toFixed(5)}`,
      time: localToUtc(when, tz),
      arriveBy: String(arriveBy),
      numItineraries: "6",
    };
    const raw = await cached(
      `transit:plan:${Object.values(params).join("|")}`,
      12 * 3600,
      async () => ((await takeBudget()) ? getJson<RawPlan>("/v5/plan", params) : null),
    );
    return raw ? parsePlan(raw, { local: when, arriveBy, tz }) : null;
  };

  const exact = await run(local);
  if (exact && exact.length > 0) return { status: "ok", options: exact, referenceDate: null };

  const [date, time] = local.split("T");
  const ref = referenceDateFor(date, toLocal(new Date().toISOString(), tz).slice(0, 10));
  if (exact && ref) {
    const alt = await run(`${ref}T${time}`);
    if (alt && alt.length > 0) {
      return { status: "ok", options: shiftOptions(alt, ref, date), referenceDate: ref };
    }
    if (!alt) return { status: "busy", options: [], referenceDate: null };
  }
  return { status: exact ? "none" : "busy", options: [], referenceDate: null };
}

/** 兩地直線距離（公里） */
export function distanceKm(a: Place, b: Place): number {
  return haversineKm([a.lat, a.lng], [b.lat, b.lng]);
}
