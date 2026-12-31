"use client";

import { useMemo, useState } from "react";
import {
  Check,
  MapPin,
  Pencil,
  Plus,
  Star,
  Trash2,
  Upload,
} from "lucide-react";
import {
  CATEGORY_META,
  MEAL_SLOT_LABELS,
  PLACE_CATEGORY_ORDER,
  type PlaceCategory,
  type SavedList,
  type SavedPlace,
} from "@/lib/places/types";
import { cn } from "@/lib/utils";
import { SubmitButton } from "@/components/submit-button";
import { ConfirmSubmitButton } from "@/components/confirm-submit-button";
import {
  createList,
  deleteList,
  deleteSavedPlace,
  toggleVisited,
  updateList,
} from "./actions";
import { ImportModal } from "./import-modal";
import { PlaceForm } from "./place-form";

type VisitFilter = "all" | "unvisited" | "visited";

/** 營業時間資料超過 6 個月 → 提示出發前再確認 */
function isStale(updatedAt: string): boolean {
  const t = Date.parse(updatedAt);
  if (Number.isNaN(t)) return false;
  return Date.now() - t > 180 * 24 * 60 * 60 * 1000;
}

/** 這間店在哪些清單（多對多；舊資料只有主清單） */
function listsOf(p: SavedPlace): string[] {
  return p.list_ids ?? (p.list_id ? [p.list_id] : []);
}
const inList = (p: SavedPlace, id: string) => listsOf(p).includes(id);

