"use client";

import { useCallback, useSyncExternalStore } from "react";
import { Moon, Sun } from "lucide-react";

const KEY = "shit:theme";
const EVENT = "shit:theme-change";
type Theme = "light" | "dark";

function readTheme(): Theme {
  if (typeof document === "undefined") return "light";
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}

function subscribe(cb: () => void) {
  const mq = window.matchMedia("(prefers-color-scheme: dark)");
  const onSystem = () => {
    try {
      if (localStorage.getItem(KEY)) return; // 手動選過就不跟隨系統
    } catch {
      // localStorage 不可用 → 繼續跟隨系統
    }
    document.documentElement.dataset.theme = mq.matches ? "dark" : "light";
    cb();
  };
  window.addEventListener(EVENT, cb);
  mq.addEventListener("change", onSystem);
  return () => {
    window.removeEventListener(EVENT, cb);
    mq.removeEventListener("change", onSystem);
  };
}

/**
 * 導覽列的深色 / 淺色切換鈕。
 * 目前主題直接讀 <html data-theme>（由 <head> 的 inline script 先寫好），
 * 用 useSyncExternalStore 訂閱變化，避免 hydration 前後不一致。
 * 手動切過後把選擇存進 localStorage；沒切過時仍跟隨系統即時變化。
 */
export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, readTheme, () => "light");

  const toggle = useCallback(() => {
    const next: Theme = readTheme() === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem(KEY, next);
    } catch {
      // 存不進去就只在這次 session 生效
    }
    window.dispatchEvent(new Event(EVENT));
  }, []);

  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={toggle}
      className="tide-btn-ghost !px-3 !py-2 text-xs"
      aria-label={isDark ? "切換為淺色模式" : "切換為深色模式"}
      title={isDark ? "切換為淺色模式" : "切換為深色模式"}
    >
      {isDark ? <Sun className="size-4" /> : <Moon className="size-4" />}
      <span className="hidden sm:inline">{isDark ? "淺色" : "深色"}</span>
    </button>
  );
}
