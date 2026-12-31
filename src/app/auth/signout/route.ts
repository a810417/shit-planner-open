import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { ACTIVE_COOKIE } from "@/lib/session-idle";

/** 備用的 POST 登出端點（表單 action 用）。程式內多數情況直接呼叫 actions.ts 的 signOut()。 */
export async function POST(request: Request) {
  const supabase = await createClient();
  await supabase.auth.signOut();
  const res = NextResponse.redirect(new URL("/login", request.url), { status: 303 });
  res.cookies.delete(ACTIVE_COOKIE);
  return res;
}
