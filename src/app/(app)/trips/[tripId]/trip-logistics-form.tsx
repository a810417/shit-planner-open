"use client";

import { useActionState, useMemo, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import {
  ChevronDown,
  ExternalLink,
  Loader2,
  MapPin,
  Plane,
  Plus,
  Trash2,
} from "lucide-react";
import type {
  Accommodation,
  FlightInfo,
  FlightLeg,
  FlightPlanFrom,
} from "@/lib/types";
import { DateRangeField } from "@/components/date-range-field";
import { cn } from "@/lib/utils";
import { scheduleFromFlight, type MemberSchedule } from "@/lib/trip-members";
import { locateStay, updateTripStays } from "./actions";
import { FlightLookup } from "./flight-lookup";
import { clearMySchedule, saveMySchedule } from "./schedule-actions";

const fieldClass = "tide-field !rounded-[14px] !py-2 !text-sm";

/** datetime-local 字串（YYYY-MM-DDTHH:mm）取日期 / 時間片段 */
const datePart = (v?: string) => (v ? v.split("T")[0] : "");
const timePart = (v?: string) => (v && v.includes("T") ? v.split("T")[1] : "");

/** 兩個 datetime-local 字串取比較晚的那個當下限（空值忽略） */
function laterBound(a?: string, b?: string): string | undefined {
  if (a && b) return a >= b ? a : b;
  return a || b || undefined;
}

/**
 * 把 value 的日期不早於 minDate：早於就把日期換成 minDate、時間保留（沒時間給 00:00）。
 * 用在「回程 / 轉機段的日期至少要跟去程出發同一天」的自動連動。
 */
function clampDateNotBefore(value: string | undefined, minDate: string): string | undefined {
  if (!value || !minDate) return value;
  const d = datePart(value);
  if (!d || d >= minDate) return value;
  return `${minDate}T${timePart(value) || "00:00"}`;
}

/**
 * 讓一串航段的日期跟著去程出發日連動：
 *  - `departAt` 是空的 → 直接補上 minDate 當天（00:00），使用者再微調時間。
 *  - `departAt` / `arriveAt` 有值但日期早於 minDate → 夾到 minDate、時間保留。
 * 有變動才回新陣列，否則回原參照。
 */
function alignLegDates(legs: FlightLeg[], minDate: string): FlightLeg[] {
  let changed = false;
  const next = legs.map((leg) => {
    const departAt = leg.departAt
      ? clampDateNotBefore(leg.departAt, minDate)
      : `${minDate}T00:00`;
    const arriveAt = clampDateNotBefore(leg.arriveAt, minDate);
    if (departAt !== leg.departAt || arriveAt !== leg.arriveAt) {
      changed = true;
      return { ...leg, departAt, arriveAt };
    }
    return leg;
  });
  return changed ? next : legs;
}

function SaveButton({ label }: { label: string }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="tide-btn">
      {pending && <Loader2 className="size-4 animate-spin" />}
      {label}
    </button>
  );
}

