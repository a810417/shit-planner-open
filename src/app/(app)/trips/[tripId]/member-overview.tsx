"use client";

import { useState, useTransition } from "react";
import { isPresent, type TripMember } from "@/lib/trip-members";
import { fitTripToMembers } from "./schedule-actions";

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

/** 名字縮寫的小圓標；顏色分不清楚時還有字可以認 */
export function MemberBadge({ member, note }: { member: TripMember; note?: string }) {
  return (
    <span
      title={`${member.name}${note ? ` ${note}` : ""}`}
      className="relative inline-flex items-center gap-1 rounded-[999px] px-1.5 py-0.5 text-[10px] font-bold text-white"
      style={{ background: member.color }}
    >
      {member.short}
      {note && <span className="font-medium">{note}</span>}
      <span className="sr-only">（{member.name}）</span>
    </span>
  );
}

/** 一整排顏色：在場的人平均分段 */
export function memberStripes(members: TripMember[]): string | undefined {
  if (members.length === 0) return undefined;
  const step = 100 / members.length;
  return `linear-gradient(90deg, ${members
    .map((m, i) => `${m.color} ${(i * step).toFixed(2)}% ${((i + 1) * step).toFixed(2)}%`)
    .join(", ")})`;
}

/** 當天在場的人，當天抵達 / 離開的附上時間 */
export function DayMembers({ date, members }: { date: string; members: TripMember[] }) {
  const here = members.filter((m) => isPresent(m, date));
  const missing = members.filter((m) => !m.schedule).length;
  const noteOf = (m: TripMember) => {
    const s = m.schedule!;
    const parts: string[] = [];
    if (s.arriveAt?.startsWith(date)) parts.push(`${s.arriveAt.slice(11)} 到`);
    if (s.leaveAt?.startsWith(date)) parts.push(`${s.leaveAt.slice(11)} 走`);
    return parts.join(" ") || undefined;
  };
  return (
    <p className="flex flex-wrap items-center gap-1" aria-label="這天在場的人">
      {here.map((m) => (
        <MemberBadge key={m.id} member={m} note={noteOf(m)} />
      ))}
      {here.length === 0 && missing === 0 && (
        <span className="text-[11px] font-bold text-ink-faint">這天沒有人在</span>
      )}
      {missing > 0 && (
        <span className="text-[11px] font-medium text-ink-faint">{missing} 人未填日期</span>
      )}
    </p>
  );
}

/** 整趟總覽：每個人一條，看得出誰哪天到哪天 */
export function MemberOverview({
  tripId,
  members,
  tripDays,
}: {
  tripId: string;
  members: TripMember[];
  tripDays: string[];
}) {
  const filled = members.filter((m) => m.schedule);
  if (tripDays.length === 0) return null;

  const total = tripDays.length;
  const step = Math.ceil(total / 7);

  return (
    <div className="space-y-2" aria-label="每個人的日期">
      <div className="flex text-[10px] font-bold text-ink-faint">
        <span className="w-1/4 shrink-0" />
        <div className="relative h-4 flex-1">
          {tripDays.map((d, i) =>
            i % step === 0 ? (
              <span key={d} className="absolute" style={{ left: `${(i / total) * 100}%` }}>
                {md(d)}
              </span>
            ) : null,
          )}
        </div>
      </div>
      <ul className="space-y-1.5">
        {members.map((m) => {
          const s = m.schedule;
          const from = s ? tripDays.indexOf(s.start) : 0;
          const to = s ? tripDays.indexOf(s.end) : total - 1;
          return (
            <li key={m.id} className="flex items-center text-xs">
              <span className="flex w-1/4 shrink-0 items-center gap-1 pr-2">
                <MemberBadge member={m} />
                <span className="truncate font-bold text-ink-soft">{m.isMe ? "我" : m.name}</span>
              </span>
              <div className="relative h-5 flex-1 rounded-[999px]" style={{ background: "var(--surface-3)" }}>
                {s && from >= 0 && to >= 0 ? (
                  <span
                    className="absolute inset-y-0 flex items-center justify-center overflow-hidden rounded-[999px] text-[10px] font-bold whitespace-nowrap text-white"
                    style={{
                      left: `${(from / total) * 100}%`,
                      width: `${((to - from + 1) / total) * 100}%`,
                      background: m.color,
                    }}
                  >
                    {(to - from + 1) / total >= 0.3 ? `${md(s.start)}–${md(s.end)}` : ""}
                    <span className="sr-only">
                      {m.name} {s.start} 到 {s.end}
                    </span>
                  </span>
                ) : (
                  <span className="absolute inset-0 flex items-center justify-center rounded-[999px] border border-dashed border-line text-[10px] font-medium text-ink-faint">
                    未填
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {filled.length < members.length && (
        <p className="text-[11px] font-medium text-ink-faint">
          還有 {members.length - filled.length} 人沒填，先當作全程參加
        </p>
      )}
      <FitDates tripId={tripId} members={members} tripDays={tripDays} />
    </div>
  );
}

/** 大家都填了，頭尾卻有沒人在的日子 → 提供一鍵縮短（一個人的行程也適用） */
export function FitDates({
  tripId,
  members,
  tripDays,
}: {
  tripId: string;
  members: TripMember[];
  tripDays: string[];
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  if (tripDays.length === 0 || members.some((m) => !m.schedule)) return null;

  const empty = tripDays.filter((d) => !members.some((m) => isPresent(m, d)));
  // 夾在中間的空檔縮不掉
  if (!empty.includes(tripDays[0]) && !empty.includes(tripDays[tripDays.length - 1])) return null;
  return (
    <div className="text-xs font-medium text-ink-faint">
      <span>
        整趟目前是 {md(tripDays[0])}–{md(tripDays[tripDays.length - 1])}，其中 {empty.length} 天沒有人在
      </span>
      <button
        type="button"
        disabled={pending}
        onClick={() => start(async () => setError((await fitTripToMembers(tripId)).error ?? null))}
        className="ml-2 font-bold text-brand hover:underline disabled:opacity-60"
      >
        {pending ? "調整中…" : members.length > 1 ? "縮成剛好涵蓋大家" : "改成我的日期"}
      </button>
      {error && (
        <p role="alert" className="font-bold" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      )}
    </div>
  );
}
