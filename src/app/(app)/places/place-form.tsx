"use client";

import { useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { Link2, Loader2, Sparkles } from "lucide-react";
import {
  ALL_MEAL_SLOTS,
  CATEGORY_META,
  MEAL_SLOT_LABELS,
  PLACE_CATEGORY_ORDER,
  type MealSlot,
  type PlaceCategory,
  type SavedList,
  type SavedPlace,
} from "@/lib/places/types";
import { cn } from "@/lib/utils";
import {
  addSavedPlace,
  fetchPlaceHoursFromOsm,
  resolvePlaceInput,
  updateSavedPlace,
} from "./actions";

const field = "tide-field !rounded-[14px] !py-2 !text-sm";
const label = "text-xs font-bold text-ink-faint";

function SaveButton({ isEdit }: { isEdit: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={pending} className="tide-btn !py-2 !text-sm">
      {pending && <Loader2 className="size-4 animate-spin" />}
      {isEdit ? "儲存變更" : "加入口袋名單"}
    </button>
  );
}

export function PlaceForm({
  place,
  onDone,
  lists,
  defaultListId,
  currentListId,
}: {
  place?: SavedPlace;
  onDone: () => void;
  lists: SavedList[];
  defaultListId: string;
  currentListId?: string;
}) {
  const isEdit = Boolean(place);
  const formRef = useRef<HTMLFormElement>(null);

  const [category, setCategory] = useState<PlaceCategory>(
    place?.place_category ?? "restaurant",
  );
  // 可以同時放在多份清單；第一個是主清單
  const [listIds, setListIds] = useState<string[]>(() => {
    const primary = place?.list_id ?? currentListId ?? defaultListId ?? lists[0]?.id ?? "";
    const rest = (place?.list_ids ?? []).filter((id) => id !== primary);
    return primary ? [primary, ...rest] : rest;
  });
  const toggleList = (id: string) =>
    setListIds((cur) =>
      cur.includes(id)
        ? cur.length > 1
          ? cur.filter((x) => x !== id)
          : cur // 至少留一份清單
        : [...cur, id],
    );
  // 「也算」的分類（主分類以外，例如咖啡廳也算甜點）
  const [also, setAlso] = useState<PlaceCategory[]>(place?.also_categories ?? []);
  const [formError, setFormError] = useState<string | null>(null);
  const [rawTypes, setRawTypes] = useState<string>(
    place?.raw_types?.join(",") ?? "",
  );
  const [placeKind, setPlaceKind] = useState<"poi" | "custom_pin">(
    place?.place_kind ?? "poi",
  );
  const [slots, setSlots] = useState<MealSlot[]>(
    place?.meal_slots?.length
      ? place.meal_slots
      : CATEGORY_META[place?.place_category ?? "restaurant"].defaultSlots,
  );
  const [slotsTouched, setSlotsTouched] = useState(isEdit);
  const [coords, setCoords] = useState({
    lat: place?.latitude?.toString() ?? "",
    lng: place?.longitude?.toString() ?? "",
    address: place?.address ?? "",
    regionKey: place?.region_key ?? "",
  });
  const [nameVal, setNameVal] = useState(place?.name ?? "");
  const [sourceUrl, setSourceUrl] = useState(place?.source_url ?? "");
  const [externalId, setExternalId] = useState(place?.external_place_id ?? "");
  const [closedWdays, setClosedWdays] = useState<number[]>(
    place?.opening_hours?.closed_wdays ?? [],
  );
  const WD_KEYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const;
  const [weekly, setWeekly] = useState<Record<string, [string, string][]>>(
    () => {
      const w = place?.opening_hours?.weekly ?? {};
      const out: Record<string, [string, string][]> = {};
      for (const k of WD_KEYS) if (w[k]?.length) out[k] = w[k] as [string, string][];
      return out;
    },
  );
  const [showHours, setShowHours] = useState(
    () => Object.keys(place?.opening_hours?.weekly ?? {}).length > 0,
  );

  function setRange(wd: number, idx: number, pos: 0 | 1, val: string) {
    const key = WD_KEYS[wd];
    setWeekly((cur) => {
      const rows = (cur[key] ?? [["", ""]]).map(
        (r) => [...r] as [string, string],
      );
      rows[idx][pos] = val;
      return { ...cur, [key]: rows };
    });
  }
  function addRange(wd: number) {
    const key = WD_KEYS[wd];
    setWeekly((cur) => ({ ...cur, [key]: [...(cur[key] ?? []), ["", ""]] }));
  }
  function clearDay(wd: number) {
    const key = WD_KEYS[wd];
    setWeekly((cur) => {
      const n = { ...cur };
      delete n[key];
      return n;
    });
  }
  const [paste, setPaste] = useState("");
  const [resolveMsg, setResolveMsg] = useState<string | null>(null);
  const [resolving, startResolve] = useTransition();
  const [hoursMsg, setHoursMsg] = useState<string | null>(null);
  const [loadingHours, startHours] = useTransition();

  function pullOsmHours() {
    const lat = Number(coords.lat);
    const lng = Number(coords.lng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !nameVal.trim()) {
      setHoursMsg("要先有座標和店名。");
      return;
    }
    setHoursMsg(null);
    startHours(async () => {
      const r = await fetchPlaceHoursFromOsm(lat, lng, nameVal);
      if (r.error) {
        setHoursMsg(r.error);
        return;
      }
      if (r.weekly) {
        const next: Record<string, [string, string][]> = {};
        for (const k of WD_KEYS)
          if (r.weekly[k]?.length) next[k] = r.weekly[k];
        setWeekly(next);
        setShowHours(true);
      }
      if (r.closedWdays?.length) setClosedWdays(r.closedWdays);
      setHoursMsg(
        `已從 OpenStreetMap 帶入${
          r.matchedName ? `（${r.matchedName}）` : ""
        }：${r.raw ?? ""} —— 請核對`,
      );
    });
  }

  function pickCategory(c: PlaceCategory) {
    setCategory(c);
    setAlso((cur) => cur.filter((x) => x !== c));
    if (!slotsTouched) setSlots(CATEGORY_META[c].defaultSlots);
  }

  function toggleSlot(s: MealSlot) {
    setSlotsTouched(true);
    setSlots((cur) =>
      cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s],
    );
  }

  function runResolve() {
    if (!paste.trim()) return;
    setResolveMsg(null);
    startResolve(async () => {
      const r = await resolvePlaceInput(paste);
      if (r.name) setNameVal(r.name);
      if (r.sourceUrl) setSourceUrl(r.sourceUrl);
      if (r.externalPlaceId) setExternalId(r.externalPlaceId);
      setCoords((c) => ({
        lat: r.lat != null ? String(r.lat) : c.lat,
        lng: r.lng != null ? String(r.lng) : c.lng,
        address: r.address ?? c.address,
        regionKey: r.regionKey ?? c.regionKey,
      }));
      if (r.rawTypes) setRawTypes(r.rawTypes.join(","));
      if (r.category && r.category !== "other") {
        setCategory(r.category);
        if (!slotsTouched) setSlots(CATEGORY_META[r.category].defaultSlots);
      }
      const catMsg =
        r.category && r.category !== "other"
          ? `，分類先猜「${CATEGORY_META[r.category].label}」${
              r.categoryConfident ? "" : "（不太確定，請確認）"
            }`
          : "";
      setResolveMsg(
        r.note ??
          (r.lat != null
            ? `已帶入座標，可再微調下方欄位${catMsg}。`
            : `已帶入店名${catMsg}。`),
      );
    });
  }

  return (
    <form
      ref={formRef}
      action={async (fd) => {
        setFormError(null);
        const res = isEdit ? await updateSavedPlace(fd) : await addSavedPlace(fd);
        if (res?.error) {
          setFormError(res.error);
          return;
        }
        if (!isEdit) formRef.current?.reset();
        onDone();
      }}
      className="space-y-3 rounded-[18px] border border-line p-4"
      style={{ background: "var(--surface-3)" }}
    >
      {place && <input type="hidden" name="id" value={place.id} />}
      <input type="hidden" name="sourceUrl" value={sourceUrl} />
      <input type="hidden" name="externalPlaceId" value={externalId} />
      <input type="hidden" name="regionKey" value={coords.regionKey} />
      <input type="hidden" name="closedWdays" value={closedWdays.join(",")} />
      <input
        type="hidden"
        name="weeklyHours"
        value={JSON.stringify(
          Object.fromEntries(
            Object.entries(weekly)
              .map(([k, rows]) => [
                k,
                rows.filter(([a, b]) => a && b),
              ])
              .filter(([, rows]) => (rows as unknown[]).length > 0),
          ),
        )}
      />
      <input type="hidden" name="listId" value={listIds[0] ?? ""} />
      {listIds.map((id) => (
        <input key={id} type="hidden" name="listIds" value={id} />
      ))}
      {also.map((c) => (
        <input key={c} type="hidden" name="alsoCategories" value={c} />
      ))}
      <input type="hidden" name="rawTypes" value={rawTypes} />
      <input type="hidden" name="placeKind" value={placeKind} />
      {slots.map((s) => (
        <input key={s} type="hidden" name="mealSlots" value={s} />
      ))}

      {/* 貼連結 / 名稱快速帶入 */}
      <div className="space-y-1.5">
        <span className={label}>
          <Link2 className="mr-1 inline size-3.5" />
          貼 Google Maps 連結或地點名稱
        </span>
        <div className="flex gap-2">
          <input
            value={paste}
            onChange={(e) => setPaste(e.target.value)}
            placeholder="https://maps.app.goo.gl/… 或「金峰魯肉飯 台北」"
            className={field}
          />
          <button
            type="button"
            onClick={runResolve}
            disabled={resolving || !paste.trim()}
            className="tide-btn-ghost shrink-0 !py-2 !text-xs"
          >
            {resolving ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <Sparkles className="size-4" />
            )}
            解析
          </button>
        </div>
        {resolveMsg && (
          <p className="text-[11px] font-medium text-ink-faint">{resolveMsg}</p>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className={label}>
          店名
          <input
            name="name"
            required
            value={nameVal}
            onChange={(e) => setNameVal(e.target.value)}
            className={field}
          />
        </label>
        <div className={label}>
          清單（可複選）
          <div className="mt-1 flex flex-wrap gap-1.5">
            {lists.map((l) => {
              const on = listIds.includes(l.id);
              return (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => toggleList(l.id)}
                  aria-pressed={on}
                  className={cn(
                    "rounded-[999px] border px-2.5 py-1 text-xs font-bold transition",
                    on
                      ? "border-transparent text-white"
                      : "border-line bg-surface text-ink-soft hover:border-brand",
                  )}
                  style={on ? { background: l.color ?? "var(--brand)" } : undefined}
                >
                  {l.title}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* 分類 */}
      <div>
        <span className={label}>分類</span>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {PLACE_CATEGORY_ORDER.map((c) => (
            <button
              key={c}
              type="button"
              onClick={() => pickCategory(c)}
              className={cn(
                "rounded-[999px] border px-2.5 py-1 text-xs font-bold transition",
                category === c
                  ? "border-transparent text-white"
                  : "border-line bg-surface text-ink-soft hover:border-brand",
              )}
              style={category === c ? { background: "var(--brand)" } : undefined}
            >
              {CATEGORY_META[c].emoji} {CATEGORY_META[c].label}
            </button>
          ))}
        </div>
        <input type="hidden" name="placeCategory" value={category} />
      </div>

      {/* 也算：一間店可以同時符合多種類型，排程兩種時段都能挑（同一趟只會出現一次） */}
      <div>
        <span className={label}>也算（可複選，選填）</span>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {PLACE_CATEGORY_ORDER.filter((c) => c !== category && c !== "hotel").map((c) => {
            const on = also.includes(c);
            return (
              <button
                key={c}
                type="button"
                onClick={() =>
                  setAlso((cur) => (on ? cur.filter((x) => x !== c) : [...cur, c]))
                }
                aria-pressed={on}
                className={cn(
                  "rounded-[999px] border px-2.5 py-1 text-xs font-bold transition",
                  on
                    ? "border-brand bg-brand-tint text-ink"
                    : "border-dashed border-line bg-surface text-ink-faint hover:border-brand",
                )}
              >
                {CATEGORY_META[c].emoji} {CATEGORY_META[c].label}
              </button>
            );
          })}
        </div>
        <p className="mt-1 text-[11px] text-ink-faint">
          例：咖啡廳也有賣甜點 → 勾「甜點」，排程的甜點時段也能挑到它。
        </p>
      </div>

      {/* 適合時段 */}
      <div>
        <span className={label}>適合時段（排程用）</span>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {ALL_MEAL_SLOTS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => toggleSlot(s)}
              className={cn(
                "rounded-[999px] border px-2.5 py-1 text-xs font-bold transition",
                slots.includes(s)
                  ? "border-transparent text-white"
                  : "border-line bg-surface text-ink-soft hover:border-brand",
              )}
              style={
                slots.includes(s) ? { background: "var(--brand-deep)" } : undefined
              }
            >
              {MEAL_SLOT_LABELS[s]}
            </button>
          ))}
        </div>
      </div>

      <label className={label}>
        地址
        <input
          name="address"
          value={coords.address}
          onChange={(e) => setCoords((c) => ({ ...c, address: e.target.value }))}
          className={field}
        />
      </label>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className={label}>
          緯度
          <input
            name="latitude"
            type="number"
            step="any"
            value={coords.lat}
            onChange={(e) => setCoords((c) => ({ ...c, lat: e.target.value }))}
            className={field}
          />
        </label>
        <label className={label}>
          經度
          <input
            name="longitude"
            type="number"
            step="any"
            value={coords.lng}
            onChange={(e) => setCoords((c) => ({ ...c, lng: e.target.value }))}
            className={field}
          />
        </label>
        <label className={label}>
          想去程度
          <select name="priority" defaultValue={place?.priority ?? 0} className={field}>
            <option value={0}>普通</option>
            <option value={1}>想去</option>
            <option value={2}>很想去</option>
            <option value={3}>一定要去</option>
          </select>
        </label>
        <label className={label}>
          停留（分）
          <input
            name="avgDurationMin"
            type="number"
            min={10}
            step={5}
            defaultValue={place?.avg_duration_min ?? ""}
            placeholder={String(CATEGORY_META[category].defaultDurationMin)}
            className={field}
          />
        </label>
      </div>

      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className={label}>
          價位
          <select
            name="priceLevel"
            defaultValue={place?.price_level ?? ""}
            className={field}
          >
            <option value="">—</option>
            <option value={1}>$</option>
            <option value={2}>$$</option>
            <option value={3}>$$$</option>
            <option value={4}>$$$$</option>
          </select>
        </label>
        <label className={label}>
          我的評分
          <select
            name="userRating"
            defaultValue={place?.user_rating ?? ""}
            className={field}
          >
            <option value="">—</option>
            {[1, 2, 3, 4, 5].map((n) => (
              <option key={n} value={n}>
                {n} ★
              </option>
            ))}
          </select>
        </label>
        <label className={cn(label, "flex items-center gap-2 pt-5")}>
          <input
            type="checkbox"
            name="visited"
            defaultChecked={place?.visited ?? false}
            className="size-4 accent-[var(--brand)]"
          />
          已經去過了
        </label>
        <label className={cn(label, "flex items-center gap-2 pt-5")}>
          <input
            type="checkbox"
            checked={placeKind === "custom_pin"}
            onChange={(e) =>
              setPlaceKind(e.target.checked ? "custom_pin" : "poi")
            }
            className="size-4 accent-[var(--brand)]"
          />
          自訂座標點（沒有對應店家）
        </label>
      </div>

      <div>
        <span className={label}>公休日（排程會避開，不設就不判定）</span>
        <div className="mt-1 flex flex-wrap gap-1.5">
          {["日", "一", "二", "三", "四", "五", "六"].map((d, wd) => (
            <button
              key={wd}
              type="button"
              onClick={() =>
                setClosedWdays((cur) =>
                  cur.includes(wd)
                    ? cur.filter((x) => x !== wd)
                    : [...cur, wd],
                )
              }
              className={cn(
                "size-8 rounded-full border text-xs font-bold transition",
                closedWdays.includes(wd)
                  ? "border-transparent text-white"
                  : "border-line bg-surface text-ink-soft hover:border-brand",
              )}
              style={
                closedWdays.includes(wd)
                  ? { background: "var(--danger)" }
                  : undefined
              }
            >
              {d}
            </button>
          ))}
        </div>
      </div>

      <div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowHours((v) => !v)}
            className="text-xs font-bold text-ink-faint hover:text-brand"
          >
            {showHours ? "▾" : "▸"} 每週營業時段（進階，可填精準的換天判斷）
          </button>
          <button
            type="button"
            onClick={pullOsmHours}
            disabled={loadingHours || !coords.lat || !coords.lng}
            className="tide-btn-ghost !py-1 !text-[11px]"
          >
            {loadingHours ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Sparkles className="size-3.5" />
            )}
            從 OpenStreetMap 帶入
          </button>
        </div>
        {hoursMsg && (
          <p className="mt-1 text-[11px] font-medium text-ink-faint">
            {hoursMsg}
          </p>
        )}
        {showHours && (
          <div className="mt-2 space-y-1.5">
            {["日", "一", "二", "三", "四", "五", "六"].map((d, wd) => {
              const rows = weekly[WD_KEYS[wd]] ?? [];
              return (
                <div key={wd} className="flex flex-wrap items-center gap-1.5">
                  <span className="w-6 text-xs font-bold text-ink-soft">
                    週{d}
                  </span>
                  {rows.length === 0 ? (
                    <button
                      type="button"
                      onClick={() => addRange(wd)}
                      className="rounded-[999px] border border-line px-2 py-1 text-[11px] font-bold text-ink-faint hover:border-brand hover:text-brand"
                    >
                      ＋ 設營業時段
                    </button>
                  ) : (
                    <>
                      {rows.map((r, idx) => (
                        <span key={idx} className="flex items-center gap-1">
                          <input
                            type="time"
                            value={r[0]}
                            onChange={(e) =>
                              setRange(wd, idx, 0, e.target.value)
                            }
                            className="tide-field !rounded-[8px] !px-1.5 !py-1 !text-xs"
                          />
                          <span className="text-ink-faint">–</span>
                          <input
                            type="time"
                            value={r[1]}
                            onChange={(e) =>
                              setRange(wd, idx, 1, e.target.value)
                            }
                            className="tide-field !rounded-[8px] !px-1.5 !py-1 !text-xs"
                          />
                        </span>
                      ))}
                      <button
                        type="button"
                        onClick={() => addRange(wd)}
                        className="text-[11px] font-bold text-ink-faint hover:text-brand"
                      >
                        ＋段
                      </button>
                      <button
                        type="button"
                        onClick={() => clearDay(wd)}
                        className="text-[11px] font-bold text-ink-faint hover:text-[var(--danger)]"
                      >
                        清除
                      </button>
                    </>
                  )}
                </div>
              );
            })}
            <p className="text-[11px] text-ink-faint">
              有填的那天以這裡為準；沒填的天用「公休日」判斷，都沒有就不判定營業時間。
            </p>
          </div>
        )}
      </div>

      <label className={label}>
        標籤（用空白或逗號分隔）
        <input
          name="tags"
          defaultValue={place?.tags?.join(" ") ?? ""}
          placeholder="拉麵 排隊 打卡 親子"
          className={field}
        />
      </label>

      <label className={label}>
        備註（只有你看得到）
        <textarea
          name="notes"
          rows={2}
          defaultValue={place?.notes ?? ""}
          className={cn(field, "resize-y")}
        />
      </label>

      {formError && (
        <p
          className="rounded-[12px] px-3 py-2 text-xs font-bold"
          style={{ background: "var(--coral-tint)", color: "var(--danger)" }}
        >
          {formError}
        </p>
      )}

      <div className="flex items-center gap-2">
        <SaveButton isEdit={isEdit} />
        <button
          type="button"
          onClick={onDone}
          className="rounded-[999px] px-3 py-2 text-xs font-bold text-ink-faint transition hover:text-ink-soft"
        >
          取消
        </button>
      </div>
    </form>
  );
}
