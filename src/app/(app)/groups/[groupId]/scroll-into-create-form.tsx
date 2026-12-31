"use client";

import { useEffect } from "react";

/**
 * 從探索首頁「開始排這趟」帶目的地過來時，掛載時把畫面捲到建立行程表單、
 * 聚焦開始日期欄位，體驗上等於「直接接續開始排」。
 */
export function ScrollIntoCreateForm() {
  useEffect(() => {
    const el = document.getElementById("create-trip-form");
    el?.scrollIntoView({ behavior: "smooth", block: "start" });
    const dateInput = document.getElementById(
      "create-trip-start-date",
    ) as HTMLInputElement | null;
    dateInput?.focus();
  }, []);
  return null;
}
