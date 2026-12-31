"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import { AlertTriangle, Globe2, Loader2, Plus, Route, Trash2 } from "lucide-react";
import type { TransportDirection, TransportLeg, TransportMode } from "@/lib/types";
import { CURRENCY_OPTIONS } from "@/lib/money";
import { cn } from "@/lib/utils";
import { DateRangeField } from "@/components/date-range-field";
import { SubmitButton } from "@/components/submit-button";
import { isRide, transportModeOf, type Place, type RouteOption } from "@/lib/transit/shared";
import { retimeLegs } from "@/lib/itinerary/linked-transport";
import { RoutePlanner } from "./route-planner";
import {
  deleteTripRegion,
  deleteTripTransport,
  insertTripStop,
  listTripRegions,
  listTripTransports,
  placeTransport,
  upsertTripRegion,
  upsertTripTransport,
  type RegionRow,
  type TransportRow,
} from "./region-actions";

const fieldClass = "tide-field !rounded-[14px] !py-2 !text-sm";

const MODE_LABEL: Record<TransportMode, string> = {
  flight: "✈️ 飛機",
  rail: "🚄 鐵路",
  bus: "🚌 巴士",
  ferry: "⛴️ 船",
  car: "🚗 自駕",
  other: "🚏 其他",
};

const DIRECTION_LABEL: Record<TransportDirection, string> = {
  internal: "同行程內（區段 → 區段）",
  departing: "行程在這裡結束（接去下一段行程）",
  arriving: "行程從這裡開始（接自上一段行程）",
};

const EMPTY_LEG: TransportLeg = {};

export function RegionTransportPanel({
  tripId,
  tripDestination,
  tripDays = [],
  myStart,
}: {
  tripId: string;
  tripDestination: string;
  tripDays?: string[];
  /** 我哪天到；日曆從這天的月份打開 */
  myStart?: string;
}) {
  const [open, setOpen] = useState(false);
  const [regions, setRegions] = useState<RegionRow[] | null>(null);
  const [transports, setTransports] = useState<TransportRow[] | null>(null);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);

  const reload = () => {
    Promise.all([listTripRegions(tripId), listTripTransports(tripId)]).then(
      ([r, t]) => {
        setRegions(r);
        setTransports(t);
      },
    );
  };

  useEffect(() => {
    reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tripId]);

  // 有設定 Region 時，沒被任何區段涵蓋到的天數 = 空隙天，會用行程預設目的地補（不算錯，但容易漏設）
  const gapDays = useMemo(() => {
    if (!regions || regions.length === 0) return [];
    return tripDays.filter(
      (d) => !regions.some((r) => d >= r.start_date && d <= r.end_date),
    );
  }, [regions, tripDays]);

  const openAt = myStart ?? tripDays[0];

  return (
    <div className="rounded-[20px] border border-line bg-card p-3.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between gap-3 text-left text-sm font-bold text-ink-soft"
      >
        <span className="flex min-w-0 flex-wrap items-center gap-1.5">
          <Globe2 className="size-4" />
          多地點行程
          {regions && regions.length > 0 && (
            <span className="font-medium text-ink-faint">
              {regions.map((r) => r.label).join(" → ")}
            </span>
          )}
        </span>
        <span className="text-xs font-medium text-ink-faint">
          {open ? "收起" : "展開"}
        </span>
      </button>

      {open && (
        <div className="mt-3 space-y-5">
          <p className="text-xs font-medium text-ink-faint">
            中途要去別的城市、縣市或國家都用這裡。例如東京 5 天，中間 2 天去越後湯澤滑雪：填地點和日期，系統會自動分段，每一段只找當地的店。
          </p>

          {gapDays.length > 0 && (
            <p
              className="flex items-start gap-1.5 rounded-[14px] px-3 py-2 text-xs font-medium"
              style={{ background: "var(--sun-tint)", color: "var(--ink-soft)" }}
            >
              <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
              <span>
                {gapDays.length} 天沒有被任何區段涵蓋（{gapDays.slice(0, 3).join("、")}
                {gapDays.length > 3 ? "…" : ""}），排程時會用行程預設目的地「{tripDestination}」。
              </span>
            </p>
          )}

          <AddStopForm tripId={tripId} tripDays={tripDays} openAt={openAt} onChanged={reload} />

          {regions && regions.length > 1 && (
            <SegmentTimeline
              tripId={tripId}
              regions={regions}
              transports={transports ?? []}
              onChanged={reload}
            />
          )}

          <details className="space-y-4">
            <summary className="cursor-pointer text-xs font-bold text-ink-faint">
              手動調整區段與交通
            </summary>
          <RegionList
            tripId={tripId}
            openAt={openAt}
            regions={regions}
            pending={pending}
            onChanged={reload}
            setMsg={setMsg}
            start={start}
          />

          <TransportList
            tripId={tripId}
            openAt={openAt}
            regions={regions ?? []}
            transports={transports}
            pending={pending}
            onChanged={reload}
            setMsg={setMsg}
            start={start}
          />
          </details>

          {msg && <p className="text-xs font-medium text-ink-faint">{msg}</p>}
        </div>
      )}
    </div>
  );
}

