import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * 使用者「最近使用的群組」：優先最近一次建立行程所在的群組，
 * 沒有任何行程時退回最近加入的群組。都沒有（沒有任何群組）回 null。
 * 用在探索首頁「點卡片直接帶去建立行程」時，猜使用者最可能想用哪個群組。
 */
export async function resolveRecentGroupId(
  supabase: SupabaseClient,
  userId: string,
): Promise<string | null> {
  const { data: memberRows } = await supabase
    .from("group_members")
    .select("group_id")
    .eq("user_id", userId);
  const groupIds = (memberRows ?? []).map((r) => r.group_id as string);
  if (groupIds.length === 0) return null;

  const { data: recentTrip } = await supabase
    .from("trips")
    .select("group_id")
    .in("group_id", groupIds)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (recentTrip?.group_id) return recentTrip.group_id as string;

  const { data: recentMember } = await supabase
    .from("group_members")
    .select("group_id")
    .eq("user_id", userId)
    .order("joined_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (recentMember?.group_id as string | undefined) ?? null;
}
