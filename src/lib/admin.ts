import { redirect } from "next/navigation";
import type { SupabaseClient } from "@supabase/supabase-js";
import { requireUser } from "./auth";

/** 查某使用者是不是站台管理員（site_admins 的 RLS 只讓人看到自己那列） */
export async function isSiteAdmin(
  supabase: SupabaseClient,
  userId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("site_admins")
    .select("user_id")
    .eq("user_id", userId)
    .maybeSingle();
  return Boolean(data);
}

/** 後台頁面用：不是站台管理員就導回 /groups */
export async function requireSiteAdmin() {
  const { supabase, user } = await requireUser();
  if (!(await isSiteAdmin(supabase, user.id))) {
    redirect("/groups");
  }
  return { supabase, user };
}
