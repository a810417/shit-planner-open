import Link from "next/link";
import type { ReactNode } from "react";
import { ThemeToggle } from "@/components/theme-toggle";
import { LEGAL_UPDATED_AT, SITE_CONTACT_EMAIL, SITE_NAME } from "@/lib/site";

/** 隱私權政策 / 服務條款共用的版面：不用登入就能看（Google 登入審核與未登入的訪客都要能打開） */
export function LegalPage({
  title,
  updatedAt = LEGAL_UPDATED_AT,
  children,
}: {
  title: string;
  /** 這一頁自己的更新日；沒給就用共用的 */
  updatedAt?: string;
  children: ReactNode;
}) {
  return (
    <main className="tide-sky min-h-dvh px-4 py-10 sm:py-14">
      <div className="mx-auto w-full max-w-3xl space-y-6">
        <div className="flex items-center justify-between gap-3">
          <Link href="/login" className="text-sm font-bold text-brand hover:underline">
            ← {SITE_NAME}
          </Link>
          <ThemeToggle />
        </div>
        <article className="tide-card space-y-5 p-5 text-sm leading-relaxed text-ink-soft sm:p-8">
          <header className="space-y-1">
            <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">{title}</h1>
            <p className="text-xs text-ink-faint">最後更新：{updatedAt}</p>
          </header>
          {children}
          <footer className="border-t border-line pt-4 text-xs text-ink-faint">
            有任何問題，請寫信到{" "}
            <span className="font-bold text-ink-soft">{SITE_CONTACT_EMAIL}</span>
            <span className="mx-1.5">·</span>
            <Link href="/privacy" className="hover:underline">隱私權政策</Link>
            <span className="mx-1.5">·</span>
            <Link href="/terms" className="hover:underline">服務條款</Link>
          </footer>
        </article>
      </div>
    </main>
  );
}

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-base font-bold text-ink">{title}</h2>
      {children}
    </section>
  );
}
