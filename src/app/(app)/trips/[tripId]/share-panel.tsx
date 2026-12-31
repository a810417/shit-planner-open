"use client";

import { useState, useTransition } from "react";
import { Check, Copy, Eye, Loader2, RefreshCw, Share2, X } from "lucide-react";
import { setTripShare } from "./share-actions";

/**
 * 分享行程（成員才看得到這塊）：拿到連結的人不用登入就能看「純預覽」版本，
 * 看不到編排功能、費用、成員名單、航班號碼、住宿地址。
 */
export function SharePanel({
  tripId,
  initialToken,
}: {
  tripId: string;
  initialToken: string | null;
}) {
  const [token, setToken] = useState<string | null>(initialToken);
  const [msg, setMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmRegen, setConfirmRegen] = useState(false);
  const [pending, start] = useTransition();

  const url =
    token && typeof window !== "undefined" ? `${window.location.origin}/s/${token}` : null;

  const run = (mode: "enable" | "regenerate" | "disable") =>
    start(async () => {
      setMsg(null);
      setCopied(false);
      setConfirmRegen(false);
      const res = await setTripShare(tripId, mode);
      if (res.error) setMsg(res.error);
      else {
        setToken(res.token ?? null);
        if (mode === "regenerate") setMsg("已產生新連結，舊連結已經失效。");
        if (mode === "disable") setMsg("已關閉分享，之前的連結都打不開了。");
      }
    });

  const copy = async () => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
    } catch {
      setMsg("無法自動複製，請手動選取連結複製。");
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-sm font-bold text-ink-soft">立即將行程分享給好友吧！</p>

      {token && url ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              readOnly
              value={url}
              onFocus={(e) => e.currentTarget.select()}
              className="tide-field min-w-0 flex-1 basis-60 !py-2 !text-sm"
              aria-label="分享連結"
            />
            <button type="button" onClick={copy} className="tide-btn !py-2 !text-sm">
              {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
              {copied ? "已複製" : "複製連結"}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1 rounded-[999px] border border-line px-3 py-1.5 text-ink-soft hover:border-brand"
            >
              <Eye className="size-3.5" />
              用預覽模式看看
            </a>
            {confirmRegen ? (
              <span className="flex flex-wrap items-center gap-1.5">
                <span className="text-ink-faint">舊連結會立刻失效，確定？</span>
                <button
                  type="button"
                  onClick={() => run("regenerate")}
                  disabled={pending}
                  className="rounded-[999px] px-3 py-1.5 text-white"
                  style={{ background: "var(--danger)" }}
                >
                  確定換新
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmRegen(false)}
                  className="rounded-[999px] px-2 py-1.5 text-ink-faint"
                >
                  取消
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmRegen(true)}
                disabled={pending}
                className="flex items-center gap-1 rounded-[999px] border border-line px-3 py-1.5 text-ink-soft hover:border-brand"
              >
                <RefreshCw className="size-3.5" />
                重新產生連結
              </button>
            )}
            <button
              type="button"
              onClick={() => run("disable")}
              disabled={pending}
              className="flex items-center gap-1 rounded-[999px] border border-line px-3 py-1.5 text-danger hover:border-danger"
            >
              <X className="size-3.5" />
              關閉分享
            </button>
            {pending && <Loader2 className="size-4 animate-spin text-ink-faint" />}
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => run("enable")}
          disabled={pending}
          className="tide-btn !py-2 !text-sm"
        >
          {pending ? <Loader2 className="size-4 animate-spin" /> : <Share2 className="size-4" />}
          產生分享連結
        </button>
      )}

      {msg && (
        <p className="text-xs font-bold text-ink-soft" role="status">
          {msg}
        </p>
      )}
    </div>
  );
}
