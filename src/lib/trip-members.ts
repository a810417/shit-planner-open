/**
 * 每個人自己的日期（migration 0016）→ 每天誰在、整團幾點能開始 / 要結束。
 * 純函式，前後端共用。
 */

import type { FlightInfo } from "@/lib/types";

/** 12 種代表色：白字放上去對比都夠；超過 12 人會循環，靠名字縮寫分辨 */
export const MEMBER_COLORS = [
  "#1d4ed8", "#c2410c", "#15803d", "#be185d", "#6d28d9", "#0e7490",
  "#a16207", "#b91c1c", "#4d7c0f", "#475569", "#a21caf", "#78350f",
];

export type TripMember = {
  id: string;
  name: string;
  /** 1–2 個字的縮寫，同團不重複 */
  short: string;
  color: string;
  isMe: boolean;
  /** 還沒填日期 = null */
  schedule: MemberSchedule | null;
};

export type MemberSchedule = {
  start: string;
  end: string;
  /** 當地時間 YYYY-MM-DDTHH:mm */
  arriveAt: string | null;
  leaveAt: string | null;
};

/** 名字縮寫：中文取名字後兩字、英文取字首；撞到就換別的取法，再撞就加編號 */
function shortNames(names: string[]): string[] {
  const clean = names.map((n) => n.split("@")[0].trim() || "?");
  const candidates = (n: string): string[] => {
    const chars = [...n];
    const words = n.split(/[\s._-]+/).filter(Boolean);
    const initials = words.length > 1 ? [...words[0]][0] + [...words[1]][0] : "";
    if (/^[\u3400-\u9fff]{2,}$/.test(n)) {
      return [chars.slice(-2).join(""), chars.slice(0, 2).join(""), n.slice(0, 3)];
    }
    return [chars[0], initials, chars.slice(0, 2).join(""), chars[0] + (chars[chars.length - 1] ?? "")]
      .filter(Boolean)
      .map((s) => s.toUpperCase());
  };
  const used = new Set<string>();
  return clean.map((n) => {
    let s = candidates(n).find((c) => !used.has(c));
    for (let i = 2; !s; i++) {
      const c = `${[...n][0].toUpperCase()}${i}`;
      if (!used.has(c)) s = c;
    }
    used.add(s);
    return s;
  });
}

/** members 要依加入群組的順序給，顏色才會固定 */
export function buildTripMembers(
  members: { id: string; name: string }[],
  schedules: {
    user_id: string;
    start_date: string;
    end_date: string;
    arrive_at: string | null;
    leave_at: string | null;
  }[],
  myId: string,
): TripMember[] {
  const byId = new Map(schedules.map((s) => [s.user_id, s]));
  const shorts = shortNames(members.map((m) => m.name));
  return members.map((m, i) => {
    const s = byId.get(m.id);
    return {
      id: m.id,
      name: m.name,
      short: shorts[i],
      color: MEMBER_COLORS[i % MEMBER_COLORS.length],
      isMe: m.id === myId,
      schedule: s
        ? {
            start: s.start_date,
            end: s.end_date,
            arriveAt: s.arrive_at?.slice(0, 16) ?? null,
            leaveAt: s.leave_at?.slice(0, 16) ?? null,
          }
        : null,
    };
  });
}

export const isPresent = (m: TripMember, date: string): boolean =>
  m.schedule != null && date >= m.schedule.start && date <= m.schedule.end;

export type DayWindow = {
  /** 當天最早 / 最晚能排的分鐘數；null = 不限制 */
  start: number | null;
  end: number | null;
  /** 在場的人今天全部離開 */
  allLeave: boolean;
  /** 在場的人明天一早全部要離開 */
  earlyLeaveNext: boolean;
};

const minuteOf = (dt: string) => Number(dt.slice(11, 13)) * 60 + Number(dt.slice(14, 16));

/**
 * 每天整團可以排的時間：最早到的人能開始 → 最晚走的人要離開。
 * 回傳 null = 那天沒有人在（全部人都填了日期才會這樣判斷）；
 * 不在 Map 裡 = 沒有人填到那天，照一般整天排。
 */
export function groupDayWindows(
  schedules: (MemberSchedule | null)[],
  dates: string[],
  buffers: { arrive: number; leave: number; earlyBefore: number },
): Map<string, DayWindow | null> {
  const filled = schedules.filter((s): s is MemberSchedule => s != null);
  const allFilled = filled.length === schedules.length;
  const out = new Map<string, DayWindow | null>();
  if (filled.length === 0) return out;

  for (const [i, date] of dates.entries()) {
    const windows = filled
      .filter((s) => date >= s.start && date <= s.end)
      // 還在飛 / 已經離開的那天不算在場
      .filter((s) => !(s.arriveAt && s.arriveAt.slice(0, 10) > date))
      .filter((s) => !(s.leaveAt && s.leaveAt.slice(0, 10) < date))
      .map((s) => ({
        start: s.arriveAt?.startsWith(date) ? minuteOf(s.arriveAt) + buffers.arrive : null,
        end: s.leaveAt?.startsWith(date) ? minuteOf(s.leaveAt) - buffers.leave : null,
        earlyNext:
          dates[i + 1] != null &&
          Boolean(s.leaveAt?.startsWith(dates[i + 1])) &&
          minuteOf(s.leaveAt!) < buffers.earlyBefore,
      }));
    if (windows.length === 0) {
      if (allFilled) out.set(date, null);
      continue;
    }
    // 只要有一個人不受限，整團就不受限
    out.set(date, {
      start: windows.some((w) => w.start == null) ? null : Math.min(...windows.map((w) => w.start!)),
      end: windows.some((w) => w.end == null) ? null : Math.max(...windows.map((w) => w.end!)),
      allLeave: windows.every((w) => w.end != null),
      earlyLeaveNext: windows.every((w) => w.earlyNext),
    });
  }
  return out;
}

/** 從航班推出自己的日期與抵達 / 離開時間；資料不足的欄位是 null */
export function scheduleFromFlight(f: FlightInfo): {
  start: string | null;
  end: string | null;
  arriveAt: string | null;
  leaveAt: string | null;
} {
  const dt = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? v.slice(0, 16) : null);
  const arriveAt = dt(f.outbound[f.outbound.length - 1]?.arriveAt);
  const leaveAt = dt(f.inbound[0]?.departAt);
  const from = f.planFrom === "origin" ? dt(f.outbound[0]?.departAt) : arriveAt;
  return {
    start: from?.slice(0, 10) ?? null,
    end: leaveAt?.slice(0, 10) ?? null,
    arriveAt,
    leaveAt,
  };
}

/** 前端送來的航班逐欄清洗（段數、長度、時間格式） */
export function cleanFlightInfo(f: FlightInfo): FlightInfo {
  const text = (v: unknown, max: number) =>
    typeof v === "string" && v.trim() ? v.trim().slice(0, max) : undefined;
  const time = (v: unknown) =>
    typeof v === "string" && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(v) ? v.slice(0, 16) : undefined;
  const legs = (list: FlightInfo["outbound"]) =>
    list.slice(0, 6).map((l) => ({
      airline: text(l.airline, 60),
      flightNo: text(l.flightNo, 12),
      departAirport: text(l.departAirport, 60),
      arriveAirport: text(l.arriveAirport, 60),
      departAt: time(l.departAt),
      arriveAt: time(l.arriveAt),
    }));
  return { outbound: legs(f.outbound), inbound: legs(f.inbound), planFrom: f.planFrom };
}
