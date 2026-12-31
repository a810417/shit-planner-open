"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Car, ExternalLink, Footprints } from "lucide-react";
import type { ItineraryItem } from "@/lib/types";
import { carMinutes, estimateTravel } from "@/lib/itinerary/travel";
import { toMin } from "@/lib/itinerary/reflow";
import { cn } from "@/lib/utils";
import { routeTitle } from "@/lib/transit/shared";
import { fetchDayLegs, type DayLeg } from "./map-actions";
import { addRouteAfterItem } from "./route-actions";
import { RoutePlanner } from "./route-planner";

/** 步行超過這個分鐘數就建議改搭車 */
const WALK_MAX_MIN = 20;

const hasCoord = (i: ItineraryItem) =>
  i.category !== "transport" && i.latitude != null && i.longitude != null;

function estimateLeg(a: ItineraryItem, b: ItineraryItem): DayLeg {
  const km = estimateTravel(
    { lat: a.latitude!, lng: a.longitude! },
    { lat: b.latitude!, lng: b.longitude! },
  ).km;
  return {
    walk: { minutes: Math.max(1, Math.round((km / 4.5) * 60)), km: Number(km.toFixed(2)) },
    car: { minutes: carMinutes(km), km: Number(km.toFixed(2)) },
    source: "estimate",
  };
}

/**
 * 一天裡「相鄰兩項都有座標」的移動時間：先用直線估算立刻顯示，
 * 再打 server（OpenRouteService 實際道路）更新。回傳 key = 前一項的 id。
 */
export function useDayLegs(items: ItineraryItem[]) {
  const withCoord = useMemo(() => items.filter(hasCoord), [items]);
  const sig = withCoord.map((i) => `${i.id}:${i.latitude},${i.longitude}`).join("|");
  const [routed, setRouted] = useState<{ sig: string; legs: DayLeg[] } | null>(null);

  useEffect(() => {
    if (withCoord.length < 2) return;
    let alive = true;
    fetchDayLegs(withCoord.map((i) => [i.latitude!, i.longitude!]))
      .then((legs) => {
        if (alive && legs.length === withCoord.length - 1) setRouted({ sig, legs });
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
    // sig 已涵蓋座標與順序
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sig]);

  return useMemo(() => {
    const out = new Map<string, { to: ItineraryItem; leg: DayLeg }>();
    for (let k = 0; k < withCoord.length - 1; k++) {
      const a = withCoord[k];
      const b = withCoord[k + 1];
      // 只在兩項真的相鄰（中間沒夾沒座標的項目）時顯示
      const ia = items.indexOf(a);
      if (items[ia + 1] !== b) continue;
      const leg = routed?.sig === sig ? routed.legs[k] : estimateLeg(a, b);
      out.set(a.id, { to: b, leg });
    }
    return out;
  }, [items, withCoord, routed, sig]);
}

/** 兩項行程之間的移動提示：建議方式 + 時間 / 距離 + 預留時間夠不夠 + Google Maps 路線連結 */
export function TravelLeg({
  from,
  to,
  leg,
  tripId,
}: {
  from: ItineraryItem;
  to: ItineraryItem;
  leg: DayLeg;
  /** 有給才能「查路線」並加進行程（純預覽模式不給） */
  tripId?: string;
}) {
  const [planning, setPlanning] = useState(false);
  const walk = leg.walk.minutes <= WALK_MAX_MIN;
  const chosen = walk ? leg.walk : leg.car;
  const fromEnd = toMin(from.end_time);
  const toStart = toMin(to.start_time);
  const gap = fromEnd != null && toStart != null ? toStart - fromEnd : null;
  const tooTight = gap != null && gap >= 0 && chosen.minutes > gap + 5;
  const far = chosen.minutes > WALK_MAX_MIN;
  const href =
    "https://www.google.com/maps/dir/?api=1" +
    `&origin=${from.latitude},${from.longitude}` +
    `&destination=${to.latitude},${to.longitude}` +
    `&travelmode=${walk ? "walking" : "driving"}`;

  return (
    <li
      className={cn(
        "ml-5 flex flex-wrap items-center gap-x-2 gap-y-0.5 border-l-2 border-dashed py-1 pl-3 text-[11px] font-bold",
        far || tooTight ? "border-coral text-coral" : "border-line text-ink-faint",
      )}
    >
      {walk ? <Footprints className="size-3.5" /> : <Car className="size-3.5" />}
      <span>
        {walk ? "步行" : "車程"} {chosen.minutes} 分 · {chosen.km} km
        {!walk && `（步行 ${leg.walk.minutes} 分）`}
        {leg.source === "estimate" && "（估算）"}
      </span>
      {tooTight && (
        <span className="flex items-center gap-1">
          <AlertTriangle className="size-3.5" />
          只預留 {gap} 分
        </span>
      )}
      <a
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className="flex items-center gap-0.5 font-medium text-ink-faint hover:text-brand hover:underline"
      >
        地圖
        <ExternalLink className="size-3" />
      </a>
      {tripId && (
        <button
          type="button"
          aria-expanded={planning}
          onClick={() => setPlanning((v) => !v)}
          className="font-bold text-brand"
        >
          {planning ? "收起" : "查路線"}
        </button>
      )}
      {tripId && planning && from.date && (
        <RoutePlanner
          from={{ text: from.title, point: { lat: from.latitude!, lng: from.longitude! } }}
          to={{ text: to.title, point: { lat: to.latitude!, lng: to.longitude! } }}
          date={from.date}
          time={from.end_time?.slice(0, 5) ?? "09:00"}
          onPick={async (o, a, b) =>
            (
              await addRouteAfterItem({
                tripId,
                afterItemId: from.id,
                title: routeTitle(o, a.name, b.name),
                departAt: o.departAt,
                arriveAt: o.arriveAt,
              })
            ).error
          }
        />
      )}
    </li>
  );
}
