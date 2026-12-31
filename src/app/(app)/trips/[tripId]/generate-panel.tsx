"use client";

import { useEffect, useState, useTransition } from "react";
import { Loader2, Sparkles } from "lucide-react";
import {
  DEFAULT_GENERATE_OPTIONS,
  type GenerateOptions,
  FOCUS_META,
  FOCUS_TYPES,
  type FocusType,
} from "@/lib/itinerary/types";
import { CATEGORY_META, type PlaceCategory } from "@/lib/places/types";
import { cn } from "@/lib/utils";
import {
  generateItinerary,
  listTripCandidateLists,
  listTripCandidatePlaces,
  type GenerateResult,
} from "./actions";

type CandidateList = {
  id: string;
  title: string;
  ownerName: string;
  count: number;
};

type CandidatePlace = {
  id: string;
  name: string;
  category: string;
  listTitle: string;
  ownerName: string;
};

const PRESELECT_THRESHOLD = 15;

const SOURCE_LABEL: Record<string, string> = {
  curated: "精選資料",
  osm: "OpenStreetMap（熱度為估算）",
  none: "無景點資料，僅排餐飲與時段",
};

const numberField =
  "w-full rounded-[12px] border-0 bg-white/95 px-3 py-2 text-sm text-[#08333d] focus:outline-none focus:ring-2 focus:ring-white/60";

/** 把 YYYY-MM-DD 轉成「第 N 天 · M/D」的顯示標籤 */
function dayLabel(date: string, index: number): string {
  const [, m, d] = date.split("-");
  return `第 ${index + 1} 天 · ${Number(m)}/${Number(d)}`;
}

