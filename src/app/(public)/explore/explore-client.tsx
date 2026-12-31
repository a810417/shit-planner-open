"use client";

/* eslint-disable @next/next/no-img-element */
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Loader2,
  MapPin,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { SPOT_THEMES, type SpotThemeKey } from "@/lib/spots/themes";
import { cn } from "@/lib/utils";
import {
  fetchPunchlineHome,
  fetchTrendingHome,
  fetchTrendingTheme,
  resolveExploreCreateHref,
  type ExploreCard,
  type TrendingThemeItem,
} from "./actions";

const ROTATE_MS = 5000;
type Mode = "punchline" | "trending";

function ModeToggle({
  mode,
  onSwitch,
}: {
  mode: Mode;
  onSwitch: (m: Mode) => void;
}) {
  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={() => onSwitch("punchline")}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-[999px] border px-3 py-1 text-[11px] font-bold transition",
          mode === "punchline"
            ? "border-transparent bg-[var(--brand-tint)] text-[var(--brand-deep)]"
            : "border-line bg-transparent text-ink-faint hover:border-brand",
        )}
      >
        <Sparkles className="size-3" />
        雷霆精選
      </button>
      <button
        type="button"
        onClick={() => onSwitch("trending")}
        className={cn(
          "inline-flex items-center gap-1.5 rounded-[999px] border px-3 py-1 text-[11px] font-bold transition",
          mode === "trending"
            ? "border-transparent bg-[var(--brand-tint)] text-[var(--brand-deep)]"
            : "border-line bg-transparent text-ink-faint hover:border-brand",
        )}
      >
        <TrendingUp className="size-3" />
        近三個月熱門
      </button>
      {mode === "trending" && (
        <span className="text-[11px] font-medium text-ink-faint">
          依維基百科近 90 天瀏覽量估算
        </span>
      )}
    </div>
  );
}

