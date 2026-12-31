"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";

function str(formData: FormData, key: string) {
  return String(formData.get(key) ?? "").trim();
}

/**
 * 「這個 chain 我有沒有份」：RLS 已經把 trips 查詢限縮到使用者看得到的行程，
 * 所以只要 chain 底下有任何一筆使用者看得到的行程，就代表他是這個 chain 的成員。
 * 用來擋「把隨手建的行程掛進別人的 chain，藉此偷到改名 / 刪除權限」這種繞過 UI 的請求。
 */
async function isChainParticipant(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  chainId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from("trips")
    .select("id")
    .eq("chain_id", chainId)
    .limit(1)
    .maybeSingle();
  return Boolean(data?.id);
}

export type ChainTripRow = {
  id: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  chain_seq: number | null;
  group_id: string;
};

/** 使用者所有群組（給「接續行程要放哪個群組」的下拉選單用，天生支援跨群組串接） */
export async function listMyGroups(): Promise<{ id: string; name: string }[]> {
  const { supabase, user } = await requireUser();
  const { data } = await supabase
    .from("group_members")
    .select("group:groups(id, name)")
    .eq("user_id", user.id)
    .returns<{ group: { id: string; name: string } | null }[]>();
  return (data ?? [])
    .map((r) => r.group)
    .filter((g): g is { id: string; name: string } => Boolean(g));
}

/**
 * 這趟行程所在的 chain（沒有就回 null）+ chain 裡其他行程（依 chain_seq 排序）。
 * trips 查詢天生吃 RLS：跨群組的另一段行程，使用者沒權限看就查不到那一筆，
 * 不會外洩內容，只是 UI 那張卡片顯示不出來。
 */
export async function getTripChain(tripId: string): Promise<{
  chainId: string | null;
  chainName: string | null;
  trips: ChainTripRow[];
}> {
  const { supabase } = await requireUser();
  if (!tripId) return { chainId: null, chainName: null, trips: [] };

  const { data: trip } = await supabase
    .from("trips")
    .select("chain_id")
    .eq("id", tripId)
    .maybeSingle();
  const chainId = trip?.chain_id ?? null;
  if (!chainId) return { chainId: null, chainName: null, trips: [] };

  const [{ data: chain }, { data: trips }] = await Promise.all([
    supabase.from("trip_chains").select("name").eq("id", chainId).maybeSingle(),
    supabase
      .from("trips")
      .select("id, destination, start_date, end_date, chain_seq, group_id")
      .eq("chain_id", chainId)
      .order("chain_seq", { ascending: true })
      .returns<ChainTripRow[]>(),
  ]);

  return { chainId, chainName: chain?.name ?? null, trips: trips ?? [] };
}

/** 把一趟「已存在」的行程掛進某個 chain（seq = 目前最大值 + 10） */
export async function attachTripToChain(
  formData: FormData,
): Promise<{ error?: string }> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  const chainId = str(formData, "chainId");
  if (!tripId || !chainId) return { error: "缺少行程或串接資訊。" };

  if (!(await isChainParticipant(supabase, chainId))) {
    return { error: "找不到這個串接，或你不是它的成員。" };
  }

  const { data: maxRow } = await supabase
    .from("trips")
    .select("chain_seq")
    .eq("chain_id", chainId)
    .order("chain_seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  const seq = (maxRow?.chain_seq ?? 0) + 10;

  const { error } = await supabase
    .from("trips")
    .update({ chain_id: chainId, chain_seq: seq })
    .eq("id", tripId);
  if (error) return { error: error.message };

  revalidatePath(`/trips/${tripId}`);
  return {};
}

/** 把這趟行程移出目前的 chain（不影響它自己的資料，只是取消跟其他行程的關聯） */
export async function detachTripFromChain(formData: FormData): Promise<void> {
  const { supabase } = await requireUser();
  const tripId = str(formData, "tripId");
  if (!tripId) return;
  const { error } = await supabase
    .from("trips")
    .update({ chain_id: null, chain_seq: null })
    .eq("id", tripId);
  if (error) throw new Error(error.message);
  revalidatePath(`/trips/${tripId}`);
}

/**
 * 建立「接續行程」：新開一趟 trip，掛進一個 chain（沒有 chainId 就先建一個新的，
 * newChainName 是那個新 chain 的名稱）。日期/地點不做重疊或間隔驗證，只當預填建議值。
 */
export async function createChainTrip(
  formData: FormData,
): Promise<{ error?: string; id?: string }> {
  const { supabase, user } = await requireUser();
  const groupId = str(formData, "groupId");
  const destination = str(formData, "destination").slice(0, 200);
  const startDate = str(formData, "startDate") || null;
  const endDate = str(formData, "endDate") || null;
  const chainId = str(formData, "chainId") || null;
  const newChainName = str(formData, "newChainName") || null;
  const prevTripId = str(formData, "prevTripId") || null;

  if (!groupId || !destination) {
    return { error: "請選擇群組並填寫目的地。" };
  }
  if (startDate && endDate && endDate < startDate) {
    return { error: "結束日期不能早於開始日期。" };
  }

  let finalChainId = chainId;
  if (!finalChainId) {
    if (!newChainName) return { error: "請輸入串接名稱。" };
    const { data: chain, error: chainErr } = await supabase
      .from("trip_chains")
      .insert({ name: newChainName.slice(0, 80), created_by: user.id })
      .select("id")
      .single();
    if (chainErr) return { error: chainErr.message };
    finalChainId = chain.id;
    if (prevTripId) {
      const { error: prevErr } = await supabase
        .from("trips")
        .update({ chain_id: finalChainId, chain_seq: 10 })
        .eq("id", prevTripId);
      if (prevErr) return { error: prevErr.message };
    }
  } else if (!(await isChainParticipant(supabase, finalChainId))) {
    // 接進「已存在的 chain」時，必須本來就是它的成員（擋繞過 UI 的請求）
    return { error: "找不到這個串接，或你不是它的成員。" };
  }

  const { data: maxRow } = await supabase
    .from("trips")
    .select("chain_seq")
    .eq("chain_id", finalChainId)
    .order("chain_seq", { ascending: false })
    .limit(1)
    .maybeSingle();
  const seq = (maxRow?.chain_seq ?? 0) + 10;

  const { data: trip, error } = await supabase
    .from("trips")
    .insert({
      group_id: groupId,
      destination,
      start_date: startDate,
      end_date: endDate,
      chain_id: finalChainId,
      chain_seq: seq,
    })
    .select("id")
    .single();
  if (error) return { error: error.message };
  if (!trip) return { error: "建立行程失敗。" };

  if (prevTripId) revalidatePath(`/trips/${prevTripId}`);
  revalidatePath(`/groups/${groupId}`);
  return { id: trip.id };
}
