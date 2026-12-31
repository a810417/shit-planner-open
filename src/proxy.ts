import { type NextRequest } from "next/server";
import { updateSession } from "@/lib/supabase/middleware";

/**
 * Next.js 16 的 Proxy（= 舊版 Middleware，功能相同、只是改名）。
 * 每個 request 先跑這裡刷新 Supabase session。
 */
export async function proxy(request: NextRequest) {
  return await updateSession(request);
}

export const config = {
  matcher: [
    /*
     * 略過以下路徑：
     * - _next/static、_next/image（打包產物）
     * - favicon.ico
     * - 常見圖片副檔名
     */
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
