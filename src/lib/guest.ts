import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { trySlot } from "@/lib/external/svc";

/**
 * 訪客（沒登入）也能用的功能：看探索頁、看別人分享的行程（純預覽）。
 * 這些功能背後會打外部服務（照片、路線、移動時間），所以訪客依 IP 限速，
 * 避免有人不登入就狂刷、拖垮全站共用的免費額度。已登入的人不受這個限制（另有每人限速）。
 */

async function clientIp(): Promise<string> {
  const h = await headers();
  const fwd = h.get("x-forwarded-for")?.split(",")[0]?.trim();
  return (fwd || h.get("x-real-ip") || "unknown").slice(0, 64);
}

/**
 * 已登入 → 直接放行；訪客 → 同一個 IP 在 intervalMs 內只能呼叫 burst 次。
 * 回傳 false 代表太頻繁，呼叫端回空結果即可（不要丟例外）。
 */
export async function allowViewer(kind: string, intervalMs = 1500): Promise<boolean> {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (user) return true;
  return trySlot(`guest:${kind}:${await clientIp()}`, intervalMs);
}