function DestinationCarousel({
  cards,
  mode,
  onSwitchMode,
  createHrefBase,
}: {
  cards: ExploreCard[];
  mode: Mode;
  onSwitchMode: (m: Mode) => void;
  /** 「開始排這趟」要導去的頁面（群組頁或 /groups），null = 還沒查到，先不給連結 */
  createHrefBase: string | null;
}) {
  const withPhoto = cards.filter((c) => c.photo);
  const list = withPhoto.length > 0 ? withPhoto : cards;
  const [idx, setIdx] = useState(0);
  const [paused, setPaused] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    if (timer.current) clearInterval(timer.current);
    if (list.length < 2 || paused) return;
    timer.current = setInterval(
      () => setIdx((i) => (i + 1) % list.length),
      ROTATE_MS,
    );
    return () => {
      if (timer.current) clearInterval(timer.current);
    };
  }, [list.length, paused]);

  if (list.length === 0) return null;
  const go = (n: number) => setIdx((i) => (i + n + list.length) % list.length);
  const cur = list[Math.min(idx, list.length - 1)];

  return (
    <div
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      {/* 文案輪播：取代原本固定的頁面大標，跟著下面的卡片一起轉；標籤只是切換工具，字要明顯小一號 */}
      <h1 className="text-3xl font-bold leading-tight tracking-tight text-ink transition-opacity duration-300 sm:text-4xl">
        {cur.headline}
      </h1>
      <ModeToggle mode={mode} onSwitch={onSwitchMode} />

      <figure className="group relative mt-4 aspect-video w-full overflow-hidden rounded-[24px] border border-line shadow-[var(--shadow-1)]">
        {list.map((c, i) => (
          <div
            key={c.key}
            className={cn(
              "absolute inset-0 transition-opacity duration-700",
              i === idx ? "opacity-100" : "opacity-0",
            )}
          >
            {c.photo ? (
              <img
                src={c.photo.url}
                alt={c.photo.alt}
                loading={i === 0 ? "eager" : "lazy"}
                className="size-full object-cover [filter:saturate(1.12)_contrast(1.03)]"
              />
            ) : (
              <div className="size-full" style={{ background: "var(--grad-deep)" }} />
            )}
          </div>
        ))}

        {/* 只在底部壓暗讓 figcaption 白字看得清楚；上半部不蓋，保留圖片原色。
            dark 段要撐到覆蓋整個文字區才淡出，不然最上面那行會被照片吃掉 */}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-[55%] bg-gradient-to-t from-black/85 from-5% via-black/60 via-45% to-transparent" />

        {createHrefBase && (
          <Link
            href={`${createHrefBase}?prefillDestination=${encodeURIComponent(cur.destinationCity)}`}
            className="absolute inset-0"
            aria-label={`開始安排 ${cur.label} 的行程`}
          >
            <span className="absolute left-5 top-4 inline-flex items-center gap-1 rounded-[999px] bg-white/90 px-3 py-1 text-[11px] font-bold text-[#0b6e7f] shadow-[var(--shadow-1)] transition group-hover:bg-white">
              {createHrefBase === "/login" ? "登入後開始排這趟 →" : "開始排這趟 →"}
            </span>
          </Link>
        )}

        <figcaption className="pointer-events-none absolute bottom-4 left-5 right-5 [text-shadow:0_1px_4px_rgba(0,0,0,0.75)]">
          {mode === "trending" ? (
            <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-white/80">
              <TrendingUp className="size-3.5" />
              近三個月熱門 · #{idx + 1}
            </div>
          ) : (
            cur.landmarks.length > 0 && (
              <div className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-widest text-white/80">
                <MapPin className="size-3.5" />
                {cur.landmarks.join("・")}
              </div>
            )
          )}
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <span className="text-base font-bold text-white sm:text-lg">{cur.label}</span>
            {cur.intro && (
              <span className="text-xs font-medium text-white/75">{cur.intro}</span>
            )}
          </div>
          {cur.photo && (
            <a
              href={cur.photo.creditUrl}
              target="_blank"
              rel="noreferrer noopener"
              className="pointer-events-auto relative mt-1 inline-block max-w-[80%] truncate text-[10px] font-medium text-white/55 hover:text-white"
            >
              {cur.photo.credit}
            </a>
          )}
        </figcaption>

        {list.length > 1 && (
          <>
            <button
              type="button"
              onClick={() => go(-1)}
              aria-label="上一個"
              className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/80 p-1.5 text-[#08333d] opacity-0 transition group-hover:opacity-100 hover:bg-white"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              type="button"
              onClick={() => go(1)}
              aria-label="下一個"
              className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/80 p-1.5 text-[#08333d] opacity-0 transition group-hover:opacity-100 hover:bg-white"
            >
              <ChevronRight className="size-4" />
            </button>
            <div className="absolute right-4 top-3 flex flex-wrap justify-end gap-1.5">
              {list.map((c, i) => (
                <button
                  key={c.key}
                  type="button"
                  onClick={() => setIdx(i)}
                  aria-label={`第 ${i + 1} 個`}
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
    </div>
  );
}

function ThemeBrowser() {
  const [active, setActive] = useState<SpotThemeKey | null>(null);
  const [items, setItems] = useState<TrendingThemeItem[]>([]);
  const [pending, setPending] = useState(false);

  function pick(key: SpotThemeKey) {
    if (key === active) {
      setActive(null);
      setItems([]);
      return;
    }
    setActive(key);
    setItems([]);
    setPending(true);
    fetchTrendingTheme(key)
      .then((res) => setItems(res.items))
      .catch(() => setItems([]))
      .finally(() => setPending(false));
  }

  return (
    <div className="tide-card space-y-3 p-4">
      <div className="flex items-center justify-between">
        <span className="tide-eyebrow">Themes · 主題找靈感</span>
        {pending && <Loader2 className="size-4 animate-spin text-ink-faint" />}
      </div>

      <div className="grid grid-cols-5 justify-items-center gap-2">
        {SPOT_THEMES.map((t) => (
          <button
            key={t.key}
            type="button"
            onClick={() => pick(t.key)}
            className={cn(
              "flex w-full max-w-[88px] origin-center flex-col items-center gap-1 rounded-[14px] border border-transparent bg-transparent px-1.5 py-2.5 text-[11px] font-bold leading-tight transition-transform duration-200 ease-out will-change-transform hover:z-10 hover:scale-[1.15] hover:shadow-[var(--shadow-2)]",
              active === t.key ? "text-white" : "text-ink-soft",
            )}
            style={active === t.key ? { background: "var(--brand)" } : undefined}
          >
            <span className="text-lg leading-none">{t.emoji}</span>
            {t.label}
          </button>
        ))}
      </div>

      {active && (
        <div className="space-y-1.5">
          {!pending && items.length === 0 && (
            <p className="text-xs font-medium text-ink-faint">
              這個主題暫時抓不到熱門清單，換一個試試。
            </p>
          )}
          {items.map((it, i) => (
            <div
              key={it.id}
              className="flex items-center gap-2 rounded-[14px] border border-line bg-surface px-3 py-2"
            >
              <span className="w-5 shrink-0 text-center text-xs font-bold text-brand">
                {i + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-ink">
                  {it.name}
                </span>
                <span className="block truncate text-[11px] font-medium text-ink-faint">
                  {it.area}
                </span>
              </span>
              <a
                href={it.mapUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="shrink-0 rounded-full p-1.5 text-ink-faint transition hover:text-brand"
                aria-label="在 Google 地圖開啟"
                title="Google 地圖"
              >
                <MapPin className="size-4" />
              </a>
              <a
                href={it.wikiUrl}
                target="_blank"
                rel="noreferrer noopener"
                className="shrink-0 rounded-full p-1.5 text-ink-faint transition hover:text-brand"
                aria-label="維基百科"
                title="維基百科"
              >
                <ExternalLink className="size-4" />
              </a>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export function ExploreClient() {
  const [mode, setMode] = useState<Mode>("punchline");
  const [punchlineCards, setPunchlineCards] = useState<ExploreCard[] | null>(null);
  const [trendingCards, setTrendingCards] = useState<ExploreCard[] | null>(null);
  const [createHrefBase, setCreateHrefBase] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    fetchPunchlineHome()
      .then((res) => {
        if (alive) setPunchlineCards(res.cards);
      })
      .catch(() => {
        if (alive) setPunchlineCards([]);
      });
    resolveExploreCreateHref()
      .then((href) => {
        if (alive) setCreateHrefBase(href);
      })
      .catch(() => {
        // 查不到「最近使用的群組」就不給卡片連結，卡片照常展示
      });
    return () => {
      alive = false;
    };
  }, []);

  function switchMode(next: Mode) {
    setMode(next);
    if (next === "trending" && trendingCards === null) {
      fetchTrendingHome()
        .then((res) => setTrendingCards(res.cards))
        .catch(() => setTrendingCards([]));
    }
  }

  const cards = mode === "punchline" ? punchlineCards : trendingCards;

  return (
    <div className="space-y-6">
      <div className="tide-eyebrow">Explore · 探索</div>

      {cards === null ? (
        <div>
          <h1 className="text-3xl font-bold leading-tight tracking-tight text-ink sm:text-4xl">
            正在準備靈感…
          </h1>
          <ModeToggle mode={mode} onSwitch={switchMode} />
          <div className="mt-4 flex aspect-video w-full items-center justify-center gap-2 rounded-[24px] border border-line bg-surface-3 text-sm font-bold text-ink-faint">
            <Loader2 className="size-4 animate-spin" />
            {mode === "trending"
              ? "正在抓近三個月的熱門目的地…"
              : "正在準備靈感…"}
          </div>
        </div>
      ) : cards.length > 0 ? (
        <DestinationCarousel
          key={mode}
          cards={cards}
          mode={mode}
          onSwitchMode={switchMode}
          createHrefBase={createHrefBase}
        />
      ) : (
        <div>
          <ModeToggle mode={mode} onSwitch={switchMode} />
          <div className="mt-4 rounded-[24px] border border-dashed border-line p-8 text-center text-xs font-bold text-ink-faint">
            目前抓不到清單，等一下再回來看看。
          </div>
        </div>
      )}

      <ThemeBrowser />
    </div>
  );
}
