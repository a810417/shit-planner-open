"use client";

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCorners,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
} from "@dnd-kit/core";
import {
  arrayMove,
  sortableKeyboardCoordinates,
} from "@dnd-kit/sortable";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { FlightInfo, ItineraryItem } from "@/lib/types";
import { isPresent, type TripMember } from "@/lib/trip-members";
import { cn } from "@/lib/utils";
import { ViewModeToggle, type ViewMode } from "@/components/view-mode-toggle";
import { applyItineraryOrder } from "./actions";
import { reflowDay } from "@/lib/itinerary/reflow";
import { DayColumn, NONE_KEY } from "./day-column";
import { memberStripes } from "./member-overview";
import type { DayOption } from "./sortable-item-row";

const VIEW_KEY = "shit:itinViewMode";
const VIEW_EVENT = "shit:itinViewMode-change";

/** 依日期把項目分組，並確保每個 dayKey 都有一格（含空的），排序依 sort_order。 */
function buildBoard(
  items: ItineraryItem[],
  dayKeys: string[],
): Map<string, ItineraryItem[]> {
  const map = new Map<string, ItineraryItem[]>();
  for (const key of dayKeys) map.set(key, []);
  for (const it of items) {
    const key = it.date ?? NONE_KEY;
    if (!map.has(key)) map.set(key, []);
    map.get(key)!.push(it);
  }
  for (const list of map.values()) {
    list.sort((a, b) => a.sort_order - b.sort_order);
  }
  return map;
}

function serialize(map: Map<string, ItineraryItem[]>): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const [k, v] of map) out[k] = v.map((i) => i.id);
  return out;
}

