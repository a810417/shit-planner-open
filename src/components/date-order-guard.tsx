"use client";

import { useEffect, useRef } from "react";

/**
 * 放進有「開始 / 結束日期」的表單裡：結束日的日曆不能選比開始日早的日子，
 * 開始日改到比結束日晚時，結束日自動跟上。
 * 讓「結束日期不能早於開始日期」這種錯誤在送出前就不會發生（server 端仍會再檢查一次）。
 */
export function DateOrderGuard({
  startName = "startDate",
  endName = "endDate",
}: {
  startName?: string;
  endName?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const form = ref.current?.closest("form");
    const start = form?.elements.namedItem(startName);
    const end = form?.elements.namedItem(endName);
    if (!(start instanceof HTMLInputElement) || !(end instanceof HTMLInputElement)) return;

    const sync = () => {
      end.min = start.value || "";
      if (start.value && end.value && end.value < start.value) end.value = start.value;
    };
    sync();
    start.addEventListener("change", sync);
    return () => start.removeEventListener("change", sync);
  }, [startName, endName]);

  return <span ref={ref} hidden />;
}
