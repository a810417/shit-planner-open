import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft, Settings } from "lucide-react";
import { requireUser } from "@/lib/auth";
import { Collapsible } from "@/components/collapsible";
import { CreateTripForm } from "./create-trip-form";
import { TripListRow, type TripListItem } from "./trip-list-row";
import { ScrollIntoCreateForm } from "./scroll-into-create-form";

type RouteParams = {
  params: Promise<{ groupId: string }>;
  searchParams: Promise<{ view?: string; prefillDestination?: string }>;
};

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
  return { title: data?.name ?? "群組" };
}

export default async function GroupDetailPage({
  params,
  searchParams,
}: RouteParams) {
  const { groupId } = await params;
  const { view, prefillDestination } = await searchParams;
  const { supabase } = await requireUser();

  const { data: group } = await supabase
    .from("groups")
    .select("id, name")
    .eq("id", groupId)
    .maybeSingle();

  if (!group) notFound();

  const { data: tripData } = await supabase
    .from("trips")
    .select("*")
    .eq("group_id", groupId)
    .order("start_date", { ascending: true, nullsFirst: false })
    .returns<TripListItem[]>();

  // select("*") 是為了相容還沒有 currency 欄的資料庫；只把清單需要的欄位傳給畫面
  const trips = (tripData ?? []).map((t) => ({
    id: t.id,
    destination: t.destination,
    start_date: t.start_date,
    end_date: t.end_date,
    currency: t.currency,
  }));

  // 只有一趟行程時，點進群組就直接進那趟行程編排，少一層。
  // 從行程 / 設定頁按返回時帶 ?view=list，這時就正常顯示清單、不再跳轉；
  // 從探索首頁帶著 prefillDestination 過來時也不跳轉，讓使用者看得到建立行程表單。
  if (trips.length === 1 && view !== "list" && !prefillDestination) {
    redirect(`/trips/${trips[0].id}`);
  }

  return (
    <div className="space-y-7">
      <div>
        <Link
          href="/groups"
          className="inline-flex items-center gap-1.5 text-sm font-bold text-ink-faint transition hover:text-ink-soft"
        >
          <ArrowLeft className="size-4" />
          我的群組
        </Link>

        <div className="mt-3 flex items-start justify-between gap-3">
          <div>
            <div className="tide-eyebrow">Group</div>
            <h1 className="mt-1 text-3xl font-bold tracking-tight text-ink">
              {group.name}
            </h1>
          </div>
          <Link
            href={`/groups/${group.id}/settings`}
            className="tide-btn-ghost !px-3 !py-2 text-xs"
          >
            <Settings className="size-4" />
            <span className="hidden sm:inline">群組設定</span>
          </Link>
        </div>
      </div>

      <section className="space-y-3">
        <h2 className="flex items-baseline gap-2 text-xl font-bold text-ink">
          行程{" "}
          <span className="text-sm font-bold text-ink-faint">{trips.length}</span>
        </h2>

        {trips.length === 0 ? (
          <p className="rounded-[28px] border border-dashed border-line px-4 py-10 text-center text-sm text-ink-faint">
            這個群組還沒有行程，從下面建一個開始排。
          </p>
        ) : (
          <ul className="space-y-3">
            {trips.map((t) => (
              <TripListRow key={t.id} groupId={group.id} trip={t} />
            ))}
          </ul>
        )}

        <Collapsible
          id="create-trip-form"
          title="＋ 建立新行程"
          defaultOpen={trips.length === 0 || Boolean(prefillDestination)}
        >
          {prefillDestination && <ScrollIntoCreateForm />}
          <CreateTripForm
            groupId={group.id}
            prefillDestination={prefillDestination}
          />
        </Collapsible>
      </section>
    </div>
  );
}
