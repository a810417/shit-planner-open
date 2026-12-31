"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Link2, Loader2, Plus, Unlink } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  createChainTrip,
  detachTripFromChain,
  getTripChain,
  listMyGroups,
  type ChainTripRow,
} from "./chain-actions";

const fieldClass = "tide-field !rounded-[14px] !py-2 !text-sm";

export function ChainPanel({
  tripId,
  destination,
  endDate,
}: {
  tripId: string;
  destination: string;
  endDate: string | null;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [chainId, setChainId] = useState<string | null>(null);
  const [chainName, setChainName] = useState<string | null>(null);
  const [trips, setTrips] = useState<ChainTripRow[] | null>(null);
  const [groups, setGroups] = useState<{ id: string; name: string }[] | null>(null);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<string | null>(null);
  const [showAdd, setShowAdd] = useState(false);

  const [groupId, setGroupId] = useState("");
  const [nextDestination, setNextDestination] = useState("");
  const [nextStart, setNextStart] = useState(endDate ?? "");
  const [nextEnd, setNextEnd] = useState("");
  const [newChainName, setNewChainName] = useState(`${destination} 系列`);

  const reload = () => {
    Promise.all([getTripChain(tripId), listMyGroups()]).then(
      ([c, g]) => {
        setChainId(c.chainId);
        setChainName(c.chainName);
        setTrips(c.trips);
        setGroups(g);
        if (g.length > 0 && !groupId) setGroupId(g[0].id);
      },
    );
  };

  useEffect(() => {
    if (open && trips === null) reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  function submitAdd() {
    setMsg(null);
    const fd = new FormData();
    fd.set("groupId", groupId);
    fd.set("destination", nextDestination);
    fd.set("startDate", nextStart);
    fd.set("endDate", nextEnd);
    if (chainId) fd.set("chainId", chainId);
    else {
      fd.set("newChainName", newChainName);
      fd.set("prevTripId", tripId);
    }
    start(async () => {
      const res = await createChainTrip(fd);
      if (res.error) setMsg(res.error);
      else if (res.id) router.push(`/trips/${res.id}`);
    });
  }

  function detach() {
    if (!window.confirm("把這趟行程移出串接？其他段行程不受影響。")) return;
    const fd = new FormData();
    fd.set("tripId", tripId);
    start(async () => {
      await detachTripFromChain(fd);
      reload();
    });
  }

  return (
    <div className="rounded-[20px] border border-line bg-card p-3.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-sm font-bold text-ink-soft"
      >
        <span className="inline-flex items-center gap-1.5">
          <Link2 className="size-4" />
          行程串接{chainName ? `：${chainName}` : ""}
        </span>
        <span className="text-xs font-medium text-ink-faint">
          {open ? "收起" : "展開"}
        </span>
      </button>

      {open && (
        <div className="mt-3 space-y-3">
          <p className="text-xs font-medium text-ink-faint">
            把多趟獨立的行程串成一條線（例：英國 → 法國 → 西班牙），各自獨立編排，但可以接續查看、新增下一段時自動帶入日期建議。可以跨群組串接。
          </p>

          {trips !== null && trips.length > 0 && (
            <ul className="space-y-1.5">
              {trips.map((t) => (
                <li
                  key={t.id}
                  className={cn(
                    "flex items-center justify-between gap-2 rounded-[14px] border px-3 py-2 text-xs",
                    t.id === tripId
                      ? "border-brand bg-[var(--brand-tint)]"
                      : "border-line bg-surface",
                  )}
                >
                  <a href={`/trips/${t.id}`} className="min-w-0 flex-1 truncate">
                    <span className="font-bold text-ink">{t.destination}</span>
                    <span className="ml-1.5 text-ink-faint">
                      {t.start_date ?? "?"} → {t.end_date ?? "?"}
                    </span>
                    {t.id === tripId && (
                      <span className="ml-1.5 font-bold text-brand">（這趟）</span>
                    )}
                  </a>
                </li>
              ))}
            </ul>
          )}

          {chainId && (
            <button
              type="button"
              disabled={pending}
              onClick={detach}
              className="inline-flex items-center gap-1 text-xs font-bold text-ink-faint hover:text-[var(--coral)]"
            >
              <Unlink className="size-3.5" /> 把這趟移出串接
            </button>
          )}

          {showAdd ? (
            <div className="space-y-2 rounded-[14px] border border-dashed border-line p-3">
              {!chainId && (
                <input
                  placeholder="串接名稱（例：2026 歐洲長征）"
                  value={newChainName}
                  onChange={(e) => setNewChainName(e.target.value)}
                  className={fieldClass}
                />
              )}
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={groupId}
                  onChange={(e) => setGroupId(e.target.value)}
                  className={fieldClass}
                >
                  {(groups ?? []).map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.name}
                    </option>
                  ))}
                </select>
                <input
                  placeholder="下一段目的地"
                  value={nextDestination}
                  onChange={(e) => setNextDestination(e.target.value)}
                  className={fieldClass}
                />
                <input
                  type="date"
                  value={nextStart}
                  onChange={(e) => setNextStart(e.target.value)}
                  className={fieldClass}
                />
                <input
                  type="date"
                  value={nextEnd}
                  onChange={(e) => setNextEnd(e.target.value)}
                  className={fieldClass}
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={pending || !groupId || !nextDestination}
                  onClick={submitAdd}
                  className="tide-btn !px-4 !py-1.5 !text-xs"
                >
                  {pending && <Loader2 className="size-3.5 animate-spin" />}
                  建立並接上
                </button>
                <button
                  type="button"
                  onClick={() => setShowAdd(false)}
                  className="text-xs font-bold text-ink-faint"
                >
                  取消
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setShowAdd(true)}
              className="inline-flex items-center gap-1 text-xs font-bold text-brand"
            >
              <Plus className="size-3.5" /> 新增接續行程
            </button>
          )}

          {msg && <p className="text-xs font-medium text-ink-faint">{msg}</p>}
        </div>
      )}
    </div>
  );
}
