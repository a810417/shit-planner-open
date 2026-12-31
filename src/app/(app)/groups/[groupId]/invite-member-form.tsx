"use client";

import { useActionState, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { Loader2, UserPlus } from "lucide-react";
import { inviteMember, type InviteState } from "./actions";

const initialState: InviteState = {};

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="tide-btn shrink-0">
      {pending ? (
        <Loader2 className="size-4 animate-spin" />
      ) : (
        <UserPlus className="size-4" />
      )}
      邀請
    </button>
  );
}

export function InviteMemberForm({ groupId }: { groupId: string }) {
  const [state, formAction] = useActionState(inviteMember, initialState);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    if (state.message) formRef.current?.reset();
  }, [state.message]);

  return (
    <div className="space-y-2">
      <form
        ref={formRef}
        action={formAction}
        className="flex flex-col gap-2.5 sm:flex-row"
      >
        <input type="hidden" name="groupId" value={groupId} />
        <input
          type="email"
          name="email"
          required
          placeholder="旅伴的 Email（需已註冊）"
          className="tide-field"
        />
        <SubmitButton />
      </form>
      {state.error && (
        <p className="text-sm font-medium" style={{ color: "var(--danger)" }}>
          {state.error}
        </p>
      )}
      {state.message && (
        <p
          className="text-sm font-medium"
          style={{ color: "var(--brand-strong)" }}
        >
          {state.message}
        </p>
      )}
    </div>
  );
}
