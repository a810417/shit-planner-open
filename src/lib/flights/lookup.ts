import type { FlightCandidate, FlightDirection, LookupResult } from "./types";
import { todayInTaipei } from "@/lib/utils";
import { parseFlightCode } from "./types";
import { hasTdxKeys, tdxScheduleByNumber, tdxFidsByAirport } from "./tdx";
import { hasAdbKey, adbByNumber, adbByAirport } from "./aerodatabox";

/** 台灣機場 IATA —— FIDS 即時航班只有台灣機場的資料 */
const TW_AIRPORTS = new Set(["TPE", "TSA", "KHH", "RMQ", "TNN", "CYI", "HUN", "TTT", "MZG", "KNH", "MFK", "LZN", "KYD", "GNI", "CMJ", "WOT"]);

const cache = new Map<string, { at: number; data: FlightCandidate[] }>();
const TTL = 60 * 60 * 1000;

function cacheGet(key: string): FlightCandidate[] | null {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.data;
  if (hit) cache.delete(key);
  return null;
}
function cacheSet(key: string, data: FlightCandidate[]) {
  if (cache.size > 300) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) cache.delete(oldest[0]);
  }
  cache.set(key, { at: Date.now(), data });
}

const SOURCE_RANK: Record<FlightCandidate["source"], number> = {
  "tdx-fids": 0,
  aerodatabox: 1,
  "tdx-schedule": 2,
};

function dedup(list: FlightCandidate[]): FlightCandidate[] {
  const seen = new Map<string, FlightCandidate>();
  for (const c of [...list].sort(
    (a, b) => SOURCE_RANK[a.source] - SOURCE_RANK[b.source],
  )) {
    const key = `${c.flightNo}|${(c.departAt ?? "").slice(0, 10)}|${c.departAirport ?? ""}`;
    const prev = seen.get(key);
    if (!prev) {
      seen.set(key, c);
    } else {
      // 用先前（來源較優）那筆為底，補空欄位
      seen.set(key, {
        ...c,
        ...Object.fromEntries(
          Object.entries(prev).filter(([, v]) => v != null && v !== ""),
        ),
      } as FlightCandidate);
    }
  }
  return [...seen.values()];
}

export function anyProviderConfigured() {
  return hasTdxKeys() || hasAdbKey();
}

export async function lookupByNumber(
  rawCode: string,
  dateISO: string,
): Promise<LookupResult> {
  const parsed = parseFlightCode(rawCode);
  const tried: string[] = [];
  if (!parsed) return { error: "航班號格式看起來不對，例：BR198", providersTried: tried };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO))
    return { error: "請選擇日期。", providersTried: tried };
  if (!anyProviderConfigured())
    return {
      error: "尚未設定任何航班查詢服務（TDX / AeroDataBox），請先手動輸入。",
      providersTried: tried,
    };

  const full = `${parsed.iata}${parsed.number}`;
  const key = `n|${full}|${dateISO}`;
  const cached = cacheGet(key);
  if (cached) return { candidates: cached, providersTried: ["cache"] };

  const all: FlightCandidate[] = [];

  if (hasTdxKeys()) {
    tried.push("tdx-schedule");
    all.push(...(await tdxScheduleByNumber(parsed.iata, parsed.number, dateISO)));
  }
  if (hasAdbKey()) {
    tried.push("aerodatabox");
    all.push(...(await adbByNumber(full, dateISO)));
  }

  const result = dedup(all).sort((a, b) =>
    (a.departAt ?? "").localeCompare(b.departAt ?? ""),
  );
  cacheSet(key, result);
  return { candidates: result, providersTried: tried };
}

export async function lookupByAirport(
  rawIata: string,
  dateISO: string,
  dir: FlightDirection,
): Promise<LookupResult> {
  const iata = rawIata.trim().toUpperCase();
  const tried: string[] = [];
  if (!/^[A-Z]{3}$/.test(iata))
    return { error: "請輸入 3 碼機場代碼，例：TPE", providersTried: tried };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateISO))
    return { error: "請選擇日期。", providersTried: tried };
  if (!anyProviderConfigured())
    return {
      error: "尚未設定任何航班查詢服務，請先手動輸入。",
      providersTried: tried,
    };

  const key = `a|${iata}|${dateISO}|${dir}`;
  const cached = cacheGet(key);
  if (cached) return { candidates: cached, providersTried: ["cache"] };

  const today = todayInTaipei();
  const all: FlightCandidate[] = [];

  // 台灣機場 + 近日 → FIDS（FIDS 只有滾動窗，容許 ±1 天）
  const dayDiff = Math.abs(
    (new Date(dateISO).getTime() - new Date(today).getTime()) / 86400000,
  );
  if (hasTdxKeys() && TW_AIRPORTS.has(iata) && dayDiff <= 2) {
    tried.push("tdx-fids");
    const fids = await tdxFidsByAirport(iata, dir);
    all.push(
      ...fids.filter((c) => {
        const t = (dir === "departure" ? c.departAt : c.arriveAt)?.slice(0, 10);
        if (!t) return true;
        const d = Math.abs(
          (new Date(t).getTime() - new Date(dateISO).getTime()) / 86400000,
        );
        return d <= 1;
      }),
    );
  }

  // AeroDataBox：把一天拆兩個 12 小時窗
  if (hasAdbKey()) {
    tried.push("aerodatabox");
    const [am, pm] = await Promise.all([
      adbByAirport(iata, `${dateISO}T00:00`, `${dateISO}T11:59`, dir),
      adbByAirport(iata, `${dateISO}T12:00`, `${dateISO}T23:59`, dir),
    ]);
    all.push(...am, ...pm);
  }

  const result = dedup(all).sort((a, b) => {
    const ta = (dir === "departure" ? a.departAt : a.arriveAt) ?? "";
    const tb = (dir === "departure" ? b.departAt : b.arriveAt) ?? "";
    return ta.localeCompare(tb);
  });
  cacheSet(key, result);
  return { candidates: result.slice(0, 120), providersTried: tried };
}
