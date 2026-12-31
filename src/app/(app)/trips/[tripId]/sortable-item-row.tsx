"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import {
  AlertTriangle,
  Ban,
  Bookmark,
  Check,
  ExternalLink,
  GripVertical,
  Loader2,
  Pencil,
  Pin,
  RefreshCw,
  Sparkles,
  Trash2,
} from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { CATEGORY_STYLE, type ItineraryItem } from "@/lib/types";
import { formatMoney } from "@/lib/money";
import { safeHttpUrl } from "@/lib/url";
import { cn } from "@/lib/utils";
import {
  deleteItineraryItem,
  markItemVisited,
  setPlacePref,
  swapItineraryItem,
} from "./actions";
import { ItemForm } from "./item-form";

export type DayOption = { key: string; label: string };

const SWAPPABLE = ["dining", "cafe", "dessert", "spot"];

export function SortableItemRow({
  item,
  tripId,
  editing,
  onEdit,
  onCloseEdit,
  dayOptions,
  currentDayKey,
  onMoveToDay,
  pref,
  currency = "TWD",
  timeConflict = false,
  compact = false,
  readOnly = false,
}: {
  item: ItineraryItem;
  tripId: string;
  editing: boolean;
  onEdit: () => void;
  onCloseEdit: () => void;
  dayOptions: DayOption[];
  currentDayKey: string;
  onMoveToDay: (itemId: string, targetKey: string) => void;
  pref?: "pin" | "exclude" | "bump";
  currency?: string;
  /** 時間跟前後的固定行程（航班 / 交通）重疊 */
  timeConflict?: boolean;
  /** 多日檢視用：省略時間/時長文字、「移到」下拉，換一家只留 icon */
  compact?: boolean;
  /** 純預覽模式：不能拖曳、編輯、刪除、換一家、移到其他天 */
  readOnly?: boolean;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: item.id, disabled: readOnly });

  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  if (editing && !readOnly) {
    return (
      <li ref={setNodeRef} style={style}>
        <ItemForm
          tripId={tripId}
          dateKey={item.date}
          item={item}
          onDone={onCloseEdit}
        />
      </li>
    );
  }

  const cat = CATEGORY_STYLE[item.category];
  const canTune = SWAPPABLE.includes(item.category);
  const hasPlace = Boolean(item.source_place_id);
  const socialLink = safeHttpUrl(item.social_link);

  if (compact) {
    return (
      <li
        ref={setNodeRef}
        style={style}
        className={cn(
          "flex flex-wrap items-center gap-1.5 rounded-[14px] border border-line bg-card px-2.5 py-2 shadow-[var(--shadow-1)]",
          isDragging && "opacity-50 shadow-[var(--shadow-2)]",
        )}
      >
        {!readOnly && (
          <button
            type="button"
            className="shrink-0 cursor-grab touch-none text-ink-faint/50 hover:text-ink-faint active:cursor-grabbing"
            aria-label="拖曳排序"
            {...attributes}
            {...listeners}
          >
            <GripVertical className="size-3.5" />
          </button>
        )}

        <span
          className="flex shrink-0 items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-bold"
          style={{ background: cat.tint, color: "var(--ink-soft)" }}
          title={cat.label}
        >
          <span
            className="size-1.5 rounded-full"
            style={{ background: cat.color }}
          />
          {cat.label}
        </span>

        {pref === "pin" && (
          <Pin className="size-3 shrink-0 text-[color:var(--ink-soft)]" aria-label="已鎖定" />
        )}
        {pref === "bump" && (
          <Sparkles className="size-3 shrink-0 text-[color:var(--ink-soft)]" aria-label="加強推薦" />
        )}
        {timeConflict && (
          <AlertTriangle
            className="size-3.5 shrink-0 text-danger"
            aria-label="時間跟航班 / 交通重疊"
          />
        )}

        {/* 欄位很窄，名稱自己一行才看得到；按鈕靠右 */}
        <span className="order-last basis-full text-xs font-bold break-words text-ink">
          {item.title}
        </span>
        <span className="ml-auto flex items-center gap-0.5">
          {!readOnly && canTune && (
            <TuneActions
              tripId={tripId}
              item={item}
              hasPlace={hasPlace}
              pref={pref}
              iconOnly
            />
          )}

          {!readOnly && (
            <button
              type="button"
              onClick={onEdit}
              className="shrink-0 rounded-full p-1 text-ink-faint transition hover:bg-surface-3 hover:text-brand"
              aria-label="編輯"
            >
              <Pencil className="size-3.5" />
            </button>
          )}
        </span>
      </li>
    );
  }

  return (
    <li
      ref={setNodeRef}
      style={style}
      className={cn(
        "flex items-start gap-2.5 rounded-[20px] border border-line bg-card p-3.5 shadow-[var(--shadow-1)]",
        isDragging && "opacity-50 shadow-[var(--shadow-2)]",
      )}
    >
      {!readOnly && (
        <button
          type="button"
          className="mt-1 cursor-grab touch-none text-ink-faint/50 hover:text-ink-faint active:cursor-grabbing"
          aria-label="拖曳排序"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" />
        </button>
      )}

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className="tide-chip"
            style={{ background: cat.tint, color: "var(--ink-soft)" }}
          >
            <span
              className="size-2 rounded-full"
              style={{ background: cat.color }}
            />
            {cat.label}
          </span>
          {item.source === "pocket" && (
            <span
              className="tide-chip"
              style={{ background: "var(--brand-tint)", color: "var(--brand-deep)" }}
            >
              <Bookmark className="size-3" />
              口袋名單
            </span>
          )}
          {pref === "pin" && (
            <span
              className="tide-chip"
              style={{ background: "var(--sun-tint)", color: "var(--ink-soft)" }}
            >
              <Pin className="size-3" />
              已鎖定
            </span>
          )}
          {pref === "bump" && (
            <span
              className="tide-chip"
              style={{ background: "var(--sun-tint)", color: "var(--ink-soft)" }}
            >
              <Sparkles className="size-3" />
              加強推薦
            </span>
          )}
          <span className="font-bold text-ink">{item.title}</span>
        </div>
        <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-ink-faint">
          {(item.start_time || item.end_time) && (
            <span className="font-bold text-ink-soft">
              {item.start_time?.slice(0, 5) ?? "—"}
              {item.end_time ? `–${item.end_time.slice(0, 5)}` : ""}
            </span>
          )}
          {timeConflict && (
            <span className="flex items-center gap-1 font-bold text-danger">
              <AlertTriangle className="size-3.5" />
              時間跟航班 / 交通重疊，建議刪減或縮短前面的行程
            </span>
          )}
          {item.duration_minutes != null && (
            <span>{item.duration_minutes} 分</span>
          )}
          {item.estimated_cost != null && (
            <span>約 {formatMoney(item.estimated_cost, currency)}</span>
          )}
          {item.latitude != null && item.longitude != null && (
            <span>
              {item.latitude.toFixed(4)}, {item.longitude.toFixed(4)}
            </span>
          )}
          {socialLink && (
            <a
              href={socialLink}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="inline-flex items-center gap-0.5 font-bold hover:underline"
            >
              打卡連結 <ExternalLink className="size-3" />
            </a>
          )}
        </div>

        {!readOnly && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs text-ink-faint">
          <label className="flex items-center gap-1.5">
            移到
            <select
              value={currentDayKey}
              onChange={(e) => {
                if (e.target.value !== currentDayKey) {
                  onMoveToDay(item.id, e.target.value);
                }
              }}
              className="rounded-[999px] border border-line bg-surface px-2.5 py-1 text-xs font-bold text-ink-soft"
            >
              {dayOptions.map((d) => (
                <option key={d.key} value={d.key}>
                  {d.label}
                </option>
              ))}
            </select>
          </label>

          {canTune && (
            <TuneActions
              tripId={tripId}
              item={item}
              hasPlace={hasPlace}
              pref={pref}
            />
          )}
        </div>
        )}
      </div>

      {!readOnly && (
      <>
      <button
        type="button"
        onClick={onEdit}
        className="rounded-full p-1.5 text-ink-faint transition hover:bg-surface-3 hover:text-brand"
        aria-label="編輯"
      >
        <Pencil className="size-4" />
      </button>
      <form
        action={deleteItineraryItem}
        onSubmit={(e) => {
          if (!window.confirm(`刪除「${item.title}」？`)) e.preventDefault();
        }}
      >
        <input type="hidden" name="tripId" value={tripId} />
        <input type="hidden" name="itemId" value={item.id} />
        <SubmitButton
          icon={<Trash2 className="size-4" />}
          className="rounded-full p-1.5 text-ink-faint transition hover:brightness-95"
          style={{ color: "var(--ink-faint)" }}
          aria-label="刪除"
        />
      </form>
      </>
      )}
    </li>
  );
}

