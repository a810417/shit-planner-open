"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";
import { trySlot } from "@/lib/external/svc";
import type { MemberRole } from "@/lib/types";

export type InviteState = { error?: string; message?: string };

/** 用 Email 邀請已註冊的使用者加入群組（僅 admin，RLS 會擋非 admin） */
export async function inviteMember(
  _prev: InviteState,
  formData: FormData,
): Promise<InviteState> {
  const { supabase } = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  const email = String(formData.get("email") ?? "")
    .trim()
    .toLowerCase();

  if (!groupId) return { error: "缺少群組資訊。" };
  if (!email) return { error: "請輸入對方的 Email。" };

  // 大小寫不敏感的「精確」比對：把 LIKE 萬用字元 % _ \ 跳脫掉再 ilike，
  // 否則使用者輸入 "%" 之類會匹配到非預期的帳號。
  const emailExact = email.replace(/[\\%_]/g, "\\$&");
  // migration 0015 之後不能直接查別人的 profiles，改用只回傳「這個 Email 對應的 id」的函式
  const rpc = await supabase
    .rpc("find_invitee", { p_group_id: groupId, p_email: email })
    .maybeSingle<{ id: string; email: string }>();
  let profile = rpc.data;
  let lookupError = rpc.error;
  // 還沒跑 0015 → 退回原本的查法
  if (lookupError && /find_invitee/.test(lookupError.message)) {
    ({ data: profile, error: lookupError } = await supabase
      .from("profiles")
      .select("id, email")
      .ilike("email", emailExact)
      .maybeSingle<{ id: string; email: string }>());
  }

  if (lookupError) return { error: lookupError.message };
  if (!profile) {
    return { error: "找不到這個 Email 的使用者，對方需要先註冊 SHIT! 帳號。" };
  }

  const { error: insertError } = await supabase
    .from("group_members")
    .insert({ group_id: groupId, user_id: profile.id, role: "member" });

  if (insertError) {
    if (insertError.code === "23505") {
      return { error: "這位使用者已經在群組裡了。" };
    }
    return { error: insertError.message };
  }

  revalidatePath(`/groups/${groupId}/settings`);
  return { message: `已把 ${profile.email} 加入群組。` };
}

/** 踢除成員 / 成員自行退出（RLS: admin 或本人） */
export async function removeMember(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  const userId = String(formData.get("userId") ?? "");
  if (!groupId || !userId) return;

  const { error } = await supabase
    .from("group_members")
    .delete()
    .eq("group_id", groupId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);

  revalidatePath(`/groups/${groupId}`);
  revalidatePath(`/groups/${groupId}/settings`);
}

/** 調整成員角色（僅 admin） */
export async function changeRole(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  const userId = String(formData.get("userId") ?? "");
  const role = String(formData.get("role") ?? "") as MemberRole;
  if (!groupId || !userId || (role !== "admin" && role !== "member")) return;

  const { error } = await supabase
    .from("group_members")
    .update({ role })
    .eq("group_id", groupId)
    .eq("user_id", userId);
  if (error) throw new Error(error.message);

  revalidatePath(`/groups/${groupId}`);
  revalidatePath(`/groups/${groupId}/settings`);
}

export type TripFormState = { error?: string };

/** 在群組底下建立行程（RLS: 需為群組成員） */
export async function createTrip(
  _prev: TripFormState,
  formData: FormData,
): Promise<TripFormState> {
  const { supabase, user } = await requireUser();
  const groupId = String(formData.get("groupId") ?? "");
  const destination = String(formData.get("destination") ?? "").trim().slice(0, 200);
  const startDate = String(formData.get("startDate") ?? "").trim() || null;
  const endDate = String(formData.get("endDate") ?? "").trim() || null;
  const currencyRaw = String(formData.get("currency") ?? "").trim().toUpperCase();
  const currency = /^[A-Z]{3}$/.test(currencyRaw) ? currencyRaw : "TWD";

  if (!groupId || !destination) return { error: "請填寫目的地。" };
  if (startDate && endDate && endDate < startDate) {
    return { error: "結束日期不能早於開始日期。" };
  }
  // 後端也擋連點：按鈕鎖住之前就送出的第二次請求，不會再多建一趟
  if (!(await trySlot(`trip:${user.id}`, 3000))) {
    return { error: "剛剛已經送出一次了，請等幾秒，看看清單裡有沒有新行程。" };
  }

  const row: Record<string, string | null> = {
    group_id: groupId,
    destination,
    start_date: startDate,
    end_date: endDate,
    currency,
  };
  let { data, error } = await supabase
    .from("trips")
    .insert(row)
    .select("id")
    .single();
  // currency 欄需 migration 0006；還沒跑時退回不含它的 insert
  if (error && /currency/.test(error.message)) {
    delete row.currency;
    ({ data, error } = await supabase
      .from("trips")
      .insert(row)
      .select("id")
      .single());
  }
  if (error || !data) return { error: "建立行程失敗，請再試一次。" };

  revalidatePath(`/groups/${groupId}`);
  redirect(`/trips/${data.id}`);
}
