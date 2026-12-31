"use client";

import Link from "next/link";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { SITE_CONTACT_EMAIL } from "@/lib/site";

/**
 * 錯誤頁共用畫面。正式環境 Next.js 會把 server 端錯誤的原文藏起來（避免外洩內部資訊），
 * 所以這裡一律顯示友善的中文說明；開發環境才顯示原始錯誤方便除錯。
 */
export function ErrorView({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const dev = process.env.NODE_ENV === "development";
  return (
    <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4 px-4 py-16 text-center">
      <span
        className="flex size-12 items-center justify-center rounded-full"
        style={{ background: "var(--coral-tint)", color: "var(--danger)" }}
      >
        <AlertTriangle className="size-6" />
      </span>
      <h1 className="text-xl font-bold text-ink">操作沒有成功</h1>
      <p className="text-sm text-ink-soft">
        可能是網路不穩、資料格式有誤，或伺服器暫時忙碌。請重試一次；如果一直發生，請重新整理頁面。
      </p>
      {dev && (
        <pre className="w-full overflow-x-auto rounded-[12px] bg-surface-3 p-3 text-left text-xs text-ink-faint">
          {error.message}
        </pre>
      )}
      <div className="flex flex-wrap justify-center gap-2">
        <button type="button" onClick={reset} className="tide-btn !py-2 !text-sm">
          <RotateCcw className="size-4" />
          重試
        </button>
        <Link href="/" className="tide-btn-ghost !py-2 !text-sm">
          回首頁
        </Link>
      </div>
      <p className="text-xs text-ink-faint">
        問題持續發生，請寫信到 {SITE_CONTACT_EMAIL}
        {error.digest && `（錯誤代碼：${error.digest}）`}
      </p>
    </div>
  );
}
