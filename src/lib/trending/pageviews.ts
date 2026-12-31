/**
 * Wikimedia Pageviews API 包裝：抓一批維基條目「近 N 天」的總瀏覽數。
 * 用來近似「近三個月最熱門」——沒有免費的旅遊趨勢 API，維基百科的近期瀏覽量
 * 是最接近、且完全免金鑰免綁卡的公開熱度訊號。
 * 文件：https://wikimedia.org/api/rest_v1/#/Pageviews%20data
 */

import { API_USER_AGENT } from "@/lib/net";

const UA = API_USER_AGENT;

export type WikiRef = { title: string; lang: string };

function ymd(d: Date): string {
  return (
    d.getUTCFullYear().toString() +
    String(d.getUTCMonth() + 1).padStart(2, "0") +
    String(d.getUTCDate()).padStart(2, "0")
  );
}

/** key 格式：`${lang}:${title}` */
export function wikiKey(ref: WikiRef): string {
  return `${ref.lang}:${ref.title}`;
}

async function fetchOne(ref: WikiRef, start: string, end: string): Promise<number> {
  const url =
    `https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/` +
    `${ref.lang}.wikipedia/all-access/all-agents/` +
    `${encodeURIComponent(ref.title.replace(/ /g, "_"))}/daily/${start}/${end}`;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": UA, Accept: "application/json" },
      signal: AbortSignal.timeout(8000),
      next: { revalidate: 43200 },
    });
    if (!res.ok) return 0;
    const data = (await res.json()) as { items?: { views?: number }[] };
    return (data.items ?? []).reduce((sum, it) => sum + (it.views ?? 0), 0);
  } catch {
    return 0;
  }
}

/** 併發上限 6，回傳 Map<`${lang}:${title}`, 總瀏覽數>；抓不到的當 0。 */
export async function fetchPageviews(
  refs: WikiRef[],
  days = 90,
): Promise<Map<string, number>> {
  const end = new Date();
  end.setUTCDate(end.getUTCDate() - 1);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - days + 1);
  const s = ymd(start);
  const e = ymd(end);

  const out = new Map<string, number>();
  const queue = [...refs];
  const workers = Array.from({ length: 6 }, async () => {
    for (;;) {
      const ref = queue.shift();
      if (!ref) return;
      out.set(wikiKey(ref), await fetchOne(ref, s, e));
    }
  });
  await Promise.all(workers);
  return out;
}

/** 依 pageviews 由高到低排序一份清單；views 相同或抓不到就維持原順序。 */
export function rankByPageviews<T extends { wiki: WikiRef }>(
  items: T[],
  views: Map<string, number>,
): T[] {
  return items
    .map((item, i) => ({ item, i, v: views.get(wikiKey(item.wiki)) ?? 0 }))
    .sort((a, b) => b.v - a.v || a.i - b.i)
    .map((x) => x.item);
}
