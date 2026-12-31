"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Clock } from "lucide-react";
import { EXPIRES_STORAGE_KEY, IDLE_MINUTES, IDLE_MS } from "@/lib/session-idle";

/** 最多多久跟伺服器打一次心跳（讓 httpOnly 活動 cookie 跟著延長） */
const PING_EVERY_MS = 60_000;
/** 操作事件太密集時，最多多久更新一次到期時間 */
const TOUCH_EVERY_MS = 10_000;
/** 剩多久開始提醒 */
const WARN_BEFORE_MS = 60_000;
const CHECK_EVERY_MS = 5_000;

function readExpires(): number | null {
  try {
    const v = Number(window.localStorage.getItem(EXPIRES_STORAGE_KEY));
    return Number.isFinite(v) && v > 0 ? v : null;
  } catch {
    return null;
  }
}
function writeExpires(v: number) {
  try {
    window.localStorage.setItem(EXPIRES_STORAGE_KEY, String(v));
  } catch {
    /* 私密模式 / 被封鎖：只靠伺服器端的 cookie 也能運作 */
  }
}
function clearExpires() {
  try {
    window.localStorage.removeItem(EXPIRES_STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * 閒置自動登出（畫面端，只給已登入的人掛）：
 * 點擊 / 打字 / 捲動 / 滑動都算「有在用」→ 延長 10 分鐘；localStorage 只存到期時間（不存權杖），
 * 多分頁共用同一個到期時間；剩 1 分鐘跳提醒；時間到就登出並導去登入頁。
 * 伺服器端另有 httpOnly cookie 把關（見 src/lib/session-idle.ts），這裡關掉也繞不過去。
 */
export function IdleSessionGuard() {
  const [remaining, setRemaining] = useState<number | null>(null);
  const lastTouch = useRef(0);
  const lastPing = useRef(0);
  const loggingOut = useRef(false);

  const logout = useCallback(async () => {
    if (loggingOut.current) return;
    loggingOut.current = true;
    clearExpires();
    try {
      await fetch("/auth/signout", { method: "POST", redirect: "manual" });
    } catch {
      /* 就算網路失敗，伺服器端 cookie 過期後一樣會被擋下 */
    }
    // 刻意整頁重新載入（不用 router.push）：登出時要把畫面上暫存的行程資料全部清掉
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login?error=idle");
  }, []);

  const ping = useCallback(async () => {
    lastPing.current = Date.now();
    try {
      const res = await fetch("/auth/ping", { method: "POST", cache: "no-store" });
      if (res.status === 401) void logout();
    } catch {
      /* 離線時不處理，等恢復連線後的下一次操作 */
    }
  }, [logout]);

  const touch = useCallback(
    (force = false) => {
      const now = Date.now();
      if (!force && now - lastTouch.current < TOUCH_EVERY_MS) return;
      lastTouch.current = now;
      writeExpires(now + IDLE_MS);
      setRemaining(IDLE_MS);
      if (force || now - lastPing.current >= PING_EVERY_MS) void ping();
    },
    [ping],
  );

  useEffect(() => {
    // 進到頁面本身就是一次活動（伺服器端剛剛也刷新過 cookie）
    lastPing.current = Date.now();
    lastTouch.current = Date.now();
    writeExpires(Date.now() + IDLE_MS);

    const onActivity = () => touch();
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const exp = readExpires();
      if (exp != null && Date.now() >= exp) void logout();
      else touch(true);
    };
    const events = ["pointerdown", "keydown", "wheel", "touchstart", "scroll"] as const;
    for (const e of events) window.addEventListener(e, onActivity, { passive: true, capture: true });
    document.addEventListener("visibilitychange", onVisible);

    const timer = window.setInterval(() => {
      const exp = readExpires() ?? lastTouch.current + IDLE_MS;
      const left = exp - Date.now();
      setRemaining(left);
      if (left <= 0) void logout();
    }, CHECK_EVERY_MS);

    return () => {
      for (const e of events) window.removeEventListener(e, onActivity, { capture: true });
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(timer);
    };
  }, [touch, logout]);

  if (remaining == null || remaining > WARN_BEFORE_MS || remaining <= 0) return null;

  return (
    <div
      role="alertdialog"
      aria-live="assertive"
      className="fixed inset-x-4 z-50 mx-auto flex max-w-md flex-wrap items-center gap-3 rounded-[18px] border border-line bg-card p-4 shadow-[var(--shadow-2)] sm:inset-x-auto sm:right-6"
      style={{ bottom: "calc(env(safe-area-inset-bottom, 0px) + 1rem)" }}
    >
      <Clock className="size-5 shrink-0 text-coral" />
      <p className="min-w-0 flex-1 text-sm text-ink-soft">
        已經快 {IDLE_MINUTES} 分鐘沒有操作，<strong>{Math.max(1, Math.ceil(remaining / 1000))} 秒</strong>後會自動登出。
      </p>
      <button type="button" onClick={() => touch(true)} className="tide-btn !py-2 !text-sm">
        繼續使用
      </button>
    </div>
  );
}

/** 放在登入頁：不管是手動登出還是閒置登出，都把 localStorage 的到期時間清掉，不留殘骸 */
export function ClearIdleSession() {
  useEffect(() => clearExpires(), []);
  return null;
}
