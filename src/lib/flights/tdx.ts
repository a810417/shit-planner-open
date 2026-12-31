import type { FlightCandidate, FlightDirection } from "./types";

const TOKEN_URL =
  "https://tdx.transportdata.tw/auth/realms/TDXConnect/protocol/openid-connect/token";
const API_BASE = "https://tdx.transportdata.tw/api/basic";

let cachedToken: { token: string; exp: number } | null = null;

export function hasTdxKeys() {
  return Boolean(
    process.env.TDX_CLIENT_ID && process.env.TDX_CLIENT_SECRET,
  );
}

async function getToken(): Promise<string | null> {
  if (!hasTdxKeys()) return null;
  const now = Date.now();
  if (cachedToken && cachedToken.exp > now + 60_000) return cachedToken.token;

  try {
    const res = await fetch(TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "client_credentials",
        client_id: process.env.TDX_CLIENT_ID!,
        client_secret: process.env.TDX_CLIENT_SECRET!,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!data.access_token) return null;
    cachedToken = {
      token: data.access_token,
      exp: now + (data.expires_in ?? 86400) * 1000,
    };
    return cachedToken.token;
  } catch {
    return null;
  }
}

async function tdxGet<T>(path: string): Promise<T | null> {
  const token = await getToken();
  if (!token) return null;
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/json" },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

const pad = (n: number) => String(n).padStart(2, "0");

/** dateISO = "2026-11-14"，hhmm = "09:05" → "2026-11-14T09:05" */
function combine(dateISO: string, hhmm: string | undefined): string | undefined {
  if (!dateISO || !hhmm) return undefined;
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m) return undefined;
  return `${dateISO}T${pad(Number(m[1]))}:${m[2]}`;
}

