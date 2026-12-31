/**
 * 目的地代表性圖片：給行程頁最上方的輪播用。
 * 來源鏈（全部免綁信用卡），以 Pexels 為主：
 *   1. Pexels — 需要免費 API key（`PEXELS_API_KEY`，只放後端）。有 key 且有結果就用它。
 *   2. Openverse — 免金鑰的 CC 圖庫聚合站，Pexels 沒 key／查無圖時的備援。
 *   3. Wikipedia REST — 再退一步，抓該目的地維基頁的代表圖與頁內圖片。
 * 三層都失敗就回空陣列，前端輪播元件自己隱藏。
 */

import { API_USER_AGENT } from "@/lib/net";

const UA = API_USER_AGENT;

export type DestinationPhoto = {
  /** 大圖網址（輪播主圖） */
  url: string;
  /** 縮圖網址（預載 / 佔位用，沒有就等於 url） */
  thumbUrl: string;
  /** 圖說 / 替代文字 */
  alt: string;
  /** 作者或來源標註文字 */
  credit: string;
  /** 點按標註可前往的頁面 */
  creditUrl: string;
  source: "pexels" | "openverse" | "wikipedia";
};

export type DestinationPhotoResult = {
  photos: DestinationPhoto[];
  source: DestinationPhoto["source"] | "none";
};

const TTL_MS = 24 * 60 * 60 * 1000;
const cache = new Map<string, { at: number; data: DestinationPhotoResult }>();

function cacheKey(destination: string) {
  return destination.trim().toLowerCase();
}

function dedupeByUrl(photos: DestinationPhoto[]): DestinationPhoto[] {
  const seen = new Set<string>();
  return photos.filter((p) => {
    if (!p.url || seen.has(p.url)) return false;
    seen.add(p.url);
    return true;
  });
}

/** 取目的地代表圖 3–5 張，含快取（同一 server 實例 24h 內不重打）。 */
export async function getDestinationPhotos(
  destination: string,
): Promise<DestinationPhotoResult> {
  const key = cacheKey(destination);
  if (!key) return { photos: [], source: "none" };

  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.data;

  // Pexels 為主：有 key 且查得到圖就直接用，不再往下試。
  // 其後每一層只要有結果就採用，全部落空才回 none。
  const chain: (() => Promise<DestinationPhoto[]>)[] = [
    () => fromPexels(destination),
    () => fromOpenverse(destination),
    () => fromWikipedia(destination),
  ];

  let data: DestinationPhotoResult = { photos: [], source: "none" };
  for (const step of chain) {
    try {
      const photos = dedupeByUrl(await step()).slice(0, 5);
      if (photos.length > 0) {
        data = { photos, source: photos[0].source };
        break;
      }
    } catch {
      // 換下一個來源
    }
  }

  cache.set(key, { at: Date.now(), data });
  return data;
}

// ── Pexels ────────────────────────────────────────────────────
type PexelsPhoto = {
  src?: { landscape?: string; large2x?: string; large?: string; medium?: string };
  alt?: string | null;
  photographer?: string;
  url?: string;
};