/** 中途去別的地方：只填地點和日期 */
function AddStopForm({
  tripId,
  tripDays,
  openAt,
  onChanged,
}: {
  tripId: string;
  tripDays: string[];
  openAt?: string;
  onChanged: () => void;
}) {
  const [error, setError] = useState<string | null>(null);
  const min = tripDays[0];
  const max = tripDays[tripDays.length - 1];

  if (tripDays.length === 0) {
    return (
      <p className="text-xs font-medium text-ink-faint">
        先到「行程資料」設定整趟的開始與結束日期，就能加入中途的地點。
      </p>
    );
  }
  return (
    <form
      action={async (fd) => {
        setError(null);
        const res = await insertTripStop(fd);
        if (res.error) setError(res.error);
        else onChanged();
      }}
      className="space-y-2 rounded-[14px] border border-line bg-surface p-3"
    >
      <p className="text-xs font-bold text-ink-soft">中途去別的地方</p>
      <input type="hidden" name="tripId" value={tripId} />
      <input name="place" required maxLength={80} placeholder="地點，例：越後湯澤" aria-label="地點" className={fieldClass} />
      <DateRangeField
        startLabel="哪天去"
        endLabel="待到哪天"
        startName="startDate"
        endName="endDate"
        min={min}
        max={max}
        openAt={openAt}
      />
      <SubmitButton
        className="tide-btn !px-4 !py-1.5 !text-xs"
        icon={<Plus className="size-3.5" />}
        pendingLabel="加入中…"
      >
        加入這一站
      </SubmitButton>
      {error && (
        <p role="alert" className="text-xs font-medium" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      )}
    </form>
  );
}

const md = (d: string) => `${Number(d.slice(5, 7))}/${Number(d.slice(8, 10))}`;

const anchorOf = (r: RegionRow) =>
  r.anchor_lat != null && r.anchor_lng != null ? { lat: r.anchor_lat, lng: r.anchor_lng } : null;

/** 把選好的路線存成兩段之間的銜接交通（自動編排會照它安排當天） */
async function saveRoute(
  tripId: string,
  from: RegionRow,
  to: RegionRow,
  o: RouteOption,
  a: Place,
  b: Place,
  replaceId?: string,
): Promise<{ error?: string; message?: string }> {
  const rides = o.steps.filter(isRide);
  const legs: TransportLeg[] =
    rides.length > 0
      ? rides.map((s) => ({
          carrier: s.operator,
          refNo: s.line,
          departPoint: s.from,
          arrivePoint: s.to,
          departAt: s.departAt,
          arriveAt: s.arriveAt,
        }))
      : [{ departPoint: a.name, arrivePoint: b.name, departAt: o.departAt, arriveAt: o.arriveAt }];
  const fd = new FormData();
  fd.set("tripId", tripId);
  if (replaceId) fd.set("id", replaceId);
  fd.set("direction", "internal");
  fd.set("mode", transportModeOf(o));
  fd.set("fromRegionId", from.id);
  fd.set("toRegionId", to.id);
  fd.set("legs", JSON.stringify(legs));
  return upsertTripTransport(fd);
}

