"use client";

import { useState, useTransition, type ReactNode } from "react";
import { ExternalLink, Loader2, Search } from "lucide-react";
import {
  bestOption,
  googleMapsLink,
  headway,
  isRide,
  modeEmoji,
  TRANSIT_SOURCES_URL,
  type Place,
  type RouteOption,
  type RouteResult,
  type RouteStep,
  type TimeMode,
} from "@/lib/transit/shared";
import { planRoute, type RouteEndpoint } from "./route-actions";

const fieldClass = "tide-field !rounded-[14px] !py-2 !text-sm";
const hhmm = (dt: string) => dt.slice(11, 16);
const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

function duration(min: number) {
  const h = Math.floor(min / 60);
  return h ? `${h} 小時${min % 60 ? ` ${min % 60} 分` : ""}` : `${min} 分`;
}

export type PlannerEnd = RouteEndpoint;

/** 通用路線規劃：任兩地之間的大眾運輸 / 步行 / 開車，可選現在出發、幾點出發、幾點前到 */
export function RoutePlanner({
  from,
  to,
  date: initialDate,
  time: initialTime,
  timeMode: initialMode = "depart",
  pickLabel = "加入行程",
  onPick,
}: {
  from: PlannerEnd;
  to: PlannerEnd;
  date: string;
  time: string;
  timeMode?: TimeMode;
  /** 每個選項的按鈕文字 */
  pickLabel?: string;
  /** 選定路線；回傳錯誤訊息就顯示，沒有錯誤代表已加入 */
  onPick: (o: RouteOption, from: Place, to: Place) => Promise<string | void>;
}) {
  const [a, setA] = useState<PlannerEnd>(from);
  const [b, setB] = useState<PlannerEnd>(to);
  const [date, setDate] = useState(initialDate);
  const [time, setTime] = useState(initialTime);
  const [mode, setMode] = useState<TimeMode>(initialMode);
  const [result, setResult] = useState<RouteResult | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [searching, startSearch] = useTransition();
  const [adding, startAdd] = useTransition();

  function search(nextA = a, nextB = b) {
    setMsg(null);
    // 「現在」以出發地時區為準（伺服器換算）；裝置時間只當備援
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, "0");
    const when =
      mode === "now"
        ? {
            date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
            time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
          }
        : { date, time };
    startSearch(async () => {
      setResult(await planRoute({ from: nextA, to: nextB, ...when, timeMode: mode }));
    });
  }

  function choose(which: "a" | "b", p: Place) {
    const e: PlannerEnd = { text: p.name, point: { lat: p.lat, lng: p.lng } };
    if (which === "a") {
      setA(e);
      search(e, b);
    } else {
      setB(e);
      search(a, e);
    }
  }

  const ok = result && !("error" in result) ? result : null;
  const best = ok ? bestOption(ok.transit, ok.timeMode) : undefined;
  const gap = ok ? headway(ok.transit, best) : null;

  const pick = (o: RouteOption) => {
    if (!ok) return;
    setMsg(null);
    startAdd(async () => {
      const err = await onPick(o, ok.from, ok.to);
      if (err) setMsg(err);
    });
  };

  return (
    <div className="w-full space-y-2.5 rounded-[14px] border border-dashed border-line p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="text-[11px] font-bold text-ink-faint">
          出發地
          <input
            value={a.text}
            maxLength={100}
            onChange={(e) => setA({ text: e.target.value, near: a.near ?? a.point })}
            placeholder="車站、飯店、景點或地址"
            className={fieldClass}
          />
        </label>
        <label className="text-[11px] font-bold text-ink-faint">
          目的地
          <input
            value={b.text}
            maxLength={100}
            onChange={(e) => setB({ text: e.target.value, near: b.near ?? b.point })}
            placeholder="車站、飯店、景點或地址"
            className={fieldClass}
          />
        </label>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <select
          value={mode}
          onChange={(e) => setMode(e.target.value as TimeMode)}
          aria-label="時間條件"
          className={`${fieldClass} col-span-2 sm:col-span-1`}
        >
          <option value="now">現在出發</option>
          <option value="depart">選擇出發時間</option>
          <option value="arrive">選擇抵達時間</option>
        </select>
        {mode !== "now" && (
          <>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="日期" className={fieldClass} />
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} aria-label="時間" className={fieldClass} />
          </>
        )}
      </div>
      <button
        type="button"
        disabled={searching || !a.text.trim() || !b.text.trim() || !date || !time}
        onClick={() => search()}
        className="tide-btn !px-4 !py-1.5 !text-xs disabled:opacity-60"
      >
        {searching ? <Loader2 className="size-3.5 animate-spin" /> : <Search className="size-3.5" />}
        {searching ? "查詢中…" : "查路線"}
      </button>

      {result && "error" in result && <Alert>{result.error}</Alert>}

      {ok && (
        <div className="space-y-2.5" aria-busy={searching}>
          <Others label="出發地" current={ok.from} list={ok.otherFrom} onChoose={(p) => choose("a", p)} />
          <Others label="目的地" current={ok.to} list={ok.otherTo} onChoose={(p) => choose("b", p)} />

          {ok.referenceDate && (
            <p className="rounded-[14px] px-3 py-2 text-xs font-medium text-ink-soft" style={{ background: "var(--sun-tint)" }}>
              這個日期還沒有時刻表，先用 {md(ok.referenceDate)}（同一個星期幾）的班次參考，出發前請再查一次。
            </p>
          )}
          {ok.transitStatus === "none" && (
            <Note>這裡查不到大眾運輸班次，可以改用下方的 Google Maps 查。</Note>
          )}
          {ok.transitStatus === "busy" && <Note>班次服務現在忙碌，請稍後再試，或先用 Google Maps 查。</Note>}
          {ok.transitStatus === "off" && <Note>大眾運輸班次還沒開放，先用 Google Maps 查。</Note>}
          {ok.transit.length > 0 && (
            <Note>
              <span className="inline-block">時間都是當地時間</span>{" "}
              <span className="inline-block">已包含走到車站的時間</span>
              {gap && <span className="block">{gap}</span>}
            </Note>
          )}

          <ul className="space-y-1.5">
            {[...ok.transit, ok.walk, ok.car]
              .filter((o): o is RouteOption => o !== null)
              .map((o) => (
                <OptionRow
                  key={o.kind + o.departAt + (o.steps.find(isRide)?.line ?? "") + o.minutes}
                  option={o}
                  best={o === best}
                  adding={adding}
                  pickLabel={pickLabel}
                  onPick={() => pick(o)}
                />
              ))}
          </ul>

          <p className="text-[11px] text-ink-faint">
            班次僅供規劃參考，請以官方公告為準。{" "}
            <OutLink href={googleMapsLink(ok.from, ok.to)}>用 Google Maps 對照</OutLink>
            {ok.transit.length > 0 && (
              <>
                {" · "}資料來源：<OutLink href={TRANSIT_SOURCES_URL}>Transitous</OutLink>
              </>
            )}
          </p>
        </div>
      )}
      {msg && <Alert>{msg}</Alert>}
    </div>
  );
}

