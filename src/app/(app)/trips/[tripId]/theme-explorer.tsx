"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Bookmark, Check, Loader2, MapPin, Plus } from "lucide-react";
import { SPOT_THEMES, type SpotThemeKey } from "@/lib/spots/themes";
import { cn } from "@/lib/utils";
import {
  addThemedSpotToItinerary,
  saveThemedSpotToPocket,
  searchThemedSpots,
  type ThemedSpot,
} from "./explore-actions";

export function ThemeExplorer({
  tripId,
  destination,
}: {
  tripId: string;
  destination: string;
}) {
  const router = useRouter();
  const [active, setActive] = useState<SpotThemeKey | null>(null);
  const [spots, setSpots] = useState<ThemedSpot[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  const [addingId, setAddingId] = useState<string | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const [savingId, setSavingId] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function pickTheme(key: SpotThemeKey) {
    if (key === active) {
      setActive(null);
      setSpots([]);
      setError(null);
      return;
    }
    setActive(key);
    setSpots([]);
    setError(null);
    startTransition(async () => {
      const res = await searchThemedSpots(destination, key);
      setSpots(res.spots);
      setError(res.error ?? null);
    });
  }

  function savePocket(spot: ThemedSpot) {
    if (!active) return;
    setSavingId(spot.id);
    startTransition(async () => {
      const res = await saveThemedSpotToPocket(
        {
          title: spot.title,
          lat: spot.lat,
          lng: spot.lng,
          socialLink: spot.socialLink,
          mapUrl: spot.mapUrl,
        },
        active,
      );
      setSavingId(null);
      if (res.error) {
        setError(`收藏失敗：${res.error}`);
        return;
      }
      setSaved((s) => new Set(s).add(spot.id));
    });
  }

  function add(spot: ThemedSpot) {
    setAddingId(spot.id);
    startTransition(async () => {
      const res = await addThemedSpotToItinerary(tripId, {
        title: spot.title,
        lat: spot.lat,
        lng: spot.lng,
        socialLink: spot.socialLink,
      });
      setAddingId(null);
      if (res.error) {
        setError(`加入失敗：${res.error}`);
        return;
      }
      setAdded((s) => new Set(s).add(spot.id));
      router.refresh();
    });
  }

  return (
    <div className="tide-card space-y-3 p-4">
      <div className="flex items-center justify-between">
        <span className="tide-eyebrow">Themes · 主題挑景點</span>
        {pending && <Loader2 className="size-4 animate-spin text-ink-faint" />}
      </div>

      <div className="grid grid-cols-5 justify-items-center gap-2">
        {SPOT_THEMES.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => pickTheme(t.key)}
            className={cn(
              "flex w-full max-w-[88px] origin-center flex-col items-center gap-1 rounded-[14px] border border-transparent bg-transparent px-1.5 py-2.5 text-[11px] font-bold leading-tight transition-transform duration-200 ease-out will-change-transform hover:z-10 hover:scale-[1.15] hover:shadow-[var(--shadow-2)]",
              active === t.key ? "text-white" : "text-ink-soft",
            )}
            style={
              active === t.key ? { background: "var(--brand)" } : undefined
            }
          >
            <span className="text-lg leading-none">{t.emoji}</span>
            {t.label}
          </button>
        ))}
      </div>

      {active && (
        <div className="space-y-2">
          {error && (
            <p
              className="rounded-[14px] px-3 py-2 text-sm font-medium"
              style={{ background: "var(--sun-tint)", color: "var(--ink-soft)" }}
            >
              {error}
            </p>
          )}

          {!error && spots.length === 0 && pending && (
            <p className="text-xs font-medium text-ink-faint">
              正在搜尋「{destination}」的相關景點…
            </p>
          )}

          {spots.length > 0 && (
            <ul className="space-y-1.5">
              {spots.map((s, i) => {
                const done = added.has(s.id);
                return (
                  <li
                    key={`${s.id}__${i}`}
                    className="flex items-center gap-2 rounded-[14px] border border-line bg-surface px-3 py-2"
                  >
                    <MapPin className="size-4 shrink-0 text-brand" />
                    <a
                      href={s.mapUrl}
                      target="_blank"
                      rel="noreferrer noopener"
                      className="flex-1 truncate text-sm font-bold text-ink hover:text-brand"
                      title={s.title}
                    >
                      {s.title}
                    </a>
                    <button
                      type="button"
                      onClick={() => savePocket(s)}
                      disabled={saved.has(s.id) || savingId === s.id}
                      title="收進口袋名單"
                      className={cn(
                        "flex shrink-0 items-center gap-1 rounded-[999px] border px-2.5 py-1.5 text-xs font-bold transition",
                        saved.has(s.id)
                          ? "border-transparent text-brand"
                          : "border-line text-ink-faint hover:border-brand hover:text-brand disabled:opacity-60",
                      )}
                    >
                      {savingId === s.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <Bookmark
                          className={cn(
                            "size-3.5",
                            saved.has(s.id) && "fill-current",
                          )}
                        />
                      )}
                      {saved.has(s.id) ? "已收藏" : "收藏"}
                    </button>
                    <button
                      type="button"
                      onClick={() => add(s)}
                      disabled={done || addingId === s.id}
                      className={cn(
                        "flex shrink-0 items-center gap-1 rounded-[999px] px-3 py-1.5 text-xs font-bold transition",
                        done
                          ? "text-brand"
                          : "bg-brand text-white hover:brightness-105 disabled:opacity-60",
                      )}
                    >
                      {addingId === s.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : done ? (
                        <Check className="size-3.5" />
                      ) : (
                        <Plus className="size-3.5" />
                      )}
                      {done ? "已加入" : "加入行程"}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {spots.length > 0 && (
            <p className="text-[11px] font-medium text-ink-faint">
              加入的景點會放在下方「未指定日期」欄，再拖到想去的那天。
            </p>
          )}
        </div>
      )}
    </div>
  );
}
