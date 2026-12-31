import Link from "next/link";
import { redirect } from "next/navigation";
import { Plane } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { resolveHomePath } from "@/lib/auth";

export default async function Home() {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (user) {
    redirect(await resolveHomePath(supabase));
  }

  return (
    <main className="tide-sky flex min-h-dvh flex-col items-center justify-center gap-6 px-4 text-center">
      <div
        className="flex size-16 items-center justify-center rounded-[22px] text-white"
        style={{
          backgroundImage: "linear-gradient(140deg,#17bfb4,#0b6e7f)",
          boxShadow: "0 12px 26px rgba(11,110,127,.32)",
        }}
      >
        <Plane className="size-8" />
      </div>
      <div>
        <div className="tide-eyebrow mb-2">Plan it. Float through it.</div>
        <h1 className="text-4xl font-bold tracking-tight text-ink">SHIT!</h1>
        <p className="mt-2 max-w-md text-sm text-ink-soft">
          <span className="block">Sharing Happy Interactive Trip!</span>
          <span className="block">多人協作的旅遊行程規劃器</span>
        </p>
      </div>

      <div className="flex flex-wrap justify-center gap-3">
        <Link href="/login" className="tide-btn !px-6 !py-3">
          前往登入 GET STARTED
        </Link>
        {/* 訪客模式：不登入也能先逛探索頁（只能瀏覽） */}
        <Link href="/explore" className="tide-btn-ghost !px-6 !py-3">
          先逛逛
        </Link>
      </div>
      <p className="text-xs text-ink-faint">
        <Link href="/terms" className="underline hover:text-brand">服務條款</Link>
        <span className="mx-1.5">·</span>
        <Link href="/privacy" className="underline hover:text-brand">隱私權政策</Link>
      </p>
    </main>
  );
}