/** 各段依日期排開，兩段之間顯示交通（沒填就提醒，可直接查路線） */
function SegmentTimeline({
  tripId,
  regions,
  transports,
  onChanged,
}: {
  tripId: string;
  regions: RegionRow[];
  transports: TransportRow[];
  onChanged: () => void;
}) {
  // 正在查路線的地方：區段 id = 新增、班次 id = 換班次
  const [finding, setFinding] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  return (
    <div className="space-y-2">
    {note && (
      <p role="status" className="rounded-[14px] px-3 py-2 text-xs font-bold text-ink-soft" style={{ background: "var(--brand-tint)" }}>
        {note}
      </p>
    )}
    <ol className="space-y-2">
      {regions.map((r, i) => {
        const next = regions[i + 1];
        const between = next
          ? transports.filter((t) => t.from_region_id === r.id && t.to_region_id === next.id)
          : [];
        return (
          <li key={r.id} className="space-y-2">
            <div className="flex items-baseline gap-2 text-sm">
              <span className="font-bold text-ink">{r.label}</span>
              <span className="text-xs font-medium text-ink-faint">
                {r.start_date === r.end_date
                  ? md(r.start_date)
                  : `${md(r.start_date)}–${md(r.end_date)}`}
              </span>
            </div>
            {next && (
              <div className="ml-2 space-y-2 border-l-2 border-dashed border-line py-1 pl-3">
                {between.map((t) => (
                  <TransportSummary
                    key={t.id}
                    tripId={tripId}
                    t={t}
                    changing={finding === t.id}
                    onChange={() => {
                      setNote(null);
                      setFinding(finding === t.id ? null : t.id);
                    }}
                    onDone={(m) => {
                      setNote(m);
                      onChanged();
                    }}
                  />
                ))}
                {between.length === 0 && finding !== r.id && (
                  <p className="text-xs font-medium text-ink-faint">
                    還沒安排怎麼去{next.label}
                    <button
                      type="button"
                      onClick={() => setFinding(r.id)}
                      className="ml-2 font-bold text-brand"
                    >
                      查路線
                    </button>
                  </p>
                )}
                {[...between.filter((t) => t.id === finding), ...(finding === r.id && between.length === 0 ? [null] : [])].map(
                  (t) => (
                    <RoutePlanner
                      key={t?.id ?? "new"}
                      from={{ text: t?.legs[0]?.departPoint ?? r.city, near: anchorOf(r) }}
                      to={{ text: t?.legs[t.legs.length - 1]?.arrivePoint ?? next.city, near: anchorOf(next) }}
                      date={t?.transfer_date ?? next.start_date}
                      time={t?.legs[0]?.departAt?.slice(11, 16) ?? "09:00"}
                      pickLabel={t ? "改搭這班" : undefined}
                      onPick={async (o, a, b) => {
                        const res = await saveRoute(tripId, r, next, o, a, b, t?.id);
                        if (res.error) return res.error;
                        setFinding(null);
                        setNote(res.message ?? null);
                        onChanged();
                      }}
                    />
                  ),
                )}
              </div>
            )}
          </li>
        );
      })}
    </ol>
    </div>
  );
}

