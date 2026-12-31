import type { Metadata } from "next";
import { AlertTriangle, ShieldCheck } from "lucide-react";
import { requireSiteAdmin } from "@/lib/admin";

export const metadata: Metadata = { title: "後台管理" };

type Overview = {
  userCount: number;
  groupCount: number;
  tripCount: number;
  itineraryItemCount: number;
  expenseCount: number;
  expenseTotal: number;
  newUsers7d: number;
  newGroups7d: number;
  newTrips7d: number;
  newItems7d: number;
  newExpenses7d: number;
  activeUsers7d: number;
};

type UserRow = {
  id: string;
  email: string | null;
  full_name: string | null;
  created_at: string;
  group_count: number;
  paid_expense_count: number;
};

type GroupRow = {
  id: string;
  name: string;
  created_at: string;
  member_count: number;
  trip_count: number;
  creator_email: string | null;
};

type TripRow = {
  id: string;
  destination: string;
  start_date: string | null;
  end_date: string | null;
  group_name: string | null;
  item_count: number;
  expense_count: number;
  expense_total: number;
};

const ROW_LIMIT = 100;
const num = (n: number | null | undefined) =>
  (n ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 });
const day = (s: string | null) => (s ? s.slice(0, 10) : "—");

function StatCard({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="tide-card p-4 !rounded-[18px]">
      <div className="text-xs font-bold text-ink-faint">{label}</div>
      <div className="mt-1.5 text-3xl font-bold text-ink">
        {value}
      </div>
      {hint && (
        <div className="mt-1 text-[11px] font-bold" style={{ color: "var(--brand-strong)" }}>{hint}</div>
      )}
    </div>
  );
}

const th = "px-4 py-2.5 text-left text-xs font-bold text-ink-faint";
const td = "px-4 py-3 text-sm text-ink-soft whitespace-nowrap";

