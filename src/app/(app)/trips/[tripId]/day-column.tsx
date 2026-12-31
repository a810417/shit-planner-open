"use client";

import { useDroppable } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { Plus } from "lucide-react";
import type { FlightInfo, ItineraryItem } from "@/lib/types";
import { overlapsTransport } from "@/lib/itinerary/linked-transport";
import { reflowDay } from "@/lib/itinerary/reflow";
import { cn } from "@/lib/utils";
import { ItemForm } from "./item-form";
import { SortableItemRow, type DayOption } from "./sortable-item-row";
import { isPresent, type TripMember } from "@/lib/trip-members";
import { DayMembers, memberStripes } from "./member-overview";
import { MyDayFlights } from "./my-day-flights";
import { TravelLeg, useDayLegs } from "./travel-legs";

export const NONE_KEY = "__none__";

/** 多日精簡檢視的時段分組：區間為 [起, 迄)，深夜區塊平常不會排但仍保留讓使用者手動排進去。 */
const TIME_BUCKETS = [
  { key: "morning", label: "🌅 上午", from: 5 * 60, to: 11 * 60 },
  { key: "noon", label: "☀️ 中午", from: 11 * 60, to: 14 * 60 },
  { key: "afternoon", label: "🌇 下午", from: 14 * 60, to: 18 * 60 },
  { key: "evening", label: "🌙 晚上", from: 18 * 60, to: 24 * 60 },
  { key: "latenight", label: "🌌 深夜", from: 0, to: 5 * 60 },
] as const;