function OptionRow({
  option: o,
  best,
  adding,
  pickLabel,
  onPick,
}: {
  option: RouteOption;
  best: boolean;
  adding: boolean;
  pickLabel: string;
  onPick: () => void;
}) {
  const rides = o.steps.filter(isRide);
  const operators = [
    ...new Map(
      rides.filter((s) => s.operator && s.operatorUrl).map((s) => [s.operator, s.operatorUrl!]),
    ),
  ].slice(0, 3);
  const nextDay = o.arriveAt.slice(0, 10) !== o.departAt.slice(0, 10);
  return (
    <li
      className="space-y-2 rounded-[14px] border bg-surface px-3 py-2 text-xs"
      style={{ borderColor: best ? "var(--brand)" : "var(--line)" }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink">
            {hhmm(o.departAt)} → {hhmm(o.arriveAt)}
            {nextDay && <span className="ml-1 text-xs text-ink-faint">（{md(o.arriveAt)} 到）</span>}
            {best && <span className="ml-1.5 text-xs text-brand">建議</span>}
          </p>
          <p className="text-ink-faint">
            {o.kind === "walk" && "步行 · "}
            {o.kind === "car" && "開車 · "}
            {duration(o.minutes)}
            {o.kind === "transit" && ` · ${o.transfers === 0 ? "直達" : `轉乘 ${o.transfers} 次`}`}
          </p>
        </div>
        <button
          type="button"
          disabled={adding}
          onClick={onPick}
          className="tide-btn-ghost shrink-0 !px-3 !py-1.5 !text-xs disabled:opacity-60"
        >
          {adding && <Loader2 className="size-3.5 animate-spin" />}
          {pickLabel}
        </button>
      </div>
      {rides.length > 0 && (
        <>
          <p className="font-medium text-ink-soft">
            {o.steps.map((s, i) => (
              <span key={i} className="inline-block max-w-full">
                {i > 0 && <span className="px-1">›</span>}
                {modeEmoji(s.mode)} {s.line ?? `${s.minutes} 分`}
              </span>
            ))}
          </p>
          <details>
            <summary className="cursor-pointer font-bold text-ink-faint">完整步驟</summary>
            <ol className="mt-1.5 space-y-1.5 text-ink-soft">
              {o.steps.map((s, i) => (
                <Step key={i} step={s} />
              ))}
            </ol>
            {operators.length > 0 && (
              <p className="mt-1.5 text-ink-faint">
                業者官網（查票價、訂票）：
                {operators.map(([name, url], i) => (
                  <span key={name}>
                    {i > 0 && "、"}
                    <OutLink href={url}>{name}</OutLink>
                  </span>
                ))}
              </p>
            )}
          </details>
        </>
      )}
    </li>
  );
}

function Step({ step: s }: { step: RouteStep }) {
  if (!isRide(s)) return <li>🚶 走 {s.minutes} 分</li>;
  return (
    <li>
      <span className="block">
        {modeEmoji(s.mode)} <b>{s.line}</b>
        {s.headsign ? `（往 ${s.headsign}）` : ""} · {duration(s.minutes)}
      </span>
      <span className="block text-ink-faint">
        {hhmm(s.departAt!)} {s.from} → {hhmm(s.arriveAt!)} {s.to}
      </span>
    </li>
  );
}

/** 同名地點很多時，讓使用者改選 */
function Others({
  label,
  current,
  list,
  onChoose,
}: {
  label: string;
  current: Place;
  list: Place[];
  onChoose: (p: Place) => void;
}) {
  const name = (p: Place) => (p.area && p.area !== p.name ? `${p.name}（${p.area}）` : p.name);
  if (list.length === 0) return null;
  return (
    <details className="text-xs text-ink-faint">
      <summary className="cursor-pointer">
        {label}：<b className="text-ink-soft">{name(current)}</b>，不是這裡？
      </summary>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {list.map((p) => (
          <button
            key={`${p.lat},${p.lng}`}
            type="button"
            onClick={() => onChoose(p)}
            className="rounded-[999px] border border-line bg-surface px-2.5 py-1 font-bold text-ink-soft hover:border-brand hover:text-brand"
          >
            {name(p)}
          </button>
        ))}
      </div>
    </details>
  );
}

function Note({ children }: { children: ReactNode }) {
  return <p className="text-xs font-medium text-ink-faint">{children}</p>;
}

function Alert({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-xs font-medium" style={{ color: "var(--danger)" }}>
      {children}
    </p>
  );
}

function OutLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 underline">
      {children}
      <ExternalLink className="size-3" />
    </a>
  );
}
