"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/auth";
import { cleanFlightInfo, scheduleFromFlight } from "@/lib/trip-members";
import { normalizeFlightInfo } from "@/lib/types";

/** 每個人自己的日期與航班（migration 0016）。只能改自己的，資料庫 RLS 也擋一層。 */

export type ScheduleState = { error?: string; ok?: string };

const isDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const isTime = (v: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);

function refresh(tripId: string) {
  revalidatePath(`/trips/${tripId}`);
  revalidatePath("/groups/[groupId]", "page");
}

export async function saveMySchedule(
  _prev: ScheduleState,
  fd: FormData,
): Promise<ScheduleState> {
  const { supabase, user } = await requireUser();
  const tripId = String(fd.get("tripId") ?? "");
  if (!tripId) return { error: "缺少行程資訊，請重新整理。" };

  let raw: unknown;
  try {
    raw = JSON.parse(String(fd.get("flightInfo") || "{}"));
  } catch {
    return { error: "航班資料格式有誤，請重新整理再試。" };
  }
  const flight = cleanFlightInfo(normalizeFlightInfo(raw));
  const derived = scheduleFromFlight(flight);

  // 沒填日期就用航班推算
  const start = String(fd.get("startDate") || derived.start || "");
  const end = String(fd.get("endDate") || derived.end || "");
  if (!isDate(start) || !isDate(end)) return { error: "請填寫你哪天到、哪天離開。" };
  if (end < start) return { error: "離開日期不能早於抵達日期。" };

  // 有航班就以航班時間為準，沒有才用手動填的時間（開車、搭火車的人）
  const manual = (key: string, date: string) => {
    const t = String(fd.get(key) ?? "");
    return isTime(t) ? `${date}T${t}` : null;
  };
  const arriveAt = derived.arriveAt ?? manual("arriveTime", start);
  const leaveAt = derived.leaveAt ?? manual("leaveTime", end);
  const inRange = (dt: string | null) =>
    !dt || (dt.slice(0, 10) >= start && dt.slice(0, 10) <= end);
  if (!inRange(arriveAt) || !inRange(leaveAt)) {
    return { error: "你的日期和航班時間對不起來，請檢查日期或航班。" };
  }
  if (arriveAt && leaveAt && leaveAt <= arriveAt) {
    return { error: "離開時間要晚於抵達時間。" };
  }

  // 航班先存：日期被擋下時，使用者填的航班不會不見
  const now = new Date().toISOString();
  const { error: flightErr } = await supabase.from("trip_member_flights").upsert({
    trip_id: tripId,
    user_id: user.id,
    flight_info: flight,
    updated_at: now,
  });
  if (flightErr) return { error: "儲存失敗，請再試一次。" };

  const saveDates = () =>
    supabase.from("trip_member_schedules").upsert({
      trip_id: tripId,
      user_id: user.id,
      start_date: start,
      end_date: end,
      arrive_at: arriveAt,
      leave_at: leaveAt,
      updated_at: now,
    });
  let { error } = await saveDates();
  if (
    error?.message.includes("trip_range_too_long") &&
    (await movePlaceholderDates(supabase, tripId, user.id, { start, end }))
  ) {
    ({ error } = await saveDates());
  }
  if (error) {
    return {
      error: error.message.includes("trip_range_too_long")
        ? "加上你的日期後，整趟會超過 90 天，請檢查年份和月份。"
        : "儲存失敗，請再試一次。",
    };
  }
  const note = await autoFit(supabase, tripId, { start, end });
  refresh(tripId);
  return { ok: `已儲存你的日期與航班。${note}` };
}

/** 整趟日期還只是暫定（沒有別人填、也沒排任何項目）→ 直接搬到我的日期，回傳有沒有搬 */
async function movePlaceholderDates(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  tripId: string,
  userId: string,
  mine: { start: string; end: string },
): Promise<boolean> {
  if ((Date.parse(mine.end) - Date.parse(mine.start)) / 86_400_000 >= 90) return false;
  const [others, items] = await Promise.all([
    supabase.from("trip_member_schedules").select("user_id").eq("trip_id", tripId).neq("user_id", userId),
    supabase.from("itinerary_items").select("id").eq("trip_id", tripId).not("date", "is", null).limit(1),
  ]);
  if (others.error || items.error || others.data.length > 0 || items.data.length > 0) return false;
  const { error } = await supabase
    .from("trips")
    .update({ start_date: mine.start, end_date: mine.end })
    .eq("id", tripId);
  return !error;
}