function timeToMin(t: string | null): number | null {
  if (!t) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(t);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

/** 依 start_time 把項目分進時段桶；沒時間的放最後、不特別分段。桶內保持原本排序。 */
function groupByTimeBucket(
  items: ItineraryItem[],
): { label: string; items: ItineraryItem[] }[] {
  const buckets = new Map<string, ItineraryItem[]>();
  const untimed: ItineraryItem[] = [];
  for (const item of items) {
    const min = timeToMin(item.start_time);
    if (min == null) {
      untimed.push(item);
      continue;
    }
    const bucket = TIME_BUCKETS.find((b) => min >= b.from && min < b.to);
    const key = bucket?.key ?? "latenight";
    const list = buckets.get(key) ?? [];
    list.push(item);
    buckets.set(key, list);
  }
  const groups: { label: string; items: ItineraryItem[] }[] = TIME_BUCKETS.filter(
    (b) => buckets.has(b.key),
  ).map((b) => ({
    label: b.label as string,
    items: buckets.get(b.key)!,
  }));
  if (untimed.length > 0) groups.push({ label: "未定時段", items: untimed });
  return groups;
}

export function DayColumn({
  dayKey,
  heading,
  dateLabel,
  items,
  tripId,
  editingId,
  onEdit,
  onCloseEdit,
  addOpen,
  onToggleAdd,
  dayOptions,
  onMoveToDay,
  placePrefs = {},
  currency = "TWD",
  compact = false,
  readOnly = false,
  members,
  myFlight,
}: {
  dayKey: string;
  heading: string;
  dateLabel?: string;
  items: ItineraryItem[];
  tripId: string;
  editingId: string | null;
  onEdit: (id: string) => void;
  onCloseEdit: () => void;
  addOpen: boolean;
  onToggleAdd: (open: boolean) => void;
  dayOptions: DayOption[];
  onMoveToDay: (itemId: string, targetKey: string) => void;
  placePrefs?: Record<string, "pin" | "exclude" | "bump">;
  currency?: string;
  /** 多日檢視用：依時段分組顯示、項目卡片改精簡版 */
  compact?: boolean;
  /** 純預覽模式：不能拖曳、不能加項目 */
  readOnly?: boolean;
  /** 多人行程：外框用在場的人的顏色分段 */
  members?: TripMember[];
  myFlight?: FlightInfo;
}) {
  // 時間撞到固定行程（航班 / 交通）的項目，列上標警告
  const conflicts = new Set([...reflowDay(items).conflicts, ...overlapsTransport(items)]);

  const { setNodeRef, isOver } = useDroppable({ id: dayKey, disabled: readOnly });
  // 行程之間的移動時間（單日檢視才顯示；多日精簡檢視空間不夠）
  const legs = useDayLegs(compact || dayKey === NONE_KEY ? [] : items);

  const renderItem = (item: ItineraryItem) => (
    <SortableItemRow
      key={item.id}
      item={item}
      tripId={tripId}
      editing={editingId === item.id}
      onEdit={() => onEdit(item.id)}
      onCloseEdit={onCloseEdit}
      dayOptions={dayOptions}
      currentDayKey={dayKey}
      onMoveToDay={onMoveToDay}
      pref={
        item.source_place_id ? placePrefs[item.source_place_id] : undefined
      }
      currency={currency}
      compact={compact}
      timeConflict={conflicts.has(item.id)}
      readOnly={readOnly}
    />
  );

  const timeGroups = compact ? groupByTimeBucket(items) : null;

  const isDay = dayKey !== NONE_KEY;
  const stripes = isDay
    ? memberStripes((members ?? []).filter((m) => isPresent(m, dayKey)))
    : undefined;

  const content = (
    <section className="space-y-2">
      <h3 className="flex items-baseline gap-2 text-base font-bold text-ink">
        <span>{heading}</span>
        {dateLabel && (
          <span className="text-xs font-medium text-ink-faint">{dateLabel}</span>
        )}
        <span className="text-xs font-bold text-ink-faint">
          {items.length} 項
        </span>
      </h3>
      {isDay && members && <DayMembers date={dayKey} members={members} />}
      {isDay && myFlight && <MyDayFlights date={dayKey} flightInfo={myFlight} />}

      <SortableContext
        items={items.map((i) => i.id)}
        strategy={verticalListSortingStrategy}
      >
        <ul
          ref={setNodeRef}
          className={cn(
            "rounded-[20px] border border-transparent p-1 transition",
            compact ? "space-y-3" : "space-y-2.5",
            isOver &&
              "border-brand bg-[color-mix(in_srgb,var(--brand)_8%,transparent)]",
            items.length === 0 && "min-h-16 border-dashed border-line",
          )}
        >
          {items.length === 0 && (
            <li className="px-2 py-3 text-center text-xs text-ink-faint">
              {readOnly ? "這天還沒有安排行程" : "把項目拖來這裡，或按下方「加項目」"}
            </li>
          )}
          {timeGroups
            ? timeGroups.map((g) => (
                <li key={g.label} className="space-y-1.5">
                  <p className="px-1 text-[10px] font-bold uppercase tracking-wide text-ink-faint">
                    {g.label}
                  </p>
                  <ul className="space-y-1.5">{g.items.map(renderItem)}</ul>
                </li>
              ))
            : items.flatMap((item) => {
                const l = legs.get(item.id);
                return l
                  ? [
                      renderItem(item),
                      <TravelLeg
                        key={`leg-${item.id}`}
                        from={item}
                        to={l.to}
                        leg={l.leg}
                        tripId={readOnly ? undefined : tripId}
                      />,
                    ]
                  : [renderItem(item)];
              })}
        </ul>
      </SortableContext>

      {readOnly ? null : addOpen ? (
        <div className="space-y-1">
          <ItemForm
            tripId={tripId}
            dateKey={dayKey === NONE_KEY ? null : dayKey}
            onDone={() => onToggleAdd(false)}
          />
          <button
            type="button"
            onClick={() => onToggleAdd(false)}
            className="text-xs font-bold text-ink-faint hover:text-ink-soft"
          >
            收起
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => onToggleAdd(true)}
          className="flex items-center gap-1.5 rounded-[999px] border border-dashed border-line px-4 py-1.5 text-sm font-bold text-ink-faint transition hover:border-brand hover:text-brand"
        >
          <Plus className="size-4" />
          加項目
        </button>
      )}
    </section>
  );

  if (!members || !isDay) return content;
  return (
    <div className="rounded-[20px] p-1" style={{ background: stripes ?? "var(--line)" }}>
      <div className={cn("h-full rounded-[17px]", compact ? "p-1.5" : "p-2.5")} style={{ background: "var(--surface-2)" }}>
        {content}
      </div>
    </div>
  );
}
