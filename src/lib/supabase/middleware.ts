import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import {
  ACTIVE_COOKIE,
  activeCookieOptions,
  isActiveFresh,
} from "@/lib/session-idle";

/**
 * 在每個 request 前刷新使用者 session（把 Supabase 的 auth cookie 續期），
 * 並把未登入者導去 /login。由 src/proxy.ts 呼叫（Next.js 16 的 Proxy 就是舊的 Middleware）。
 */
export async function updateSession(request: NextRequest) {
  let supabaseResponse = NextResponse.next({ request });

  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll();
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) =>
            request.cookies.set(name, value),
          );
          supabaseResponse = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) =>
            supabaseResponse.cookies.set(name, value, options),
          );
        },
      },
    },
  );

  // 不要在 createServerClient 與 getUser 之間插入其他邏輯，否則容易產生難查的登出 bug。
  const {
    data: { user: rawUser },
  } = await supabase.auth.getUser();
  let user = rawUser;

  const { pathname } = request.nextUrl;

  // ── 閒置自動登出（10 分鐘，見 src/lib/session-idle.ts）──────────────
  // 剛完成登入的 callback 還沒有活動 cookie，放行並在下面補上。
  let idleExpired = false;
  if (user) {
    const justLoggedIn = pathname.startsWith("/auth/callback");
    if (!justLoggedIn && !isActiveFresh(request.cookies.get(ACTIVE_COOKIE)?.value)) {
      // 只清這台裝置的登入狀態（不影響使用者其他裝置）；setAll 會把 Supabase cookie 清掉
      await supabase.auth.signOut({ scope: "local" });
      supabaseResponse.cookies.delete(ACTIVE_COOKIE);
      user = null;
      idleExpired = true;
    } else {
      // 有活動就延長（滑動期限）
      supabaseResponse.cookies.set(ACTIVE_COOKIE, String(Date.now()), activeCookieOptions());
    }
  }
  const isPublicRoute =
    pathname === "/" ||
    pathname.startsWith("/login") ||
    pathname.startsWith("/auth") ||
    // 隱私權政策 / 服務條款：Google 登入審核與未登入的訪客都要能看
    pathname === "/privacy" ||
    pathname === "/terms" ||
    // 分享出去的行程（純預覽）：拿到連結的人不用登入
    pathname.startsWith("/s/") ||
    // 訪客模式：探索頁不用登入也能逛
    pathname === "/explore";

  if (!user && !isPublicRoute) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    url.searchParams.set("redirectedFrom", pathname);
    if (idleExpired) url.searchParams.set("error", "idle");
    const redirect = NextResponse.redirect(url);
    // 把「清掉登入狀態」的 Set-Cookie 一起帶上，不然瀏覽器還留著舊 session
    for (const c of supabaseResponse.cookies.getAll()) redirect.cookies.set(c);
    return redirect;
  }

  // 必須原封不動回傳 supabaseResponse（含它身上的 cookie），否則 session 會不同步。
  return supabaseResponse;
}