/** 今天的日期字串（台北時間，YYYY-MM-DD） */
function todayISO(): string {
  try {
    return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Taipei" });
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

/**
 * 依「今天」在行程日期裡挑一個起點 index：
 * 今天早於行程 → 第 1 天；晚於行程 → 最後一天；落在範圍內 → 今天那天。
 */
function pickTodayIndex(realDays: string[]): number {
  if (realDays.length === 0) return 0;
  const today = todayISO();
  if (today <= realDays[0]) return 0;
  if (today >= realDays[realDays.length - 1]) return realDays.length - 1;
  const i = realDays.findIndex((d) => d >= today);
  return i === -1 ? realDays.length - 1 : i;
}

const WEEK = 7;

function readViewMode(): ViewMode {
  try {
    const stored = localStorage.getItem(VIEW_KEY);
    if (stored === "single" || stored === "multi") return stored;
  } catch {
    // localStorage 不可用時往下走螢幕寬度判斷
  }
  if (typeof window !== "undefined" && window.matchMedia) {
    return window.matchMedia("(min-width: 768px)").matches ? "multi" : "single";
  }
  return "multi";
}

/** 檢視模式偏好：優先 localStorage，其次依螢幕寬度預設。使用者切換後記住。 */
function useViewMode(): [ViewMode, (m: ViewMode) => void] {
  const mode = useSyncExternalStore(
    (cb) => {
      window.addEventListener("storage", cb);
      window.addEventListener(VIEW_EVENT, cb);
      return () => {
        window.removeEventListener("storage", cb);
        window.removeEventListener(VIEW_EVENT, cb);
      };
    },
    readViewMode,
    () => "multi" as ViewMode,
  );
  const setMode = useCallback((m: ViewMode) => {
    try {
      localStorage.setItem(VIEW_KEY, m);
    } catch {
      // 忽略：無法寫入就只在本次 session 生效（下面的事件仍會更新畫面）
    }
    window.dispatchEvent(new Event(VIEW_EVENT));
  }, []);
  return [mode, setMode];
}

export function ItineraryBoard({
  tripId,
  items,
  tripDays,
  placePrefs = {},
  currency = "TWD",
  readOnly = false,
  members,
  myFlight,
}: {
  tripId: string;
  items: ItineraryItem[];
  tripDays: string[];
  placePrefs?: Record<string, "pin" | "exclude" | "bump">;
  currency?: string;
  /** 純預覽模式（分享頁）：一樣可以切換單日 / 多日，但不能拖曳、編輯、新增 */
  readOnly?: boolean;
  /** 多人行程才給：每天的外框顯示誰在場 */
  members?: TripMember[];
  /** 我自己的航班，只顯示在自己的畫面 */
  myFlight?: FlightInfo;
}) {
  const dayKeys = useMemo(() => {
    const keys = new Set<string>(tripDays);
    for (const it of items) if (it.date) keys.add(it.date);
    const sorted = [...keys].sort();
    // 純預覽只看有日期的行程，不需要「未指定日期」那一欄
    if (!readOnly) sorted.push(NONE_KEY);
    return sorted;
  }, [tripDays, items, readOnly]);

  const realDays = useMemo(() => dayKeys.filter((k) => k !== NONE_KEY), [dayKeys]);

  const dayMeta = useMemo(() => {
    const meta = new Map<string, { heading: string; dateLabel?: string }>();
    realDays.forEach((k, i) => {
      meta.set(k, { heading: `第 ${i + 1} 天`, dateLabel: k });
    });
    meta.set(NONE_KEY, { heading: "未指定日期" });
    return meta;
  }, [realDays]);

  const dayOptions: DayOption[] = useMemo(
    () =>
      dayKeys.map((k) => {
        const m = dayMeta.get(k)!;
        return {
          key: k,
          label: m.dateLabel ? `${m.heading}（${m.dateLabel}）` : m.heading,
        };
      }),
    [dayKeys, dayMeta],
  );

  const serverSnapshot = useMemo(
    () => buildBoard(items, dayKeys),
    [items, dayKeys],
  );

  const [byDay, setByDay] = useState<Map<string, ItineraryItem[]>>(() =>
    buildBoard(items, dayKeys),
  );
  // 讓 DnD 事件處理器讀得到最新的 byDay（事件在 render 之外執行，effect 同步即可）。
  const byDayRef = useRef(byDay);
  useEffect(() => {
    byDayRef.current = byDay;
  }, [byDay]);

  // server 端資料 / 日期範圍變動時，用最新 props 重建本地順序（render 期間同步，不放 effect）。
  const [prevSig, setPrevSig] = useState({ items, dayKeys });
  if (prevSig.items !== items || prevSig.dayKeys !== dayKeys) {
    setPrevSig({ items, dayKeys });
    setByDay(buildBoard(items, dayKeys));
  }

  const [viewMode, setViewMode] = useViewMode();
  // 只看我的天數：只影響顯示哪幾天，資料與排序照舊
  const [onlyMine, setOnlyMine] = useState(false);
  const me = members?.find((m) => m.isMe && m.schedule);
  const filterMine = onlyMine && me != null;
  const shownDays = useMemo(
    () => (filterMine ? realDays.filter((d) => isPresent(me, d)) : realDays),
    [filterMine, me, realDays],
  );
  const shownKeys = useMemo(
    () => (readOnly ? shownDays : [...shownDays, NONE_KEY]),
    [shownDays, readOnly],
  );
  const [editingId, setEditingId] = useState<string | null>(null);
  const [addOpen, setAddOpen] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  // 單日檢視：預設停在「今天」那天（依行程範圍夾頭尾）
  const [activeDayKey, setActiveDayKey] = useState<string>(
    () => realDays[pickTodayIndex(realDays)] ?? NONE_KEY,
  );
  const fallbackDayKey = shownDays[pickTodayIndex(shownDays)] ?? NONE_KEY;
  // 只在「真的換得到別天」時才改，避免唯讀模式沒有任何日期時一直重設（無限重繪）
  if (!shownKeys.includes(activeDayKey) && activeDayKey !== fallbackDayKey) {
    setActiveDayKey(fallbackDayKey);
  }

  // 多日（週）檢視：一次最多 7 天的視窗，預設從「今天」起算
  const maxWeekStart = Math.max(0, shownDays.length - WEEK);
  const [weekStart, setWeekStart] = useState<number>(() =>
    Math.min(maxWeekStart, pickTodayIndex(realDays)),
  );
  if (weekStart > maxWeekStart) setWeekStart(maxWeekStart);
  const weekDays = shownDays.slice(weekStart, weekStart + WEEK);

  const editSensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const noSensors = useSensors();
  const sensors = readOnly ? noSensors : editSensors;

  const findContainer = (id: string): string | undefined => {
    if (byDayRef.current.has(id)) return id;
    for (const [k, list] of byDayRef.current) {
      if (list.some((i) => i.id === id)) return k;
    }
    return undefined;
  };

  function persist(nextMap: Map<string, ItineraryItem[]>) {
    if (readOnly) return;
    const snap = serialize(serverSnapshot);
    const next = serialize(nextMap);
    const keys = new Set([...Object.keys(snap), ...Object.keys(next)]);
    const changed: { date: string | null; orderedIds: string[] }[] = [];
    for (const k of keys) {
      if ((snap[k] ?? []).join(",") !== (next[k] ?? []).join(",")) {
        changed.push({
          date: k === NONE_KEY ? null : k,
          orderedIds: next[k] ?? [],
        });
      }
    }
    if (changed.length === 0) return;

    // 先在畫面上把時間順勢重排（跟 server 用同一套規則），不用等存檔回來
    const reflowed = new Map(nextMap);
    for (const c of changed) {
      if (c.date == null) continue;
      const list = reflowed.get(c.date) ?? [];
      const { updates } = reflowDay(list);
      if (updates.length === 0) continue;
      const byId = new Map(updates.map((u) => [u.id, u]));
      reflowed.set(
        c.date,
        list.map((i) => (byId.has(i.id) ? { ...i, ...byId.get(i.id)! } : i)),
      );
    }
    setByDay(reflowed);

    setError(null);
    startTransition(async () => {
      const res = await applyItineraryOrder(tripId, changed);
      if (res?.error) {
        setError(`排序沒存成功，已還原：${res.error}`);
        setByDay(buildBoard(items, dayKeys));
      }
    });
  }

  function handleDragOver(event: DragOverEvent) {
    const { active, over } = event;
    if (!over) return;
    const activeContainer = findContainer(String(active.id));
    const overContainer = findContainer(String(over.id));
    if (
      !activeContainer ||
      !overContainer ||
      activeContainer === overContainer
    ) {
      return;
    }

    setByDay((prev) => {
      const next = new Map(prev);
      const activeItems = [...(next.get(activeContainer) ?? [])];
      const overItems = [...(next.get(overContainer) ?? [])];
      const activeIndex = activeItems.findIndex((i) => i.id === active.id);
      if (activeIndex === -1) return prev;
      const [moved] = activeItems.splice(activeIndex, 1);

      const overIsContainer = prev.has(String(over.id));
      let newIndex: number;
      if (overIsContainer) {
        newIndex = overItems.length;
      } else {
        const overIndex = overItems.findIndex((i) => i.id === over.id);
        newIndex = overIndex === -1 ? overItems.length : overIndex;
      }
      overItems.splice(newIndex, 0, {
        ...moved,
        date: overContainer === NONE_KEY ? null : overContainer,
      });
      next.set(activeContainer, activeItems);
      next.set(overContainer, overItems);
      return next;
    });
  }

  function handleDragEnd(event: DragEndEvent) {
    const { active, over } = event;
    if (!over) return;
    const activeContainer = findContainer(String(active.id));
    const overContainer = findContainer(String(over.id));
    if (!activeContainer || !overContainer) return;

    let nextMap = byDayRef.current;
    if (activeContainer === overContainer && active.id !== over.id) {
      const list = byDayRef.current.get(activeContainer) ?? [];
      const oldIndex = list.findIndex((i) => i.id === active.id);
      const newIndex = list.findIndex((i) => i.id === over.id);
      if (oldIndex !== -1 && newIndex !== -1) {
        nextMap = new Map(byDayRef.current);
        nextMap.set(activeContainer, arrayMove(list, oldIndex, newIndex));
        setByDay(nextMap);
      }
    }
    persist(nextMap);
  }

  function moveItemToDay(itemId: string, targetKey: string) {
    const src = findContainer(itemId);
    if (!src || src === targetKey) return;
    const next = new Map(byDayRef.current);
    const srcList = [...(next.get(src) ?? [])];
    const idx = srcList.findIndex((i) => i.id === itemId);
    if (idx === -1) return;
    const [moved] = srcList.splice(idx, 1);
    const tgtList = [...(next.get(targetKey) ?? [])];
    tgtList.push({
      ...moved,
      date: targetKey === NONE_KEY ? null : targetKey,
    });
    next.set(src, srcList);
    next.set(targetKey, tgtList);
    setByDay(next);
    persist(next);
  }

  const toggleAdd = (key: string, open: boolean) =>
    setAddOpen((s) => ({ ...s, [key]: open }));

  const renderColumn = (key: string, compact = false) => {
    const m = dayMeta.get(key)!;
    return (
      <DayColumn
        key={key}
        dayKey={key}
        heading={m.heading}
        dateLabel={m.dateLabel}
        items={byDay.get(key) ?? []}
        tripId={tripId}
        editingId={editingId}
        onEdit={setEditingId}
        onCloseEdit={() => setEditingId(null)}
        addOpen={!!addOpen[key]}
        onToggleAdd={(open) => toggleAdd(key, open)}
        dayOptions={dayOptions}
        onMoveToDay={moveItemToDay}
        placePrefs={placePrefs}
        currency={currency}
        compact={compact}
        readOnly={readOnly}
        members={members}
        myFlight={myFlight}
      />
    );
  };

  const activeIndex = shownKeys.indexOf(activeDayKey);

  if (readOnly && realDays.length === 0) {
    return <p className="text-sm text-ink-faint">這趟行程還沒有設定日期。</p>;
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <ViewModeToggle value={viewMode} onChange={setViewMode} />
          {me && (
            <button
              type="button"
              aria-pressed={onlyMine}
              onClick={() => setOnlyMine((v) => !v)}
              className="rounded-[999px] border px-3 py-1.5 text-xs font-bold transition"
              style={
                onlyMine
                  ? { background: me.color, borderColor: me.color, color: "#fff" }
                  : { borderColor: "var(--line)", color: "var(--ink-soft)" }
              }
            >
              只看我的天數
            </button>
          )}
        </div>
        {viewMode === "multi" && shownDays.length > 0 && (
          <span className="text-xs font-medium text-ink-faint">
            {shownDays.length <= WEEK
              ? `共 ${shownDays.length} 天`
              : `第 ${weekStart + 1}–${weekStart + weekDays.length} 天 / 共 ${shownDays.length} 天`}
          </span>
        )}
      </div>

      {viewMode === "multi" && shownDays.length > WEEK && (
        <div className="flex items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => setWeekStart((s) => Math.max(0, s - 1))}
            disabled={weekStart <= 0}
            className="rounded-full p-1.5 text-ink-faint transition hover:bg-surface-3 disabled:opacity-30"
            aria-label="往前一天"
          >
            <ChevronLeft className="size-4" />
          </button>
          <span className="text-xs font-bold text-ink-soft">
            {weekDays[0]} → {weekDays[weekDays.length - 1]}
          </span>
          <button
            type="button"
            onClick={() => setWeekStart((s) => Math.min(maxWeekStart, s + 1))}
            disabled={weekStart >= maxWeekStart}
            className="rounded-full p-1.5 text-ink-faint transition hover:bg-surface-3 disabled:opacity-30"
            aria-label="往後一天"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      )}

      {viewMode === "single" && (
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() =>
              setActiveDayKey(shownKeys[Math.max(0, activeIndex - 1)])
            }
            disabled={activeIndex <= 0}
            className="rounded-full p-1.5 text-ink-faint transition hover:bg-surface-3 disabled:opacity-30"
            aria-label="前一天"
          >
            <ChevronLeft className="size-4" />
          </button>
          <div className="flex flex-1 gap-1.5 overflow-x-auto py-1">
            {shownKeys.map((k) => {
              const m = dayMeta.get(k)!;
              const count = (byDay.get(k) ?? []).length;
              const active = k === activeDayKey;
              const stripes = memberStripes((members ?? []).filter((p) => isPresent(p, k)));
              return (
                <button
                  key={k}
                  type="button"
                  onClick={() => setActiveDayKey(k)}
                  className="shrink-0 rounded-[999px] px-3.5 py-1.5 text-xs font-bold transition"
                  style={
                    active
                      ? { background: "var(--brand)", color: "#fff" }
                      : { background: "var(--surface-3)", color: "var(--ink-soft)" }
                  }
                >
                  {m.heading}
                  {count > 0 && (
                    <span className={cn("ml-1", active ? "text-white/70" : "text-ink-faint")}>
                      {count}
                    </span>
                  )}
                  {stripes && (
                    <span
                      aria-hidden
                      className="mt-1 block h-1 rounded-[999px]"
                      style={{ background: stripes }}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() =>
              setActiveDayKey(
                shownKeys[Math.min(shownKeys.length - 1, activeIndex + 1)],
              )
            }
            disabled={activeIndex >= shownKeys.length - 1}
            className="rounded-full p-1.5 text-ink-faint transition hover:bg-surface-3 disabled:opacity-30"
            aria-label="後一天"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      )}

      {error && (
        <p
          className="rounded-[14px] px-3 py-2 text-sm font-medium"
          style={{ background: "var(--coral-tint)", color: "var(--danger)" }}
        >
          {error}
        </p>
      )}

      <DndContext
        id="itinerary-board"
        sensors={sensors}
        collisionDetection={closestCorners}
        onDragOver={handleDragOver}
        onDragEnd={handleDragEnd}
      >
        {viewMode === "single" ? (
          <div className="space-y-5">{renderColumn(activeDayKey)}</div>
        ) : (
          <div className="space-y-5">
            {weekDays.length > 0 && (
              <div className="-mx-1 overflow-x-auto px-1 pb-1">
                <div
                  className="grid gap-4"
                  style={{
                    gridTemplateColumns: `repeat(${weekDays.length}, minmax(12.5rem, 1fr))`,
                  }}
                >
                  {weekDays.map((k) => renderColumn(k, true))}
                </div>
              </div>
            )}
            {!readOnly && renderColumn(NONE_KEY)}
          </div>
        )}
      </DndContext>
    </div>
  );
}
