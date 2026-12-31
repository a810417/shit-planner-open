"use client";

import { useEffect, useState } from "react";
import { Plane } from "lucide-react";
import type { FlightInfo, FlightLeg } from "@/lib/types";
import { cn } from "@/lib/utils";

/** "2026-09-01T09:30" → { day: "9/1", time: "09:30", ms } */
function parseLocal(dt?: string) {
  if (!dt) return null;
  const [d, t] = dt.split("T");
  if (!d || !t) return null;
  const [y, mo, da] = d.split("-").map(Number);
  const [h, mi] = t.split(":").map(Number);
  if ([y, mo, da, h, mi].some((n) => !Number.isFinite(n))) return null;
  return {
    day: `${mo}/${da}`,
    time: `${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`,
    ms: new Date(y, mo - 1, da, h, mi).getTime(),
  };
}

function durationLabel(mins: number) {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  if (h && m) return `${h} 小時 ${m} 分`;
  if (h) return `${h} 小時`;
  return `${m} 分`;
}

function LegRow({ leg, now }: { leg: FlightLeg; now: number }) {
  const dep = parseLocal(leg.departAt);
  const arr = parseLocal(leg.arriveAt);
  const known = dep && arr && arr.ms > dep.ms;

  const pct = known
    ? Math.min(100, Math.max(0, ((now - dep.ms) / (arr.ms - dep.ms)) * 100))
    : 0;

  let status = "未設定完整時間";
  if (known) {
    if (now < dep.ms) status = "尚未起飛";
    else if (now >= arr.ms) status = "已抵達";
    else status = `飛行中 · ${Math.round(pct)}%`;
  }

  const flightTag = [leg.airline, leg.flightNo].filter(Boolean).join(" ");

  return (
    <div className="rounded-[18px] border border-line bg-surface p-4">
      {flightTag && (
        <div className="mb-2 flex items-center justify-between">
          <span
            className="tide-chip"
            style={{ background: "var(--brand-tint)", color: "var(--brand-deep)" }}
          >
            <Plane className="size-3.5" />
            {flightTag}
          </span>
          <span className="text-[11px] font-bold text-ink-faint">{status}</span>
        </div>
      )}

      <div className="flex items-start gap-3">
        {/* 出發 */}
        <div className="w-16 shrink-0 text-left">
          <div className="text-lg font-bold leading-none text-ink">
            {leg.departAirport || "—"}
          </div>
          <div className="mt-1 text-xs font-bold text-ink">{dep?.time ?? "--:--"}</div>
          <div className="text-[10px] font-medium text-ink-faint">
            {dep?.day ?? ""}
          </div>
        </div>

        {/* 進度線 */}
        <div className="relative min-w-0 flex-1 pt-3">
          <div className="relative h-0 border-t-2 border-dashed border-line" />
          {/* 已飛行段 */}
          <div
            className="absolute top-3 left-0 h-0 border-t-2"
            style={{ width: `${pct}%`, borderColor: "var(--brand)" }}
          />
          {/* 端點 */}
          <span className="absolute top-3 left-0 size-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-brand" />
          <span
            className={cn(
              "absolute top-3 right-0 size-2 translate-x-1/2 -translate-y-1/2 rounded-full",
              known && now >= (arr?.ms ?? 0) ? "bg-brand" : "bg-line",
            )}
          />
          {/* 飛機 */}
          <span
            className="absolute top-3 -translate-x-1/2 -translate-y-1/2 text-brand transition-all duration-500"
            style={{ left: `${pct}%` }}
          >
            <Plane className="size-4 rotate-45 fill-current" />
          </span>
          <div className="mt-2 text-center text-[10px] font-bold text-ink-faint">
            {known ? durationLabel(Math.round((arr.ms - dep.ms) / 60000)) : "—"}
          </div>
        </div>

        {/* 抵達 */}
        <div className="w-16 shrink-0 text-right">
          <div className="text-lg font-bold leading-none text-ink">
            {leg.arriveAirport || "—"}
          </div>
          <div className="mt-1 text-xs font-bold text-ink">{arr?.time ?? "--:--"}</div>
          <div className="text-[10px] font-medium text-ink-faint">
            {arr?.day ?? ""}
          </div>
        </div>
      </div>
    </div>
  );
}

function layoverMins(a: FlightLeg, b: FlightLeg): number | null {
  const p0 = parseLocal(a.arriveAt);
  const p1 = parseLocal(b.departAt);
  if (!p0 || !p1 || p1.ms <= p0.ms) return null;
  return Math.round((p1.ms - p0.ms) / 60000);
}

function Direction({
  label,
  legs,
  now,
}: {
  label: string;
  legs: FlightLeg[];
  now: number;
}) {
  const usable = legs.filter((l) => l.departAt && l.arriveAt);
  if (usable.length === 0) return null;

  const from = usable[0].departAirport || "";
  const to = usable[usable.length - 1].arriveAirport || "";

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2 text-sm font-bold text-ink">
        <span className="tide-eyebrow">{label}</span>
        {from && to && (
          <span className="flex items-center gap-1.5 text-ink-soft">
            {from} <Plane className="size-3.5 rotate-45" /> {to}
          </span>
        )}
      </div>
      {usable.map((leg, i) => (
        <div key={i} className="space-y-2">
          {i > 0 && layoverMins(usable[i - 1], leg) != null && (
            <div className="pl-2 text-[11px] font-bold text-ink-faint">
              ↳ {usable[i - 1].arriveAirport} 轉機{" "}
              {durationLabel(layoverMins(usable[i - 1], leg)!)}
            </div>
          )}
          <LegRow leg={leg} now={now} />
        </div>
      ))}
    </div>
  );
}

export function FlightProgress({ flightInfo }: { flightInfo: FlightInfo }) {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const hasOut = flightInfo.outbound.some((l) => l.departAt && l.arriveAt);
  const hasIn = flightInfo.inbound.some((l) => l.departAt && l.arriveAt);
  if (!hasOut && !hasIn) return null;

  // 嵌在「航班與住宿」收合區裡，不再是獨立區塊
  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4">
      <span className="tide-eyebrow">航班進度 · FLIGHT</span>
      <Direction label="去程 OUTBOUND" legs={flightInfo.outbound} now={now} />
      <Direction label="回程 INBOUND" legs={flightInfo.inbound} now={now} />
      <p className="text-[11px] font-medium text-ink-faint">
        進度依「出發／抵達時間」與現在時間估算，每 30 秒更新一次；儲存航班資料後才會更新。
      </p>
    </div>
  );
}
