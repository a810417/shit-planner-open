"use server";

import { createClient } from "@/lib/supabase/server";
import { allowViewer } from "@/lib/guest";
import { getDestinationPhotos, type DestinationPhoto } from "@/lib/photos";
import { getTrendingDestinations } from "@/lib/trending/destinations";
import { getTrendingThemeSpots } from "@/lib/trending/theme-spots";
import { resolveRecentGroupId } from "@/lib/groups/recent";
import {
  DESTINATIONS,
  headlineFor,
} from "@/lib/spots/destination-content";
import type { SpotThemeKey } from "@/lib/spots/themes";
import { getPunchlineSlides } from "@/lib/spots/punchlines";

export type ExploreCard = {
  key: string;
  /** 大標：原文文案，或找不到文案時的候補一句話 */
  headline: string;
  /** 目的地小標，例：「日本 / 大阪」 */
  label: string;
  /** 一段簡短介紹 */
  intro: string;
  /** 著名景點 / 知名活動（找靈感模式用；熱門模式不使用） */
  landmarks: string[];
  photo: DestinationPhoto | null;
  /** 「建立行程」表單目的地欄位要帶入的城市名（例：「大阪」） */
  destinationCity: string;
};

/** 卡片點下去要去哪：帶著目的地字串跳到「最近使用的群組」的建立行程表單；沒有任何群組就去 /groups。 */
export async function resolveExploreCreateHref(): Promise<string> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  // 訪客：先去登入（登入後回到探索頁再點一次）
  if (!user) return "/login";
  const groupId = await resolveRecentGroupId(supabase, user.id);
  return groupId ? `/groups/${groupId}` : `/groups`;
}

/** 探索首頁預設：以精選文案為主輪播，一句文案一張卡。 */
export async function fetchPunchlineHome(): Promise<{ cards: ExploreCard[] }> {
  // 訪客也能看探索頁：不用登入，但依 IP 限速
  if (!(await allowViewer("explore", 1000))) return { cards: [] };

  // 文案直接讀 docs/punchline.txt，改檔案後重新整理就會更新
  const slides = await getPunchlineSlides();
  // 同一個目的地有好幾句文案時，第 n 句配第 n 張代表圖，不要每張都同一張照片
  const nth = new Map<string, number>();
  const photoIdx = slides.map((s) => {
    const n = nth.get(s.destinationKey) ?? 0;
    nth.set(s.destinationKey, n + 1);
    return n;
  });
  const cards = await Promise.all(
    slides.map(async (slide, i): Promise<ExploreCard> => {
      const dest = DESTINATIONS[slide.destinationKey];
      let photo: DestinationPhoto | null = null;
      try {
        const res = await getDestinationPhotos(dest?.photoQuery ?? slide.destinationKey);
        photo = res.photos[photoIdx[i] % Math.max(1, res.photos.length)] ?? null;
      } catch {
        photo = null;
      }
      return {
        key: `${slide.destinationKey}-${i}`,
        headline: slide.text,
        label: dest?.label ?? slide.destinationKey,
        intro: dest?.intro ?? "",
        landmarks: dest?.landmarks ?? [],
        photo,
        destinationCity: dest?.city ?? slide.destinationKey,
      };
    }),
  );

  return { cards };
}

/** 探索首頁「近三個月熱門」：切換後才查，headline 仍優先用精選文案。 */
export async function fetchTrendingHome(): Promise<{ cards: ExploreCard[] }> {
  // 訪客也能看探索頁：不用登入，但依 IP 限速
  if (!(await allowViewer("explore", 1000))) return { cards: [] };
  const [dests, slides] = await Promise.all([
    getTrendingDestinations(10),
    getPunchlineSlides(),
  ]);

  const cards = await Promise.all(
    dests.map(async (d): Promise<ExploreCard> => {
      let photo: DestinationPhoto | null = null;
      try {
        const res = await getDestinationPhotos(d.photoQuery);
        photo = res.photos[0] ?? null;
      } catch {
        photo = null;
      }
      return {
        key: d.key,
        headline: headlineFor(d.key, slides),
        label: d.label,
        intro: d.intro,
        landmarks: [],
        photo,
        destinationCity: d.city,
      };
    }),
  );

  return { cards };
}

export type TrendingThemeItem = {
  id: string;
  name: string;
  area: string;
  mapUrl: string;
  wikiUrl: string;
};

/** 探索首頁：某主題的近三個月熱門景點（不綁目的地）。 */
export async function fetchTrendingTheme(
  themeKey: string,
): Promise<{ items: TrendingThemeItem[] }> {
  // 訪客也能看探索頁：不用登入，但依 IP 限速
  if (!(await allowViewer("explore-theme", 1000))) return { items: [] };
  const spots = await getTrendingThemeSpots(themeKey as SpotThemeKey, 10);

  const items = spots.map((sp, i) => ({
    id: `${themeKey}-${i}-${sp.name}`,
    name: sp.name,
    area: sp.area,
    mapUrl: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(sp.name)}`,
    wikiUrl: `https://${sp.wiki.lang}.wikipedia.org/wiki/${encodeURIComponent(
      sp.wiki.title.replace(/ /g, "_"),
    )}`,
  }));

  return { items };
}
