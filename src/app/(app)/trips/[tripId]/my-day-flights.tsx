import { Plane } from "lucide-react";
import type { FlightInfo, FlightLeg } from "@/lib/types";

/** 起飛前多久到機場（國際線抓 2.5 小時，跟自動編排的預設一致） */
const CHECKIN_MIN = 150;

const time = (dt: string) => dt.slice(11, 16);

function minus(dt: string, min: number): string {
  return new Date(Date.parse(`${dt.slice(0, 16)}:00Z`) - min * 60000).toISOString().slice(0, 16);
}

/** 我自己當天的航班：只顯示在自己的畫面，不會寫進共用行程 */
export function MyDayFlights({ date, flightInfo }: { date: string; flightInfo: FlightInfo }) {
  const touches = (l: FlightLeg) => l.departAt?.startsWith(date) || l.arriveAt?.startsWith(date);
  const groups = [flightInfo.outbound, flightInfo.inbound]
    .map((legs) => ({ legs: legs.filter(touches), first: legs[0] }))
    .filter((g) => g.legs.length > 0);
  if (groups.length === 0) return null;

  return (
    <div className="space-y-1.5 rounded-[14px] border border-dashed border-line bg-surface px-3 py-2 text-xs">
      <p className="flex items-center gap-1 font-bold text-ink-soft">
        <Plane className="size-3.5" />
        我的航班
        <span className="font-medium text-ink-faint">只有你看得到</span>
      </p>
      {groups.map((g, i) => {
        const report =
          g.first?.departAt?.startsWith(date) && g.legs[0] === g.first
            ? minus(g.first.departAt, CHECKIN_MIN)
            : null;
        return (
          <div key={i} className="space-y-1">
            {report?.startsWith(date) && (
              <p className="text-ink-faint">建議 {time(report)} 前到機場</p>
            )}
            {g.legs.map((l, j) => (
              <p key={j} className="text-ink">
                <span className="inline-block">
                  {l.departAt ? time(l.departAt) : "?"} {l.departAirport ?? "?"}
                </span>
                <span className="px-1 text-ink-faint">→</span>
                <span className="inline-block">
                  {l.arriveAt ? time(l.arriveAt) : "?"} {l.arriveAirport ?? "?"}
                </span>
                {l.flightNo && <span className="ml-1.5 text-ink-faint">{l.flightNo}</span>}
              </p>
            ))}
          </div>
        );
      })}
    </div>
  );
}
