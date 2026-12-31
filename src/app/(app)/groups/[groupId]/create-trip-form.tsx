"use client";

import { useActionState } from "react";
import { CalendarRange, MapPin, Plus } from "lucide-react";
import { DateOrderGuard } from "@/components/date-order-guard";
import { SubmitButton } from "@/components/submit-button";
import { CURRENCY_OPTIONS } from "@/lib/money";
import { createTrip, type TripFormState } from "./actions";

const initialState: TripFormState = {};

export function CreateTripForm({
  groupId,
  prefillDestination,
}: {
  groupId: string;
  prefillDestination?: string;
}) {
  const [state, formAction] = useActionState(createTrip, initialState);

  return (
    <form action={formAction} className="space-y-2.5">
      <input type="hidden" name="groupId" value={groupId} />
      <div className="flex items-center gap-2">
        <MapPin className="size-4 shrink-0 text-ink-faint" />
        <input
          type="text"
          name="destination"
          required
          maxLength={200}
          defaultValue={prefillDestination}
          placeholder="目的地，例：東京"
          className="tide-field"
        />
      </div>
      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
        <label className="flex flex-1 items-center gap-2 text-sm text-ink-faint">
          <CalendarRange className="size-4 shrink-0" />
          <input
            id="create-trip-start-date"
            type="date"
            name="startDate"
            className="tide-field"
          />
        </label>
        <span className="hidden text-ink-faint sm:inline">→</span>
        <label className="flex flex-1 items-center gap-2 text-sm text-ink-faint">
          <input type="date" name="endDate" className="tide-field" />
          <DateOrderGuard />
        </label>
      </div>
      <label className="flex items-center gap-2 text-sm text-ink-faint">
        幣別
        <select name="currency" defaultValue="TWD" className="tide-field">
          {CURRENCY_OPTIONS.map((c) => (
            <option key={c.code} value={c.code}>
              {c.label}
            </option>
          ))}
        </select>
      </label>
      <SubmitButton
        className="tide-btn"
        icon={<Plus className="size-4" />}
        pendingLabel="建立中…"
      >
        建立行程
      </SubmitButton>
      {state.error && (
        <p role="alert" className="text-sm font-medium" style={{ color: "var(--danger)" }}>
          {state.error}
        </p>
      )}
    </form>
  );
}
