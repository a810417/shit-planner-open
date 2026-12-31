"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { trySlot } from "@/lib/external/svc";

export type ActionState = { error?: string; message?: string };

/** 建立群組（trigger 會自動把建立者設為 admin） */
export async function createGroup(
  _prev: ActionState,
  formData: FormData,
): Promise<ActionState> {
  const { supabase, user } = await requireUser();
  const name = String(formData.get("name") ?? "").trim();
  if (!name) return { error: "請輸入群組名稱。" };
  if (name.length > 60) return { error: "群組名稱請控制在 60 字以內。" };

  if (!(await trySlot(`group:${user.id}`, 3000))) {
    return { error: "剛剛已經送出一次了，請等幾秒再試。" };
  }

  const { data, error } = await supabase
    .from("groups")
    .insert({ name, created_by: user.id })
    .select("id")
    .single();

  if (error) return { error: error.message };

  revalidatePath("/groups");

  // 從探索首頁「開始排這趟」帶過來的目的地：跟著轉導到新群組，讓建立行程表單接續預填
  const prefillDestination = String(formData.get("prefillDestination") ?? "")
    .trim()
    .slice(0, 120);
  const suffix = prefillDestination
    ? `?prefillDestination=${encodeURIComponent(prefillDestination)}`
    : "";
  redirect(`/groups/${data.id}${suffix}`);
}

/** 改群組名稱（僅 admin，RLS 會擋） */
export async function renameGroup(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  const name = String(formData.get("name") ?? "").trim();
  if (!groupId || !name) return;

  const { error } = await supabase
    .from("groups")
    .update({ name })
    .eq("id", groupId);
  if (error) throw new Error(error.message);

  revalidatePath(`/groups/${groupId}`);
  revalidatePath(`/groups/${groupId}/settings`);
  revalidatePath("/groups");
}

/** 刪除群組（僅 admin） */
export async function deleteGroup(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  if (!groupId) return;

  const { error } = await supabase.from("groups").delete().eq("id", groupId);
  if (error) throw new Error(error.message);

  revalidatePath("/groups");
  redirect("/groups");
}

/** 退出群組（把自己從 group_members 移除） */
export async function leaveGroup(formData: FormData): Promise<void> {
  const { supabase, user } = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  if (!groupId) return;

  const { error } = await supabase
    .from("group_members")
    .delete()
    .eq("group_id", groupId)
    .eq("user_id", user.id);
  if (error) throw new Error(error.message);

  revalidatePath("/groups");
  redirect("/groups");
}