/** 一個班次：內容 + 換班次 / 改時間 / 刪除，改了逐日行程會跟著變 */
function TransportSummary({
  tripId,
  t,
  changing,
  onChange,
  onDone,
}: {
  tripId: string;
  t: TransportRow;
  changing: boolean;
  onChange?: () => void;
  onDone: (message: string | null) => void;
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const first = t.legs[0];
  const last = t.legs[t.legs.length - 1];
  const [edit, setEdit] = useState<{ departAt: string; arriveAt: string } | null>(null);

  const run = (fn: () => Promise<{ error?: string; message?: string }>) =>
    start(async () => {
      setError(null);
      const res = await fn();
      if (res.error) return setError(res.error);
      setEdit(null);
      onDone(res.message ?? null);
    });

  function saveTimes() {
    if (!edit?.departAt) return setError("請填出發時間。");
    if (edit.arriveAt && edit.arriveAt <= edit.departAt) return setError("抵達時間要晚於出發時間。");
    run(() => {
      const fd = new FormData();
      fd.set("tripId", tripId);
      fd.set("id", t.id);
      fd.set("direction", t.direction);
      fd.set("mode", t.mode);
      fd.set("fromRegionId", t.from_region_id ?? "");
      fd.set("toRegionId", t.to_region_id ?? "");
      fd.set("legs", JSON.stringify(retimeLegs(t.legs, edit.departAt, edit.arriveAt || undefined)));
      return upsertTripTransport(fd);
    });
  }

  function remove() {
    if (!window.confirm("刪除這個班次？逐日行程裡的這一筆也會一起拿掉。")) return;
    run(async () => {
      const fd = new FormData();
      fd.set("tripId", tripId);
      fd.set("id", t.id);
      try {
        await deleteTripTransport(fd);
      } catch {
        return { error: "班次沒有刪除成功，請再試一次。" };
      }
      return { message: "班次已刪除，行程裡的也拿掉了" };
    });
  }

  const btn = "font-bold text-brand hover:underline disabled:opacity-60";
  return (
    <div className="space-y-2 text-xs font-medium text-ink-soft" aria-busy={pending}>
      {t.legs.map((l, i) => (
        <p key={i}>
          {i === 0 ? MODE_LABEL[t.mode] : "轉乘"} {l.refNo}{" "}
          <span className="inline-block">
            {l.departAt ? `${md(l.departAt)} ${l.departAt.slice(11, 16)}` : ""} {l.departPoint}
          </span>{" "}
          <span className="inline-block">
            → {l.arriveAt && l.arriveAt.slice(0, 10) !== l.departAt?.slice(0, 10) ? `${md(l.arriveAt)} ` : ""}
            {l.arriveAt?.slice(11, 16)} {l.arrivePoint}
          </span>
        </p>
      ))}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {t.inItinerary ? (
          <span className="text-ink-faint">已在行程裡</span>
        ) : (
          <button type="button" disabled={pending} className={btn} onClick={() => run(() => placeTransport(tripId, t.id))}>
            放進行程
          </button>
        )}
        {onChange && (
          <button type="button" disabled={pending} className={btn} onClick={onChange}>
            {changing ? "不換了" : "換班次"}
          </button>
        )}
        <button
          type="button"
          disabled={pending}
          className={btn}
          onClick={() =>
            setEdit(edit ? null : { departAt: first?.departAt?.slice(0, 16) ?? "", arriveAt: last?.arriveAt?.slice(0, 16) ?? "" })
          }
        >
          {edit ? "不改了" : "改時間"}
        </button>
        <button type="button" disabled={pending} className="font-bold text-ink-faint hover:underline" onClick={remove}>
          刪除
        </button>
        {pending && <Loader2 className="size-3.5 animate-spin" />}
      </div>
      {edit && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label className="text-[11px] font-bold text-ink-faint">
            出發時間
            <input
              type="datetime-local"
              value={edit.departAt}
              onChange={(e) => setEdit({ ...edit, departAt: e.target.value })}
              className={fieldClass}
            />
          </label>
          <label className="text-[11px] font-bold text-ink-faint">
            抵達時間
            <input
              type="datetime-local"
              value={edit.arriveAt}
              min={edit.departAt}
              onChange={(e) => setEdit({ ...edit, arriveAt: e.target.value })}
              className={fieldClass}
            />
          </label>
          <button type="button" disabled={pending} onClick={saveTimes} className="tide-btn justify-self-start !px-4 !py-1.5 !text-xs">
            儲存時間
          </button>
        </div>
      )}
      {error && (
        <p role="alert" style={{ color: "var(--danger)" }}>
          {error}
        </p>
      )}
    </div>
  );
}

