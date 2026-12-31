/**
 * Wikivoyage（維基旅遊）+ Nominatim 的共用工具：城市英文名 / 中心點、段落 listing 解析、
 * 自由文字營業時間解析。夜生活（Drink）、美容（Do）、購物（Buy）共用。全部免費、免金鑰。
 */

import { cached } from "@/lib/external/svc";
import { limitedFetch } from "@/lib/external/limited-fetch";
import { API_USER_AGENT } from "@/lib/net";
import type { OpeningHours } from "@/lib/places/types";

const UA = API_USER_AGENT;
const WV_API = "https://en.wikivoyage.org/w/api.php";
const MAX_SUBPAGES = 8;

export function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

export async function getJson<T>(
  url: string,
  init?: RequestInit,
  timeoutMs = 12000,
): Promise<T | null> {
  try {
    const res = await limitedFetch(url, {
      ...init,
      headers: { "User-Agent": UA, ...(init?.headers ?? {}) },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res || !res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

function toMin24(h: number, m: number, ap?: string): number {
  let hh = h % 24;
  const a = ap?.toLowerCase();
  if (a === "pm" && hh < 12) hh += 12;
  if (a === "am" && hh === 12) hh = 0;
  return hh * 60 + m;
}

/**
 * Wikivoyage 的營業時間是自由文字（「19:00-02:00 daily」「6PM-1AM」「16:00 to late」「Tu-Su 18:00-00:00」）。
 * 取第一段時間區間當每天的營業時間；「late」視為 02:00。解不出來回 null。
 */
export function parseFreeHours(raw: string): OpeningHours | null {
  const s = raw.replace(/\s+/g, " ").trim();
  if (!s) return null;
  const T = String.raw`(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|AM|PM)?`;
  const re = new RegExp(`${T}\\s*(?:-|–|—|to|until|till)\\s*(?:${T}|(late|midnight))`);
  const m = s.match(re);
  if (!m) return null;
  let open = toMin24(Number(m[1]), Number(m[2] ?? 0), m[3]);
  let close: number;
  if (m[7]) close = m[7].toLowerCase() === "midnight" ? 0 : 2 * 60;
  else close = toMin24(Number(m[4]), Number(m[5] ?? 0), m[6]);
  // 「6-11PM」這種只在後面標 PM 的：前面也當 PM
  if (!m[3] && m[6]?.toLowerCase() === "pm" && Number(m[1]) < 12 && open + 720 < close) {
    open += 720;
  }
  if (!Number.isFinite(open) || !Number.isFinite(close)) return null;
  const hhmm = (v: number) =>
    `${String(Math.floor(v / 60)).padStart(2, "0")}:${String(v % 60).padStart(2, "0")}`;
  const range: [string, string] = [hhmm(open), hhmm(close)];
  const days = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
  const weekly: OpeningHours["weekly"] = {};
  for (const d of days) weekly[d] = [range];
  const closedMatch = s.match(/closed\s+(?:on\s+)?(mon|tue|wed|thu|fri|sat|sun)/i);
  const idx: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
  return {
    weekly,
    closed_wdays: closedMatch ? [idx[closedMatch[1].toLowerCase()]] : undefined,
  };
}

/** 營業時間有沒有開到 22:00 之後（含跨午夜）；看不出來回 false */
export function opensLate(oh: OpeningHours | null | undefined): boolean {
  if (!oh?.weekly) return false;
  const toM = (t: string) => {
    const [h, m] = t.split(":").map(Number);
    return h * 60 + (m || 0);
  };
  return Object.values(oh.weekly).some((ranges) =>
    (ranges ?? []).some(([a, b]) => {
      const s = toM(a);
      const e = toM(b);
      return e <= s || e >= 22 * 60;
    }),
  );
}

// ── 城市：英文名 + 中心點 ─────────────────────────────────────────────

export type CityInfo = { en: string; lat: number; lng: number };

/** 城市英文名 + 中心點（全站快取 30 天） */
export function resolveCity(city: string): Promise<CityInfo | null> {
  return cached(`city:${city.trim().toLowerCase()}`, 30 * 86400, () => rawResolveCity(city));
}

async function rawResolveCity(city: string): Promise<CityInfo | null> {
  const hits = await getJson<
    { lat: string; lon: string; name?: string; namedetails?: Record<string, string> }[]
  >(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&namedetails=1&accept-language=en&q=${encodeURIComponent(city)}`,
  );
  const h = hits?.[0];
  if (!h) return null;
  const en = (h.namedetails?.["name:en"] || h.name || city)
    .replace(/\b(City Municipality|Municipality|Metropolis|Metropolitan Area|Prefecture)\b/gi, "")
    .trim();
  return { en, lat: Number(h.lat), lng: Number(h.lon) };
}

// ── Wikivoyage ───────────────────────────────────────────────────────

export type WvListing = {
  heading: string;
  name: string;
  lat?: number;
  lng?: number;
  hours: string;
  content: string;
  url?: string;
};

/**
 * 解析一頁 wikitext 某個段落（Drink / Do / Buy…，含 === 子標題 ===）裡的 listing 模板（純函式）。
 */
export function parseSection(wikitext: string, section: string): WvListing[] {
  const m = wikitext.match(
    new RegExp(`\\n==\\s*${section}\\s*==\\s*\\n([\\s\\S]*?)(?=\\n==[^=]|$)`),
  );
  if (!m) return [];
  const out: WvListing[] = [];
  let heading = "";
  const lines = m[1].split("\n");
  let buf = "";
  const flush = () => {
    const tm = buf.match(/\{\{\s*(drink|listing|eat|see|do|buy|sleep|go)\s*\|([\s\S]*)\}\}/i);
    buf = "";
    if (!tm) return;
    const fields: Record<string, string> = {};
    // 以「| key =」切欄位（值裡可能有 [[連結|文字]]，先把 [[..]] 換掉避免誤切）
    const body = tm[2].replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, "$2");
    for (const part of body.split(/\|(?=\s*[a-z_]+\s*=)/i)) {
      const kv = part.match(/^\s*([a-z_]+)\s*=\s*([\s\S]*)$/i);
      if (kv) fields[kv[1].toLowerCase()] = kv[2].trim();
    }
    const name = (fields.name ?? "").replace(/'''|''/g, "").trim();
    if (!name) return;
    const lat = Number(fields.lat);
    const lng = Number(fields.long ?? fields.lng);
    out.push({
      heading,
      name: name.slice(0, 120),
      lat: fields.lat && Number.isFinite(lat) ? lat : undefined,
      lng: (fields.long ?? fields.lng) && Number.isFinite(lng) ? lng : undefined,
      hours: fields.hours ?? "",
      content: (fields.content ?? fields.description ?? "").slice(0, 400),
      url: /^https?:\/\//.test(fields.url ?? "") ? fields.url : undefined,
    });
  };
  for (const line of lines) {
    const hm = line.match(/^={3,}\s*(.+?)\s*={3,}\s*$/);
    if (hm) {
      if (buf) flush();
      heading = hm[1];
      continue;
    }
    // 模板開頭：「{{drink | name=…」或「{{drink」後換行才接欄位
    if (/\{\{\s*(drink|listing|eat|see|do|buy|sleep|go)\s*(\||$)/i.test(line)) {
      if (buf) flush();
      buf = line;
    } else if (buf) {
      buf += `\n${line}`;
    }
    if (buf && buf.includes("}}") && (buf.match(/\{\{/g)?.length ?? 0) <= (buf.match(/\}\}/g)?.length ?? 0)) {
      flush();
    }
  }
  if (buf) flush();
  return out;
}

async function wvWikitext(title: string): Promise<{ title: string; text: string } | null> {
  const r = await getJson<{ parse?: { title: string; wikitext: string } }>(
    `${WV_API}?action=parse&prop=wikitext&redirects=1&format=json&formatversion=2&page=${encodeURIComponent(title)}`,
  );
  return r?.parse ? { title: r.parse.title, text: r.parse.wikitext } : null;
}

async function wvFindTitle(en: string): Promise<string | null> {
  const r = await getJson<{ query?: { search?: { title: string }[] } }>(
    `${WV_API}?action=query&list=search&srnamespace=0&srlimit=1&format=json&srsearch=${encodeURIComponent(en)}`,
  );
  return r?.query?.search?.[0]?.title ?? null;
}

async function wvSubpages(title: string): Promise<string[]> {
  const r = await getJson<{ query?: { prefixsearch?: { title: string }[] } }>(
    `${WV_API}?action=query&list=prefixsearch&pslimit=${MAX_SUBPAGES + 3}&format=json&pssearch=${encodeURIComponent(`${title}/`)}`,
  );
  return (r?.query?.prefixsearch ?? [])
    .map((p) => p.title)
    .filter((t) => t.startsWith(`${title}/`))
    .slice(0, MAX_SUBPAGES);
}

/** 某城市某段落的推薦（主頁不夠 8 筆就依序抓分區子頁；一次一頁，平行會被 Wikimedia 擋） */
export async function fetchWikivoyageSection(
  city: CityInfo,
  section: string,
): Promise<WvListing[]> {
  const page = (await wvWikitext(city.en)) ?? (async () => {
    const t = await wvFindTitle(city.en);
    return t ? wvWikitext(t) : null;
  })();
  const main = await page;
  if (!main) return [];
  let listings = parseSection(main.text, section);
  if (listings.length < 8) {
    // 一次抓一頁（Wikimedia 不喜歡同時多個請求，平行抓會被擋掉一部分）
    for (const t of await wvSubpages(main.title)) {
      const p = await wvWikitext(t);
      if (p) listings = listings.concat(parseSection(p.text, section));
    }
  }
  return listings;
}

/** 店名 + 城市 → 座標（全站快取 30 天） */
export function geocodeVenue(
  name: string,
  cityEn: string,
): Promise<{ lat: number; lng: number } | null> {
  return cached(`venue:${cityEn.toLowerCase()}:${name.toLowerCase()}`, 30 * 86400, () =>
    rawGeocodeVenue(name, cityEn),
  );
}

async function rawGeocodeVenue(name: string, cityEn: string) {
  const hits = await getJson<{ lat: string; lon: string }[]>(
    `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(`${name}, ${cityEn}`)}`,
  );
  const h = hits?.[0];
  return h ? { lat: Number(h.lat), lng: Number(h.lon) } : null;
}

