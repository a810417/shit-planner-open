/**
 * 解析使用者貼上的 Google Maps 連結，取出店名 / 座標 / place_id。
 * 不呼叫 Google Places API（要綁卡）；只從 URL 本身解析。
 * 短網址（maps.app.goo.gl / goo.gl/maps）需先在 server 端跟隨轉址展開，見 expandShortLink()。
 */

import { API_USER_AGENT } from "@/lib/net";

export type GmapsParsed = {
  name?: string;
  lat?: number;
  lng?: number;
  placeId?: string;
  /** 連結裡帶的店名 / 地址文字（手機 App 分享的連結常常只有這個，沒有座標） */
  text?: string;
};

/** google.com、google.co.jp、google.com.tw…；google.別的網域.com 不算 */
const GOOGLE_DOMAIN = /(^|\.)google\.(com|[a-z]{2}|com?\.[a-z]{2})$/i;

const SHORT_HOSTS = ["maps.app.goo.gl", "goo.gl", "g.co", "share.google"];

/** 只信任 Google 自家網域 —— 展開短網址跟隨轉址時，每一跳都必須落在這裡 */
function isGoogleHost(hostname: string): boolean {
  return (
    GOOGLE_DOMAIN.test(hostname) ||
    /(^|\.)goo\.gl$/i.test(hostname) ||
    ["g.co", "share.google"].includes(hostname.toLowerCase())
  );
}

export function isGoogleMapsUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    return (
      GOOGLE_DOMAIN.test(u.hostname) ||
      SHORT_HOSTS.includes(u.hostname)
    );
  } catch {
    return false;
  }
}

/** 從貼上的整段文字裡找出 Google Maps 連結（App 分享時常會連店名一起複製） */
export function findGoogleMapsUrl(text: string): string | null {
  const urls = text.match(/https?:\/\/[^\s<>"']+/gi) ?? [];
  return urls.map((u) => u.replace(/[)\]，。、）」]+$/, "")).find(isGoogleMapsUrl) ?? null;
}

export function isShortLink(raw: string): boolean {
  try {
    return SHORT_HOSTS.includes(new URL(raw.trim()).hostname);
  } catch {
    return false;
  }
}

/**
 * 在 server 端跟隨轉址，把短網址換成完整的 Google Maps 網址。
 * 為了避免 SSRF：手動處理每一次轉址，只要有一跳離開 Google 網域就停下、回傳原字串，
 * 絕不對非 Google 主機發出請求。
 */
export async function expandShortLink(raw: string): Promise<string> {
  let url = raw.trim();
  try {
    for (let hop = 0; hop < 5; hop++) {
      const u = new URL(url);
      if (u.protocol !== "https:" && u.protocol !== "http:") return raw;
      if (!isGoogleHost(u.hostname)) return raw;
      // 同意頁 / 驗證頁：真正的網址在 continue 裡
      const next = u.searchParams.get("continue");
      if (next && /^(consent\.|.*\/sorry)/.test(u.hostname + u.pathname)) {
        url = next;
        continue;
      }
      // 已經看得出是哪裡就不用再連過去
      if (hop > 0) {
        const p = parseGoogleMapsUrl(url);
        if (p.lat != null || p.placeId || p.text) return url;
      }

      const res = await fetch(url, {
        method: "GET",
        redirect: "manual",
        headers: { "User-Agent": API_USER_AGENT },
        signal: AbortSignal.timeout(5000),
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (!loc) return url;
        const nextUrl = new URL(loc, url);
        if (!isGoogleHost(nextUrl.hostname)) return raw; // 轉去非 Google → 放棄
        url = nextUrl.toString();
        continue;
      }
      return url;
    }
    return url;
  } catch {
    return raw;
  }
}

function firstMatch(s: string, re: RegExp): string | undefined {
  const m = s.match(re);
  return m ? m[1] : undefined;
}

/** 解析完整的 Google Maps 網址（呼叫前請先 expandShortLink 展開短網址） */
export function parseGoogleMapsUrl(raw: string): GmapsParsed {
  const url = raw.trim();
  const out: GmapsParsed = {};

  // 店名：/maps/place/<name>/...
  const placeSeg = firstMatch(url, /\/maps\/place\/([^/@]+)/);
  if (placeSeg) {
    try {
      out.name = decodeURIComponent(placeSeg.replace(/\+/g, " ")).trim();
    } catch {
      out.name = placeSeg.replace(/\+/g, " ").trim();
    }
  }

  // 座標：優先用 !3d<lat>!4d<lng>（通常是真正的地點座標），其次 @lat,lng（地圖中心）
  const lat3d = firstMatch(url, /!3d(-?\d+\.\d+)/);
  const lng4d = firstMatch(url, /!4d(-?\d+\.\d+)/);
  if (lat3d && lng4d) {
    out.lat = Number(lat3d);
    out.lng = Number(lng4d);
  } else {
    const at = url.match(/@(-?\d+\.\d+),(-?\d+\.\d+)/);
    if (at) {
      out.lat = Number(at[1]);
      out.lng = Number(at[2]);
    }
  }

  // ?q=lat,lng 或 ?query=lat,lng
  if (out.lat == null) {
    const m = url.match(
      /[?&](?:q|query|destination|ll)=(-?\d+\.\d+)(?:,|%2C)(?:\+|%20)*(-?\d+\.\d+)/i,
    );
    if (m) {
      out.lat = Number(m[1]);
      out.lng = Number(m[2]);
    }
  }

  // ?q=店名, 地址
  try {
    const u = new URL(url);
    const q = u.searchParams;
    // google.com/share.google?q=… 的 q 是短碼，不是店名，要再往下轉
    const text = u.pathname.startsWith("/share.google") ? "" : (q.get("q") ?? q.get("query") ?? q.get("destination") ?? "").trim();
    if (text && !/^-?\d+(\.\d+)?\s*,\s*-?\d+(\.\d+)?$/.test(text)) {
      out.text = text.slice(0, 300);
      // share.google 展開後是 Google 搜尋頁，q 就是店名
      if (u.pathname === "/search") out.name = out.text;
    }
  } catch {
    // 不是完整網址就略過
  }
  if (!out.text && out.name) out.text = out.name;

  // /maps/search/lat,+lng（分享地圖上的一個點）
  if (out.lat == null) {
    const m = url.match(/\/maps\/search\/(-?\d+\.\d+)(?:,|%2C)(?:\+|%20)*(-?\d+\.\d+)/i);
    if (m) {
      out.lat = Number(m[1]);
      out.lng = Number(m[2]);
    }
  }

  // place_id
  out.placeId =
    firstMatch(url, /[?&]query_place_id=([^&]+)/) ||
    firstMatch(url, /[?&]ftid=(0x[0-9a-f]+(?::|%3A)0x[0-9a-f]+)/i)?.replace(/%3A/i, ":") ||
    firstMatch(url, /!1s(0x[0-9a-f]+:0x[0-9a-f]+)/i) ||
    firstMatch(url, /[?&]place_id=([^&]+)/);

  if (out.lat != null && !Number.isFinite(out.lat)) delete out.lat;
  if (out.lng != null && !Number.isFinite(out.lng)) delete out.lng;
  return out;
}