function RegionList({
  tripId,
  openAt,
  regions,
  pending,
  onChanged,
  setMsg,
  start,
}: {
  tripId: string;
  openAt?: string;
  regions: RegionRow[] | null;
  pending: boolean;
  onChanged: () => void;
  setMsg: (m: string | null) => void;
  start: (fn: () => Promise<void>) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [label, setLabel] = useState("");
  const [city, setCity] = useState("");
  const [countryCode, setCountryCode] = useState("");
  const [timezone, setTimezone] = useState("Asia/Taipei");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const [currencyHint, setCurrencyHint] = useState("");

  function submit() {
    setMsg(null);
    const fd = new FormData();
    fd.set("tripId", tripId);
    fd.set("label", label);
    fd.set("city", city);
    fd.set("countryCode", countryCode);
    fd.set("timezone", timezone);
    fd.set("startDate", startDate);
    fd.set("endDate", endDate);
    fd.set("currencyHint", currencyHint);
    start(async () => {
      const res = await upsertTripRegion(fd);
      if (res.error) setMsg(res.error);
      else {
        setLabel("");
        setCity("");
        setCountryCode("");
        setStartDate("");
        setEndDate("");
        setCurrencyHint("");
        setAdding(false);
        onChanged();
      }
    });
  }

  function remove(id: string) {
    if (!window.confirm("刪除這個區段？往返它的班次，還有行程裡的那幾筆也會一起刪除。")) return;
    const fd = new FormData();
    fd.set("tripId", tripId);
    fd.set("id", id);
    start(async () => {
      await deleteTripRegion(fd);
      onChanged();
    });
  }

  return (
    <div className="space-y-2">
      <p className="text-xs font-bold text-ink-soft">區域分段</p>
      {regions === null ? (
        <p className="text-xs text-ink-faint">載入中…</p>
      ) : regions.length === 0 ? (
        <p className="text-xs text-ink-faint">還沒有任何區段。</p>
      ) : (
        <ul className="space-y-1.5">
          {regions.map((r) => (
            <li
              key={r.id}
              className="flex items-center justify-between gap-2 rounded-[14px] border border-line bg-surface px-3 py-2 text-xs"
            >
              <span>
                <span className="font-bold text-ink">{r.label}</span>
                <span className="ml-1.5 text-ink-faint">
                  {r.city}
                  {r.country_code ? `（${r.country_code}）` : ""} · {r.start_date} → {r.end_date}
                  {r.currency_hint ? ` · 當地參考幣別 ${r.currency_hint}` : ""}
                </span>
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() => remove(r.id)}
                className="rounded-full p-1 text-ink-faint hover:text-[var(--coral)]"
                aria-label="刪除區段"
              >
                <Trash2 className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}

      {adding ? (
        <div className="space-y-2 rounded-[14px] border border-dashed border-line p-3">
          <div className="grid grid-cols-2 gap-2">
            <input
              placeholder="區段名稱（例：名古屋）"
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              className={fieldClass}
            />
            <input
              placeholder="城市（候選查詢用，例：名古屋）"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              className={fieldClass}
            />
            <input
              placeholder="國碼（選填，例：JP）"
              value={countryCode}
              onChange={(e) => setCountryCode(e.target.value)}
              className={fieldClass}
            />
            <input
              placeholder="時區（例：Asia/Tokyo）"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
              className={fieldClass}
            />
            <select
              value={currencyHint}
              onChange={(e) => setCurrencyHint(e.target.value)}
              className={fieldClass}
            >
              <option value="">當地參考幣別（選填，純顯示）</option>
              {CURRENCY_OPTIONS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
              <DateRangeField
                className="col-span-full"
                value={{ start: startDate, end: endDate }}
                onChange={(v) => {
                  setStartDate(v.start);
                  setEndDate(v.end);
                }}
                openAt={openAt}
                clearable
              />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending || !label || !city || !startDate || !endDate}
              onClick={submit}
              className="tide-btn !px-4 !py-1.5 !text-xs"
            >
              {pending && <Loader2 className="size-3.5 animate-spin" />}
              新增區段
            </button>
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="text-xs font-bold text-ink-faint"
            >
              取消
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setAdding(true)}
          className="inline-flex items-center gap-1 text-xs font-bold text-brand"
        >
          <Plus className="size-3.5" /> 新增區段
        </button>
      )}
    </div>
  );
}

function emptyLegList(): TransportLeg[] {
  return [{ ...EMPTY_LEG }];
}

function TransportList({
  tripId,
  openAt,
  regions,
  transports,
  pending,
  onChanged,
  setMsg,
  start,
}: {
  tripId: string;
  openAt?: string;
  regions: RegionRow[];
  transports: TransportRow[] | null;
  pending: boolean;
  onChanged: () => void;
  setMsg: (m: string | null) => void;
  start: (fn: () => Promise<void>) => void;
}) {
  const [adding, setAdding] = useState(false);
  const [direction, setDirection] = useState<TransportDirection>("internal");
  const [mode, setMode] = useState<TransportMode>("flight");
  const [fromRegionId, setFromRegionId] = useState("");
  const [toRegionId, setToRegionId] = useState("");
  const [legs, setLegs] = useState<TransportLeg[]>(emptyLegList());

  // 時間先帶入那段的日期（09:00），不要讓選擇器從今天開始；使用者改過就不動
  const [filled, setFilled] = useState("");
  function prefill(date?: string) {
    if (!date) return;
    const at = `${date}T09:00`;
    setLegs((cur) =>
      cur.map((l, i) =>
        i === 0 && (!l.departAt || l.departAt === filled) && (!l.arriveAt || l.arriveAt === filled)
          ? { ...l, departAt: at, arriveAt: at }
          : l,
      ),
    );
    setFilled(at);
  }

  function updateLeg(i: number, patch: Partial<TransportLeg>) {
    setLegs((cur) => cur.map((l, idx) => (idx === i ? { ...l, ...patch } : l)));
  }

  function submit() {
    setMsg(null);
    const fd = new FormData();
    fd.set("tripId", tripId);
    fd.set("direction", direction);
    fd.set("mode", mode);
    fd.set("fromRegionId", direction === "arriving" ? "" : fromRegionId);
    fd.set("toRegionId", direction === "departing" ? "" : toRegionId);
    // 抵達時間還是自動帶入的值 = 沒填
    fd.set(
      "legs",
      JSON.stringify(legs.map((l) => (l.arriveAt === l.departAt ? { ...l, arriveAt: "" } : l))),
    );
    start(async () => {
      const res = await upsertTripTransport(fd);
      if (res.error) setMsg(res.error);
      else {
        setMsg(res.message ?? null);
        setLegs(emptyLegList());
        setFromRegionId("");
        setToRegionId("");
        setAdding(false);
        onChanged();
      }
    });
  }

  const regionLabel = (id: string | null) =>
    regions.find((r) => r.id === id)?.label ?? (id ? id.slice(0, 6) : "（外部）");

  return (
    <div className="space-y-2">
      <p className="text-xs font-bold text-ink-soft">銜接交通</p>
      {transports === null ? (
        <p className="text-xs text-ink-faint">載入中…</p>
      ) : transports.length === 0 ? (
        <p className="text-xs text-ink-faint">還沒有任何銜接交通。</p>
      ) : (
        <ul className="space-y-1.5">
          {transports.map((t) => (
            <li key={t.id} className="space-y-1.5 rounded-[14px] border border-line bg-surface px-3 py-2 text-xs">
              <p className="flex items-center gap-1.5 font-bold text-ink">
                <Route className="size-3.5 text-ink-faint" />
                {regionLabel(t.from_region_id)} → {regionLabel(t.to_region_id)}
              </p>
              <TransportSummary
                tripId={tripId}
                t={t}
                changing={false}
                onDone={(m) => {
                  setMsg(m);
                  onChanged();
                }}
              />
            </li>
          ))}
        </ul>
      )}

      {adding ? (
        <div className="space-y-2 rounded-[14px] border border-dashed border-line p-3">
          <div className="grid grid-cols-2 gap-2">
            <select
              value={direction}
              onChange={(e) => setDirection(e.target.value as TransportDirection)}
              className={fieldClass}
            >
              {(Object.keys(DIRECTION_LABEL) as TransportDirection[]).map((d) => (
                <option key={d} value={d}>
                  {DIRECTION_LABEL[d]}
                </option>
              ))}
            </select>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as TransportMode)}
              className={fieldClass}
            >
              {(Object.keys(MODE_LABEL) as TransportMode[]).map((m) => (
                <option key={m} value={m}>
                  {MODE_LABEL[m]}
                </option>
              ))}
            </select>
            {direction !== "arriving" && (
              <select
                value={fromRegionId}
                onChange={(e) => {
                  setFromRegionId(e.target.value);
                  if (!toRegionId) prefill(regions.find((r) => r.id === e.target.value)?.end_date);
                }}
                className={fieldClass}
              >
                <option value="">從哪個區段出發</option>
                {regions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            )}
            {direction !== "departing" && (
              <select
                value={toRegionId}
                onChange={(e) => {
                  setToRegionId(e.target.value);
                  prefill(regions.find((r) => r.id === e.target.value)?.start_date);
                }}
                className={fieldClass}
              >
                <option value="">抵達哪個區段</option>
                {regions.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.label}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="space-y-2">
            {legs.map((leg, i) => (
              <div
                key={i}
                className="grid grid-cols-2 gap-2 rounded-[12px] bg-surface p-2"
              >
                <input
                  placeholder="出發站/機場"
                  value={leg.departPoint ?? ""}
                  onChange={(e) => updateLeg(i, { departPoint: e.target.value })}
                  className={fieldClass}
                />
                <input
                  placeholder="抵達站/機場"
                  value={leg.arrivePoint ?? ""}
                  onChange={(e) => updateLeg(i, { arrivePoint: e.target.value })}
                  className={fieldClass}
                />
                <input
                  placeholder="班次/車次（選填）"
                  value={leg.refNo ?? ""}
                  onChange={(e) => updateLeg(i, { refNo: e.target.value })}
                  className={fieldClass}
                />
                <input
                  placeholder="營運商（選填）"
                  value={leg.carrier ?? ""}
                  onChange={(e) => updateLeg(i, { carrier: e.target.value })}
                  className={fieldClass}
                />
                <label className="text-[11px] font-bold text-ink-faint">
                  出發時間
                  <input
                    type="datetime-local"
                    value={leg.departAt ?? ""}
                    onChange={(e) => updateLeg(i, { departAt: e.target.value })}
                    className={fieldClass}
                  />
                </label>
                <label className="text-[11px] font-bold text-ink-faint">
                  抵達時間
                  <input
                    type="datetime-local"
                    value={leg.arriveAt ?? ""}
                    onChange={(e) => updateLeg(i, { arriveAt: e.target.value })}
                    className={fieldClass}
                  />
                </label>
              </div>
            ))}
            <div className="flex gap-3 text-[11px] font-bold">
              <button
                type="button"
                onClick={() => setLegs((cur) => [...cur, { ...EMPTY_LEG }])}
                className="text-brand"
              >
                + 加一段轉乘
              </button>
              {legs.length > 1 && (
                <button
                  type="button"
                  onClick={() => setLegs((cur) => cur.slice(0, -1))}
                  className="text-ink-faint"
                >
                  移除最後一段
                </button>
              )}
            </div>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending || !legs[0]?.departAt}
              onClick={submit}
              className={cn("tide-btn !px-4 !py-1.5 !text-xs")}
            >
              {pending && <Loader2 className="size-3.5 animate-spin" />}
              新增銜接交通
            </button>
            <button
              type="button"
              onClick={() => setAdding(false)}
              className="text-xs font-bold text-ink-faint"
            >
              取消
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => {
            setAdding(true);
            prefill(openAt);
          }}
          className="inline-flex items-center gap-1 text-xs font-bold text-brand"
        >
          <Plus className="size-3.5" /> 新增銜接交通
        </button>
      )}
    </div>
  );
}
