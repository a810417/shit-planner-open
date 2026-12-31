"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";

function readExpense(formData: FormData) {
  const amount = Number(String(formData.get("amount") ?? "").trim());
  const description =
    String(formData.get("description") ?? "").trim().slice(0, 500) || null;
  const paidBy = String(formData.get("paidBy") ?? "").trim() || null;
  const splitMembers = formData
    .getAll("splitMembers")
    .map(String)
    .filter(Boolean)
    .slice(0, 100);
  return { amount, description, paidBy, splitMembers };
}

// 金額上限：避免天文數字塞爆 numeric / 結算運算
const MAX_AMOUNT = 1_000_000_000;

/** 新增一筆支出（RLS：需為該行程所屬群組成員） */
export async function addExpense(formData: FormData): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  const tripId = String(formData.get("tripId") ?? "");
  const { amount, description, paidBy, splitMembers } = readExpense(formData);
  if (!tripId || !Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
    return { error: "請輸入正確的金額。" };
  }

  const { error } = await supabase.from("expenses").insert({
    trip_id: tripId,
    amount,
    description,
    paid_by: paidBy,
    split_members: splitMembers,
  });
  if (error) return { error: "儲存失敗，請再試一次。" };

  revalidatePath(`/trips/${tripId}`);
  return {};
}

/** 更新一筆支出 */
export async function updateExpense(formData: FormData): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  const tripId = String(formData.get("tripId") ?? "");
  const expenseId = String(formData.get("expenseId") ?? "");
  const { amount, description, paidBy, splitMembers } = readExpense(formData);
  if (!tripId || !expenseId || !Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
    return { error: "請輸入正確的金額。" };
  }

  const { error } = await supabase
    .from("expenses")
    .update({
      amount,
      description,
      paid_by: paidBy,
      split_members: splitMembers,
    })
    .eq("id", expenseId);
  if (error) return { error: "儲存失敗，請再試一次。" };

  revalidatePath(`/trips/${tripId}`);
  return {};
}

/** 刪除一筆支出 */
export async function deleteExpense(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const tripId = String(formData.get("tripId") ?? "");
  const expenseId = String(formData.get("expenseId") ?? "");
  if (!tripId || !expenseId) return;

  const { error } = await supabase
    .from("expenses")
    .delete()
    .eq("id", expenseId);
  if (error) throw new Error(error.message);

  revalidatePath(`/trips/${tripId}`);
}
