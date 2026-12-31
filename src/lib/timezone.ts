import tzLookup from "@photostructure/tz-lookup";

/** 座標所在的時區（全球適用，離線計算，不打外部服務） */
export function timezoneAt(lat: number, lng: number): string | null {
  try {
    return tzLookup(lat, lng);
  } catch {
    return null;
  }
}
