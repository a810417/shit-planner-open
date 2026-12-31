import Link from "next/link";
import { Bookmark, Compass, LogIn, Plane, ShieldCheck, Users } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { signOut } from "@/app/login/actions";
import { ThemeToggle } from "@/components/theme-toggle";

/**
 * 頂部導覽。email = null 代表訪客：只留「探索」與「登入」，口袋名單 / 我的群組 / 登出都不顯示。
 */
export function SiteHeader({
  email,
  admin = false,
}: {
  email: string | null;
  admin?: boolean;
}) {
  return (
        <header
          className="sticky top-0 z-10 border-b border-line backdrop-blur-md"
          style={{ background: "color-mix(in srgb, var(--surface) 72%, transparent)" }}
        >
          <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6 xl:max-w-6xl xl:px-8 2xl:max-w-7xl">
            <div className="flex items-center gap-2 sm:gap-4">
              <Link
                href="/explore"
                className="flex items-center gap-2 text-lg font-bold tracking-tight text-ink"
              >
                <span
                  className="flex size-9 items-center justify-center rounded-2xl text-white"
                  style={{
                    backgroundImage: "linear-gradient(140deg,#17bfb4,#0b6e7f)",
                    boxShadow: "0 6px 14px rgba(11,110,127,.3)",
                  }}
                >
                  <Plane className="size-4" />
                </span>
                <span className="hidden sm:inline">SHIT!</span>
              </Link>
              <nav className="flex items-center gap-1 text-sm font-bold text-ink-faint">
                <Link
                  href="/explore"
                  className="flex items-center gap-1.5 rounded-[999px] px-3 py-1.5 transition hover:text-ink"
                >
                  <Compass className="size-4" />
                  <span className="hidden sm:inline">探索</span>
                </Link>
                {email !== null && (
                <>
                <Link
                  href="/places"
                  className="flex items-center gap-1.5 rounded-[999px] px-3 py-1.5 transition hover:text-ink"
                >
                  <Bookmark className="size-4" />
                  <span className="hidden sm:inline">口袋名單</span>
                </Link>
                <Link
                  href="/groups"
                  className="flex items-center gap-1.5 rounded-[999px] px-3 py-1.5 transition hover:text-ink"
                >
                  <Users className="size-4" />
                  <span className="hidden sm:inline">我的群組</span>
                </Link>
                </>
                )}
              </nav>
            </div>
            <div className="flex items-center gap-2.5">
              <ThemeToggle />
              {admin && (
                <Link
                  href="/admin"
                  className="tide-btn-ghost !px-3 !py-2 text-xs"
                >
                  <ShieldCheck className="size-4" />
                  <span className="hidden sm:inline">管理</span>
                </Link>
              )}
              {email !== null ? (
                <>
                  <span className="hidden max-w-[12rem] truncate text-sm text-ink-faint sm:inline">
                    {email}
                  </span>
                  <form action={signOut}>
                    <SubmitButton className="tide-btn-ghost !px-3 !py-2 text-xs" pendingLabel="登出中…">
                      登出
                    </SubmitButton>
                  </form>
                </>
              ) : (
                <Link href="/login" className="tide-btn !px-4 !py-2 text-xs">
                  <LogIn className="size-4" />
                  登入
                </Link>
              )}
            </div>
          </div>
        </header>
  );
}
