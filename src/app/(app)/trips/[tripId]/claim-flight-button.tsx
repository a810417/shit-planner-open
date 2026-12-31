"use client";

import { useState, useTransition } from "react";
import { claimTripFlight } from "./schedule-actions";

/** 舊行程留下的共用航班：請本人認領 */
export function ClaimFlightButton({ tripId, summary }: { tripId: string; summary: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <div
      className="mb-4 space-y-2 rounded-[16px] p-3 text-xs font-medium text-ink-soft"
      style={{ background: "var(--sun-tint)" }}
    >
      <p>
        <span className="block">這趟行程有一份舊的共用航班：{summary}</span>
        <span className="block">是你的話請認領，之後只有你看得到</span>
      </p>
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => setError((await claimTripFlight(tripId)).error ?? null))}
        className="tide-btn-ghost !px-3 !py-1.5 !text-xs disabled:opacity-60"
      >
        {pending ? "認領中…" : "這是我的航班"}
      </button>
      {error && (
        <p role="alert" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
