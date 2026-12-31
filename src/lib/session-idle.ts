/**
 * 閒置自動登出（閒置 30 分鐘就登出，含關掉瀏覽器）。
 *
 * 兩層：
 *  1. 伺服器端（真正的門禁）：httpOnly cookie `shit_active_at` 記「最後活動時間」，網頁程式讀不到、改不了。
 *     proxy 每個請求檢查：超過 30 分鐘（或 cookie 不見了）就把 Supabase 登入狀態清掉。
 *     cookie 本身也設 30 分鐘壽命，關掉瀏覽器 30 分鐘後瀏覽器會自己丟掉它。
 *  2. 畫面端（IdleSessionGuard）：localStorage 只存「到期時間」（不存任何權杖），
 *     使用者有點擊 / 打字 / 捲動 / 滑動就延長；頁面開著不動時間到也會自動登出；多分頁同步。
 */

export const IDLE_MINUTES = 30;
export const IDLE_MS = IDLE_MINUTES * 60 * 1000;

/** 伺服器端的最後活動時間 cookie（httpOnly） */
export const ACTIVE_COOKIE = "shit_active_at";

/** 畫面端存到期時間的 localStorage key */
export const EXPIRES_STORAGE_KEY = "shit.session.expiresAt";

export function activeCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: IDLE_MINUTES * 60,
  };
}

/** cookie 的值（毫秒時間戳）是否還在有效期內 */
export function isActiveFresh(value: string | undefined, now = Date.now()): boolean {
  const at = Number(value);
  return Number.isFinite(at) && at > 0 && at <= now + 60_000 && now - at <= IDLE_MS;
}
