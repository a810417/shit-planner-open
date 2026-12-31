import type { ReactNode } from "react";
import { requireUser } from "@/lib/auth";
import { isSiteAdmin } from "@/lib/admin";
import { SiteHeader } from "@/components/site-header";
import { IdleSessionGuard } from "@/components/idle-session-guard";

/**
 * 已登入區塊的外殼：頂部導覽 + 登出。
 * 進到 (app) 底下任何頁面都會先過 requireUser()。
 */
export default async function AppLayout({
  children,
}: {
  children: ReactNode;
}) {
  const { supabase, user } = await requireUser();
  const admin = await isSiteAdmin(supabase, user.id);

  return (
    <div className="flex min-h-dvh flex-col">
      <IdleSessionGuard />
      <SiteHeader email={user.email ?? ""} admin={admin} />

      <main className="mx-auto w-full max-w-4xl flex-1 px-4 py-8 sm:px-6 xl:max-w-6xl xl:px-8 2xl:max-w-7xl">
        {children}
      </main>
    </div>
  );
}
