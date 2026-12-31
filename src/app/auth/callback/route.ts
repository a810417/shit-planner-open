import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { resolveHomePath, resolvePostLoginPath } from "@/lib/auth";
import { ACTIVE_COOKIE, activeCookieOptions } from "@/lib/session-idle";

/**
 * OAuth / Email 驗證的 redirect 落點：把網址上的 code 換成 session cookie，
 * 再導回原本要去的頁面。next 為 "/" 時導到「探索」首頁。
 */
export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const rawNext = searchParams.get("next") ?? "/";

  if (code) {
    const supabase = await createClient();
    const { data, error } = await supabase.auth.exchangeCodeForSession(code);

    if (!error) {
      // next 一律走白名單化：非站內相對路徑 → 回「探索」首頁（擋 open redirect）；
      // 有明確 redirectedFrom 就照舊優先，否則查今天是不是落在某趟行程範圍內
      const next = data.user
        ? await resolveHomePath(supabase, rawNext)
        : resolvePostLoginPath();

      const forwardedHost = request.headers.get("x-forwarded-host");
      const isLocalEnv = process.env.NODE_ENV === "development";

      const target = isLocalEnv
        ? `${origin}${next}`
        : forwardedHost
          ? `https://${forwardedHost}${next}`
          : `${origin}${next}`;
      const res = NextResponse.redirect(target);
      // 登入成功 = 一次活動，開始閒置計時
      res.cookies.set(ACTIVE_COOKIE, String(Date.now()), activeCookieOptions());
      return res;
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth_callback_failed`);
}
