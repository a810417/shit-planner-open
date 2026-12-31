import Link from "next/link";
import { ChevronRight, Users } from "lucide-react";
import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { ROLE_LABELS, type MemberRole } from "@/lib/types";
import { CreateGroupForm } from "./create-group-form";

export const metadata: Metadata = { title: "我的群組" };

type GroupRow = {
  role: MemberRole;
  group: {
    id: string;
    name: string;
    created_at: string;
    trips: { count: number }[];
    group_members: { count: number }[];
  } | null;
};

type RouteParams = {
  searchParams: Promise<{ prefillDestination?: string }>;
};

export default async function GroupsPage({ searchParams }: RouteParams) {
  const { prefillDestination } = await searchParams;
  const { supabase } = await requireUser();

  const { data, error } = await supabase
    .from("group_members")
    .select(
      "role, group:groups(id, name, created_at, trips(count), group_members(count))",
    )
    .order("joined_at", { ascending: false })
    .returns<GroupRow[]>();

  const rows = (data ?? []).filter((r) => r.group !== null);

  // 旅伴 = 群組裡「除了自己以外」的人；只有自己時就是 0
  const companionLabel = (memberCount: number) => {
    const others = Math.max(0, memberCount - 1);
    return others === 0 ? "只有你" : `${others} 位旅伴`;
  };

  return (
    <div className="space-y-7">
      <div>
        <div className="tide-eyebrow mb-2">Trips together</div>
        <h1 className="text-3xl font-bold tracking-tight text-ink">我的群組</h1>
        <p className="mt-2 text-sm text-ink-soft">
          {prefillDestination
            ? `先建立一個群組，馬上幫你把「${prefillDestination}」帶進下一步。`
            : "建立群組，把旅伴拉進來，一起把行程排好排滿。"}
        </p>
      </div>

      <CreateGroupForm prefillDestination={prefillDestination} />

      {error && (
        <p
          className="rounded-2xl px-4 py-2.5 text-sm font-medium"
          style={{ background: "var(--coral-tint)", color: "var(--danger)" }}
        >
          讀取群組失敗：{error.message}
        </p>
      )}

      {rows.length === 0 ? (
        <div className="rounded-[28px] border border-dashed border-line px-4 py-14 text-center text-sm text-ink-faint">
          還沒有任何群組，從上面建一個吧。
        </div>
      ) : (
        <ul className="space-y-3">
          {rows.map(({ role, group }) => (
            <li key={group!.id}>
              <Link
                href={`/groups/${group!.id}`}
                className="tide-card flex items-center gap-4 p-5 transition hover:-translate-y-0.5 hover:shadow-[var(--shadow-2)]"
              >
                <span
                  className="flex size-12 shrink-0 items-center justify-center rounded-[18px]"
                  style={{ background: "var(--brand-tint)", color: "var(--brand)" }}
                >
                  <Users className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-lg font-bold text-ink">
                    {group!.name}
                  </span>
                  <span className="mt-1 block text-xs font-medium text-ink-faint">
                    <span
                      className="font-bold uppercase tracking-wider"
                      style={{ color: "var(--brand-deep)" }}
                    >
                      {ROLE_LABELS[role]}
                    </span>
                    {" · "}
                    {companionLabel(group!.group_members[0]?.count ?? 1)} ·{" "}
                    {group!.trips[0]?.count ?? 0} 趟行程
                  </span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-ink-faint/60" />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