function TuneActions({
  tripId,
  item,
  hasPlace,
  pref,
  iconOnly = false,
}: {
  tripId: string;
  item: ItineraryItem;
  hasPlace: boolean;
  pref?: "pin" | "exclude" | "bump";
  iconOnly?: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const rejected = useRef<string[]>([]);

  const chip =
    "inline-flex items-center gap-1 rounded-[999px] border border-line bg-surface px-2.5 py-1 text-xs font-bold text-ink-soft transition hover:border-brand hover:text-brand disabled:opacity-50";

  function swap() {
    setNote(null);
    const fd = new FormData();
    fd.set("tripId", tripId);
    fd.set("itemId", item.id);
    fd.set("rejected", rejected.current.join(","));
    start(async () => {
      const res = await swapItineraryItem(fd);
      if (res.error) setNote(res.error);
      else if (res.exhausted) setNote("沒有更多備選了");
      else {
        if (item.source_place_id) rejected.current.push(item.source_place_id);
        setNote(res.name ? `換成「${res.name}」` : null);
        router.refresh();
      }
    });
  }

  function doPref(prefAction: "pin" | "bump" | "exclude" | "clear") {
    setNote(null);
    const fd = new FormData();
    fd.set("tripId", tripId);
    fd.set("placeId", item.source_place_id ?? "");
    fd.set("prefAction", prefAction);
    start(async () => {
      await setPlacePref(fd);
      if (prefAction === "exclude") {
        const sfd = new FormData();
        sfd.set("tripId", tripId);
        sfd.set("itemId", item.id);
        sfd.set("rejected", item.source_place_id ?? "");
        await swapItineraryItem(sfd);
      }
      setOpen(false);
      router.refresh();
    });
  }

  function markVisited() {
    setNote(null);
    const fd = new FormData();
    fd.set("tripId", tripId);
    fd.set("placeId", item.source_place_id ?? "");
    fd.set("date", item.date ?? "");
    start(async () => {
      await markItemVisited(fd);
      setOpen(false);
      setNote("已標為造訪過，並同步回口袋名單");
    });
  }

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <button
        type="button"
        onClick={swap}
        disabled={pending}
        aria-label="換一家"
        className={iconOnly ? cn(chip, "!px-1.5") : chip}
      >
        {pending ? (
          <Loader2 className="size-3 animate-spin" />
        ) : (
          <RefreshCw className="size-3" />
        )}
        {!iconOnly && "換一家"}
      </button>

      {hasPlace && (
        <>
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            disabled={pending}
            className={chip}
            aria-label="更多微調"
          >
            ⋯
          </button>
          {open && (
            <span className="inline-flex flex-wrap items-center gap-1.5">
              {pref === "pin" ? (
                <button
                  type="button"
                  onClick={() => doPref("clear")}
                  className={chip}
                >
                  <Pin className="size-3" />
                  取消鎖定
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => doPref("pin")}
                  className={chip}
                >
                  <Pin className="size-3" />
                  鎖定這間
                </button>
              )}
              {pref === "bump" ? (
                <button
                  type="button"
                  onClick={() => doPref("clear")}
                  className={chip}
                >
                  <Sparkles className="size-3" />
                  取消加強
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => doPref("bump")}
                  className={chip}
                >
                  <Sparkles className="size-3" />
                  加強推薦
                </button>
              )}
              <button
                type="button"
                onClick={() => doPref("exclude")}
                className={chip}
              >
                <Ban className="size-3" />
                這趟不要
              </button>
              <button
                type="button"
                onClick={markVisited}
                className={chip}
              >
                <Check className="size-3" />
                標為去過
              </button>
            </span>
          )}
        </>
      )}

      {note && (
        <span className="text-[11px] font-medium text-ink-faint">{note}</span>
      )}
    </span>
  );
}