export function GeneratePanel({
  tripId,
  hasDates,
  tripDays = [],
}: {
  tripId: string;
  hasDates: boolean;
  tripDays?: string[];
}) {
  const [open, setOpen] = useState(false);
  const [opts, setOpts] = useState<GenerateOptions>(DEFAULT_GENERATE_OPTIONS);
  const [result, setResult] = useState<GenerateResult | null>(null);
  const [pending, startTransition] = useTransition();

  // 局部編排範圍：空集合 = 整趟行程（今天的預設行為）
  const [scopePicked, setScopePicked] = useState<Set<string>>(new Set());
  const [anchorLabels, setAnchorLabels] = useState<Record<string, string>>({});
  // 想排的類型：沒選日期時套用整趟（focusAll）；選了日期就每天各自選（focusByDate）
  const [focusAll, setFocusAll] = useState<FocusType[]>([]);
  const [focusByDate, setFocusByDate] = useState<Record<string, FocusType[]>>({});
  const toggleIn = (list: FocusType[], t: FocusType) =>
    list.includes(t) ? list.filter((x) => x !== t) : [...list, t];

  const toggleScopeDay = (d: string) =>
    setScopePicked((cur) => {
      const next = new Set(cur);
      if (next.has(d)) next.delete(d);
      else next.add(d);
      return next;
    });

  const [lists, setLists] = useState<CandidateList[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  const [places, setPlaces] = useState<CandidatePlace[] | null>(null);
  const [pickedPlaces, setPickedPlaces] = useState<Set<string>>(new Set());
  const [showPreselect, setShowPreselect] = useState(false);

  useEffect(() => {
    if (!open || lists !== null) return;
    let alive = true;
    Promise.all([
      listTripCandidateLists(tripId),
      listTripCandidatePlaces(tripId),
    ]).then(([listRows, placeRows]) => {
      if (!alive) return;
      setLists(listRows);
      setPicked(new Set(listRows.map((r) => r.id))); // 預設全選
      setPlaces(placeRows);
      setPickedPlaces(new Set(placeRows.map((r) => r.id)));
    });
    return () => {
      alive = false;
    };
  }, [open, lists, tripId]);

  const togglePlace = (id: string) =>
    setPickedPlaces((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const set = <K extends keyof GenerateOptions>(
    key: K,
    value: GenerateOptions[K],
  ) => setOpts((o) => ({ ...o, [key]: value }));

  const toggleList = (id: string) =>
    setPicked((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  function run() {
    const scoped = scopePicked.size > 0;
    if (opts.mode === "replace") {
      const ok = window.confirm(
        scoped
          ? `會清掉所選 ${scopePicked.size} 天「已排」的項目重新排，其他天完全不動。確定？`
          : "會清掉目前所有「已排日期」的項目重新排（未指定日期的項目保留）。確定？",
      );
      if (!ok) return;
    }
    setResult(null);
    const allPicked = !lists || picked.size === lists.length;
    const allPlaces =
      !places || pickedPlaces.size === places.length;
    const dayAnchors = Array.from(scopePicked)
      .map((date) => ({ date, label: (anchorLabels[date] ?? "").trim() }))
      .filter((a) => a.label.length > 0);
    const payload: GenerateOptions = {
      ...opts,
      selectedListIds: allPicked ? undefined : Array.from(picked),
      selectedPlaceIds:
        allPlaces || !places || places.length <= PRESELECT_THRESHOLD
          ? undefined
          : Array.from(pickedPlaces),
      scopeDates: scoped ? Array.from(scopePicked) : undefined,
      dayAnchors: dayAnchors.length > 0 ? dayAnchors : undefined,
      focus: scoped
        ? {
            byDate: Object.fromEntries(
              Array.from(scopePicked).map((d) => [d, focusByDate[d] ?? []]),
            ),
          }
        : { all: focusAll },
    };
    const anyNight = scoped
      ? Array.from(scopePicked).some((d) => focusByDate[d]?.includes("nightlife"))
      : focusAll.includes("nightlife");
    payload.nightlife = anyNight ? (opts.nightlife === "owl" ? "owl" : "light") : "off";
    startTransition(async () => {
      const res = await generateItinerary(tripId, payload);
      setResult(res);
      if (!res.error) setOpen(false);
    });
  }

  return (
    <div
      className="rounded-[24px] p-4 text-white"
      style={{
        backgroundImage: "linear-gradient(150deg,#17bfb4,#0b6e7f)",
        boxShadow: "0 14px 30px -10px rgba(11,110,127,.5)",
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-sm font-bold">
          <Sparkles className="size-4" />
          一鍵排行程 · AUTO PLAN
        </div>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          disabled={!hasDates}
          className="rounded-[999px] bg-white px-4 py-1.5 text-sm font-bold text-[#0b6e7f] transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {open ? "收起" : "設定並產生"}
        </button>
      </div>

      {!hasDates && (
        <p className="mt-2 text-xs text-white/85">
          請先在上方「基本資料」設定開始與結束日期，才能自動排程。
        </p>
      )}

      {open && hasDates && (
        <div className="mt-3 space-y-3">
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <label className="text-xs font-bold text-white/85">
              每日開始
              <input
                type="time"
                value={opts.dayStart}
                onChange={(e) => set("dayStart", e.target.value)}
                className={numberField}
              />
            </label>
            <label className="text-xs font-bold text-white/85">
              每日結束
              <input
                type="time"
                value={opts.dayEnd}
                onChange={(e) => set("dayEnd", e.target.value)}
                className={numberField}
              />
            </label>
            <label className="text-xs font-bold text-white/85">
              機場→市區（分）
              <input
                type="number"
                min={0}
                step={15}
                value={opts.airportBufferMin}
                onChange={(e) =>
                  set("airportBufferMin", Number(e.target.value) || 0)
                }
                className={numberField}
              />
            </label>
            <label className="text-xs font-bold text-white/85">
              登機緩衝（分）
              <input
                type="number"
                min={0}
                step={30}
                value={opts.checkinBufferMin}
                onChange={(e) =>
                  set("checkinBufferMin", Number(e.target.value) || 0)
                }
                className={numberField}
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-2 text-xs">
            {(
              [
                { v: "replace", label: "重排（清掉已排日期重新排）" },
                { v: "fill", label: "只補空白（沒項目的日子才排）" },
              ] as const
            ).map(({ v, label }) => (
              <button
                key={v}
                type="button"
                onClick={() => set("mode", v)}
                className={cn(
                  "rounded-[999px] border px-3 py-1.5 font-bold transition",
                  opts.mode === v
                    ? "border-white bg-white text-[#0b6e7f]"
                    : "border-white/40 bg-white/10 text-white",
                )}
              >
                {label}
              </button>
            ))}
          </div>

          {tripDays.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-white/85">
                編排範圍（不選 = 整趟行程；選了只重排/清除這幾天，其他天不動）
              </p>
              <div className="flex flex-wrap gap-1.5">
                {tripDays.map((d, i) => (
                  <button
                    key={d}
                    type="button"
                    onClick={() => toggleScopeDay(d)}
                    className={cn(
                      "rounded-[999px] border px-3 py-1.5 text-xs font-bold transition",
                      scopePicked.has(d)
                        ? "border-white bg-white text-[#0b6e7f]"
                        : "border-white/40 bg-white/10 text-white",
                    )}
                  >
                    {dayLabel(d, i)}
                  </button>
                ))}
              </div>
              {scopePicked.size > 0 && (
                <div className="space-y-1.5 rounded-[12px] bg-white/10 p-2">
                  <p className="text-[11px] font-medium text-white/80">
                    可選：每天指定錨點地標（例如「上野」，以它為中心找周邊）和想排的類型
                  </p>
                  {tripDays
                    .map((d, i) => ({ d, i }))
                    .filter(({ d }) => scopePicked.has(d))
                    .map(({ d, i }) => (
                      <div key={d} className="space-y-1.5 border-t border-white/10 pt-1.5 first:border-t-0 first:pt-0">
                        <label className="flex items-center gap-2 text-xs text-white/90">
                          <span className="w-24 shrink-0 font-bold">
                            {dayLabel(d, i)}
                          </span>
                          <input
                            type="text"
                            value={anchorLabels[d] ?? ""}
                            onChange={(e) =>
                              setAnchorLabels((cur) => ({ ...cur, [d]: e.target.value }))
                            }
                            placeholder="錨點（不填就沿用整趟目的地）"
                            className={numberField}
                          />
                        </label>
                        <FocusChips
                          value={focusByDate[d] ?? []}
                          onToggle={(t) =>
                            setFocusByDate((cur) => ({
                              ...cur,
                              [d]: toggleIn(cur[d] ?? [], t),
                            }))
                          }
                        />
                      </div>
                    ))}
                </div>
              )}
            </div>
          )}

          <label className="flex items-center gap-2 text-xs font-bold text-white/90">
            <input
              type="checkbox"
              checked={opts.includeVisited}
              onChange={(e) => set("includeVisited", e.target.checked)}
              className="size-4 accent-white"
            />
            也排入已造訪過的口袋名單店家
          </label>

          <label className="flex items-start gap-2 text-xs font-bold text-white/90">
            <input
              type="checkbox"
              checked={opts.layoverTrips !== false}
              onChange={(e) => set("layoverTrips", e.target.checked)}
              className="mt-0.5 size-4 shrink-0 accent-white"
            />
            <span>
              轉機夠久就排城市小旅行
              <span className="block font-medium text-white/70">
                同一天轉機、扣掉入境和回機場還有 3 小時以上，就在轉機城市排吃的和景點
              </span>
            </span>
          </label>

          <fieldset className="space-y-1.5">
            <legend className="text-xs font-bold text-white/90">想排的類型（最優先）</legend>
            {scopePicked.size === 0 ? (
              <FocusChips value={focusAll} onToggle={(t) => setFocusAll((cur) => toggleIn(cur, t))} />
            ) : (
              <p className="text-[11px] font-medium text-white/70">
                已選特定日期：請在上方每一天各自選想排的類型。
              </p>
            )}
            <p className="text-[11px] font-medium text-white/70">
              正餐每天都會排。選了的類型先保留時段，店家先從口袋名單挑，沒有才用網路推薦（Wikivoyage / OpenStreetMap）；都不選 = 原本的排法。
            </p>
            {(scopePicked.size === 0
              ? focusAll.includes("nightlife")
              : Array.from(scopePicked).some((d) => focusByDate[d]?.includes("nightlife"))) && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-white/90">
                夜生活強度：
                {(
                  [
                    ["light", "輕鬆：晚餐後一間酒吧"],
                    ["owl", "夜貓：再加夜店，到午夜"],
                  ] as const
                ).map(([v, lbl]) => {
                  const active = (opts.nightlife === "owl" ? "owl" : "light") === v;
                  return (
                    <button
                      key={v}
                      type="button"
                      onClick={() => set("nightlife", v)}
                      aria-pressed={active}
                      className={cn(
                        "rounded-[999px] border px-3 py-1.5 transition",
                        active
                          ? "border-white bg-white text-[#08333d]"
                          : "border-white/40 text-white/90 hover:border-white",
                      )}
                    >
                      {lbl}
                    </button>
                  );
                })}
              </div>
            )}
          </fieldset>

          {lists && lists.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-xs font-bold text-white/85">
                參考哪些口袋名單清單（預設全部）
              </p>
              <div className="flex flex-wrap gap-1.5">
                {lists.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    onClick={() => toggleList(l.id)}
                    className={cn(
                      "rounded-[999px] border px-3 py-1.5 text-xs font-bold transition",
                      picked.has(l.id)
                        ? "border-white bg-white text-[#0b6e7f]"
                        : "border-white/40 bg-white/10 text-white",
                    )}
                  >
                    {l.title} {l.count}
                    <span className="ml-1 font-medium opacity-70">
                      · {l.ownerName}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          )}

          {places && places.length > PRESELECT_THRESHOLD && (
            <div className="space-y-1.5">
              <button
                type="button"
                onClick={() => setShowPreselect((v) => !v)}
                className="text-xs font-bold text-white/85"
              >
                {showPreselect ? "▾" : "▸"} 這趟要參考哪些店？（{pickedPlaces.size}
                /{places.length} 間，口袋名單有點多，可以先篩）
              </button>
              {showPreselect && (
                <div className="max-h-[40vh] space-y-1 overflow-y-auto rounded-[12px] bg-white/10 p-2">
                  <div className="flex gap-2 pb-1 text-[11px] font-bold">
                    <button
                      type="button"
                      onClick={() =>
                        setPickedPlaces(new Set(places.map((p) => p.id)))
                      }
                      className="underline"
                    >
                      全選
                    </button>
                    <button
                      type="button"
                      onClick={() => setPickedPlaces(new Set())}
                      className="underline"
                    >
                      全不選
                    </button>
                  </div>
                  {places.map((p) => (
                    <label
                      key={p.id}
                      className="flex items-center gap-2 text-xs text-white/90"
                    >
                      <input
                        type="checkbox"
                        checked={pickedPlaces.has(p.id)}
                        onChange={() => togglePlace(p.id)}
                        className="size-3.5 accent-white"
                      />
                      <span className="truncate">
                        {(CATEGORY_META[p.category as PlaceCategory] ??
                          CATEGORY_META.other).emoji}{" "}
                        {p.name}
                        <span className="opacity-60"> · {p.listTitle}</span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={run}
            disabled={pending}
            className="flex items-center justify-center gap-1.5 rounded-[999px] bg-white px-5 py-2 text-sm font-bold text-[#0b6e7f] transition hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
          >
            {pending && <Loader2 className="size-4 animate-spin" />}
            產生行程
          </button>
        </div>
      )}

      {result?.error && (
        <p className="mt-3 rounded-[14px] bg-white/15 px-3 py-2 text-sm font-medium text-white">
          {result.error}
        </p>
      )}
      {result && !result.error && (
        <div className="mt-3 space-y-2">
          <p className="rounded-[14px] bg-white/15 px-3 py-2 text-sm font-medium text-white">
            已產生 {result.created} 筆項目
            {result.source ? `（資料來源：${SOURCE_LABEL[result.source]}）` : ""}
            {typeof result.pocketTotal === "number" && result.pocketTotal > 0
              ? `；用了口袋名單 ${result.pocketUsed ?? 0} / ${result.pocketTotal} 間`
              : ""}
            {result.listsUsed && result.listsUsed.length > 0
              ? `（清單：${result.listsUsed.join("、")}）`
              : ""}
            。可直接拖曳微調。
          </p>
          {result.fallbacks && result.fallbacks.length > 0 && (
            <ul className="space-y-1 rounded-[14px] bg-white/10 px-3 py-2 text-xs text-white/90">
              {result.fallbacks.map((n, i) => (
                <li key={i} className="flex gap-1.5">
                  <span aria-hidden>·</span>
                  <span>{n.message}</span>
                </li>
              ))}
            </ul>
          )}
          {typeof result.pocketTotal === "number" &&
            result.pocketTotal < 3 && (
              <p className="rounded-[14px] bg-white/10 px-3 py-2 text-xs text-white/90">
                {result.pocketTotal === 0
                  ? "這個目的地你還沒有口袋名單 —— "
                  : `這個目的地只有 ${result.pocketTotal} 間口袋名單 —— `}
                用上面的「主題挑景點」收藏幾家，或到{" "}
                <a href="/places" className="font-bold underline">
                  口袋名單
                </a>{" "}
                貼 Google Maps 連結補一補，下次排程就更貼你的口味。
              </p>
            )}
        </div>
      )}
    </div>
  );
}

/** 「想排的類型」選擇列：可複選，順序 = 放不下時的優先順序 */
function FocusChips({
  value,
  onToggle,
}: {
  value: FocusType[];
  onToggle: (t: FocusType) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {FOCUS_TYPES.map((t) => {
        const active = value.includes(t);
        return (
          <button
            key={t}
            type="button"
            onClick={() => onToggle(t)}
            aria-pressed={active}
            className={cn(
              "rounded-[999px] border px-2.5 py-1 text-xs font-bold transition",
              active
                ? "border-white bg-white text-[#08333d]"
                : "border-white/40 bg-white/10 text-white hover:border-white",
            )}
          >
            {FOCUS_META[t].emoji} {FOCUS_META[t].label}
          </button>
        );
      })}
    </div>
  );
}
