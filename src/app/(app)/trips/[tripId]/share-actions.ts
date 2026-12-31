"use server";

import { randomBytes } from "node:crypto";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";

/**
 * 行程分享連結（純預覽）：只有群組成員能開 / 關 / 重新產生（trips 的更新權限本來就只給成員）。
 * 長碼 = 24 bytes 隨機 → 32 字元 base64url，猜不到；重新產生後舊連結立刻失效。
 */
export async function setTripShare(
  tripId: string,
  mode: "enable" | "regenerate" | "disable",
): Promise<{ token?: string | null; error?: string }> {
  const { supabase } = await requireUser();
  if (typeof tripId !== "string" || !/^[0-9a-f-]{36}$/i.test(tripId)) {
    return { error: "找不到這個行程。" };
  }

  const { data: trip } = await supabase
    .from("trips")
    .select("id, share_token")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip) return { error: "找不到這個行程，或你不是群組成員。" };

  let token: string | null;
  if (mode === "disable") token = null;
  else if (mode === "enable" && trip.share_token) token = trip.share_token;
  else token = randomBytes(24).toString("base64url");

  const { error } = await supabase
    .from("trips")
    .update({ share_token: token })
    .eq("id", tripId);
  if (error) return { error: "設定分享失敗，請再試一次。" };

  revalidatePath(`/trips/${tripId}`);
  return { token };
}