/**
 * 有人填了日期後，原本手動設的整趟日期如果只是暫定的，就改成剛好涵蓋大家：
 * 所有人都填了，或原本的日期跟剛填的完全對不上。會害已排的項目掉出範圍時不自動縮，只提醒。
 */
async function autoFit(
  supabase: Awaited<ReturnType<typeof requireUser>>["supabase"],
  tripId: string,
  mine: { start: string; end: string },
): Promise<string> {
  const { data: trip } = await supabase
    .from("trips")
    .select("group_id, start_date, end_date, plan_start, plan_end")
    .eq("id", tripId)
    .maybeSingle();
  if (!trip || (!trip.plan_start && !trip.plan_end)) return "";

  const [{ data: schedules }, { data: members }, { data: items }] = await Promise.all([
    supabase.from("trip_member_schedules").select("user_id, start_date, end_date").eq("trip_id", tripId),
    supabase.from("group_members").select("user_id").eq("group_id", trip.group_id),
    supabase.from("itinerary_items").select("date").eq("trip_id", tripId).not("date", "is", null),
  ]);
  if (!schedules?.length || !members || !items) return "";

  const from = schedules.map((s) => s.start_date as string).sort()[0];
  const to = schedules.map((s) => s.end_date as string).sort()[schedules.length - 1];
  if (trip.start_date === from && trip.end_date === to) return "";

  const planStart = (trip.plan_start ?? trip.plan_end) as string;
  const planEnd = (trip.plan_end ?? trip.plan_start) as string;
  const everyone = members.every((m) => schedules.some((s) => s.user_id === m.user_id));
  const unrelated = planEnd < mine.start || planStart > mine.end;
  if (!everyone && !unrelated) return "";

  const outside = items.filter((i) => i.date < from || i.date > to).length;
  if (outside > 0) {
    return `有 ${outside} 個項目排在 ${from} 到 ${to} 以外，所以整趟日期先沒有縮短。`;
  }
  const { error } = await supabase
    .from("trips")
    .update({ plan_start: null, plan_end: null })
    .eq("id", tripId);
  return error ? "" : `整趟日期改成 ${from} 到 ${to}。`;
}

/** 清掉自己的日期與航班（回到「未填」） */
export async function clearMySchedule(tripId: string): Promise<ScheduleState> {
  const { supabase, user } = await requireUser();
  const results = await Promise.all(
    (["trip_member_flights", "trip_member_schedules"] as const).map((t) =>
      supabase.from(t).delete().eq("trip_id", String(tripId)).eq("user_id", user.id),
    ),
  );
  if (results.some((r) => r.error)) return { error: "清除失敗，請再試一次。" };
  refresh(tripId);
  return { ok: "已清除。" };
}

/** 舊行程共用的那份航班：由本人認領，認領後只有自己看得到 */
export async function claimTripFlight(tripId: string): Promise<ScheduleState> {
  const { supabase } = await requireUser();
  const { data, error } = await supabase.rpc("claim_trip_flight", { p_trip: String(tripId) });
  if (error) return { error: "認領失敗，請再試一次。" };
  refresh(tripId);
  return data
    ? { ok: "已移到你的航班。" }
    : { error: "這份航班已經被認領，或你已經填過自己的航班了。" };
}

/** 把整趟日期縮成剛好涵蓋所有人（清掉手動設定的日期） */
export async function fitTripToMembers(tripId: string): Promise<ScheduleState> {
  const { supabase } = await requireUser();
  const { error } = await supabase
    .from("trips")
    .update({ plan_start: null, plan_end: null })
    .eq("id", String(tripId));
  if (error) return { error: "調整失敗，請再試一次。" };
  refresh(tripId);
  return {};
}
