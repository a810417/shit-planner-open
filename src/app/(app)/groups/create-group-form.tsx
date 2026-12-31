"use client";

import { useActionState } from "react";
import { Plus } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import { createGroup, type ActionState } from "./actions";

const initialState: ActionState = {};

export function CreateGroupForm({
  prefillDestination,
}: {
  prefillDestination?: string;
}) {
  const [state, formAction] = useActionState(createGroup, initialState);

  return (
    <div className="space-y-2">
      <form action={formAction} className="flex flex-col gap-2.5 sm:flex-row">
        {prefillDestination && (
          <input
            type="hidden"
            name="prefillDestination"
            value={prefillDestination}
          />
        )}
        <input
          type="text"
          name="name"
          required
          maxLength={60}
          placeholder="新群組名稱，例：2026 東京自由行"
          className="tide-field"
        />
        <SubmitButton
          className="tide-btn shrink-0"
          icon={<Plus className="size-4" />}
          pendingLabel="建立中…"
        >
          建立群組
        </SubmitButton>
      </form>
      {state.error && (
        <p className="text-sm font-medium" style={{ color: "var(--danger)" }}>
          {state.error}
        </p>
      )}
    </div>
  );
}
