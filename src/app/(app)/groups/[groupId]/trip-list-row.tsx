"use client";

import Link from "next/link";
import { useState } from "react";
import { ChevronRight, MapPin, Pencil, Trash2 } from "lucide-react";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import { DateOrderGuard } from "@/components/date-order-guard";
import { SubmitButton } from "@/components/submit-button";
import { deleteTrip, updateTripBasics } from "../../trips/[tripId]/actions";

export type TripListItem = {
  id: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  currency?: string | null;
};

function formatDateRange(start: string | null, end: string | null) {
  if (!start && !end) return "尚未設定日期";
  if (start && end) return `${start} → ${end}`;
  return start ?? end ?? "";
}

/** 群組頁的一列行程：點名稱進去編排，右邊可以直接改名 / 改日期或刪除 */
export function TripListRow({
  groupId,
  trip,
}: {
  groupId: string;
  trip: TripListItem;
}) {
  const [editing, setEditing] = useState(false);
  const dates = formatDateRange(trip.start_date, trip.end_date);

  if (editing) {
    return (
      <li className="tide-card p-4">
        <form
          action={async (fd) => {
            await updateTripBasics(fd);
            setEditing(false);
          }}
          className="space-y-2.5"
        >
          <input type="hidden" name="tripId" value={trip.id} />
          <input type="hidden" name="currency" value={trip.currency ?? "TWD"} />
          <input
            type="text"
            name="destination"
            required
            maxLength={200}
            defaultValue={trip.destination}
            aria-label="目的地"
            className="tide-field"
          />
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <input
              type="date"
              name="startDate"
              defaultValue={trip.start_date ?? ""}
              aria-label="開始日期"
              className="tide-field"
            />
            <input
              type="date"
              name="endDate"
              defaultValue={trip.end_date ?? ""}
              aria-label="結束日期"
              className="tide-field"
            />
            <DateOrderGuard />
          </div>
          <div className="flex items-center gap-2">
            <SubmitButton
              className="tide-btn !px-4 !py-2 !text-xs"
              pendingLabel="儲存中…"
            >
              儲存
            </SubmitButton>
            <button
              type="button"
              onClick={() => setEditing(false)}
              className="tide-btn-ghost !px-4 !py-2 !text-xs"
            >
              取消
            </button>
          </div>
        </form>
      </li>
    );
  }

  return (
    <li className="tide-card flex items-center gap-1 p-4 transition hover:shadow-[var(--shadow-2)]">
      <Link
        href={`/trips/${trip.id}`}
        className="flex min-w-0 flex-1 items-center gap-4"
      >
        <span
          className="flex size-11 shrink-0 items-center justify-center rounded-[16px]"
          style={{ background: "var(--blue-tint)", color: "var(--blue)" }}
        >
          <MapPin className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-lg font-bold text-ink">
            {trip.destination}
          </span>
          <span className="mt-1 block text-xs font-medium text-ink-faint">
            {dates}
          </span>
        </span>
        <ChevronRight className="hidden size-5 shrink-0 text-ink-faint/60 sm:block" />
      </Link>
      <button
        type="button"
        onClick={() => setEditing(true)}
        className="shrink-0 rounded-full p-2.5 text-ink-faint transition hover:bg-surface-3 hover:text-brand"
        aria-label={`編輯「${trip.destination}」`}
        title="編輯名稱與日期"
      >
        <Pencil className="size-4" />
      </button>
      <form action={deleteTrip} className="shrink-0">
        <input type="hidden" name="tripId" value={trip.id} />
        <input type="hidden" name="groupId" value={groupId} />
        <ConfirmSubmitButton
          confirmMessage={`確定刪除行程「${trip.destination}」（${dates}）？裡面的行程項目與支出會一起刪除，無法復原。`}
          className="rounded-full p-2.5 transition hover:bg-surface-3"
          style={{ color: "var(--danger)" }}
          aria-label={`刪除「${trip.destination}」`}
          title="刪除行程"
        >
          <Trash2 className="size-4" />
        </ConfirmSubmitButton>
      </form>
    </li>
  );
}
