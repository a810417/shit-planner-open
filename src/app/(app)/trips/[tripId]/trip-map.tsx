"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type {
  LayerGroup as LLayerGroup,
  Map as LMap,
} from "leaflet";
import "leaflet/dist/leaflet.css";
import { Loader2, Route as RouteIcon } from "lucide-react";
import type { Accommodation, ItineraryItem } from "@/lib/types";
import type { LatLng } from "@/lib/map/geo";
import { fetchDayRoute, type DayRoute } from "./map-actions";

const NONE = "__none__";

type CoordItem = {
  id: string;
  title: string;
  dayKey: string;
  order: number;
  lat: number;
  lng: number;
};

function numberIcon(L: typeof import("leaflet"), n: number, dim: boolean) {
  return L.divIcon({
    className: "",
    html: `<div style="width:24px;height:24px;border-radius:9999px;background:${
      dim ? "#9bb8bd" : "#12a5a0"
    };color:#fff;font:600 12px/24px system-ui;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.4)">${n}</div>`,
    iconSize: [24, 24],
    iconAnchor: [12, 12],
  });
}

function stayIcon(L: typeof import("leaflet")) {
  return L.divIcon({
    className: "",
    html: `<div style="width:22px;height:22px;border-radius:8px;background:#3d6fe5;color:#fff;font:700 12px/22px system-ui;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.4)">住</div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

/**
 * Leaflet 的 bindPopup 收字串時會當 HTML 解析；標題 / 住宿名稱是使用者輸入，
 * 一律包成純文字節點，避免群組成員用名稱夾帶 HTML / script（stored XSS）。
 */
function textPopup(text: string): HTMLElement {
  const el = document.createElement("span");
  el.textContent = text;
  return el;
}

export function TripMap({
  items,
  accommodations,
  tripDays,
}: {
  items: ItineraryItem[];
  accommodations: Accommodation[];
  tripDays: string[];
}) {
  const coordItems = useMemo<CoordItem[]>(() => {
    const byDay = new Map<string, ItineraryItem[]>();
    for (const it of items) {
      if (it.latitude == null || it.longitude == null) continue;
      const key = it.date ?? NONE;
      const list = byDay.get(key) ?? [];
      list.push(it);
      byDay.set(key, list);
    }
    const out: CoordItem[] = [];
    for (const [key, list] of byDay) {
      list
        .sort((a, b) => a.sort_order - b.sort_order)
        .forEach((it, idx) =>
          out.push({
            id: it.id,
            title: it.title,
            dayKey: key,
            order: idx + 1,
            lat: it.latitude!,
            lng: it.longitude!,
          }),
        );
    }
    return out;
  }, [items]);

  const stays = useMemo(
    () =>
      (Array.isArray(accommodations) ? accommodations : []).filter(
        (a) => typeof a.lat === "number" && typeof a.lng === "number",
      ),
    [accommodations],
  );

  const dayKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const c of coordItems) keys.add(c.dayKey);
    const real = [...keys].filter((k) => k !== NONE).sort();
    if (keys.has(NONE)) real.push(NONE);
    return real;
  }, [coordItems]);

  const [activeDay, setActiveDay] = useState<string>(() => dayKeys[0] ?? "");
  if (dayKeys.length > 0 && !dayKeys.includes(activeDay)) {
    setActiveDay(dayKeys[0]);
  }

  const dayLabel = (key: string) => {
    if (key === NONE) return "未指定日期";
    const idx = tripDays.indexOf(key);
    return idx >= 0 ? `第 ${idx + 1} 天` : key;
  };

  const mapDivRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LMap | null>(null);
  const layerRef = useRef<LLayerGroup | null>(null);
  const leafletRef = useRef<typeof import("leaflet") | null>(null);
  const [ready, setReady] = useState(false);
  const [route, setRoute] = useState<DayRoute | null>(null);
  const [loading, setLoading] = useState(false);

  // 初始化地圖（動態載入 leaflet 以避開 SSR 的 window 問題）
  useEffect(() => {
    let disposed = false;
    let ro: ResizeObserver | null = null;
    (async () => {
      const L = await import("leaflet");
      if (disposed || !mapDivRef.current || mapRef.current) return;

      leafletRef.current = L;
      const map = L.map(mapDivRef.current, {
        scrollWheelZoom: false,
      }).setView([35.68, 139.76], 11);
      L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
        maxZoom: 19,
        attribution: "&copy; OpenStreetMap contributors",
      }).addTo(map);
      layerRef.current = L.layerGroup().addTo(map);
      mapRef.current = map;
      setReady(true);

      // 地圖框改用 aspect-video 比例（高度隨寬度變），視窗縮放時要通知 Leaflet 重算尺寸，
      // 不然縮放後會出現灰邊 / 圖磚沒補滿。
      if (mapDivRef.current && "ResizeObserver" in window) {
        ro = new ResizeObserver(() => mapRef.current?.invalidateSize());
        ro.observe(mapDivRef.current);
      }
    })();

    return () => {
      disposed = true;
      ro?.disconnect();
      mapRef.current?.remove();
      mapRef.current = null;
      layerRef.current = null;
    };
  }, []);

  // 重畫標記與路線
  useEffect(() => {
    if (!ready) return;
    const L = leafletRef.current;
    const map = mapRef.current;
    const layer = layerRef.current;
    if (!L || !map || !layer) return;

    let cancelled = false;
    layer.clearLayers();

    const dayPts = coordItems
      .filter((c) => c.dayKey === activeDay)
      .sort((a, b) => a.order - b.order);

    dayPts.forEach((c) => {
      L.marker([c.lat, c.lng], { icon: numberIcon(L, c.order, false) })
        .bindPopup(textPopup(`${c.order}. ${c.title}`))
        .addTo(layer);
    });
    stays.forEach((s) => {
      L.marker([s.lat as number, s.lng as number], { icon: stayIcon(L) })
        .bindPopup(textPopup(s.name ? `住宿：${s.name}` : "住宿"))
        .addTo(layer);
    });

    const allLatLng: LatLng[] = [
      ...dayPts.map((c) => [c.lat, c.lng] as LatLng),
      ...stays.map((s) => [s.lat as number, s.lng as number] as LatLng),
    ];
    if (allLatLng.length > 0) {
      map.fitBounds(allLatLng, { padding: [32, 32], maxZoom: 15 });
    }

    void (async () => {
      if (dayPts.length < 2) {
        if (!cancelled) setRoute(null);
        return;
      }
      if (!cancelled) {
        setRoute(null);
        setLoading(true);
      }
      try {
        const r = await fetchDayRoute(
          dayPts.map((c) => [c.lat, c.lng] as LatLng),
        );
        if (cancelled) return;
        setRoute(r);
        L.polyline(r.line, {
          color: r.mode === "route" ? "#12a5a0" : "#ffc02e",
          weight: 4.5,
          opacity: 0.8,
          dashArray: r.mode === "route" ? undefined : "6 6",
        }).addTo(layer);
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [ready, activeDay, coordItems, stays]);

  const hasAnything = coordItems.length > 0 || stays.length > 0;

  return (
    <div className="space-y-3">
      {dayKeys.length > 0 && (
        <div className="flex gap-1.5 overflow-x-auto pb-1">
          {dayKeys.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => setActiveDay(k)}
              className="shrink-0 rounded-[999px] px-3.5 py-1.5 text-xs font-bold transition"
              style={
                k === activeDay
                  ? { background: "var(--brand)", color: "#fff" }
                  : { background: "var(--surface-3)", color: "var(--ink-soft)" }
              }
            >
              {dayLabel(k)}
            </button>
          ))}
        </div>
      )}

      <div
        ref={mapDivRef}
        className="aspect-video w-full overflow-hidden rounded-[24px] border border-line"
      />

      {!hasAnything && (
        <p className="text-xs text-ink-faint">
          目前沒有含經緯度的行程項目或住宿。在行程項目或「航班與住宿」填入座標後，這裡就會標出來。
        </p>
      )}

      <div className="flex items-center gap-2 text-xs font-medium text-ink-faint">
        {loading && <Loader2 className="size-3.5 animate-spin" />}
        {route && (
          <span className="inline-flex items-center gap-1.5">
            <RouteIcon className="size-3.5" />
            {route.mode === "route" ? "實際道路" : "直線估算"}：約 {route.distanceKm} km
            {route.durationMin != null && `、車程約 ${route.durationMin} 分`}
          </span>
        )}
      </div>
    </div>
  );
}
