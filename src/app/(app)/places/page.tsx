import type { Metadata } from "next";
import { Bookmark } from "lucide-react";
import { requireUser } from "@/lib/auth";
import type { SavedList, SavedPlace } from "@/lib/places/types";
import { getOrCreateDefaultList } from "./actions";
import { PlacesManager } from "./places-manager";

export const metadata: Metadata = { title: "口袋名單" };

export default async function PlacesPage() {
  const { supabase } = await requireUser();

  // 確保有「未分類」預設清單，並把還沒歸類的收藏收編進去
  await getOrCreateDefaultList().catch(() => null);

  const [placesRes, listsRes, membersRes] = await Promise.all([
    supabase
      .from("saved_places")
      .select("*")
      .order("priority", { ascending: false })
      .order("created_at", { ascending: false })
      .returns<SavedPlace[]>(),
    supabase
      .from("saved_lists")
      .select("*")
      .order("is_default", { ascending: false })
      .order("sort_order", { ascending: true })
      .returns<SavedList[]>(),
    // 一間店可以在多份清單（0012）；還沒跑 migration 時這裡會失敗，就當只有主清單
    supabase.from("saved_place_lists").select("place_id, list_id"),
  ]);

  const { error } = placesRes;
  const listsOf = new Map<string, string[]>();
  for (const r of (membersRes.data ?? []) as { place_id: string; list_id: string }[]) {
    listsOf.set(r.place_id, [...(listsOf.get(r.place_id) ?? []), r.list_id]);
  }
  const data = (placesRes.data ?? []).map((p) => ({
    ...p,
    list_ids: [
      ...new Set([...(p.list_id ? [p.list_id] : []), ...(listsOf.get(p.id) ?? [])]),
    ],
  }));

  return (
    <div className="space-y-6">
      <div>
        <div className="tide-eyebrow mb-2">Pocket list</div>
        <h1 className="flex items-center gap-2.5 text-3xl font-bold tracking-tight text-ink">
          <span
            className="flex size-8 items-center justify-center rounded-[12px]"
            style={{ background: "var(--brand-tint)", color: "var(--brand-deep)" }}
          >
            <Bookmark className="size-4" />
          </span>
          口袋名單
        </h1>
        <p className="mt-2 text-sm text-ink-soft">
          收藏想去的餐廳、咖啡、甜點、景點與住宿，還能整理成自己的清單。一鍵排行程時會
          <strong>優先</strong>從這裡挑，排不進去才用系統推薦。
        </p>
      </div>

      {error && (
        <p
          className="rounded-2xl px-4 py-2.5 text-sm font-medium"
          style={{ background: "var(--coral-tint)", color: "var(--danger)" }}
        >
          讀取失敗：{error.message}
          {error.message.includes("saved_places") &&
            "（可能是 0004 / 0005 的 SQL 還沒在 Supabase 執行）"}
        </p>
      )}

      <PlacesManager places={data} lists={listsRes.data ?? []} />
    </div>
  );
}
