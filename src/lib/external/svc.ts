/**
 * 全站排隊 / 共用快取（Supabase 的 svc_* 函式，migration 0013）。只在 server 端用。
 *
 * 多台 serverless 伺服器的記憶體不互通，「全站每秒 1 次」與「查過的結果大家共用」都必須放資料庫。
 * 呼叫要帶 SUPABASE_SERVER_SECRET（只有伺服器知道），避免使用者直接呼叫來污染快取或癱瘓排隊。
 *
 * 沒設密鑰 / 還沒跑 0013 / 資料庫暫時連不上 → 自動退回「單台伺服器內」的排隊與記憶體快取，
 * 功能照常，只是多台之間不共用（開發環境也能用）。
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const SECRET = process.env.SUPABASE_SERVER_SECRET ?? "";

let client: SupabaseClient | null = null;
let disabled = SECRET.length < 32;

function svc(): SupabaseClient | null {
  if (disabled) return null;
  if (!client) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
    if (!url || !key) {
      disabled = true;
      return null;
    }
    client = createClient(url, key, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
  }
  return client;
}

/** 函式不存在 / 密鑰不對：之後就別再試了，直接走本機備援（避免每次都多等一趟） */
function giveUpIfConfigError(message: string) {
  if (/forbidden|does not exist|Could not find the function/i.test(message)) {
    disabled = true;
  }
}

// ── 本機備援 ─────────────────────────────────────────────────────────

const localNext = new Map<string, number>();
const localCache = new Map<string, { exp: number; value: unknown }>();
const LOCAL_CACHE_MAX = 500;

function localReserve(key: string, intervalMs: number, maxWaitMs: number): number {
  const now = Date.now();
  const slot = Math.max(localNext.get(key) ?? now, now);
  const wait = slot - now;
  if (wait > maxWaitMs) return -1;
  localNext.set(key, slot + intervalMs);
  return wait;
}

// ── 對外 ─────────────────────────────────────────────────────────────

/**
 * 預約某個服務的下一個時段，回傳要等幾毫秒（0 = 馬上）；排隊超過 maxWaitMs 回傳 -1（請改走備援）。
 */
export async function reserveSlot(
  key: string,
  intervalMs: number,
  maxWaitMs = 20000,
): Promise<number> {
  const c = svc();
  if (c) {
    const { data, error } = await c.rpc("svc_reserve_slot", {
      p_secret: SECRET,
      p_key: key,
      p_interval_ms: intervalMs,
      p_max_wait_ms: maxWaitMs,
    });
    if (!error && typeof data === "number") return data;
    if (error) giveUpIfConfigError(error.message);
  }
  return localReserve(key, intervalMs, maxWaitMs);
}

/** 每人限速：時段到了就預約並回 true，否則 false（不排隊） */
export async function trySlot(key: string, intervalMs: number): Promise<boolean> {
  const c = svc();
  if (c) {
    const { data, error } = await c.rpc("svc_try_slot", {
      p_secret: SECRET,
      p_key: key,
      p_interval_ms: intervalMs,
    });
    if (!error && typeof data === "boolean") return data;
    if (error) giveUpIfConfigError(error.message);
  }
  return localReserve(key, intervalMs, 0) === 0;
}

async function cacheGet<T>(key: string): Promise<T | undefined> {
  const hit = localCache.get(key);
  if (hit && hit.exp > Date.now()) return hit.value as T;
  const c = svc();
  if (!c) return undefined;
  const { data, error } = await c.rpc("svc_cache_get", { p_secret: SECRET, p_key: key });
  if (error) {
    giveUpIfConfigError(error.message);
    return undefined;
  }
  return data == null ? undefined : (data as T);
}

async function cachePut(key: string, value: unknown, ttlSec: number): Promise<void> {
  if (localCache.size > LOCAL_CACHE_MAX) localCache.clear();
  localCache.set(key, { exp: Date.now() + Math.min(ttlSec, 3600) * 1000, value });
  const c = svc();
  if (!c) return;
  const { error } = await c.rpc("svc_cache_put", {
    p_secret: SECRET,
    p_key: key,
    p_value: value as object,
    p_ttl_seconds: ttlSec,
  });
  if (error) giveUpIfConfigError(error.message);
}

/**
 * 查過的公開資料全站共用：先看快取，沒有才跑 fn，結果存起來（本機 ≤ 1 小時 + 資料庫 ttlSec）。
 * keepEmpty = false 時，空陣列 / null 不存（外部服務暫時失敗不要把「沒資料」快取好幾天）。
 */
export async function cached<T>(
  key: string,
  ttlSec: number,
  fn: () => Promise<T>,
  keepEmpty = false,
): Promise<T> {
  const k = key.slice(0, 400);
  const hit = await cacheGet<T>(k);
  if (hit !== undefined) return hit;
  const value = await fn();
  const empty = value == null || (Array.isArray(value) && value.length === 0);
  if (!empty || keepEmpty) await cachePut(k, value, ttlSec);
  return value;
}
