"use client";

import { useEffect, useRef } from "react";

const SITE_KEY = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY;
const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type TurnstileApi = {
  render: (el: HTMLElement, opts: Record<string, string>) => string;
  remove: (id: string) => void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<void> | null = null;
function loadScript(): Promise<void> {
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = SCRIPT;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => {
      loading = null;
      reject(new Error("turnstile"));
    };
    document.head.appendChild(s);
  });
  return loading;
}

/**
 * Cloudflare Turnstile 防機器人。會在所在的 <form> 裡放一個 cf-turnstile-response 欄位。
 * 沒設 NEXT_PUBLIC_TURNSTILE_SITE_KEY 就什麼都不顯示。
 */
export function Turnstile({ resetKey }: { resetKey?: unknown }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!SITE_KEY) return;
    let id: string | undefined;
    let alive = true;
    loadScript()
      .then(() => {
        if (alive && ref.current && window.turnstile) {
          id = window.turnstile.render(ref.current, {
            sitekey: SITE_KEY,
            size: "flexible",
            language: "zh-tw",
          });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
      if (id) window.turnstile?.remove(id);
    };
  }, [resetKey]);

  return SITE_KEY ? <div ref={ref} /> : null;
}
