/**
 * 航班查詢：各家資料源正規化後的統一結果型別。
 * departAt / arriveAt 為 "YYYY-MM-DDTHH:mm"（datetime-local，起降機場當地時間），
 * 可直接塞進 lib/types.ts 的 FlightLeg。
 */
export type FlightCandidate = {
  flightNo: string;
  airline?: string;
  airlineIata?: string;
  departAirport?: string;
  arriveAirport?: string;
  departTerminal?: string;
  arriveTerminal?: string;
  departAt?: string;
  arriveAt?: string;
  /** 只有即時來源（FIDS / AeroDataBox live）才有 */
  status?: string;
  source: "tdx-schedule" | "tdx-fids" | "aerodatabox";
  /** 給使用者看的補充，例如「每日」「週一三五」「即時」 */
  note?: string;
};

export type LookupResult =
  | { candidates: FlightCandidate[]; providersTried: string[] }
  | { error: string; providersTried: string[] };

export type FlightDirection = "departure" | "arrival";

/** 把 "BR198" / "br 198" / "TPE" 之類拆成 { iata, number } */
export function parseFlightCode(
  raw: string,
): { iata: string; number: string } | null {
  const m = /^\s*([A-Za-z]{2}|[A-Za-z]\d|\d[A-Za-z])\s*0*(\d{1,4})\s*$/.exec(raw);
  if (!m) return null;
  return { iata: m[1].toUpperCase(), number: m[2] };
}
