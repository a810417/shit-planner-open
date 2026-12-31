import Link from "next/link";
import { DateOrderGuard } from "@/components/date-order-guard";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { ArrowLeft, CalendarRange, MapPin } from "lucide-react";
import { requireUser } from "@/lib/auth";
import type { Accommodation, Expense, ItineraryItem } from "@/lib/types";
import { normalizeFlightInfo } from "@/lib/types";
import { CURRENCY_OPTIONS } from "@/lib/money";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import { Collapsible } from "@/components/collapsible";
import { SubmitButton } from "@/components/submit-button";
import { updateTripBasics, deleteTrip } from "./actions";
import { ItineraryBoard } from "./itinerary-board";
import { GeneratePanel } from "./generate-panel";
import { ClearRangePanel } from "./clear-range-panel";
import { RegionTransportPanel } from "./region-transport-panel";
import { ChainPanel } from "./chain-panel";
import { MyTravelForm, StaysForm } from "./trip-logistics-form";
import { ClaimFlightButton } from "./claim-flight-button";
import { MemberOverview } from "./member-overview";
import { RefreshOnFocus } from "@/components/refresh-on-focus";
import { buildTripMembers } from "@/lib/trip-members";
import { FlightProgress } from "./flight-progress";
import { DestinationHero } from "./destination-hero";
import { getPunchlinesForDestination } from "@/lib/spots/punchlines";
import { ThemeExplorer } from "./theme-explorer";
import { TripMap } from "./trip-map";
import { ExpensesPanel } from "./expenses-panel";
import { SharePanel } from "./share-panel";

type RouteParams = { params: Promise<{ tripId: string }> };

type TripRecord = {
  id: string;
  group_id: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  flight_info: unknown;
  accommodation_info: Accommodation[] | null;
  currency: string | null;
  group: { id: string; name: string } | null;
};

export async function generateMetadata({
  params,
}: RouteParams): Promise<Metadata> {
  const { tripId } = await params;
  const { supabase } = await requireUser();
  const { data } = await supabase
    .from("trips")
    .select("destination")
    .eq("id", tripId)
    .maybeSingle();
  return { title: data?.destination ? `${data.destination} 行程` : "行程" };
}

