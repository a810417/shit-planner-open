/**
 * 口袋名單批次匯入的「純解析」層：把使用者貼的文字 / 上傳的檔案內容
 * 轉成一批 RawImportEntry。不打網路、不寫 DB（那些在 places/actions.ts）。
 *
 * 支援格式：
 *   1. 多行貼上（一行一筆：Google Maps 連結，或「店名 城市」純文字）
 *   2. Google Takeout —「Saved」清單匯出的 CSV（欄位 Title / Note / URL）
 *   3. Google Takeout —「Saved Places.json」等 GeoJSON（FeatureCollection）
 *   4. KML（My Maps 匯出的純文字 .kml；KMZ 壓縮檔不支援）
 */

export type RawImportEntry = {
  name?: string;
  /** Google Maps 連結（有的話，交給 gmaps parser） */
  url?: string;
  note?: string;
  lat?: number;
  lng?: number;
};

export type ParseResult = {
  entries: RawImportEntry[];
  /** 偵測到的格式，UI 顯示用 */
  format: "text" | "csv" | "geojson" | "kml" | "unknown";
};

const URL_RE = /https?:\/\/[^\s"'<>]+/i;

function num(v: unknown): number | undefined {
  const n = typeof v === "string" ? Number(v) : (v as number);
  return Number.isFinite(n) ? n : undefined;
}

/** 多行貼上：每行抓 URL；沒有 URL 就整行當店名 */
export function parsePastedText(text: string): RawImportEntry[] {
  const out: RawImportEntry[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const m = line.match(URL_RE);
    if (m) {
      const url = m[0];
      const label = line.replace(url, "").replace(/[-–—|:：]/g, " ").trim();
      out.push({ url, name: label || undefined });
    } else {
      out.push({ name: line });
    }
  }
  return out;
}

/** 引號感知的極簡 CSV 解析（處理 "" 跳脫與欄內換行） */
function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          quoted = false;
        }
      } else {
        cell += c;
      }
    } else if (c === '"') {
      quoted = true;
    } else if (c === ",") {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else {
      cell += c;
    }
  }
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows.filter((r) => r.some((x) => x.trim() !== ""));
}

/** Google Takeout「Saved」清單 CSV（Title,Note,URL） */
export function parseTakeoutCsv(text: string): RawImportEntry[] {
  const rows = parseCsvRows(text);
  if (rows.length < 2) return [];
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const ti = header.findIndex((h) => h === "title" || h === "name");
  const ui = header.findIndex((h) => h === "url" || h === "link");
  const ni = header.findIndex((h) => h === "note" || h === "comment");
  if (ti === -1 && ui === -1) return [];

  const out: RawImportEntry[] = [];
  for (const r of rows.slice(1)) {
    const name = ti >= 0 ? r[ti]?.trim() : undefined;
    const url = ui >= 0 ? r[ui]?.trim() : undefined;
    const note = ni >= 0 ? r[ni]?.trim() : undefined;
    if (!name && !url) continue;
    out.push({ name: name || undefined, url: url || undefined, note: note || undefined });
  }
  return out;
}

type GeoFeature = {
  geometry?: { type?: string; coordinates?: number[] };
  properties?: Record<string, unknown> & {
    location?: { name?: string; address?: string };
    google_maps_url?: string;
    Title?: string;
    name?: string;
  };
};

/** Google Takeout GeoJSON（FeatureCollection，含 Point） */
export function parseGeoJson(text: string): RawImportEntry[] {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  const fc = json as { type?: string; features?: GeoFeature[] };
  if (!Array.isArray(fc.features)) return [];

  const out: RawImportEntry[] = [];
  for (const f of fc.features) {
    const coords = f.geometry?.coordinates;
    const lng = Array.isArray(coords) ? num(coords[0]) : undefined;
    const lat = Array.isArray(coords) ? num(coords[1]) : undefined;
    const p = f.properties ?? {};
    const name =
      p.location?.name ||
      (typeof p.Title === "string" ? p.Title : undefined) ||
      (typeof p.name === "string" ? p.name : undefined);
    const url =
      typeof p.google_maps_url === "string" ? p.google_maps_url : undefined;
    if (!name && !url && lat == null) continue;
    out.push({
      name: name || undefined,
      url,
      lat,
      lng,
      note: p.location?.address,
    });
  }
  return out;
}

/** KML 純文字（<Placemark> → <name> + <coordinates>lng,lat） */
export function parseKml(text: string): RawImportEntry[] {
  const out: RawImportEntry[] = [];
  const marks = text.match(/<Placemark[\s\S]*?<\/Placemark>/gi) ?? [];
  for (const m of marks) {
    const nameM = m.match(/<name>([\s\S]*?)<\/name>/i);
    const coordM = m.match(/<coordinates>\s*(-?[\d.]+)\s*,\s*(-?[\d.]+)/i);
    const descM = m.match(/<description>([\s\S]*?)<\/description>/i);
    const name = nameM
      ? nameM[1].replace(/<!\[CDATA\[|\]\]>/g, "").trim()
      : undefined;
    if (!name && !coordM) continue;
    out.push({
      name: name || undefined,
      lng: coordM ? num(coordM[1]) : undefined,
      lat: coordM ? num(coordM[2]) : undefined,
      note: descM
        ? descM[1].replace(/<!\[CDATA\[|\]\]>|<[^>]+>/g, "").trim() || undefined
        : undefined,
    });
  }
  return out;
}

/**
 * 依內容 / 檔名自動選解析器。
 * @param content 檔案文字內容或貼上的文字
 * @param fileName 有上傳檔案時的檔名（用來輔助判斷格式）
 */
export function parseImportPayload(
  content: string,
  fileName?: string,
): ParseResult {
  const text = content.trim();
  if (!text) return { entries: [], format: "unknown" };

  const ext = (fileName ?? "").toLowerCase().split(".").pop() ?? "";
  const looksJson = text.startsWith("{") || text.startsWith("[");
  const looksKml = /<kml[\s>]|<Placemark[\s>]/i.test(text);
  const looksCsv =
    /^[^\n]*\b(title|name)\b[^\n]*,[^\n]*\b(url|link|note)\b/i.test(text) ||
    (ext === "csv" && text.includes(","));

  if (ext === "kml" || looksKml) {
    return { entries: parseKml(text), format: "kml" };
  }
  if (ext === "json" || ext === "geojson" || looksJson) {
    return { entries: parseGeoJson(text), format: "geojson" };
  }
  if (ext === "csv" || looksCsv) {
    return { entries: parseTakeoutCsv(text), format: "csv" };
  }
  return { entries: parsePastedText(text), format: "text" };
}
