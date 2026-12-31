import type { ReactNode } from "react";
import { createClient } from "@/lib/supabase/server";
import { isSiteAdmin } from "@/lib/admin";
import { SiteHeader } from "@/components/site-header";
import { IdleSessionGuard } from "@/components/idle-session-guard";

/**
 * 訪客也能看的區塊（目前：探索頁）。有登入就跟 (app) 一樣的外殼 + 閒置登出；
 * 沒登入是訪客模式：只能瀏覽，選單只剩「探索」和「登入」。
 */
export default async function PublicLayout({ children }: { children: ReactNode }) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  const admin = user ? await isSiteAdmin(supabase, user.id) : false;

  return (
    <div className="flex min-h-dvh flex-col">
      {user && <IdleSessionGuard />}
      <SiteHeader email={user ? (user.email ?? "") : null} admin={admin} />
      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 xl:max-w-6xl xl:px-8 2xl:max-w-7xl">
        {children}
      </main>
    </div>
  );
}
