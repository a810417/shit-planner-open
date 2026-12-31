"use client";

import { useMemo, useRef, useState, useTransition } from "react";
import { ChevronDown, ListPlus, Loader2, Upload, X } from "lucide-react";
import {
  CATEGORY_META,
  PLACE_CATEGORY_ORDER,
  type PlaceCategory,
  type SavedList,
} from "@/lib/places/types";
import { cn } from "@/lib/utils";
import {
  commitImport,
  importPlaces,
  type ImportPreview,
  type StagedPlace,
} from "./actions";

const field =
  "tide-field !rounded-[10px] !py-1.5 !text-sm";

export function ImportModal({
  lists,
  defaultListId,
  onDone,
}: {
  lists: SavedList[];
  defaultListId: string;
  onDone: () => void;
}) {
  const [tab, setTab] = useState<"paste" | "file">("paste");
  const [text, setText] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const [listId, setListId] = useState(defaultListId || lists[0]?.id || "");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [staged, setStaged] = useState<StagedPlace[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [showGuide, setShowGuide] = useState(false);

  // 確認畫面分組：Google 清單一組一組（依 listTitle），其餘歸「其他地點」
  const groups = useMemo(() => {
    const m = new Map<string | null, number[]>();
    staged.forEach((s, i) => {
      const k = s.listTitle ?? null;
      m.set(k, [...(m.get(k) ?? []), i]);
    });
    return [...m.entries()].sort(([a], [b]) =>
      a === null ? 1 : b === null ? -1 : 0,
    );
  }, [staged]);
  const existingTitles = useMemo(
    () => new Set(lists.map((l) => l.title.trim().toLowerCase())),
    [lists],
  );

  function runParse() {
    setMsg(null);
    const fd = new FormData();
    if (tab === "paste") {
      if (!text.trim()) return;
      fd.set("text", text);
    } else {
      const f = fileRef.current?.files?.[0];
      if (!f) return;
      fd.set("file", f);
    }
    start(async () => {
      try {
        const res = await importPlaces(fd);
        if (res.error) {
          setMsg(res.error);
          return;
        }
        setPreview(res);
        setStaged(res.staged);
        if (res.staged.length === 0) {
          setMsg(
            res.failedLists > 0
              ? "讀不到這個清單。確認清單已設成「分享」（有連結的人都能查看），或改用 Google Takeout 檔案匯入。"
              : "沒有解析到可匯入的地點。換個格式或改用 Google Takeout 檔案試試。",
          );
        }
      } catch (e) {
        setMsg(e instanceof Error ? e.message : "解析失敗。");
      }
    });
  }

  function runCommit() {
    setMsg(null);
    const fd = new FormData();
    fd.set("listId", listId);
    fd.set("items", JSON.stringify(staged));
    start(async () => {
      try {
        await commitImport(fd);
        onDone();
      } catch (e) {
        setMsg(e instanceof Error ? e.message : "匯入失敗。");
      }
    });
  }

  const patch = (i: number, p: Partial<StagedPlace>) =>
    setStaged((cur) => cur.map((s, idx) => (idx === i ? { ...s, ...p } : s)));
  const remove = (i: number) =>
    setStaged((cur) => cur.filter((_, idx) => idx !== i));
  const setGroupCategory = (title: string | null, category: PlaceCategory) =>
    setStaged((cur) =>
      cur.map((s) => ((s.listTitle ?? null) === title ? { ...s, category } : s)),
    );

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center overflow-y-auto p-4 sm:p-8"
      style={{ background: "rgba(6,20,24,.45)" }}
      onClick={onDone}
    >
      <div
        className="tide-card w-full max-w-2xl p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg font-bold text-ink">批次匯入口袋名單</h2>
          <button
            type="button"
            onClick={onDone}
            className="rounded-full p-1.5 text-ink-faint transition hover:bg-surface-3"
            aria-label="關閉"
          >
            <X className="size-4" />
          </button>
        </div>

        {!preview ? (
          <div className="space-y-3">
            <div className="flex gap-1.5">
              {(
                [
                  ["paste", "貼上連結 / 文字"],
                  ["file", "上傳 Takeout 檔案"],
                ] as const
              ).map(([v, lbl]) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setTab(v)}
                  className={cn(
                    "rounded-[999px] border px-3 py-1.5 text-xs font-bold transition",
                    tab === v
                      ? "border-transparent text-white"
                      : "border-line bg-surface text-ink-soft hover:border-brand",
                  )}
                  style={tab === v ? { background: "var(--brand)" } : undefined}
                >
                  {lbl}
                </button>
              ))}
            </div>

            {tab === "paste" ? (
              <>
                <textarea
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  rows={7}
                  placeholder={
                    "一行一個，可以一次貼好幾個清單：\nhttps://maps.app.goo.gl/…（美食清單）\nhttps://maps.app.goo.gl/…（咖啡廳清單）\n也可以貼單一地點連結或「店名 城市」"
                  }
                  className={cn(field, "w-full resize-y font-mono !text-xs")}
                />
                <p className="text-[11px] text-ink-faint">
                  <strong>推薦貼 Google Maps 清單的分享連結</strong>：每個清單會變成一份同名的口袋名單，座標也一起帶進來。
                </p>
                <ListLinkGuide
                  open={showGuide}
                  onToggle={() => setShowGuide((v) => !v)}
                />
              </>
            ) : (
              <>
                <label className="flex cursor-pointer items-center gap-2 rounded-[12px] border border-dashed border-line px-3 py-6 text-sm text-ink-soft transition hover:border-brand">
                  <Upload className="size-4" />
                  <span>選擇檔案（.csv / .json / .kml）</span>
                  <input
                    ref={fileRef}
                    type="file"
                    accept=".csv,.json,.geojson,.kml,text/csv,application/json"
                    className="hidden"
                    onChange={() => setMsg(null)}
                  />
                </label>
                <p className="text-[11px] text-ink-faint">
                  <strong>推薦</strong>：到{" "}
                  <a
                    href="https://takeout.google.com/"
                    target="_blank"
                    rel="noreferrer"
                    className="underline"
                  >
                    Google Takeout
                  </a>{" "}
                  勾「Saved」下載，每個清單會是一個 CSV，檔名就是清單名。KMZ 壓縮檔請先解壓成 .kml。
                </p>
              </>
            )}

            {msg && (
              <p className="text-xs font-medium" style={{ color: "var(--danger)" }}>
                {msg}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={onDone}
                className="rounded-[999px] px-3 py-2 text-xs font-bold text-ink-faint"
              >
                取消
              </button>
              <button
                type="button"
                onClick={runParse}
                disabled={pending}
                className="tide-btn !py-2 !text-sm"
              >
                {pending && <Loader2 className="size-4 animate-spin" />}
                解析
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="rounded-[12px] px-3 py-2 text-xs" style={{ background: "var(--surface-3)" }}>
              {preview.format === "google-list"
                ? "Google 分享清單"
                : `解析格式：${preview.format}`}{" "}
              · 共 {staged.length} 筆
              {preview.scrapedLists > 0 &&
                ` · 讀到 ${preview.scrapedLists} 個清單`}
              {preview.failedLists > 0 && (
                <span style={{ color: "var(--amber)" }}>
                  {" "}
                  · {preview.failedLists} 個清單讀不到（沒開分享，或超過一次 10 個）
                </span>
              )}
              {preview.overflow > 0 && (
                <span style={{ color: "var(--amber)" }}>
                  {" "}
                  · 超過單次 40 筆，還有 {preview.overflow} 筆沒處理（分批再匯一次）
                </span>
              )}
              {preview.needGeo > 0 && (
                <span style={{ color: "var(--amber)" }}>
                  {" "}
                  · {preview.needGeo} 筆這次沒查到座標，可先匯入之後補
                </span>
              )}
            </div>

            <div className="max-h-[52vh] space-y-3 overflow-y-auto">
              {groups.map(([title, idxs]) => (
                <section key={title ?? "__other"} className="space-y-1.5">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[10px] bg-surface-3 px-2.5 py-2">
                    {title ? (
                      <>
                        <ListPlus className="size-4 shrink-0 text-brand" />
                        <span className="min-w-0 truncate text-sm font-bold text-ink">
                          {title}
                        </span>
                        <span className="text-[11px] text-ink-faint">
                          {idxs.length} 間 ·{" "}
                          {existingTitles.has(title.trim().toLowerCase())
                            ? "併入既有同名清單"
                            : "建立新清單"}
                        </span>
                      </>
                    ) : (
                      <label className="flex min-w-0 flex-1 flex-wrap items-center gap-2 text-xs font-bold text-ink-faint">
                        其他地點（{idxs.length}）匯入到
                        <select
                          value={listId}
                          onChange={(e) => setListId(e.target.value)}
                          className={cn(field, "!w-auto min-w-0")}
                        >
                          {lists.map((l) => (
                            <option key={l.id} value={l.id}>
                              {l.title}
                            </option>
                          ))}
                        </select>
                      </label>
                    )}
                    <select
                      value=""
                      onChange={(e) => {
                        if (e.target.value)
                          setGroupCategory(title, e.target.value as PlaceCategory);
                      }}
                      className={cn(field, "ml-auto !w-auto !py-1 !text-xs")}
                      aria-label="整組改分類"
                    >
                      <option value="">整組改分類…</option>
                      {PLACE_CATEGORY_ORDER.map((c) => (
                        <option key={c} value={c}>
                          {CATEGORY_META[c].emoji} {CATEGORY_META[c].label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <ul className="space-y-1.5">
                    {idxs.map((i) => {
                      const s = staged[i];
                      return (
                        <li
                          key={i}
                          className="flex flex-wrap items-center gap-1.5 rounded-[10px] border border-line p-2"
                        >
                          <input
                            value={s.name}
                            onChange={(e) => patch(i, { name: e.target.value })}
                            className={cn(field, "min-w-0 flex-1 basis-40")}
                          />
                          <select
                            value={s.category}
                            onChange={(e) =>
                              patch(i, { category: e.target.value as PlaceCategory })
                            }
                            className={cn(field, "!w-auto")}
                          >
                            {PLACE_CATEGORY_ORDER.map((c) => (
                              <option key={c} value={c}>
                                {CATEGORY_META[c].emoji} {CATEGORY_META[c].label}
                              </option>
                            ))}
                          </select>
                          {s.existing && (
                            <span
                              className="basis-full rounded-[8px] px-2 py-1 text-[11px] font-bold"
                              style={{ background: "var(--brand-tint)", color: "var(--ink-soft)" }}
                            >
                              已在口袋名單
                              {s.existing.lists.length > 0 && `（${s.existing.lists.join("、")}）`}
                              ：不重複新增，會加進這份清單
                              {s.category !== s.existing.category &&
                                !s.existing.alsoCategories.includes(s.category) &&
                                s.category !== "hotel" &&
                                `，並加上「也算 ${CATEGORY_META[s.category].label}」`}
                            </span>
                          )}
                          {s.geoPending ? (
                            <span
                              className="rounded-[999px] px-1.5 py-0.5 text-[10px] font-bold"
                              style={{ background: "var(--amber-tint)", color: "var(--amber)" }}
                            >
                              缺座標
                            </span>
                          ) : (
                            <span className="text-[10px] text-ink-faint">
                              {s.lat?.toFixed(3)}, {s.lng?.toFixed(3)}
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => remove(i)}
                            className="rounded-full p-1 text-ink-faint hover:text-[var(--danger)]"
                            aria-label="移除"
                          >
                            <X className="size-3.5" />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              ))}
            </div>

            {msg && (
              <p className="text-xs font-medium" style={{ color: "var(--danger)" }}>
                {msg}
              </p>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setPreview(null);
                  setStaged([]);
                }}
                className="rounded-[999px] px-3 py-2 text-xs font-bold text-ink-faint"
              >
                重來
              </button>
              <button
                type="button"
                onClick={runCommit}
                disabled={pending || staged.length === 0}
                className="tide-btn !py-2 !text-sm"
              >
                {pending && <Loader2 className="size-4 animate-spin" />}
                {(() => {
                  const merged = staged.filter((x) => x.existing).length;
                  const fresh = staged.length - merged;
                  return merged > 0
                    ? `匯入（新增 ${fresh}・更新 ${merged}）`
                    : `匯入 ${staged.length} 筆`;
                })()}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

/** 「怎麼拿 Google Maps 清單連結」教學卡：手機 / 電腦兩欄，窄螢幕自動上下疊 */
function ListLinkGuide({
  open,
  onToggle,
}: {
  open: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="rounded-[12px] border border-line">
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-xs font-bold text-ink-soft"
      >
        怎麼拿 Google Maps 清單的分享連結？
        <ChevronDown className={cn("size-4 shrink-0 transition", open && "rotate-180")} />
      </button>
      {open && (
        <div className="grid gap-3 border-t border-line p-3 text-xs text-ink-soft sm:grid-cols-2">
          <div>
            <p className="font-bold text-ink">📱 手機（Google Maps App）</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4">
              <li>點下方的「已儲存」</li>
              <li>點開你要匯入的清單（例如「泰國美食」）</li>
              <li>點右上角「⋯」或「分享」→「分享清單」</li>
              <li>若詢問權限，選「任何知道連結的人都能查看」</li>
              <li>「複製連結」，回來貼到上面，一行一個</li>
            </ol>
          </div>
          <div>
            <p className="font-bold text-ink">💻 電腦（google.com/maps）</p>
            <ol className="mt-1 list-decimal space-y-0.5 pl-4">
              <li>點左上角選單 ☰ →「已儲存」</li>
              <li>找到要匯入的清單，點旁邊的「⋯」→「分享清單」</li>
              <li>開啟「連結分享」後「複製連結」</li>
              <li>回來貼到上面，多個清單就一行貼一個</li>
            </ol>
          </div>
          <p className="text-[11px] text-ink-faint sm:col-span-2">
            清單必須開啟分享才讀得到；一次最多 10 個清單。讀不到的話，可以改用「上傳 Takeout 檔案」。
          </p>
        </div>
      )}
    </div>
  );
}
