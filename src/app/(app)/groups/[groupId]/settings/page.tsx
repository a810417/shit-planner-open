import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { ROLE_LABELS, type MemberRole } from "@/lib/types";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import { SubmitButton } from "@/components/submit-button";
import { InviteMemberForm } from "../invite-member-form";
import { changeRole, removeMember } from "../actions";
import { deleteGroup, leaveGroup, renameGroup } from "../../actions";

type RouteParams = { params: Promise<{ groupId: string }> };

export async function generateMetadata({
  params,
}: RouteParams): Promise<Metadata> {
  const { groupId } = await params;
  const { supabase } = await requireUser();
  const { data } = await supabase
    .from("groups")
    .select("name")
    .eq("id", groupId)
    .maybeSingle();
  return { title: data?.name ? `${data.name} · 設定` : "群組設定" };
}

type MemberRow = {
  id: string;
  user_id: string;
  role: MemberRole;
  joined_at: string;
  profile: {
    id: string;
    email: string | null;
    full_name: string | null;
    avatar_url: string | null;
  } | null;
};

export default async function GroupSettingsPage({ params }: RouteParams) {
  const { groupId } = await params;
  const { supabase, user } = await requireUser();

  const { data: group } = await supabase
    .from("groups")
    .select("id, name, created_by")
    .eq("id", groupId)
    .maybeSingle();

  if (!group) notFound();

  const { data: memberData } = await supabase
    .from("group_members")
    .select(
      "id, user_id, role, joined_at, profile:profiles(id, email, full_name, avatar_url)",
    )
    .eq("group_id", groupId)
    .order("joined_at", { ascending: true })
    .returns<MemberRow[]>();

  const members = memberData ?? [];
  const isAdmin = members.some(
    (m) => m.user_id === user.id && m.role === "admin",
  );
  const adminCount = members.filter((m) => m.role === "admin").length;

  return (
    <div className="space-y-9">
      <div>
        <Link
          href={`/groups/${group.id}?view=list`}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-ink-faint transition hover:text-ink-soft"
        >
          <ArrowLeft className="size-4" />
          {group.name}
        </Link>
        <div className="mt-3 tide-eyebrow">Group settings</div>
        <h1 className="mt-2 text-3xl font-bold tracking-tight text-ink">
          群組設定
        </h1>
      </div>

      {/* 更名 / 刪除 */}
      {isAdmin ? (
        <section className="tide-card space-y-3 p-5">
          <form
            action={renameGroup}
            className="flex flex-col gap-2.5 sm:flex-row"
          >
            <input type="hidden" name="groupId" value={group.id} />
            <input
              type="text"
              name="name"
              required
              maxLength={60}
              defaultValue={group.name}
              className="tide-field"
            />
            <SubmitButton className="tide-btn-ghost shrink-0" pendingLabel="更名中…">
              更名
            </SubmitButton>
          </form>
          <form action={deleteGroup} className="border-t border-line pt-3">
            <input type="hidden" name="groupId" value={group.id} />
            <ConfirmSubmitButton
              confirmMessage={`確定刪除群組「${group.name}」？底下所有行程、行程項目、支出都會一起刪除，無法復原。`}
              className="rounded-[999px] px-3 py-1.5 text-sm font-bold transition hover:brightness-95"
              style={{ color: "var(--danger)" }}
            >
              刪除整個群組
            </ConfirmSubmitButton>
          </form>
        </section>
      ) : (
        <p className="text-sm text-ink-faint">只有管理員能更名或刪除群組。</p>
      )}

      {/* 成員 */}
      <section className="space-y-3">
        <h2 className="flex items-baseline gap-2 text-xl font-bold text-ink">
          成員{" "}
          <span className="text-sm font-bold text-ink-faint">
            {members.length}
          </span>
        </h2>

        {isAdmin && <InviteMemberForm groupId={group.id} />}

        <ul className="tide-card divide-y divide-line overflow-hidden !p-0">
          {members.map((m) => {
            const name =
              m.profile?.full_name || m.profile?.email || "（未知使用者）";
            const isSelf = m.user_id === user.id;
            const lastAdmin = m.role === "admin" && adminCount === 1;
            return (
              <li
                key={m.id}
                className="flex flex-wrap items-center gap-3 px-5 py-3.5"
              >
                <span
                  className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-sm font-bold text-white"
                  style={{
                    backgroundImage: "linear-gradient(140deg,#7fe7d6,#12a5a0)",
                  }}
                >
                  {m.profile?.avatar_url ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={m.profile.avatar_url}
                      alt=""
                      className="size-full object-cover"
                    />
                  ) : (
                    name.slice(0, 1).toUpperCase()
                  )}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-bold text-ink">
                    {name}
                    {isSelf && (
                      <span className="ml-1 text-xs font-medium text-ink-faint">
                        （你）
                      </span>
                    )}
                  </span>
                  {m.profile?.email && m.profile.full_name && (
                    <span className="block truncate text-xs text-ink-faint">
                      {m.profile.email}
                    </span>
                  )}
                </span>

                {isAdmin && !lastAdmin ? (
                  <form action={changeRole} className="flex items-center gap-1.5">
                    <input type="hidden" name="groupId" value={group.id} />
                    <input type="hidden" name="userId" value={m.user_id} />
                    <select
                      name="role"
                      defaultValue={m.role}
                      className="rounded-[999px] border border-line bg-surface px-3 py-1.5 text-xs font-bold text-ink-soft"
                    >
                      <option value="member">成員</option>
                      <option value="admin">管理員</option>
                    </select>
                    <SubmitButton
                      className="inline-flex items-center gap-1 rounded-[999px] border border-line px-3 py-1.5 text-xs font-bold text-ink-faint transition hover:border-brand hover:text-brand"
                    >
                      更新
                    </SubmitButton>
                  </form>
                ) : (
                  <span
                    className="rounded-[999px] px-2.5 py-1 text-xs font-bold"
                    style={{
                      background: "var(--brand-tint)",
                      color: "var(--brand-deep)",
                    }}
                  >
                    {ROLE_LABELS[m.role]}
                  </span>
                )}

                {(isSelf || (isAdmin && !isSelf)) && !lastAdmin && (
                  <form action={isSelf ? leaveGroup : removeMember}>
                    <input type="hidden" name="groupId" value={group.id} />
                    {!isSelf && (
                      <input type="hidden" name="userId" value={m.user_id} />
                    )}
                    <ConfirmSubmitButton
                      confirmMessage={
                        isSelf
                          ? `確定退出群組「${group.name}」？`
                          : `確定把「${name}」移出群組？`
                      }
                      className="rounded-[999px] px-2.5 py-1 text-xs font-bold transition hover:brightness-95"
                      style={{ color: "var(--danger)" }}
                    >
                      {isSelf ? "退出" : "移除"}
                    </ConfirmSubmitButton>
                  </form>
                )}
              </li>
            );
          })}
        </ul>
      </section>
    </div>
  );
}
