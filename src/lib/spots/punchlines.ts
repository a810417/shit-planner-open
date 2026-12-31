/**
 * 讀文案檔 docs/punchline.txt（唯一來源）→ 輪播 slides。
 * 每次呼叫都比對檔案修改時間，檔案一改，下一次重新整理頁面就是新內容（不用重啟 / 不用改程式）。
 * 只在 server 端用（Server Action / Server Component）。
 */

import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import {
  matchDestinationKey,
  parsePunchlines,
  type PunchlineSlide,
} from "./destination-content";

const FILE = path.join(process.cwd(), "docs", "punchline.txt");

let cache: { mtimeMs: number; slides: PunchlineSlide[] } | null = null;

export async function getPunchlineSlides(): Promise<PunchlineSlide[]> {
  try {
    const { mtimeMs } = await stat(FILE);
    if (cache && cache.mtimeMs === mtimeMs) return cache.slides;
    const { slides } = parsePunchlines(await readFile(FILE, "utf8"));
    cache = { mtimeMs, slides };
    return slides;
  } catch {
    // 檔案讀不到（例如部署時沒打包進去）→ 沿用上一次成功的內容，都沒有就空的
    return cache?.slides ?? [];
  }
}

/** 某個行程目的地（例：「清邁」「泰國清邁」）的所有文案；對不到目的地就空陣列 */
export async function getPunchlinesForDestination(
  destination: string,
): Promise<string[]> {
  const key = matchDestinationKey(destination);
  if (!key) return [];
  const slides = await getPunchlineSlides();
  return slides.filter((s) => s.destinationKey === key).map((s) => s.text);
}