export default async function AdminPage() {
  const { supabase } = await requireSiteAdmin();

  const [ovRes, usersRes, groupsRes, tripsRes] = await Promise.all([
    supabase.rpc("admin_overview"),
    supabase.rpc("admin_list_users"),
    supabase.rpc("admin_list_groups"),
    supabase.rpc("admin_list_trips"),
  ]);

  const setupError =
    ovRes.error || usersRes.error || groupsRes.error || tripsRes.error;

  if (setupError) {
    return (
      <div className="space-y-4">
        <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight text-ink">
          <ShieldCheck className="size-6" style={{ color: "var(--brand)" }} />
          後台管理
        </h1>
        <div className="flex items-start gap-3 rounded-[18px] p-4 text-sm" style={{ background: "var(--sun-tint)", color: "#8a5a00" }}>
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <div>
            <p className="font-semibold">後台函式尚未就緒</p>
            <p className="mt-1">
              請先在 Supabase → SQL Editor 執行{" "}
              <code className="rounded bg-white/60 px-1">
                supabase/migrations/0002_phase5_admin.sql
              </code>
              ，並把自己 insert 進 <code>site_admins</code>。
            </p>
            <p className="mt-1 text-xs opacity-80">錯誤：{setupError.message}</p>
          </div>
        </div>
      </div>
    );
  }

  const ov = ovRes.data as Overview;
  const users = (usersRes.data ?? []) as UserRow[];
  const groups = (groupsRes.data ?? []) as GroupRow[];
  const trips = (tripsRes.data ?? []) as TripRow[];

  return (
    <div className="space-y-8">
      <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight text-ink">
        <ShieldCheck className="size-6" style={{ color: "var(--brand)" }} />
        後台管理
      </h1>

      <section className="space-y-3">
        <h2 className="tide-eyebrow">
          全站統計
        </h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
          <StatCard label="使用者" value={num(ov.userCount)} hint={`近 7 天 +${num(ov.newUsers7d)}`} />
          <StatCard label="群組" value={num(ov.groupCount)} hint={`近 7 天 +${num(ov.newGroups7d)}`} />
          <StatCard label="行程" value={num(ov.tripCount)} hint={`近 7 天 +${num(ov.newTrips7d)}`} />
          <StatCard label="行程項目" value={num(ov.itineraryItemCount)} hint={`近 7 天 +${num(ov.newItems7d)}`} />
          <StatCard label="支出筆數" value={num(ov.expenseCount)} hint={`近 7 天 +${num(ov.newExpenses7d)}`} />
          <StatCard label="支出總額" value={`$${num(ov.expenseTotal)}`} />
          <StatCard label="近 7 天活躍使用者" value={num(ov.activeUsers7d)} hint="有建群組或記帳" />
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="tide-eyebrow">
          使用者（{users.length}）
        </h2>
        <div className="tide-card overflow-x-auto !p-0">
          <table className="w-full border-collapse text-sm">
            <thead style={{ background: "var(--surface-3)" }}>
              <tr>
                <th className={th}>Email</th>
                <th className={th}>姓名</th>
                <th className={th}>註冊日</th>
                <th className={th}>群組數</th>
                <th className={th}>付款筆數</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {users.slice(0, ROW_LIMIT).map((u) => (
                <tr key={u.id}>
                  <td className={td}>{u.email ?? "—"}</td>
                  <td className={td}>{u.full_name ?? "—"}</td>
                  <td className={td}>{day(u.created_at)}</td>
                  <td className={td}>{num(u.group_count)}</td>
                  <td className={td}>{num(u.paid_expense_count)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {users.length > ROW_LIMIT && (
          <p className="text-xs text-ink-faint">只顯示前 {ROW_LIMIT} 筆。</p>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="tide-eyebrow">
          群組（{groups.length}）
        </h2>
        <div className="tide-card overflow-x-auto !p-0">
          <table className="w-full border-collapse text-sm">
            <thead style={{ background: "var(--surface-3)" }}>
              <tr>
                <th className={th}>名稱</th>
                <th className={th}>建立者</th>
                <th className={th}>建立日</th>
                <th className={th}>成員</th>
                <th className={th}>行程</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {groups.slice(0, ROW_LIMIT).map((g) => (
                <tr key={g.id}>
                  <td className={td}>{g.name}</td>
                  <td className={td}>{g.creator_email ?? "—"}</td>
                  <td className={td}>{day(g.created_at)}</td>
                  <td className={td}>{num(g.member_count)}</td>
                  <td className={td}>{num(g.trip_count)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {groups.length > ROW_LIMIT && (
          <p className="text-xs text-ink-faint">只顯示前 {ROW_LIMIT} 筆。</p>
        )}
      </section>

      <section className="space-y-3">
        <h2 className="tide-eyebrow">
          行程（{trips.length}）
        </h2>
        <div className="tide-card overflow-x-auto !p-0">
          <table className="w-full border-collapse text-sm">
            <thead style={{ background: "var(--surface-3)" }}>
              <tr>
                <th className={th}>目的地</th>
                <th className={th}>群組</th>
                <th className={th}>日期</th>
                <th className={th}>項目</th>
                <th className={th}>支出筆數</th>
                <th className={th}>支出總額</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {trips.slice(0, ROW_LIMIT).map((t) => (
                <tr key={t.id}>
                  <td className={td}>{t.destination}</td>
                  <td className={td}>{t.group_name ?? "—"}</td>
                  <td className={td}>
                    {t.start_date || t.end_date
                      ? `${day(t.start_date)} ~ ${day(t.end_date)}`
                      : "—"}
                  </td>
                  <td className={td}>{num(t.item_count)}</td>
                  <td className={td}>{num(t.expense_count)}</td>
                  <td className={td}>${num(t.expense_total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {trips.length > ROW_LIMIT && (
          <p className="text-xs text-ink-faint">只顯示前 {ROW_LIMIT} 筆。</p>
        )}
      </section>
    </div>
  );
}
