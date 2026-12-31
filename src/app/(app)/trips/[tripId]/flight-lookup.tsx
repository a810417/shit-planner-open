"use client";

import { useState, useTransition } from "react";
import { Loader2, Plane, Search } from "lucide-react";
import type { FlightLeg } from "@/lib/types";
import type { FlightCandidate } from "@/lib/flights/types";
import { cn } from "@/lib/utils";
import { lookupFlightByNumber, lookupFlightsByAirport } from "./flight-actions";

const field = "tide-field !rounded-[14px] !py-2 !text-sm";

function candToLeg(c: FlightCandidate): Partial<FlightLeg> {
  return {
    airline: c.airline ?? c.airlineIata,
    flightNo: c.flightNo,
    departAirport: c.departAirport,
    arriveAirport: c.arriveAirport,
    departAt: c.departAt,
    arriveAt: c.arriveAt,
  };
}

export function FlightLookup({
  legLabel,
  direction,
  defaultDate,
  onPick,
}: {
  legLabel: string;
  /** 去程 = departure（從出發地飛出）；回程 = arrival（飛回出發地） */
  direction: "departure" | "arrival";
  /** 查詢日期的預設值（通常＝去程出發日）；使用者一旦自己改過就以他的為準 */
  defaultDate?: string;
  onPick: (leg: Partial<FlightLeg>) => void;
}) {
  const [mode, setMode] = useState<"number" | "airport">("number");
  const [code, setCode] = useState("");
  const [airport, setAirport] = useState("");
  const [date, setDate] = useState("");
  const [dateTouched, setDateTouched] = useState(false);
  const [rows, setRows] = useState<FlightCandidate[] | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  // 使用者沒手動改過就跟隨 defaultDate；改過之後用他填的
  const effDate = dateTouched ? date : defaultDate || date;

  function run() {
    setMsg(null);
    setRows(null);
    start(async () => {
      const res =
        mode === "number"
          ? await lookupFlightByNumber(code, effDate)
          : await lookupFlightsByAirport(airport, effDate, direction);
      if ("error" in res) {
        setMsg(res.error);
        return;
      }
      if (res.candidates.length === 0) {
        setMsg("查不到符合的航班，可以改用另一個方式，或直接手動填下方欄位。");
        return;
      }
      setRows(res.candidates);
    });
  }

  return (
    <div
      className="rounded-[16px] border border-line p-3"
      style={{ background: "var(--surface-3)" }}
    >
      <div className="mb-2 flex items-center gap-2">
        <Plane className="size-3.5" style={{ color: "var(--brand-deep)" }} />
        <span className="text-xs font-bold text-ink-soft">{legLabel}航班查詢</span>
        <div className="ml-auto inline-flex rounded-[999px] border border-line bg-surface p-0.5 text-[11px] font-bold">
          {(
            [
              ["number", "依航班號"],
              ["airport", "依機場"],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              onClick={() => setMode(m)}
              className={cn(
                "rounded-[999px] px-2.5 py-1 transition",
                mode === m ? "text-white" : "text-ink-faint",
              )}
              style={mode === m ? { background: "var(--brand)" } : undefined}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-col gap-2 sm:flex-row">
        {mode === "number" ? (
          <input
            value={code}
            onChange={(e) => setCode(e.target.value)}
            placeholder="航班號，例：BR198"
            className={cn(field, "sm:w-40")}
          />
        ) : (
          <input
            value={airport}
            onChange={(e) => setAirport(e.target.value.toUpperCase())}
            placeholder={
              direction === "departure" ? "出發機場，例：TPE" : "抵達機場，例：TPE"
            }
            maxLength={3}
            className={cn(field, "sm:w-40")}
          />
        )}
        <input
          type="date"
          value={effDate}
          onChange={(e) => {
            setDateTouched(true);
            setDate(e.target.value);
          }}
          className={cn(field, "sm:w-44")}
        />
        <button
          type="button"
          onClick={run}
          disabled={pending}
          className="tide-btn !py-2"
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" />
          ) : (
            <Search className="size-4" />
          )}
          查詢
        </button>
      </div>

      {msg && (
        <p className="mt-2 text-xs font-medium text-ink-faint">{msg}</p>
      )}

      {rows && rows.length > 0 && (
        <ul className="mt-2 space-y-1.5">
          {rows.map((c, i) => (
            <li
              key={`${c.flightNo}-${c.departAt ?? i}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-[12px] border border-line bg-surface px-3 py-2 text-xs"
            >
              <span className="font-mono font-bold text-ink">{c.flightNo}</span>
              <span className="text-ink-soft">
                {(c.departAirport ?? "?") +
                  (c.departTerminal ? ` T${c.departTerminal}` : "")}{" "}
                <span className="font-mono">{c.departAt?.slice(11) ?? "--:--"}</span>
                {" → "}
                {(c.arriveAirport ?? "?") +
                  (c.arriveTerminal ? ` T${c.arriveTerminal}` : "")}{" "}
                <span className="font-mono">{c.arriveAt?.slice(11) ?? "--:--"}</span>
              </span>
              {c.note && (
                <span
                  className="rounded-[999px] px-2 py-0.5 text-[10px] font-bold"
                  style={{ background: "var(--brand-tint)", color: "var(--brand-deep)" }}
                >
                  {c.note}
                </span>
              )}
              {c.status && (
                <span className="text-[10px] text-ink-faint">{c.status}</span>
              )}
              <button
                type="button"
                onClick={() => {
                  onPick(candToLeg(c));
                  setRows(null);
                  setMsg("已帶入，可再微調下方欄位。");
                }}
                className="ml-auto rounded-[999px] px-3 py-1 text-[11px] font-bold text-white"
                style={{ background: "var(--brand)" }}
              >
                帶入
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
