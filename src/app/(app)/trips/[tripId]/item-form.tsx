"use client";

import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";
import {
  CATEGORY_LABELS,
  type ItineraryCategory,
  type ItineraryItem,
} from "@/lib/types";
import { addItineraryItem, updateItineraryItem } from "./actions";

const CATEGORY_ORDER: ItineraryCategory[] = [
  "spot",
  "dining",
  "cafe",
  "dessert",
  "nightlife",
  "beauty",
  "accommodation",
  "transport",
];

const fieldClass = "tide-field !rounded-[14px] !py-2 !text-sm";
const labelClass = "text-xs font-bold text-ink-faint";

function SaveButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="tide-btn !py-2">
      {pending && <Loader2 className="size-4 animate-spin" />}
      {label}
    </button>
  );
}

type Props = {
  tripId: string;
  /** 新增模式帶預設日期；編輯模式帶現有 item */
  dateKey: string | null;
  item?: ItineraryItem;
  onDone?: () => void;
};

/** 行程項目的新增 / 編輯表單（欄位相同，差在有沒有 itemId） */
export function ItemForm({ tripId, dateKey, item, onDone }: Props) {
  const isEdit = Boolean(item);
  const formRef = useRef<HTMLFormElement>(null);
  const [formError, setFormError] = useState<string | null>(null);

  return (
    <form
      ref={formRef}
      action={async (formData) => {
        setFormError(null);
        const res = isEdit
          ? await updateItineraryItem(formData)
          : await addItineraryItem(formData);
        if (res?.error) {
          setFormError(res.error);
          return;
        }
        if (!isEdit) formRef.current?.reset();
        onDone?.();
      }}
      className="space-y-2.5 rounded-[18px] border border-line p-4"
      style={{ background: "var(--surface-3)" }}
    >
      <input type="hidden" name="tripId" value={tripId} />
      {item && <input type="hidden" name="itemId" value={item.id} />}
      {formError && (
        <p className="text-xs font-bold" style={{ color: "var(--danger)" }}>
          {formError}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          name="title"
          required
          defaultValue={item?.title ?? ""}
          placeholder="項目名稱，例：淺草寺"
          className={`${fieldClass} sm:flex-1`}
        />
        <select
          name="category"
          defaultValue={item?.category ?? "spot"}
          className={`${fieldClass} sm:w-32`}
        >
          {CATEGORY_ORDER.map((c) => (
            <option key={c} value={c}>
              {CATEGORY_LABELS[c]}
            </option>
          ))}
        </select>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className={labelClass}>
          日期
          <input
            type="date"
            name="date"
            defaultValue={item?.date ?? dateKey ?? ""}
            className={fieldClass}
          />
        </label>
        <label className={labelClass}>
          開始
          <input
            type="time"
            name="startTime"
            defaultValue={item?.start_time?.slice(0, 5) ?? ""}
            className={fieldClass}
          />
        </label>
        <label className={labelClass}>
          結束
          <input
            type="time"
            name="endTime"
            defaultValue={item?.end_time?.slice(0, 5) ?? ""}
            className={fieldClass}
          />
        </label>
        <label className={labelClass}>
          時長（分）
          <input
            type="number"
            name="durationMinutes"
            min={1}
            defaultValue={item?.duration_minutes ?? ""}
            className={fieldClass}
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className={labelClass}>
          預估花費
          <input
            type="number"
            name="estimatedCost"
            min={0}
            step="0.01"
            defaultValue={item?.estimated_cost ?? ""}
            className={fieldClass}
          />
        </label>
        <label className={labelClass}>
          緯度
          <input
            type="number"
            name="latitude"
            step="any"
            defaultValue={item?.latitude ?? ""}
            className={fieldClass}
          />
        </label>
        <label className={labelClass}>
          經度
          <input
            type="number"
            name="longitude"
            step="any"
            defaultValue={item?.longitude ?? ""}
            className={fieldClass}
          />
        </label>
        <label className={labelClass}>
          打卡連結
          <input
            type="url"
            name="socialLink"
            defaultValue={item?.social_link ?? ""}
            placeholder="https://"
            className={fieldClass}
          />
        </label>
      </div>

      <div className="flex items-center gap-2">
        <SaveButton label={isEdit ? "儲存" : "新增項目"} />
        {isEdit && onDone && (
          <button
            type="button"
            onClick={onDone}
            className="rounded-[999px] px-4 py-2 text-sm font-bold text-ink-faint transition hover:text-ink-soft"
          >
            取消
          </button>
        )}
      </div>
    </form>
  );
}
