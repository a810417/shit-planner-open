import type { FlightCandidate, FlightDirection } from "./types";

const HOST = "aerodatabox.p.rapidapi.com";

export function hasAdbKey() {
  return Boolean(process.env.AERODATABOX_RAPIDAPI_KEY);
}

async function adbGet<T>(path: string): Promise<T | null> {
  if (!hasAdbKey()) return null;
  try {
    const res = await fetch(`https://${HOST}${path}`, {
      headers: {
        "X-RapidAPI-Key": process.env.AERODATABOX_RAPIDAPI_KEY!,
        "X-RapidAPI-Host": HOST,
      },
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

type AdbTime = { local?: string; utc?: string };
type AdbEndpoint = {
  airport?: { iata?: string; icao?: string; name?: string };
  scheduledTime?: AdbTime;
  revisedTime?: AdbTime;
  predictedTime?: AdbTime;
  terminal?: string;
  gate?: string;
};
type AdbFlight = {
  number?: string;
  callSign?: string;
  status?: string;
  airline?: { name?: string; iata?: string };
  departure?: AdbEndpoint;
  arrival?: AdbEndpoint;
};

/** "2026-11-14 09:05+08:00" / "2026-11-14T09:05Z" → "2026-11-14T09:05" */
function toLocal(t: AdbTime | undefined): string | undefined {
  const s = t?.local ?? t?.utc;
  if (!s) return undefined;
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2})/.exec(s);
  return m ? `${m[1]}T${m[2]}` : undefined;
}

function flightToCandidate(f: AdbFlight): FlightCandidate | null {
  const num = (f.number ?? f.callSign ?? "").replace(/\s+/g, "").toUpperCase();
  if (!num) return null;
  const iataFromNum = /^([A-Z]{2}|[A-Z]\d|\d[A-Z])\d/.exec(num)?.[1];
  return {
    flightNo: num,
    airline: f.airline?.name,
    airlineIata: f.airline?.iata ?? iataFromNum,
    departAirport: f.departure?.airport?.iata,
    arriveAirport: f.arrival?.airport?.iata,
    departTerminal: f.departure?.terminal,
    arriveTerminal: f.arrival?.terminal,
    departAt:
      toLocal(f.departure?.revisedTime) ??
      toLocal(f.departure?.predictedTime) ??
      toLocal(f.departure?.scheduledTime),
    arriveAt:
      toLocal(f.arrival?.revisedTime) ??
      toLocal(f.arrival?.predictedTime) ??
      toLocal(f.arrival?.scheduledTime),
    status: f.status,
    source: "aerodatabox",
    note: "AeroDataBox",
  };
}

export async function adbByNumber(
  number: string,
  dateISO: string,
): Promise<FlightCandidate[]> {
  const data = await adbGet<AdbFlight[] | { error?: string }>(
    `/flights/number/${encodeURIComponent(number)}/${dateISO}?withAircraftImage=false&withLocation=false`,
  );
  if (!Array.isArray(data)) return [];
  return data
    .map(flightToCandidate)
    .filter((c): c is FlightCandidate => c !== null);
}

export async function adbByAirport(
  iata: string,
  fromLocal: string,
  toLocalStr: string,
  dir: FlightDirection,
): Promise<FlightCandidate[]> {
  const data = await adbGet<{
    departures?: AdbFlight[];
    arrivals?: AdbFlight[];
  }>(
    `/flights/airports/iata/${encodeURIComponent(iata)}/${fromLocal}/${toLocalStr}` +
      `?withLeg=true&direction=${dir === "departure" ? "Departure" : "Arrival"}` +
      `&withCancelled=false&withCodeshared=false&withCargo=false&withPrivate=false&withLocation=false`,
  );
  if (!data) return [];
  const list = dir === "departure" ? data.departures : data.arrivals;
  const q = iata.toUpperCase();
  return (list ?? [])
    .map(flightToCandidate)
    .filter((c): c is FlightCandidate => c !== null)
    .map((c) =>
      dir === "departure"
        ? { ...c, departAirport: c.departAirport ?? q }
        : { ...c, arriveAirport: c.arriveAirport ?? q },
    );
}
