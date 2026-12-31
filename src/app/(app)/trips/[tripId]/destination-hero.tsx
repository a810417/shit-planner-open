"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight, ImageOff, Loader2 } from "lucide-react";
import { cn } from "@/lib/utils";
import type { DestinationPhoto } from "@/lib/photos";
import { fetchDestinationPhotos } from "./explore-actions";

const ROTATE_MS = 4500;

export function DestinationHero({
  destination,
  punchlines = [],
}: {
  destination: string;
  /** 這個目的地的文案（docs/punchline.txt）；有的話壓在照片上，跟著照片輪流換 */
  punchlines?: string[];
}) {
  const [photos, setPhotos] = useState<DestinationPhoto[] | null>(null);
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  // 父層用 key={destination} 讓元件在目的地變動時重掛載，這裡只負責抓圖。
  useEffect(() => {
    let alive = true;
    fetchDestinationPhotos(destination)
      .then((res) => {
        if (alive) setPhotos(res.photos);
      })
      .catch(() => {
        if (alive) setPhotos([]);
      });
    return () => {
      alive = false;
    };
  }, [destination]);

  useEffect(() => {
    if (timer.current) clearInterval(timer.current);
    if (!photos || photos.length < 2 || paused) return;
    timer.current = setInterval(
      () => setIdx((i) => (i + 1) % photos.length),
      ROTATE_MS,
    );
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [photos, paused]);

  // 載入中（用跟下面同一個 16:9 比例框，避免圖載入後版面跳動）
  if (photos === null) {
    return (
      <div className="flex aspect-video w-full items-center justify-center gap-2 rounded-[24px] border border-line bg-surface-3 text-sm font-bold text-ink-faint">
        <Loader2 className="size-4 animate-spin" />
        正在找「{destination}」的代表照片…
      </div>
    );
  }

  // 找不到照片 — 給個低調的佔位，不擋版面
  if (photos.length === 0) {
    return (
      <div className="flex aspect-video w-full items-center justify-center gap-2 rounded-[24px] border border-dashed border-line bg-surface-3 px-4 text-center text-xs font-bold text-ink-faint">
        <ImageOff className="size-4 shrink-0" />
        目前抓不到「{destination}」的免費圖片，改天再試或直接開始排行程
      </div>
    );
  }

  const cur = photos[idx];
  const go = (n: number) =>
    setIdx((i) => (i + n + photos.length) % photos.length);

  return (
    // 16:9 比例框：高度隨寬度等比例縮放，桌機不會被拉成細長條、手機也自動照比例縮。
    // 大部分代表圖是 Pexels 的 ~1.9:1 橫幅，套進 16:9 幾乎不會裁到。
    <figure
      className="group relative aspect-video w-full overflow-hidden rounded-[24px] border border-line shadow-[var(--shadow-1)]"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {photos.map((p, i) => (
        <img
          key={`${i}-${p.url}`}
          src={p.url}
          alt={p.alt}
          loading={i === 0 ? "eager" : "lazy"}
          className={cn(
            "absolute inset-0 size-full object-cover transition-opacity duration-700 [filter:saturate(1.12)_contrast(1.03)]",
            i === idx ? "opacity-100" : "opacity-0",
          )}
        />
      ))}

      {/* 漸層只在底部壓暗，保留圖片原色；有文案時壓深一點、範圍大一點，白字才讀得清楚 */}
      <div
        className={cn(
          "pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t to-transparent",
          punchlines.length > 0
            ? "h-[55%] from-black/85 from-5% via-black/55 via-45%"
            : "h-[42%] from-black/70 from-5% via-black/30 via-45%",
        )}
      />
      {punchlines.length > 0 && (
        <p
          key={idx % punchlines.length}
          className="pointer-events-none absolute inset-x-4 bottom-9 text-balance text-lg font-bold leading-snug text-white [text-shadow:0_1px_4px_rgba(0,0,0,0.75)] sm:inset-x-6 sm:bottom-11 sm:text-3xl"
        >
          {punchlines[idx % punchlines.length]}
        </p>
      )}
      <figcaption className="absolute left-4 top-3 rounded-[999px] bg-white/90 px-3 py-1 text-xs font-bold text-[#08333d] backdrop-blur">
        {destination}
      </figcaption>

      {/* 來源標註 */}
      <a
        href={cur.creditUrl}
        target="_blank"
        rel="noreferrer noopener"
        className="absolute bottom-2 right-3 max-w-[70%] truncate rounded-[999px] bg-black/45 px-2.5 py-1 text-[10px] font-medium text-white/90 hover:bg-black/65"
      >
        {cur.credit}
      </a>

      {photos.length > 1 && (
        <>
          <button
            type="button"
            onClick={() => go(-1)}
            aria-label="上一張"
            className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/80 p-1.5 text-[#08333d] opacity-0 transition group-hover:opacity-100 hover:bg-white"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            onClick={() => go(1)}
            aria-label="下一張"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/80 p-1.5 text-[#08333d] opacity-0 transition group-hover:opacity-100 hover:bg-white"
          >
            <ChevronRight className="size-4" />
          </button>
          <div className="absolute bottom-2 left-1/2 flex -translate-x-1/2 gap-1.5">
            {photos.map((p, i) => (
              <button
                key={`${i}-${p.url}`}
                type="button"
                onClick={() => setIdx(i)}
                aria-label={`第 ${i + 1} 張`}
                className={cn(
                  "h-1.5 rounded-full transition-all",
                  i === idx ? "w-5 bg-white" : "w-1.5 bg-white/55",
                )}
              />
            ))}
          </div>
        </>
      )}
    </figure>
  );
}
