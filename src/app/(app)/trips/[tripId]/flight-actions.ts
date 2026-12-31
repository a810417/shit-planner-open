"use server";

import { requireUser } from "@/lib/auth";
import { trySlot } from "@/lib/external/svc";
import { lookupByAirport, lookupByNumber } from "@/lib/flights/lookup";
import type { FlightDirection, LookupResult } from "@/lib/flights/types";

const TOO_FAST: LookupResult = {
  error: "查詢太頻繁了，請等幾秒再試。",
  providersTried: [],
};

/** 航班 API 每月免費次數有限：每人 3 秒一次，避免被單一帳號刷光 */
async function allowFlightLookup(): Promise<boolean> {
  const { user } = await requireUser();
  return trySlot(`flight:${user.id}`, 3000);
}

/** 依航班號 + 日期查（TDX 定期班表 + AeroDataBox） */
export async function lookupFlightByNumber(
  code: string,
  dateISO: string,
): Promise<LookupResult> {
  if (!(await allowFlightLookup())) return TOO_FAST;
  return lookupByNumber(String(code ?? "").trim(), String(dateISO ?? "").trim());
}

/** 依機場 + 日期 + 方向列出當日航班（TDX FIDS → AeroDataBox） */
export async function lookupFlightsByAirport(
  iata: string,
  dateISO: string,
  direction: FlightDirection,
): Promise<LookupResult> {
  if (!(await allowFlightLookup())) return TOO_FAST;
  const dir: FlightDirection =
    direction === "arrival" ? "arrival" : "departure";
  return lookupByAirport(
    String(iata ?? "").trim(),
    String(dateISO ?? "").trim(),
    dir,
  );
}