function nextDay(dateISO: string): string {
  const d = new Date(`${dateISO}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
}

/** 0=Sun..6=Sat */
function weekdayOf(dateISO: string): number {
  return new Date(`${dateISO}T00:00:00Z`).getUTCDay();
}

const WEEK_KEYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

type TdxSchedule = {
  AirlineID?: string;
  FlightNumber?: string; // 完整碼，例 "BR003" / "3U3783"
  DepartureAirportID?: string;
  ArrivalAirportID?: string;
  DepartureTime?: string; // "15:00"
  ArrivalTime?: string; // "17:55" 或 "05:50+1"（隔日）
  ScheduleStartDate?: string;
  ScheduleEndDate?: string;
  Terminal?: string;
} & Partial<Record<(typeof WEEK_KEYS)[number], boolean | number>>;

/** "05:50+1" → { hhmm:"05:50", plusDays:1 }；"17:55" → { hhmm:"17:55", plusDays:0 } */
function splitArrTime(raw: string | undefined): { hhmm?: string; plusDays: number } {
  if (!raw) return { plusDays: 0 };
  const m = /^(\d{1,2}:\d{2})(?:\s*\+\s*(\d))?/.exec(raw);
  if (!m) return { plusDays: 0 };
  return { hhmm: m[1], plusDays: m[2] ? Number(m[2]) : 0 };
}

function scheduleToCandidate(
  s: TdxSchedule,
  dateISO: string,
): FlightCandidate | null {
  const num = (s.FlightNumber ?? "").toUpperCase();
  if (!num || !s.DepartureTime) return null;

  // TDX 定期班表只發佈近 7 天滾動資料。查詢日在區間之前（過去）→ 丟掉；
  // 在區間之後（未來）→ 仍回傳當「近期時刻，僅供參考」。
  if (s.ScheduleStartDate && dateISO < s.ScheduleStartDate.slice(0, 10)) return null;
  const beyondPublished = Boolean(
    s.ScheduleEndDate && dateISO > s.ScheduleEndDate.slice(0, 10),
  );
  const wd = WEEK_KEYS[weekdayOf(dateISO)];
  const flagged = s[wd];
  const anyFlag = WEEK_KEYS.some((k) => s[k] != null);
  if (anyFlag && !(flagged === true || flagged === 1)) return null;

  const arr = splitArrTime(s.ArrivalTime);
  let arrDate = dateISO;
  for (let i = 0; i < arr.plusDays; i++) arrDate = nextDay(arrDate);
  // 沒有 +N 標記但抵達時間比出發早 → 視為隔日
  if (arr.plusDays === 0 && arr.hhmm && arr.hhmm < s.DepartureTime) {
    arrDate = nextDay(dateISO);
  }

  const days = WEEK_KEYS.filter((k) => s[k] === true || s[k] === 1);
  const note =
    days.length === 7
      ? "每日"
      : days.length > 0
        ? days.map((d) => "日一二三四五六"[WEEK_KEYS.indexOf(d)]).join("")
        : undefined;

  return {
    flightNo: num,
    airlineIata: s.AirlineID,
    departAirport: s.DepartureAirportID,
    arriveAirport: s.ArrivalAirportID,
    departTerminal: s.Terminal,
    departAt: combine(dateISO, s.DepartureTime),
    arriveAt: combine(arrDate, arr.hhmm),
    source: "tdx-schedule",
    note: beyondPublished
      ? `定期班表 · 近期時刻僅供參考${note ? ` · ${note}` : ""}`
      : note
        ? `定期班表 · ${note}`
        : "定期班表",
  };
}

/** TDX FlightNumber 是完整碼且會補零（BR3 → "BR003"），列出可能的寫法 */
function flightNumberVariants(iata: string, digits: string): string[] {
  const set = new Set<string>([
    `${iata}${digits}`,
    `${iata}${digits.padStart(2, "0")}`,
    `${iata}${digits.padStart(3, "0")}`,
    `${iata}${digits.padStart(4, "0")}`,
  ]);
  return [...set];
}

/** 依航班號查 TDX 定期時刻表（國際線 + 國內線） */
export async function tdxScheduleByNumber(
  iata: string,
  digits: string,
  dateISO: string,
): Promise<FlightCandidate[]> {
  const nums = flightNumberVariants(iata, digits)
    .map((n) => `FlightNumber eq '${n}'`)
    .join(" or ");
  const filter = encodeURIComponent(`AirlineID eq '${iata}' and (${nums})`);
  const q = `?%24filter=${filter}&%24format=JSON&%24top=50`;
  const [intl, dom] = await Promise.all([
    tdxGet<TdxSchedule[]>(`/v2/Air/GeneralSchedule/International${q}`),
    tdxGet<TdxSchedule[]>(`/v2/Air/GeneralSchedule/Domestic${q}`),
  ]);
  const wantNum = Number(digits);
  const rows = [...(intl ?? []), ...(dom ?? [])].filter(
    (r) => Number((r.FlightNumber ?? "").replace(/\D/g, "")) === wantNum,
  );
  const out: FlightCandidate[] = [];
  for (const r of rows) {
    const c = scheduleToCandidate(r, dateISO);
    if (c) out.push(c);
  }
  return out;
}

type TdxFids = {
  FlightDate?: string;
  AirlineID?: string;
  FlightNumber?: string; // 純數字，例 "12"
  DepartureAirportID?: string;
  ArrivalAirportID?: string;
  AirportID?: string;
  Terminal?: string;
  Gate?: string;
  ScheduleDepartureTime?: string;
  ScheduleArrivalTime?: string;
  EstimatedDepartureTime?: string;
  EstimatedArrivalTime?: string;
  ActualDepartureTime?: string;
  ActualArrivalTime?: string;
  DepartureRemark?: string;
  ArrivalRemark?: string;
};

function isoToLocal(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(s);
  return m ? `${m[1]}T${m[2]}` : undefined;
}

function fidsToCandidate(
  f: TdxFids,
  airport: string,
  dir: FlightDirection,
): FlightCandidate | null {
  const num = `${f.AirlineID ?? ""}${f.FlightNumber ?? ""}`;
  if (!num) return null;
  const depAirport =
    dir === "departure" ? airport : f.DepartureAirportID ?? f.AirportID;
  const arrAirport =
    dir === "arrival" ? airport : f.ArrivalAirportID ?? f.AirportID;
  return {
    flightNo: num,
    airlineIata: f.AirlineID,
    departAirport: depAirport,
    arriveAirport: arrAirport,
    departTerminal: dir === "departure" ? f.Terminal : undefined,
    arriveTerminal: dir === "arrival" ? f.Terminal : undefined,
    departAt:
      isoToLocal(f.ActualDepartureTime) ??
      isoToLocal(f.EstimatedDepartureTime) ??
      isoToLocal(f.ScheduleDepartureTime),
    arriveAt:
      isoToLocal(f.ActualArrivalTime) ??
      isoToLocal(f.EstimatedArrivalTime) ??
      isoToLocal(f.ScheduleArrivalTime),
    status:
      (dir === "departure" ? f.DepartureRemark : f.ArrivalRemark) ??
      f.DepartureRemark ??
      f.ArrivalRemark ??
      undefined,
    source: "tdx-fids",
    note: "即時航班資訊",
  };
}

/** 某台灣機場某方向的即時 FIDS（近日） */
export async function tdxFidsByAirport(
  airportIata: string,
  dir: FlightDirection,
): Promise<FlightCandidate[]> {
  const seg = dir === "departure" ? "Departure" : "Arrival";
  const data = await tdxGet<TdxFids[]>(
    `/v2/Air/FIDS/Airport/${seg}/${airportIata}?%24format=JSON&%24top=400`,
  );
  if (!data) return [];
  const out: FlightCandidate[] = [];
  for (const f of data) {
    const c = fidsToCandidate(f, airportIata, dir);
    if (c) out.push(c);
  }
  return out;
}