export function PlacesManager({
  places,
  lists,
}: {
  places: SavedPlace[];
  lists: SavedList[];
}) {
  const [listError, setListError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [cat, setCat] = useState<PlaceCategory | "all">("all");
  const [visit, setVisit] = useState<VisitFilter>("all");
  const [listFilter, setListFilter] = useState<string | "all">("all");
  const [creatingList, setCreatingList] = useState(false);
  const [importing, setImporting] = useState(false);

  const defaultListId = useMemo(
    () => lists.find((l) => l.is_default)?.id ?? lists[0]?.id ?? "",
    [lists],
  );
  const listById = useMemo(
    () => new Map(lists.map((l) => [l.id, l])),
    [lists],
  );
  // 一間店可以在多份清單：每份清單都算它一次
  const listCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of places) {
      for (const id of p.list_ids ?? (p.list_id ? [p.list_id] : [])) {
        m.set(id, (m.get(id) ?? 0) + 1);
      }
    }
    return m;
  }, [places]);

  const catCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const p of places) {
      if (listFilter !== "all" && !inList(p, listFilter)) continue;
      for (const c of new Set([p.place_category, ...(p.also_categories ?? [])])) {
        m.set(c, (m.get(c) ?? 0) + 1);
      }
    }
    return m;
  }, [places, listFilter]);

  const shown = useMemo(
    () =>
      places.filter((p) => {
        if (listFilter !== "all" && !inList(p, listFilter)) return false;
        // 分類篩選也看「也算」：咖啡廳也算甜點，篩甜點時一樣會出現
        if (
          cat !== "all" &&
          p.place_category !== cat &&
          !(p.also_categories ?? []).includes(cat)
        ) {
          return false;
        }
        if (visit === "unvisited" && p.visited) return false;
        if (visit === "visited" && !p.visited) return false;
        return true;
      }),
    [places, cat, visit, listFilter],
  );

  const activeList =
    listFilter !== "all" ? listById.get(listFilter) : undefined;

  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-ink-soft">
          共 {places.length} 個地點
          {places.some((p) => p.geo_pending) && (
            <span className="ml-2 text-xs font-bold" style={{ color: "var(--amber)" }}>
              · {places.filter((p) => p.geo_pending).length} 個缺座標
            </span>
          )}
        </p>
        {!adding && !editingId && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setImporting(true)}
              className="tide-btn-ghost !py-2 !text-sm"
            >
              <Upload className="size-4" />
              批次匯入
            </button>
            <button
              type="button"
              onClick={() => setAdding(true)}
              className="tide-btn !py-2 !text-sm"
            >
              <Plus className="size-4" />
              新增地點
            </button>
          </div>
        )}
      </div>

      {importing && (
        <ImportModal
          lists={lists}
          defaultListId={
            listFilter !== "all" ? listFilter : defaultListId
          }
          onDone={() => setImporting(false)}
        />
      )}

      {adding && (
        <PlaceForm
          lists={lists}
          defaultListId={defaultListId}
          currentListId={listFilter !== "all" ? listFilter : undefined}
          onDone={() => setAdding(false)}
        />
      )}

      {/* 清單切換器 */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <FilterChip active={listFilter === "all"} onClick={() => setListFilter("all")}>
            全部 {places.length}
          </FilterChip>
          {lists.map((l) => (
            <FilterChip
              key={l.id}
              active={listFilter === l.id}
              onClick={() => setListFilter(l.id)}
            >
              <span
                className="mr-1 inline-block size-2 rounded-full align-middle"
                style={{ background: l.color ?? "var(--brand)" }}
              />
              {l.title} {listCounts.get(l.id) ?? 0}
            </FilterChip>
          ))}
          <button
            type="button"
            onClick={() => setCreatingList((v) => !v)}
            className="rounded-[999px] border border-dashed border-line px-3 py-1.5 text-xs font-bold text-ink-faint transition hover:border-brand hover:text-brand"
          >
            ＋ 新清單
          </button>
        </div>

        {listError && (
          <p className="text-xs font-bold" style={{ color: "var(--danger)" }}>
            {listError}
          </p>
        )}

        {creatingList && (
          <form
            action={async (fd) => {
              setListError(null);
              const res = await createList(fd);
              if (res?.error) setListError(res.error);
              else setCreatingList(false);
            }}
            className="flex flex-wrap items-center gap-2 rounded-[14px] border border-line p-2.5"
            style={{ background: "var(--surface-3)" }}
          >
            <input
              name="title"
              required
              maxLength={60}
              placeholder="清單名稱，例：東京必去 / 網美咖啡"
              className="tide-field !rounded-[10px] !py-1.5 !text-sm flex-1"
            />
            <input
              type="color"
              name="color"
              defaultValue="#12a5a0"
              className="size-9 shrink-0 rounded-[10px] border border-line bg-transparent"
              aria-label="清單顏色"
            />
            <SubmitButton className="tide-btn !py-1.5 !text-xs shrink-0" pendingLabel="建立中…">
              建立
            </SubmitButton>
          </form>
        )}

        {activeList && !activeList.is_default && (
          <div className="flex flex-wrap items-center gap-2 rounded-[14px] border border-line p-2.5">
            <form
              action={async (fd) => {
                setListError(null);
                const res = await updateList(fd);
                if (res?.error) setListError(res.error);
              }}
              className="flex flex-1 flex-wrap items-center gap-2"
            >
              <input type="hidden" name="id" value={activeList.id} />
              <input
                name="title"
                defaultValue={activeList.title}
                maxLength={60}
                key={activeList.id}
                className="tide-field !rounded-[10px] !py-1.5 !text-sm flex-1"
              />
              <input
                type="color"
                name="color"
                defaultValue={activeList.color ?? "#12a5a0"}
                key={`c-${activeList.id}`}
                className="size-9 shrink-0 rounded-[10px] border border-line bg-transparent"
                aria-label="清單顏色"
              />
              <SubmitButton
                pendingLabel="儲存中…"
                className="tide-btn-ghost !py-1.5 !text-xs shrink-0"
              >
                更名 / 換色
              </SubmitButton>
            </form>
            <form action={deleteList}>
              <input type="hidden" name="id" value={activeList.id} />
              <ConfirmSubmitButton
                confirmMessage={`刪除清單「${activeList.title}」？裡面的地點會移到「未分類」。`}
                className="rounded-[999px] px-2.5 py-1.5 text-xs font-bold"
                style={{ color: "var(--danger)" }}
              >
                <Trash2 className="size-3.5" />
                刪清單
              </ConfirmSubmitButton>
            </form>
          </div>
        )}
      </div>

      {/* 分類 / 造訪篩選 */}
      <div className="space-y-2">
        <div className="flex flex-wrap gap-1.5">
          <FilterChip active={cat === "all"} onClick={() => setCat("all")}>
            全部
          </FilterChip>
          {PLACE_CATEGORY_ORDER.filter((c) => catCounts.get(c)).map((c) => (
            <FilterChip key={c} active={cat === c} onClick={() => setCat(c)}>
              {CATEGORY_META[c].emoji} {CATEGORY_META[c].label} {catCounts.get(c)}
            </FilterChip>
          ))}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {(
            [
              ["all", "不分"],
              ["unvisited", "未造訪"],
              ["visited", "已造訪"],
            ] as const
          ).map(([v, lbl]) => (
            <FilterChip key={v} active={visit === v} onClick={() => setVisit(v)} subtle>
              {lbl}
            </FilterChip>
          ))}
        </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-[24px] border border-dashed border-line px-4 py-12 text-center text-sm text-ink-faint">
          {places.length === 0
            ? "還沒有收藏任何地點。貼一個 Google Maps 連結開始吧。"
            : "這個篩選條件下沒有地點。"}
        </p>
      ) : (
        <ul className="space-y-2.5">
          {shown.map((p) =>
            editingId === p.id ? (
              <li key={p.id}>
                <PlaceForm
                  place={p}
                  lists={lists}
                  defaultListId={defaultListId}
                  onDone={() => setEditingId(null)}
                />
              </li>
            ) : (
              <li
                key={p.id}
                className="tide-card flex flex-wrap items-start gap-3 p-4"
              >
                <span
                  className="flex size-10 shrink-0 items-center justify-center rounded-[14px] text-lg"
                  style={{ background: "var(--brand-tint)" }}
                >
                  {CATEGORY_META[p.place_category].emoji}
                </span>

                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate text-base font-bold text-ink">
                      {p.name}
                    </span>
                    {p.priority > 0 && (
                      <span className="flex items-center" title={`想去程度 ${p.priority}`}>
                        {Array.from({ length: p.priority }).map((_, i) => (
                          <Star
                            key={i}
                            className="size-3 fill-current"
                            style={{ color: "var(--sun)" }}
                          />
                        ))}
                      </span>
                    )}
                    {p.geo_pending && (
                      <span
                        className="rounded-[999px] px-1.5 py-0.5 text-[10px] font-bold"
                        style={{ background: "var(--amber-tint)", color: "var(--amber)" }}
                      >
                        缺座標
                      </span>
                    )}
                    {p.opening_hours && isStale(p.updated_at) && (
                      <span
                        className="rounded-[999px] px-1.5 py-0.5 text-[10px] font-bold"
                        style={{ background: "var(--amber-tint)", color: "var(--amber)" }}
                        title={`營業時間最後更新於 ${p.updated_at.slice(0, 10)}`}
                      >
                        營業時間待確認
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-medium text-ink-faint">
                    {listsOf(p)
                      .map((id) => listById.get(id))
                      .filter((l): l is SavedList => !!l)
                      .map((l) => (
                        <span key={l.id} className="inline-flex items-center gap-1">
                          <span
                            className="inline-block size-2 rounded-full"
                            style={{ background: l.color ?? "var(--brand)" }}
                          />
                          {l.title}
                        </span>
                      ))}
                    {listsOf(p).length > 0 && <span>·</span>}
                    <span>
                      {CATEGORY_META[p.place_category].label}
                      {(p.also_categories ?? []).length > 0 &&
                        ` · 也算 ${(p.also_categories ?? [])
                          .map((c) => CATEGORY_META[c].label)
                          .join("、")}`}
                    </span>
                    <span>·</span>
                    <span>{p.meal_slots.map((s) => MEAL_SLOT_LABELS[s]).join(" / ")}</span>
                    {p.price_level && (
                      <>
                        <span>·</span>
                        <span>{"$".repeat(p.price_level)}</span>
                      </>
                    )}
                  </div>
                  {p.tags.length > 0 && (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {p.tags.map((t) => (
                        <span
                          key={t}
                          className="rounded-[999px] px-2 py-0.5 text-[10px] font-bold"
                          style={{ background: "var(--surface-3)", color: "var(--ink-soft)" }}
                        >
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                  {p.address && (
                    <div className="mt-1.5 flex items-start gap-1 text-[11px] text-ink-faint">
                      <MapPin className="mt-0.5 size-3 shrink-0" />
                      <span className="line-clamp-1">{p.address}</span>
                    </div>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1">
                  <form action={toggleVisited}>
                    <input type="hidden" name="id" value={p.id} />
                    <input type="hidden" name="next" value={(!p.visited).toString()} />
                    <SubmitButton
                      icon={<Check className="size-3.5" />}
                      title={p.visited ? "標為未造訪" : "標為已造訪"}
                      className={cn(
                        "flex items-center gap-1 rounded-[999px] border px-2.5 py-1.5 text-[11px] font-bold transition",
                        p.visited
                          ? "border-transparent text-white"
                          : "border-line text-ink-faint hover:border-brand hover:text-brand",
                      )}
                      style={p.visited ? { background: "var(--brand)" } : undefined}
                    >
                      {p.visited ? "去過" : "沒去過"}
                    </SubmitButton>
                  </form>
                  <button
                    type="button"
                    onClick={() => setEditingId(p.id)}
                    className="rounded-full p-2 text-ink-faint transition hover:bg-surface-3 hover:text-ink-soft"
                    aria-label="編輯"
                  >
                    <Pencil className="size-4" />
                  </button>
                  <form action={deleteSavedPlace}>
                    <input type="hidden" name="id" value={p.id} />
                    <ConfirmSubmitButton
                      confirmMessage={`從口袋名單刪除「${p.name}」？`}
                      className="rounded-full p-2 transition hover:bg-surface-3"
                      style={{ color: "var(--danger)" }}
                      aria-label="刪除"
                    >
                      <Trash2 className="size-4" />
                    </ConfirmSubmitButton>
                  </form>
                </div>
              </li>
            ),
          )}
        </ul>
      )}
    </div>
  );
}

function FilterChip({
  active,
  subtle,
  onClick,
  children,
}: {
  active: boolean;
  subtle?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "rounded-[999px] border px-3 py-1.5 text-xs font-bold transition",
        active
          ? "border-transparent text-white"
          : "border-line bg-surface text-ink-soft hover:border-brand",
      )}
      style={
        active
          ? { background: subtle ? "var(--brand-deep)" : "var(--brand)" }
          : undefined
      }
    >
      {children}
    </button>
  );
}
