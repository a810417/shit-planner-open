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

  const { error } = await supabase.from("trip_member_schedules").upsert({
    trip_id: tripId,
    user_id: user.id,
    start_date: start,
    end_date: end,
    arrive_at: arriveAt,
    leave_at: leaveAt,
    updated_at: now,
  });
  if (error) {
    return {
      error: error.message.includes("trip_range_too_long")
        ? "加上你的日期後，整趟會超過 90 天，請檢查年份和月份。"
        : "儲存失敗，請再試一次。",
    };
  }
  refresh(tripId);
  return { ok: "已儲存你的日期與航班。" };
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
