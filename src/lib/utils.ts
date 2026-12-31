import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

/**
 * 合併 Tailwind class：clsx 處理條件式，tailwind-merge 解決衝突（後者覆蓋前者）。
 */
export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

/** 台北時間的「今天」（YYYY-MM-DD）。伺服器上線後通常跑 UTC，直接 toISOString 會在台灣凌晨 0–8 點算成前一天 */
export function todayInTaipei(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
}