async function fromPexels(destination: string): Promise<DestinationPhoto[]> {
  const key = process.env.PEXELS_API_KEY;
  if (!key) return [];

  const res = await fetch(
    `https://api.pexels.com/v1/search?per_page=8&orientation=landscape&query=${encodeURIComponent(
      destination,
    )}`,
    {
      headers: { Authorization: key, "User-Agent": UA },
      signal: AbortSignal.timeout(8000),
      next: { revalidate: 86400 },
    },
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { photos?: PexelsPhoto[] };

  return (data.photos ?? [])
    .map((p): DestinationPhoto | null => {
      const url = p.src?.landscape || p.src?.large2x || p.src?.large || p.src?.medium;
      if (!url) return null;
      return {
        url,
        thumbUrl: p.src?.medium || url,
        alt: p.alt || destination,
        credit: p.photographer ? `Photo by ${p.photographer} / Pexels` : "Pexels",
        creditUrl: p.url || "https://www.pexels.com",
        source: "pexels",
      };
    })
    .filter((x): x is DestinationPhoto => x !== null);
}

// ── Openverse ─────────────────────────────────────────────────
type OpenverseImage = {
  url?: string;
  thumbnail?: string;
  title?: string;
  creator?: string;
  foreign_landing_url?: string;
  license?: string;
};

async function fromOpenverse(destination: string): Promise<DestinationPhoto[]> {
  const res = await fetch(
    `https://api.openverse.org/v1/images/?page_size=12&mature=false&q=${encodeURIComponent(
      destination,
    )}`,
    {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(9000),
      next: { revalidate: 86400 },
    },
  );
  if (!res.ok) return [];
  const data = (await res.json()) as { results?: OpenverseImage[] };

  const seen = new Set<string>();
  const out: DestinationPhoto[] = [];
  for (const it of data.results ?? []) {
    const url = it.thumbnail || it.url;
    if (!url || seen.has(url)) continue;
    seen.add(url);
    const lic = it.license ? ` (${it.license.toUpperCase()})` : "";
    out.push({
      url,
      thumbUrl: it.thumbnail || url,
      alt: it.title || destination,
      credit: `${it.creator || it.title || "Openverse"}${lic}`,
      creditUrl: it.foreign_landing_url || "https://openverse.org",
      source: "openverse",
    });
    if (out.length >= 6) break;
  }
  return out;
}

// ── Wikipedia REST ───────────────────────────────────────────
type WikiSummary = {
  title?: string;
  content_urls?: { desktop?: { page?: string } };
  originalimage?: { source?: string };
  thumbnail?: { source?: string };
};

type WikiMediaItem = {
  type?: string;
  title?: string;
  srcset?: { src?: string }[];
  original?: { source?: string };
};

async function fromWikipedia(destination: string): Promise<DestinationPhoto[]> {
  for (const lang of ["zh", "en"]) {
    const photos = await wikipediaForLang(destination, lang);
    if (photos.length > 0) return photos;
  }
  return [];
}

async function wikipediaForLang(
  destination: string,
  lang: string,
): Promise<DestinationPhoto[]> {
  const base = `https://${lang}.wikipedia.org/api/rest_v1/page`;
  const title = encodeURIComponent(destination.trim());

  const sumRes = await fetch(`${base}/summary/${title}`, {
    headers: { "User-Agent": UA },
    signal: AbortSignal.timeout(7000),
    next: { revalidate: 86400 },
  });
  if (!sumRes.ok) return [];
  const summary = (await sumRes.json()) as WikiSummary;
  const pageUrl =
    summary.content_urls?.desktop?.page ||
    `https://${lang}.wikipedia.org/wiki/${title}`;
  const pageTitle = summary.title || destination;

  const photos: DestinationPhoto[] = [];
  const lead = summary.originalimage?.source || summary.thumbnail?.source;
  if (lead) {
    photos.push({
      url: lead,
      thumbUrl: summary.thumbnail?.source || lead,
      alt: pageTitle,
      credit: `${pageTitle} — Wikipedia`,
      creditUrl: pageUrl,
      source: "wikipedia",
    });
  }

  try {
    const mediaRes = await fetch(
      `${base}/media-list/${encodeURIComponent(summary.title || destination)}`,
      {
        headers: { "User-Agent": UA },
        signal: AbortSignal.timeout(7000),
        next: { revalidate: 86400 },
      },
    );
    if (mediaRes.ok) {
      const media = (await mediaRes.json()) as { items?: WikiMediaItem[] };
      const seen = new Set(photos.map((p) => p.url));
      for (const it of media.items ?? []) {
        if (it.type !== "image") continue;
        let src = it.original?.source || it.srcset?.[0]?.src;
        if (!src) continue;
        if (src.startsWith("//")) src = `https:${src}`;
        if (!/^https?:\/\//.test(src) || seen.has(src)) continue;
        if (/\.svg(\?|$)/i.test(src)) continue; // 略過地圖 / 圖示類 SVG
        seen.add(src);
        photos.push({
          url: src,
          thumbUrl: src,
          alt: it.title?.replace(/^File:/, "") || pageTitle,
          credit: `${pageTitle} — Wikimedia Commons`,
          creditUrl: pageUrl,
          source: "wikipedia",
        });
        if (photos.length >= 5) break;
      }
    }
  } catch {
    // 有代表圖就夠了
  }

  return photos;
}
