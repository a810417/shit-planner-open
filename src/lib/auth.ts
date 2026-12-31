import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@/lib/supabase/server";

/**
 * 在 Server Component / Server Action 內取得目前登入者。
 * 沒登入就直接導去 /login（proxy 已擋一層，這裡是保險 + 拿到型別安全的 user）。
 */
export async function requireUser() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  return { supabase, user };
}

/**
 * 只收站內相對路徑。擋掉：非字串、過長、//host、/\host、含反斜線 / 空白 / 控制字元、
 * 第一段就帶 scheme（/javascript:…）、以及回登入頁本身。
 * 用在登入後轉導的 next / redirectedFrom，避免 open redirect。
 */
export function safeInternalPath(
  path: string | null | undefined,
): string | null {
  if (typeof path !== "string" || path.length === 0 || path.length > 2048) {
    return null;
  }
  // 必須單一 "/" 開頭（擋 //host 與 /\host）
  if (!/^\/[^/\\]/.test(path)) return null;
  // 不得含反斜線或任何空白 / 控制字元
  if (/[\s\\]/.test(path)) return null;
  if ([...path].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) {
    return null;
  }
  // 擋第一段就帶 scheme（例：/javascript:alert(1)）
  if (/^\/[^/?#]*:/.test(path)) return null;
  if (path === "/login" || path.startsWith("/login?")) return null;
  return path;
}

/**
 * 登入 / OAuth 成功後要去哪：
 *  1. 有安全的 redirectedFrom → 回那頁
 *  2. 否則一律進「探索」首頁（熱門目的地 + 主題找靈感）
 */
export function resolvePostLoginPath(redirectedFrom?: string | null): string {
  return safeInternalPath(redirectedFrom) ?? "/explore";
}

/**
 * 進站當下：
 *  1. 有安全的 redirectedFrom → 回那頁（不變，尊重明確意圖）
 *  2. 否則查「今天日期落在哪趟行程的範圍內」→ 有的話直接帶去那趟行程；
 *     命中多筆（跨群組、甚至同時有兩趟重疊的行程）選 start_date 最新那筆
 *  3. 都沒有 → 退回 resolvePostLoginPath 的行為（/explore）
 * 只吃 trips.start_date/end_date，跟 chain_id 無關（有沒有串接不影響「今天該看哪趟」的判斷）。
 */
export async function resolveHomePath(
  supabase: SupabaseClient,
  redirectedFrom?: string | null,
): Promise<string> {
  const safe = safeInternalPath(redirectedFrom);
  if (safe) return safe;

  const today = new Date().toLocaleDateString("en-CA", {
    timeZone: "Asia/Taipei",
  });
  const { data } = await supabase
    .from("trips")
    .select("id")
    .lte("start_date", today)
    .gte("end_date", today)
    .order("start_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (data?.id) return `/trips/${data.id}`;

  return resolvePostLoginPath(redirectedFrom);
}