/** 依起訖日期列出每一天（含頭尾）；沒設或範圍異常就回空陣列 */
function buildTripDays(start: string | null, end: string | null): string[] {
  if (!start || !end) return [];
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return [];
  const days: string[] = [];
  for (
    let d = new Date(s);
    d <= e && days.length < 90;
    d.setUTCDate(d.getUTCDate() + 1)
  ) {
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

const fieldClass = "tide-field !rounded-[14px] !py-2 !text-sm";

function formatDateRange(start: string | null, end: string | null): string {
  if (start && end) return `${start} → ${end}`;
  if (start || end) return (start ?? end) as string;
  return "尚未設定日期";
}

type MemberRow = {
  user_id: string;
  profile: { id: string; email: string | null; full_name: string | null } | null;
};

export default async function TripDetailPage({ params }: RouteParams) {
  const { tripId } = await params;
  const { supabase, user } = await requireUser();

  // currency 欄需要 migration 0006；還沒跑時退回不含它的查詢，畫面照常（金額當 TWD）。
  const baseCols =
    "id, group_id, destination, start_date, end_date, flight_info, accommodation_info, group:groups(id, name)";
  let trip: TripRecord | null = null;
  {
    const withCur = await supabase
      .from("trips")
      .select(`${baseCols}, currency`)
      .eq("id", tripId)
      .maybeSingle<TripRecord>();
    if (withCur.error) {
      const fallback = await supabase
        .from("trips")
        .select(baseCols)
        .eq("id", tripId)
        .maybeSingle<TripRecord>();
      trip = fallback.data ? { ...fallback.data, currency: null } : null;
    } else {
      trip = withCur.data;
    }
  }

  if (!trip) notFound();

  // 分享連結（migration 0014；還沒跑時查詢會失敗 → 當作沒開分享）
  const { data: shareRow } = await supabase
    .from("trips")
    .select("share_token")
    .eq("id", trip.id)
    .maybeSingle<{ share_token: string | null }>();
  const shareToken = shareRow?.share_token ?? null;

  // 文案（docs/punchline.txt）：這個目的地有的話，壓在代表圖上跟著輪播
  const punchlines = await getPunchlinesForDestination(trip.destination);

  const [
    { data: itemData },
    { data: memberData },
    { data: expenseData },
    { data: prefData },
    { data: scheduleData },
    { data: myFlight },
  ] = await Promise.all([
    supabase
      .from("itinerary_items")
      .select("*")
      .eq("trip_id", tripId)
      .order("date", { ascending: true, nullsFirst: true })
      .order("sort_order", { ascending: true })
      .returns<ItineraryItem[]>(),
    supabase
      .from("group_members")
      .select("user_id, profile:profiles(id, email, full_name)")
      .eq("group_id", trip.group_id)
      .order("joined_at", { ascending: true })
      .returns<MemberRow[]>(),
    supabase
      .from("expenses")
      .select("*")
      .eq("trip_id", tripId)
      .order("created_at", { ascending: false })
      .returns<Expense[]>(),
    supabase
      .from("trip_place_prefs")
      .select("place_id, action")
      .eq("trip_id", tripId)
      .returns<{ place_id: string; action: "pin" | "exclude" | "bump" }[]>(),
    supabase
      .from("trip_member_schedules")
      .select("user_id, start_date, end_date, arrive_at, leave_at")
      .eq("trip_id", tripId),
    supabase
      .from("trip_member_flights")
      .select("flight_info")
      .eq("trip_id", tripId)
      .eq("user_id", user.id)
      .maybeSingle(),
  ]);

  const placePrefs: Record<string, "pin" | "exclude" | "bump"> =
    Object.fromEntries((prefData ?? []).map((p) => [p.place_id, p.action]));

  const items = itemData ?? [];
  const expenses = expenseData ?? [];
  const members = (memberData ?? []).map((m) => ({
    id: m.user_id,
    name: m.profile?.full_name || m.profile?.email || "成員",
  }));
  // accommodation_info 的 DB 預設是 '{}'（物件），程式當陣列用，這裡統一正規化。
  const accommodations: Accommodation[] = Array.isArray(trip.accommodation_info)
    ? trip.accommodation_info
    : [];
  const tripDays = buildTripDays(trip.start_date, trip.end_date);
  const tripMembers = buildTripMembers(members, scheduleData ?? [], user.id);
  const mySchedule = tripMembers.find((m) => m.isMe)?.schedule ?? null;
  const flightInfo = normalizeFlightInfo(myFlight?.flight_info);
  // 舊行程共用的航班：還沒有人認領、自己也還沒填過才顯示
  const oldFlight = normalizeFlightInfo(trip.flight_info);
  const oldLegs = [...oldFlight.outbound, ...oldFlight.inbound];
  const claimable = !myFlight && oldLegs.length > 0;

  return (
    <div className="space-y-9">
      <RefreshOnFocus />
      <div>
        <Link
          href={`/groups/${trip.group_id}?view=list`}
          className="inline-flex items-center gap-1.5 text-sm font-bold text-ink-faint transition hover:text-ink-soft"
        >
          <ArrowLeft className="size-4" />
          {trip.group?.name ?? "回群組"}
        </Link>

        <h1 className="mt-2 flex items-center gap-2.5 text-3xl font-bold tracking-tight text-ink">
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-[12px]"
            style={{ background: "var(--blue-tint)", color: "var(--blue)" }}
          >
            <MapPin className="size-4" />
          </span>
          {trip.destination}
        </h1>
      </div>

      {/* 目的地代表圖輪播 */}
      <DestinationHero
        key={`hero:${trip.destination}`}
        destination={trip.destination}
        punchlines={punchlines}
      />

      {/* 主題挑景點 */}
      <ThemeExplorer
        key={`themes:${trip.destination}`}
        tripId={trip.id}
        destination={trip.destination}
      />

      {/* 行程資料（收合，點開才設定目的地 / 日期） */}
      <Collapsible
        title="行程資料"
        subtitle={`${trip.destination} · ${formatDateRange(
          trip.start_date,
          trip.end_date,
        )}`}
      >
        <form action={updateTripBasics} className="space-y-3">
          <input type="hidden" name="tripId" value={trip.id} />
          <label className="block text-xs font-bold text-ink-faint">
            目的地
            <input
              type="text"
              name="destination"
              required
              defaultValue={trip.destination}
              className={fieldClass}
            />
          </label>
          <div className="flex flex-col gap-2.5 sm:flex-row">
            <label className="flex-1 text-xs font-bold text-ink-faint">
              <span className="flex items-center gap-1">
                <CalendarRange className="size-3.5" /> 開始日期
              </span>
              <input
                type="date"
                name="startDate"
                defaultValue={trip.start_date ?? ""}
                className={fieldClass}
              />
            </label>
            <label className="flex-1 text-xs font-bold text-ink-faint">
              <span className="flex items-center gap-1">
                <CalendarRange className="size-3.5" /> 結束日期
              </span>
              <input
                type="date"
                name="endDate"
                defaultValue={trip.end_date ?? ""}
                className={fieldClass}
              />
                <DateOrderGuard />
            </label>
          </div>
          {tripMembers.some((m) => m.schedule) && (
            <p className="text-[11px] font-medium text-ink-faint">
              團員填的日期會自動包含在內，不會被這裡縮掉
            </p>
          )}
          <label className="block text-xs font-bold text-ink-faint">
            幣別（行程內金額的計價單位）
            <select
              name="currency"
              defaultValue={trip.currency ?? "TWD"}
              className={fieldClass}
            >
              {CURRENCY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
          </label>
          <SubmitButton className="tide-btn !px-4 !py-2 !text-xs" pendingLabel="儲存中…">
            儲存
          </SubmitButton>
        </form>

        <form
          action={deleteTrip}
          className="mt-4 border-t border-line pt-3 text-right"
        >
          <input type="hidden" name="tripId" value={trip.id} />
          <input type="hidden" name="groupId" value={trip.group_id} />
          <ConfirmSubmitButton
            confirmMessage={`確定刪除「${trip.destination}」整個行程？所有行程項目與支出都會一起刪除，無法復原。`}
            className="text-xs font-bold underline-offset-2 transition hover:underline"
            style={{ color: "var(--ink-faint)" }}
          >
            刪除此行程
          </ConfirmSubmitButton>
        </form>
      </Collapsible>

      {/* 分享行程：產生純預覽連結給沒加入群組的人看 */}
      <Collapsible title="分享行程">
        <SharePanel tripId={trip.id} initialToken={shareToken} />
      </Collapsible>

      {/* 誰哪天到哪天 */}
      {members.length > 1 && (
        <section className="space-y-3">
          <h2 className="text-xl font-bold text-ink">誰哪天在 · WHO</h2>
          <div className="tide-card p-4">
            <MemberOverview tripId={trip.id} members={tripMembers} tripDays={tripDays} />
          </div>
        </section>
      )}

      {/* 每個人填自己的 */}
      <Collapsible
        title="我的日期與航班"
        subtitle={
          mySchedule ? formatDateRange(mySchedule.start, mySchedule.end) : "還沒填"
        }
      >
        {claimable && (
          <ClaimFlightButton
            tripId={trip.id}
            summary={[
              oldLegs[0].departAt?.slice(5, 10).replace("-", "/"),
              `${oldLegs[0].departAirport ?? "?"} → ${oldLegs[0].arriveAirport ?? "?"}`,
            ]
              .filter(Boolean)
              .join(" ")}
          />
        )}
        <MyTravelForm
          key={myFlight ? "mine" : "empty"}
          tripId={trip.id}
          flightInfo={flightInfo}
          schedule={mySchedule}
          tripStart={trip.start_date}
          tripEnd={trip.end_date}
          destination={trip.destination}
        />
        <FlightProgress flightInfo={flightInfo} />
      </Collapsible>

      <Collapsible title="住宿">
        <StaysForm tripId={trip.id} accommodationInfo={accommodations} />
      </Collapsible>

      {/* 逐日行程 */}
      <section className="space-y-3">
        <h2 className="text-xl font-bold text-ink">逐日行程 · ITINERARY</h2>
        <GeneratePanel
          tripId={trip.id}
          hasDates={Boolean(trip.start_date && trip.end_date)}
          tripDays={tripDays}
        />
        <ClearRangePanel tripId={trip.id} tripDays={tripDays} />
        <RegionTransportPanel
          tripId={trip.id}
          tripDestination={trip.destination}
          tripDays={tripDays}
        />
        <ChainPanel tripId={trip.id} destination={trip.destination} endDate={trip.end_date} />
        <p className="text-xs font-medium text-ink-faint">
          拖曳左側握把可調整順序；多日檢視可跨天拖，或用項目上的「移到」下拉換天。
        </p>
        <ItineraryBoard
          tripId={trip.id}
          items={items}
          tripDays={tripDays}
          placePrefs={placePrefs}
          currency={trip.currency ?? "TWD"}
          members={members.length > 1 ? tripMembers : undefined}
          myFlight={flightInfo}
        />
      </section>

      {/* 地圖與路線 */}
      <section className="space-y-3">
        <h2 className="text-xl font-bold text-ink">地圖與當日路線 · ROUTE</h2>
        <TripMap
          items={items}
          accommodations={accommodations}
          tripDays={tripDays}
        />
      </section>

      {/* 費用分帳 */}
      <section className="space-y-3">
        <h2 className="text-xl font-bold text-ink">費用分帳 · SPLIT</h2>
        <ExpensesPanel
          tripId={trip.id}
          members={members}
          expenses={expenses}
          currentUserId={user.id}
          currency={trip.currency ?? "TWD"}
        />
      </section>
    </div>
  );
}
