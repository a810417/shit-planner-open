"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

const MIN_GAP_MS = 15_000;

/** 切回這個分頁時重新讀取資料，看到其他團員剛剛的修改（最多 15 秒一次） */
export function RefreshOnFocus() {
  const router = useRouter();
  useEffect(() => {
    let last = Date.now();
    const onBack = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < MIN_GAP_MS) return;
      last = Date.now();
      router.refresh();
    };
    document.addEventListener("visibilitychange", onBack);
    window.addEventListener("focus", onBack);
    return () => {
      document.removeEventListener("visibilitychange", onBack);
      window.removeEventListener("focus", onBack);
    };
  }, [router]);
  return null;
}