function layoverNote(a: FlightLeg, b: FlightLeg): string | null {
  if (!a.arriveAt || !b.departAt) return null;
  const t0 = new Date(a.arriveAt).getTime();
  const t1 = new Date(b.departAt).getTime();
  if (Number.isNaN(t0) || Number.isNaN(t1) || t1 <= t0) return null;
  const mins = Math.round((t1 - t0) / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  const at = a.arriveAirport ? `${a.arriveAirport} ` : "";
  return `↳ ${at}轉機 ${h ? `${h}h` : ""}${m ? `${m}m` : h ? "" : "0m"}`;
}

function SegmentFields({
  leg,
  onChange,
  onRemove,
  direction,
  legLabel,
  minDateTime,
}: {
  leg: FlightLeg;
  onChange: (next: FlightLeg) => void;
  onRemove?: () => void;
  direction: "departure" | "arrival";
  legLabel: string;
  /** datetime-local 下限（YYYY-MM-DDTHH:mm）：回程 / 轉機段不得早於此 */
  minDateTime?: string;
}) {
  const set = (k: keyof FlightLeg) => (e: React.ChangeEvent<HTMLInputElement>) =>
    onChange({ ...leg, [k]: e.target.value });
  // 航班查詢的日期預設：這段自己的起飛日 → 沒有就用下限日（＝去程出發日）
  const lookupDefaultDate =
    datePart(leg.departAt) || datePart(minDateTime) || undefined;
  return (
    <div className="space-y-2 rounded-[14px] border border-line bg-card p-2.5">
      <FlightLookup
        legLabel={legLabel}
        direction={direction}
        defaultDate={lookupDefaultDate}
        onPick={(picked) => onChange({ ...leg, ...picked })}
      />
      <div className="grid grid-cols-2 gap-2">
        <input
          placeholder="航空公司"
          value={leg.airline ?? ""}
          onChange={set("airline")}
          className={fieldClass}
        />
        <div className="flex gap-2">
          <input
            placeholder="航班號"
            value={leg.flightNo ?? ""}
            onChange={set("flightNo")}
            className={fieldClass}
          />
          {onRemove && (
            <button
              type="button"
              onClick={onRemove}
              className="shrink-0 rounded-full p-1.5 text-ink-faint transition hover:brightness-95"
              aria-label="移除此航段"
            >
              <Trash2 className="size-4" />
            </button>
          )}
        </div>
        <input
          placeholder="出發地（IATA）"
          value={leg.departAirport ?? ""}
          onChange={set("departAirport")}
          className={fieldClass}
        />
        <input
          placeholder="目的地（IATA）"
          value={leg.arriveAirport ?? ""}
          onChange={set("arriveAirport")}
          className={fieldClass}
        />
        <label className="text-xs font-bold text-ink-faint">
          起飛
          <input
            type="datetime-local"
            value={leg.departAt ?? ""}
            min={minDateTime}
            onChange={set("departAt")}
            className={fieldClass}
          />
        </label>
        <label className="text-xs font-bold text-ink-faint">
          抵達
          <input
            type="datetime-local"
            value={leg.arriveAt ?? ""}
            min={laterBound(minDateTime, leg.departAt)}
            onChange={set("arriveAt")}
            className={fieldClass}
          />
        </label>
      </div>
    </div>
  );
}

function DirectionEditor({
  label,
  direction,
  segments,
  onChange,
  floorDate,
}: {
  label: string;
  direction: "departure" | "arrival";
  segments: FlightLeg[];
  onChange: (next: FlightLeg[]) => void;
  /** 這個方向所有航段的日期下限（YYYY-MM-DD）；回程用去程出發日 */
  floorDate?: string;
}) {
  const list = segments.length ? segments : [{}];
  const update = (i: number, leg: FlightLeg) =>
    onChange(list.map((s, idx) => (idx === i ? leg : s)));
  const remove = (i: number) => onChange(list.filter((_, idx) => idx !== i));
  const add = () => {
    const prev = list[list.length - 1];
    onChange([
      ...list,
      {
        departAirport: prev?.arriveAirport,
        // 轉機段接續前一段抵達時間，日期自然跟著連動
        departAt: prev?.arriveAt,
      },
    ]);
  };

  const floorDT = floorDate ? `${floorDate}T00:00` : undefined;

  return (
    <fieldset className="space-y-2 rounded-[16px] border border-line p-3">
      <legend className="flex items-center gap-1.5 px-1 text-xs font-bold text-ink-faint">
        <Plane className="size-3.5" />
        {label}
        {list.length > 1 && (
          <span
            className="rounded-[999px] px-1.5 py-0.5 text-[10px]"
            style={{ background: "var(--brand-tint)", color: "var(--brand-deep)" }}
          >
            {list.length} 段轉機
          </span>
        )}
      </legend>

      {list.map((seg, i) => {
        // 去程第一段不設下限（它本身就是基準日）；其餘段 = max(基準日, 前一段抵達)
        const minDateTime =
          direction === "departure" && i === 0
            ? undefined
            : laterBound(floorDT, list[i - 1]?.arriveAt);
        return (
          <div key={i}>
            {i > 0 && (
              <div className="py-1 pl-2 text-[11px] font-bold text-ink-faint">
                {layoverNote(list[i - 1], seg) ??
                  "↳ 轉機（填好前後段時間會顯示停留時長）"}
              </div>
            )}
            <SegmentFields
              leg={seg}
              direction={direction}
              legLabel={list.length > 1 ? `${label}第 ${i + 1} 段` : label}
              minDateTime={minDateTime}
              onChange={(leg) => update(i, leg)}
              onRemove={list.length > 1 ? () => remove(i) : undefined}
            />
          </div>
        );
      })}

      <button
        type="button"
        onClick={add}
        className="flex items-center gap-1 text-xs font-bold text-brand hover:underline"
      >
        <Plus className="size-3.5" />
        加一段轉機
      </button>
    </fieldset>
  );
}

const looksLikeUrl = (v: string) => /https?:\/\//i.test(v);

/**
 * 住宿位置：貼 Google Maps 分享連結（精準）或地址（免費地理編碼，可能只到區域），
 * 貼上 / 離開欄位時自動定位。使用者不必、也看不到經緯度欄位。
 */
function StayLocationField({
  stay,
  onPatch,
}: {
  stay: Accommodation;
  onPatch: (patch: Partial<Accommodation>) => void;
}) {
  // 受控於 stay.address（列表用 index 當 key，刪一筆時不能留自己的 state）
  const text = stay.address ?? "";
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  // 連結只看得出店名：記住連結，等使用者補地址
  const [linkOnly, setLinkOnly] = useState<{ name: string; url: string } | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  // 最新一次查詢的字串；回來時不是它就丟掉（使用者已經改了內容）
  const latestQuery = useRef("");
  const hasGeo = stay.lat != null && stay.lng != null;

  const locate = async (value: string) => {
    const q = value.trim();
    if (!q) return;
    latestQuery.current = q;
    setLoading(true);
    setFailed(false);
    try {
      let { result, busy, linkName, mapUrl } = await locateStay(q);
      if (busy) {
        // 查太快被擋：等一下自動再查一次，不要說成找不到
        await new Promise((r) => setTimeout(r, 2200));
        if (latestQuery.current !== q) return;
        ({ result, busy, linkName, mapUrl } = await locateStay(q));
      }
      if (latestQuery.current !== q) return;
      if (!result) {
        if (linkName && mapUrl) {
          setLinkOnly({ name: linkName, url: mapUrl });
          onPatch({ address: "", mapUrl, ...(stay.name ? {} : { name: linkName }) });
          return;
        }
        setFailed(true);
        return;
      }
      const isLink = Boolean(result.mapUrl);
      const address = isLink ? result.address ?? "" : q;
      onPatch({
        lat: result.lat,
        lng: result.lng,
        precision: result.precision,
        mapUrl: isLink ? result.mapUrl : linkOnly?.url,
        address,
        ...(result.name && !stay.name ? { name: result.name } : {}),
      });
      setLinkOnly(null);
    } catch {
      if (latestQuery.current === q) setFailed(true);
    } finally {
      if (latestQuery.current === q) setLoading(false);
    }
  };

  const onChange = (v: string) => {
    setFailed(false);
    latestQuery.current = "";
    setLoading(false);
    // 內容改了，舊座標就不算數
    onPatch({
      address: v,
      lat: undefined,
      lng: undefined,
      precision: undefined,
      mapUrl: linkOnly?.url,
    });
  };

  const checkUrl =
    stay.mapUrl ||
    (hasGeo
      ? `https://www.google.com/maps/search/?api=1&query=${stay.lat},${stay.lng}`
      : null);

  return (
    <div className="space-y-1.5">
      <input
        placeholder="貼上 Google Maps 分享連結或地址"
        value={text}
        onChange={(e) => onChange(e.target.value)}
        onPaste={(e) => {
          const pasted = e.clipboardData.getData("text");
          if (pasted.trim()) {
            e.preventDefault();
            onChange(pasted.trim());
            void locate(pasted);
          }
        }}
        onBlur={() => {
          if (!hasGeo && !loading && text.trim()) void locate(text);
        }}
        className={fieldClass}
      />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-bold">
        {loading ? (
          <span className="flex items-center gap-1 text-ink-faint">
            <Loader2 className="size-3.5 animate-spin" />
            {looksLikeUrl(text) ? "正在讀取連結位置…" : "正在找這個地址（最多約 7 秒）…"}
          </span>
        ) : hasGeo ? (
          <span
            className={cn(
              "flex items-center gap-1",
              stay.precision === "area" ? "text-coral" : "text-brand",
            )}
          >
            <MapPin className="size-3.5 shrink-0" />
            {stay.precision === "area"
              ? stay.mapUrl
                ? "只抓到大概位置，地圖上的點可能會偏"
                : "只找到大概區域，改貼 Google Maps 分享連結會更準"
              : "已定位"}
          </span>
        ) : failed ? (
          <span className="flex items-center gap-1 text-danger">
            <MapPin className="size-3.5 shrink-0" />
            {looksLikeUrl(text)
              ? "讀不到這個連結的位置，請改貼地址"
              : "找不到這個地址，改貼 Google Maps 分享連結最準"}
          </span>
        ) : linkOnly && !text.trim() ? (
          <span role="status" className="text-coral">
            <span className="block">這條連結只有店名「{linkOnly.name}」，沒有位置</span>
            <span className="block">請在上面再貼一次地址</span>
          </span>
        ) : text.trim() ? (
          <button
            type="button"
            onClick={() => void locate(text)}
            className="flex items-center gap-1 text-brand hover:underline"
          >
            <MapPin className="size-3.5" />
            定位
          </button>
        ) : null}

        {!loading && checkUrl && (
          <a
            href={checkUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 text-ink-faint hover:underline"
          >
            <ExternalLink className="size-3.5" />
            在 Google Maps 確認
          </a>
        )}

        <button
          type="button"
          onClick={() => setShowHelp((v) => !v)}
          className="ml-auto flex items-center gap-0.5 text-ink-faint hover:underline"
          aria-expanded={showHelp}
        >
          怎麼拿連結？
          <ChevronDown
            className={cn("size-3.5 transition", showHelp && "rotate-180")}
          />
        </button>
      </div>

      {showHelp && (
        <div className="grid gap-2 rounded-[12px] bg-surface-3 p-3 text-xs text-ink-soft sm:grid-cols-2">
          <p className="sm:col-span-2">
            <span className="block">share.google 開頭的連結是從 Google 搜尋分享的，只有店名</span>
            <span className="block">請改從地圖分享，或直接貼地址</span>
          </p>
          <div>
            <p className="font-bold">📱 手機（Google Maps App）</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4">
              <li>搜尋並點開你的住宿</li>
              <li>點「分享」→「複製連結」</li>
              <li>回來貼到上面的欄位</li>
            </ol>
          </div>
          <div>
            <p className="font-bold">💻 電腦（google.com/maps）</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4">
              <li>搜尋並點開你的住宿</li>
              <li>點左側的「分享」→「複製連結」</li>
              <li>回來貼到上面的欄位（直接複製網址列也可以）</li>
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}

function FormMessage({ state }: { state: { error?: string; ok?: string } }) {
  if (!state.error && !state.ok) return null;
  return (
    <p
      role={state.error ? "alert" : "status"}
      className="text-xs font-bold"
      style={{ color: state.error ? "var(--danger)" : "var(--brand-strong)" }}
    >
      {state.error ?? state.ok}
    </p>
  );
}

/** 我的日期與航班：每個人填自己的，航班只有自己看得到 */
export function MyTravelForm({
  tripId,
  flightInfo,
  schedule,
  tripStart,
  tripEnd,
  destination,
}: {
  tripId: string;
  flightInfo: FlightInfo;
  schedule: MemberSchedule | null;
  tripStart: string | null;
  tripEnd: string | null;
  destination: string;
}) {
  const [outbound, setOutbound] = useState<FlightLeg[]>(
    flightInfo.outbound.length ? flightInfo.outbound : [{}],
  );
  const [inbound, setInbound] = useState<FlightLeg[]>(
    flightInfo.inbound.length ? flightInfo.inbound : [{}],
  );
  const [planFrom, setPlanFrom] = useState<FlightPlanFrom>(flightInfo.planFrom);
  // null = 沒有手動改過：跟著航班走，沒有航班就用已儲存的 / 整趟的日期
  const [startEdit, setStart] = useState<string | null>(() => {
    const auto = scheduleFromFlight(flightInfo).start;
    return schedule && auto && schedule.start !== auto ? schedule.start : null;
  });
  const [endEdit, setEnd] = useState<string | null>(() => {
    const auto = scheduleFromFlight(flightInfo).end;
    return schedule && auto && schedule.end !== auto ? schedule.end : null;
  });
  const [state, action] = useActionState(saveMySchedule, {});
  const [clearing, startClear] = useTransition();
  const [clearMsg, setClearMsg] = useState<string | null>(null);

  // 去程出發日：去程各段裡最早的起飛日期，當作轉機段與整段回程的日期下限
  const earliestDepartDate = (legs: FlightLeg[]) =>
    legs
      .map((l) => datePart(l.departAt))
      .filter(Boolean)
      .sort()[0] || "";
  const outboundDepartDate = useMemo(
    () => earliestDepartDate(outbound),
    [outbound],
  );

  /**
   * 去程有異動時（含「帶入」）：一算出去程出發日，就把
   *  - 去程轉機段（第一段除外）
   *  - 整段回程
   * 裡「空的 / 早於出發日」的日期補上或夾到出發日 —— 都在事件處理裡做，不用 effect。
   */
  const handleOutboundChange = (next: FlightLeg[]) => {
    const floor = earliestDepartDate(next);
    let adjusted = next;
    if (floor && next.length > 1) {
      const tail = next.slice(1);
      const alignedTail = alignLegDates(tail, floor);
      if (alignedTail !== tail) adjusted = [next[0], ...alignedTail];
    }
    setOutbound(adjusted);
    if (floor) setInbound((prev) => alignLegDates(prev, floor));
  };

  /** 回程有異動時：立刻把空的 / 早於去程出發日的日期補上或夾到出發日 */
  const handleInboundChange = (next: FlightLeg[]) => {
    setInbound(
      outboundDepartDate ? alignLegDates(next, outboundDepartDate) : next,
    );
  };

  const cleanLegs = (legs: FlightLeg[]): FlightLeg[] =>
    legs
      .map((leg) =>
        Object.fromEntries(
          Object.entries(leg).filter(([, v]) => v !== "" && v != null),
        ),
      )
      .filter((leg) => Object.keys(leg).length > 0) as FlightLeg[];

  const flightPayload: FlightInfo = {
    outbound: cleanLegs(outbound),
    inbound: cleanLegs(inbound),
    planFrom,
  };
  const derived = scheduleFromFlight(flightPayload);
  const flightChanged =
    JSON.stringify(flightPayload) !==
    JSON.stringify({
      outbound: cleanLegs(flightInfo.outbound),
      inbound: cleanLegs(flightInfo.inbound),
      planFrom: flightInfo.planFrom,
    });
  const start = startEdit ?? derived.start ?? schedule?.start ?? tripStart ?? "";
  const end = endEdit ?? derived.end ?? schedule?.end ?? tripEnd ?? "";
  const unsaved =
    flightChanged || Boolean(schedule && (schedule.start !== start || schedule.end !== end));
  const hasAnyFlight =
    outbound.some((l) => l.departAt) || inbound.some((l) => l.departAt);
  const googleFlightsHref = `https://www.google.com/travel/flights?q=${encodeURIComponent(
    `Flights to ${destination}`,
  )}`;

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="flightInfo" value={JSON.stringify(flightPayload)} />

      <div className="grid grid-cols-2 gap-2.5">
        <DateRangeField
          className="col-span-2"
          startLabel="我哪天到"
          endLabel="我哪天離開"
          startName="startDate"
          endName="endDate"
          value={{ start, end }}
          onChange={(v) => {
            // 只記住真的改過的那個，另一個繼續跟著航班
            if (v.start !== start) setStart(v.start);
            if (v.end !== end) setEnd(v.end);
          }}
        />
        <TimeField
          label="幾點到"
          name="arriveTime"
          fromFlight={derived.arriveAt}
          saved={schedule?.arriveAt ?? null}
        />
        <TimeField
          label="幾點離開"
          name="leaveTime"
          fromFlight={derived.leaveAt}
          saved={schedule?.leaveAt ?? null}
        />
      </div>
      <p className="text-[11px] font-medium text-ink-faint">
        <span className="block">日期和時間團員看得到，方便約會合</span>
        <span className="block">下面的航班只有你自己看得到</span>
      </p>

      {hasAnyFlight ? (
        <a
          href={googleFlightsHref}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-faint transition hover:text-brand"
        >
          <Plane className="size-3.5" />
          情緒一定要有出口，也可以是登機口
        </a>
      ) : (
        <a
          href={googleFlightsHref}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 rounded-[16px] border border-dashed border-line px-4 py-3 text-sm font-bold text-ink-soft transition hover:border-brand hover:text-brand"
        >
          <Plane className="size-4" />
          退一步海闊天空，進一步國際航空
        </a>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <DirectionEditor
          label="去程"
          direction="departure"
          segments={outbound}
          onChange={handleOutboundChange}
          floorDate={outboundDepartDate || undefined}
        />
        <DirectionEditor
          label="回程"
          direction="arrival"
          segments={inbound}
          onChange={handleInboundChange}
          floorDate={outboundDepartDate || undefined}
        />
      </div>

      {outboundDepartDate && (
        <p className="text-[11px] font-medium text-ink-faint">
          去程出發日為 {outboundDepartDate}，回程與轉機段的日期會自動連動、不早於這天。
        </p>
      )}

      {/* 出發日算哪一天 */}
      <div className="flex flex-wrap items-center gap-3 rounded-[16px] border border-line p-3">
        <span className="text-xs font-bold text-ink-soft">我的行程從哪裡開始算</span>
        <div
          className="inline-flex rounded-[999px] border border-line p-0.5 text-xs font-bold"
          style={{ background: "var(--surface-3)" }}
        >
          {(
            [
              ["destination", "抵達當地"],
              ["origin", "從家裡出發"],
            ] as const
          ).map(([v, t]) => (
            <button
              key={v}
              type="button"
              aria-pressed={planFrom === v}
              onClick={() => setPlanFrom(v)}
              className={cn(
                "rounded-[999px] px-3 py-1.5 transition",
                planFrom === v ? "text-white" : "text-ink-faint",
              )}
              style={planFrom === v ? { background: "var(--brand)" } : undefined}
            >
              {t}
            </button>
          ))}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <SaveButton label="儲存我的日期與航班" />
        {schedule && (
          <button
            type="button"
            disabled={clearing}
            onClick={() => {
              if (!window.confirm("清除你在這趟行程的日期與航班？其他人的不受影響。")) return;
              startClear(async () => {
                const res = await clearMySchedule(tripId);
                setClearMsg(res.error ?? null);
                if (res.error) return;
                setOutbound([{}]);
                setInbound([{}]);
                setStart(null);
                setEnd(null);
              });
            }}
            className="text-xs font-bold text-ink-faint hover:underline disabled:opacity-60"
          >
            {clearing ? "清除中…" : "清除我的資料"}
          </button>
        )}
      </div>
      {unsaved && (
        <p role="status" className="text-xs font-bold text-coral">
          <span className="block">還沒儲存</span>
          <span className="block">按下儲存，整趟日期才會跟著改</span>
        </p>
      )}
      <FormMessage state={clearMsg ? { error: clearMsg } : unsaved && state.ok ? {} : state} />
    </form>
  );
}

/** 有航班就顯示航班推出來的時間，沒有才讓使用者自己填 */
function TimeField({
  label,
  name,
  fromFlight,
  saved,
}: {
  label: string;
  name: string;
  fromFlight: string | null;
  saved: string | null;
}) {
  return (
    <label className="text-xs font-bold text-ink-faint">
      {label}（{fromFlight ? "依航班" : "選填"}）
      {fromFlight ? (
        <input key="flight" type="time" value={timePart(fromFlight)} readOnly className={cn(fieldClass, "opacity-70")} />
      ) : (
        <input key="manual" type="time" name={name} defaultValue={timePart(saved ?? "")} className={fieldClass} />
      )}
    </label>
  );
}

/** 住宿：大家共用 */
export function StaysForm({
  tripId,
  accommodationInfo,
  tripStart,
}: {
  tripId: string;
  tripStart: string | null;
  accommodationInfo: Accommodation[];
}) {
  const [stays, setStays] = useState<Accommodation[]>(accommodationInfo);
  const [state, action] = useActionState(updateTripStays, {});
  // base = 目前編輯內容是從哪個版本改的。畫面更新帶來新版本時：
  // 沒有未儲存的修改（或剛存好）就換成新的；有的話保留原本的 base，儲存時伺服器會發現有人改過
  const [base, setBase] = useState(accommodationInfo);
  const [seen, setSeen] = useState({ prop: accommodationInfo, state });
  if (seen.prop !== accommodationInfo || seen.state !== state) {
    const justSaved = seen.state !== state && Boolean(state.ok);
    setSeen({ prop: accommodationInfo, state });
    if (justSaved || JSON.stringify(stays) === JSON.stringify(base)) {
      setBase(accommodationInfo);
      setStays(accommodationInfo);
    }
  }
  const updateStay = (i: number, patch: Partial<Accommodation>) =>
    setStays((s) => s.map((v, idx) => (idx === i ? { ...v, ...patch } : v)));

  const staysPayload = stays
    .map((s) => ({
      ...s,
      lat: s.lat != null && !Number.isNaN(s.lat) ? s.lat : undefined,
      lng: s.lng != null && !Number.isNaN(s.lng) ? s.lng : undefined,
    }))
    .filter((s) => (s.name ?? "").trim() !== "");

  return (
    <form action={action} className="space-y-4">
      <input type="hidden" name="tripId" value={tripId} />
      <input type="hidden" name="known" value={JSON.stringify(base)} />
      <input type="hidden" name="accommodationInfo" value={JSON.stringify(staysPayload)} />

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="tide-eyebrow">住宿</span>
          <button
            type="button"
            onClick={() => setStays((s) => [...s, {}])}
            className="flex items-center gap-1 text-xs font-bold text-brand hover:underline"
          >
            <Plus className="size-3.5" />
            加一筆
          </button>
        </div>

        {stays.length === 0 && (
          <p className="text-xs text-ink-faint">尚未新增住宿。</p>
        )}

        {stays.map((stay, i) => (
          <div key={i} className="space-y-2 rounded-[16px] border border-line p-3">
            <div className="flex items-center gap-2">
              <input
                placeholder="住宿名稱"
                value={stay.name ?? ""}
                onChange={(e) => updateStay(i, { name: e.target.value })}
                className={fieldClass}
              />
              <button
                type="button"
                onClick={() => setStays((s) => s.filter((_, idx) => idx !== i))}
                className="shrink-0 rounded-full p-1.5 text-ink-faint transition hover:brightness-95"
                aria-label="移除住宿"
              >
                <Trash2 className="size-4" />
              </button>
            </div>
            <StayLocationField
              stay={stay}
              onPatch={(patch) => updateStay(i, patch)}
            />
            <DateRangeField
              startLabel="Check-in"
              endLabel="Check-out"
              value={{ start: stay.checkIn ?? "", end: stay.checkOut ?? "" }}
              onChange={(v) => updateStay(i, { checkIn: v.start, checkOut: v.end })}
              openAt={stays[i - 1]?.checkOut || tripStart || undefined}
              clearable
            />
          </div>
        ))}
      </div>

      <SaveButton label="儲存住宿" />
      <FormMessage state={state} />
    </form>
  );
}
