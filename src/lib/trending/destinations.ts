/**
 * 探索首頁的「近三個月熱門目的地」（使用者主動切換才看，預設是精選文案輪播）。
 * 目的地資料統一在 src/lib/spots/destination-content.ts，這裡只負責排序：
 * 用 Wikimedia Pageviews 近 90 天瀏覽數排序取前 N。
 * 全程免金鑰；抓不到就退回資料池的原本順序。快取 12 小時。
 */

import { DESTINATIONS, type DestinationContent } from "@/lib/spots/destination-content";
import { fetchPageviews, rankByPageviews } from "./pageviews";

const TTL_MS = 12 * 60 * 60 * 1000;
let cache: { at: number; data: DestinationContent[] } | null = null;

export async function getTrendingDestinations(
  limit = 10,
): Promise<DestinationContent[]> {
  if (cache && Date.now() - cache.at < TTL_MS) {
    return cache.data.slice(0, limit);
  }
  const pool = Object.values(DESTINATIONS);
  let ranked = pool;
  try {
    const views = await fetchPageviews(pool.map((p) => p.wiki));
    ranked = rankByPageviews(pool, views);
  } catch {
    ranked = pool;
  }
  cache = { at: Date.now(), data: ranked };
  return ranked.slice(0, limit);
}
