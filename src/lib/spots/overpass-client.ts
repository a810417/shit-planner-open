/**
 * OpenStreetMap Overpass 的共用查詢入口（免費公用伺服器）。
 * 公用伺服器同一個 IP 同時只給 ~2 個查詢名額，超過回 429；一次排程可能連續查景點 / 夜生活 / 美容 / 購物，
 * 所以這裡把所有查詢「排隊一個一個送」，遇到 429 / 504 等幾秒自動重試，失敗回 null（呼叫端當作沒資料）。
 */

import { limitedFetch } from "@/lib/external/limited-fetch";
import { API_USER_AGENT } from "@/lib/net";

const ENDPOINT = "https://overpass-api.de/api/interpreter";
const RETRY_DELAYS_MS = [3000, 8000];

let queue: Promise<unknown> = Promise.resolve();

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runOnce<T>(query: string, timeoutMs: number): Promise<T | "retry" | null> {
  try {
    const res = await limitedFetch(ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": API_USER_AGENT,
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res) return null; // 全站排隊太長：這次先不查
    if (res.status === 429 || res.status === 504) return "retry";
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

export function overpassQuery<T = { elements?: unknown[] }>(
  query: string,
  timeoutMs = 30000,
): Promise<T | null> {
  const job = queue.then(async () => {
    for (let attempt = 0; ; attempt++) {
      const r = await runOnce<T>(query, timeoutMs);
      if (r !== "retry") return r;
      if (attempt >= RETRY_DELAYS_MS.length) return null;
      await sleep(RETRY_DELAYS_MS[attempt]);
    }
  });
  // 下一個查詢等這個結束（不論成功失敗）才送
  queue = job.catch(() => null);
  return job;
}
