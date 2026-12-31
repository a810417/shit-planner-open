"use client";

import { useMemo, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { ArrowRight, Loader2, Pencil, Trash2 } from "lucide-react";
import { SubmitButton } from "@/components/submit-button";
import type { Expense } from "@/lib/types";
import { currencySymbol } from "@/lib/money";
import { settle, type ExpenseInput } from "@/lib/expenses/settle";
import { cn } from "@/lib/utils";
import { addExpense, deleteExpense, updateExpense } from "./expense-actions";

type Member = { id: string; name: string };

const field =
  "tide-field !rounded-[14px] !py-2 !text-sm";

const money = (n: number) =>
  n.toLocaleString(undefined, { maximumFractionDigits: 2 });

function SaveButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      className="tide-btn !py-2"
    >
      {pending && <Loader2 className="size-4 animate-spin" />}
      {label}
    </button>
  );
}

function ExpenseForm({
  tripId,
  members,
  currentUserId,
  expense,
  onDone,
}: {
  tripId: string;
  members: Member[];
  currentUserId: string;
  expense?: Expense;
  onDone?: () => void;
}) {
  const isEdit = Boolean(expense);
  const formRef = useRef<HTMLFormElement>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const splitDefault = new Set(
    expense ? expense.split_members : members.map((m) => m.id),
  );

  return (
    <form
      ref={formRef}
      action={async (fd) => {
        setFormError(null);
        const res = isEdit ? await updateExpense(fd) : await addExpense(fd);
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
      {expense && <input type="hidden" name="expenseId" value={expense.id} />}
      {formError && (
        <p className="text-xs font-bold" style={{ color: "var(--danger)" }}>
          {formError}
        </p>
      )}

      <div className="flex flex-col gap-2 sm:flex-row">
        <input
          name="amount"
          type="number"
          min="0"
          step="0.01"
          required
          defaultValue={expense?.amount ?? ""}
          placeholder="金額"
          className={cn(field, "sm:w-32")}
        />
        <input
          name="description"
          defaultValue={expense?.description ?? ""}
          placeholder="說明，例：晚餐、計程車"
          className={cn(field, "sm:flex-1")}
        />
      </div>

      <label className="block text-xs font-bold text-ink-faint">
        付款人
        <select
          name="paidBy"
          defaultValue={expense?.paid_by ?? currentUserId}
          className={field}
        >
          {members.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name}
            </option>
          ))}
        </select>
      </label>

      <fieldset className="text-xs font-bold text-ink-faint">
        <legend className="mb-1">分攤成員</legend>
        <div className="flex flex-wrap gap-2">
          {members.map((m) => (
            <label
              key={m.id}
              className="inline-flex items-center gap-1.5 rounded-[999px] border border-line bg-surface px-3 py-1.5 text-xs font-bold"
            >
              <input
                type="checkbox"
                name="splitMembers"
                value={m.id}
                defaultChecked={splitDefault.has(m.id)}
              />
              {m.name}
            </label>
          ))}
        </div>
      </fieldset>

      <div className="flex items-center gap-2">
        <SaveButton label={isEdit ? "儲存" : "新增支出"} />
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

export function ExpensesPanel({
  tripId,
  members,
  expenses,
  currentUserId,
  currency = "TWD",
}: {
  tripId: string;
  members: Member[];
  expenses: Expense[];
  currentUserId: string;
  currency?: string;
}) {
  const sym = currencySymbol(currency);
  const [editingId, setEditingId] = useState<string | null>(null);
  const nameOf = (id: string | null) =>
    (id && members.find((m) => m.id === id)?.name) || "（已離開的成員）";

  const { balances, transfers } = useMemo(() => {
    const input: ExpenseInput[] = expenses.map((e) => ({
      amount: Number(e.amount),
      paidBy: e.paid_by,
      splitMembers: e.split_members ?? [],
    }));
    return settle(
      input,
      members.map((m) => m.id),
    );
  }, [expenses, members]);

  const total = expenses.reduce((s, e) => s + Number(e.amount), 0);

  return (
    <div className="space-y-4">
      <ExpenseForm
        tripId={tripId}
        members={members}
        currentUserId={currentUserId}
      />

      {expenses.length === 0 ? (
        <p className="rounded-[24px] border border-dashed border-line px-4 py-10 text-center text-sm text-ink-faint">
          還沒有任何支出紀錄。
        </p>
      ) : (
        <ul className="tide-card divide-y divide-line overflow-hidden !p-0">
          {expenses.map((e) =>
            editingId === e.id ? (
              <li key={e.id} className="p-2">
                <ExpenseForm
                  tripId={tripId}
                  members={members}
                  currentUserId={currentUserId}
                  expense={e}
                  onDone={() => setEditingId(null)}
                />
              </li>
            ) : (
              <li
                key={e.id}
                className="flex items-center gap-3 px-5 py-3.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline gap-2">
                    <span className="font-mono font-bold text-ink">
                      {sym}{money(Number(e.amount))}
                    </span>
                    <span className="truncate text-sm text-ink-soft">
                      {e.description || "（未填說明）"}
                    </span>
                  </div>
                  <div className="mt-0.5 text-xs text-ink-faint">
                    {nameOf(e.paid_by)} 付 ·{" "}
                    {e.split_members?.length
                      ? `${e.split_members.length} 人分攤`
                      : "全體分攤"}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setEditingId(e.id)}
                  className="rounded-full p-1.5 text-ink-faint transition hover:bg-surface-3 hover:text-brand"
                  aria-label="編輯"
                >
                  <Pencil className="size-4" />
                </button>
                <form
                  action={deleteExpense}
                  onSubmit={(ev) => {
                    if (!window.confirm("刪除這筆支出？")) ev.preventDefault();
                  }}
                >
                  <input type="hidden" name="tripId" value={tripId} />
                  <input type="hidden" name="expenseId" value={e.id} />
                  <SubmitButton
                    icon={<Trash2 className="size-4" />}
                    className="rounded-full p-1.5 text-ink-faint transition hover:brightness-95"
                    aria-label="刪除"
                  />
                </form>
              </li>
            ),
          )}
        </ul>
      )}

      {expenses.length > 0 && (
        <div
          className="space-y-4 rounded-[24px] p-5 text-white"
          style={{
            backgroundImage: "linear-gradient(150deg,#17bfb4,#0b6e7f)",
            boxShadow: "0 16px 34px -12px rgba(11,110,127,.5)",
          }}
        >
          <div className="flex items-center justify-between">
            <span className="text-base font-bold">結算 · SETTLE UP</span>
            <span className="font-mono text-xs text-white/80">
              總支出 {sym}{money(total)}
            </span>
          </div>

          <ul className="flex flex-wrap gap-2">
            {balances.map((b) => (
              <li
                key={b.memberId}
                className="min-w-[120px] flex-1 rounded-[14px] bg-white/12 px-3 py-2.5"
              >
                <div className="text-xs text-white/75">{nameOf(b.memberId)}</div>
                <div
                  className="mt-1 font-mono text-sm font-bold"
                  style={{
                    color:
                      b.net > 0
                        ? "#7fe7d6"
                        : b.net < 0
                          ? "#ffc9b8"
                          : "rgba(255,255,255,.7)",
                  }}
                >
                  {b.net > 0 ? "+" : ""}
                  {sym}{money(b.net)}
                </div>
                <div className="mt-0.5 font-mono text-[10px] text-white/55">
                  付 {sym}{money(b.paid)} / 攤 {sym}{money(b.share)}
                </div>
              </li>
            ))}
          </ul>

          <div className="border-t border-white/20 pt-3.5">
            {transfers.length === 0 ? (
              <p className="text-sm font-bold" style={{ color: "#7fe7d6" }}>
                已經平了，不用互轉 🎉
              </p>
            ) : (
              <ul className="space-y-2 text-sm">
                {transfers.map((t, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <span className="font-bold">{nameOf(t.from)}</span>
                    <ArrowRight className="size-4 text-white/60" />
                    <span className="font-bold">{nameOf(t.to)}</span>
                    <span
                      className="ml-auto font-mono font-bold"
                      style={{ color: "#ffc02e" }}
                    >
                      {sym}{money(t.amount)}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
