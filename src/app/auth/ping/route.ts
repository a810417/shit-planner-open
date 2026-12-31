import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";

/**
 * 畫面端的「我還在用」心跳（IdleSessionGuard 在使用者有操作時最多每分鐘打一次）。
 * 真正延長期限的是 proxy：它看到這個請求就會刷新 httpOnly 的活動 cookie。
 * 這裡只回報目前還有沒有登入：401 = 已經被登出（閒置過久），畫面端就直接導去登入頁。
 */
export async function POST() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  return new NextResponse(null, {
    status: user ? 204 : 401,
    headers: { "Cache-Control": "no-store" },
  });
}
