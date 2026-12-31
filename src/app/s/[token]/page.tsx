import type { Metadata } from "next";
import Link from "next/link";
import { ArrowRight, BedDouble, CalendarRange, Eye, LogIn, MapPin, Plane } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import type { Accommodation, ItineraryCategory, ItineraryItem } from "@/lib/types";
import { ThemeToggle } from "@/components/theme-toggle";
import { getPunchlinesForDestination } from "@/lib/spots/punchlines";
import { DestinationHero } from "@/app/(app)/trips/[tripId]/destination-hero";
import { TripMap } from "@/app/(app)/trips/[tripId]/trip-map";
import { ItineraryBoard } from "@/app/(app)/trips/[tripId]/itinerary-board";

/**
 * 分享出去的行程（純預覽模式）：不用登入就能看，只讀 get_shared_trip（migration 0014）回傳的欄位 ——
 * 航班只有機場與時間、住宿只有名稱與日期、沒有費用 / 成員 / 編排功能。
 * 群組成員點進來會看到「切換到編排模式」。
 */

type SharedLeg = { from: string | null; to: string | null; departAt: string | null; arriveAt: string | null };
type SharedStay = {
  name: string | null;
  checkIn: string | null;
  checkOut: string | null;
  lat: number | null;
  lng: number | null;
};
type SharedItem = {
  date: string;
  start_time: string | null;
  end_time: string | null;
  duration_minutes: number | null;
  title: string;
  category: ItineraryCategory;
  latitude: number | null;
  longitude: number | null;
  social_link: string | null;
};
type SharedTrip = {
  destination: string;
  start_date: string | null;
  end_date: string | null;
  flight: { outbound: SharedLeg[]; inbound: SharedLeg[] };
  stays: SharedStay[];
  items: SharedItem[];
  viewer_is_member: boolean;
  trip_id: string | null;
};

async function loadShared(token: string): Promise<SharedTrip | null> {
  if (!/^[A-Za-z0-9_-]{24,64}$/.test(token)) return null;
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_shared_trip", { p_token: token });
  if (error || !data) return null;
  return data as SharedTrip;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ token: string }>;
}): Promise<Metadata> {
  const trip = await loadShared((await params).token);
  return {
    title: trip ? `${trip.destination} 的行程` : "找不到分享的行程",
    // 分享連結不給搜尋引擎收錄
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

function buildDays(start: string | null, end: string | null): string[] {
  if (!start || !end) return [];
  const s = new Date(`${start}T00:00:00Z`);
  const e = new Date(`${end}T00:00:00Z`);
  if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime()) || e < s) return [];
  const out: string[] = [];
  for (let d = new Date(s); d <= e && out.length < 90; d.setUTCDate(d.getUTCDate() + 1)) {
    out.push(d.toISOString().slice(0, 10));
  }
  return out;
}

const fmt = (dt: string | null) => (dt ? dt.replace("T", " ").slice(5, 16).replace("-", "/") : "—");

/** 一段方向的航班路線：TPE 10/03 00:55 → SIN 05:20（轉機）→ CNX 16:35 */
function FlightRoute({ title, legs }: { title: string; legs: SharedLeg[] }) {
  if (legs.length === 0) return null;
  const stops: { code: string; time: string; note?: string }[] = [];
  legs.forEach((l, i) => {
    if (i === 0) stops.push({ code: l.from || "?", time: fmt(l.departAt) });
    stops.push({
      code: l.to || "?",
      time: fmt(l.arriveAt),
      note: i < legs.length - 1 ? `轉機，${fmt(legs[i + 1].departAt)} 再出發` : undefined,
    });
  });
  return (
    <div className="space-y-1.5">
      <p className="text-xs font-bold text-ink-faint">{title}</p>
      <ol className="flex flex-wrap items-center gap-x-2 gap-y-1.5">
        {stops.map((s, i) => (
          <li key={i} className="flex items-center gap-2">
            {i > 0 && <ArrowRight className="size-3.5 shrink-0 text-ink-faint" />}
            <span className="rounded-[12px] border border-line bg-surface px-2.5 py-1 text-sm">
              <strong className="text-ink">{s.code}</strong>{" "}
              <span className="text-ink-faint">{s.time}</span>
              {s.note && <span className="block text-[11px] text-coral">{s.note}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export default async function SharedTripPage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token } = await params;
  const [trip, supabase] = await Promise.all([loadShared(token), createClient()]);
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const header = (
    <header
      className="sticky top-0 z-10 border-b border-line backdrop-blur-md"
      style={{ background: "color-mix(in srgb, var(--surface) 72%, transparent)" }}
    >
      <div className="mx-auto flex w-full max-w-4xl items-center justify-between gap-3 px-4 py-3 sm:px-6 xl:max-w-6xl">
        <Link href={user ? "/explore" : "/"} className="flex items-center gap-2 text-lg font-bold text-ink">
          <span
            className="flex size-9 items-center justify-center rounded-2xl text-white"
            style={{ backgroundImage: "linear-gradient(140deg,#17bfb4,#0b6e7f)" }}
          >
            <Plane className="size-4" />
          </span>
          SHIT!
        </Link>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          {!user && (
            <Link href="/login" className="tide-btn !py-1.5 !text-sm">
              <LogIn className="size-4" />
              登入
            </Link>
          )}
        </div>
      </div>
    </header>
  );

  if (!trip) {
    return (
      <div className="min-h-dvh">
        {header}
        <main className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-20 text-center">
          <h1 className="text-xl font-bold text-ink">找不到這個分享的行程</h1>
          <p className="text-sm text-ink-soft">
            <span className="block">連結可能打錯了</span>
            <span className="block">或是行程主人已經關閉分享、換了新連結</span>
          </p>
          <Link href="/" className="tide-btn-ghost !py-2 !text-sm">回首頁</Link>
        </main>
      </div>
    );
  }

  const days = buildDays(trip.start_date, trip.end_date);
  const items: ItineraryItem[] = trip.items.map((it, i) => ({
    id: `shared-${i}`,
    trip_id: "",
    date: it.date,
    start_time: it.start_time,
    end_time: it.end_time,
    duration_minutes: it.duration_minutes,
    title: it.title,
    category: it.category,
    estimated_cost: null,
    social_link: it.social_link,
    latitude: it.latitude,
    longitude: it.longitude,
    sort_order: i,
    created_at: "",
  }));
  const stays: Accommodation[] = trip.stays.map((s) => ({
    name: s.name ?? undefined,
    checkIn: s.checkIn ?? undefined,
    checkOut: s.checkOut ?? undefined,
    lat: s.lat ?? undefined,
    lng: s.lng ?? undefined,
  }));
  const punchlines = await getPunchlinesForDestination(trip.destination);
  const hasFlight = trip.flight.outbound.length > 0 || trip.flight.inbound.length > 0;

  return (
    <div className="min-h-dvh">
      {header}
      <main className="mx-auto w-full max-w-4xl space-y-6 px-4 py-6 sm:px-6 xl:max-w-6xl">
        {/* 模式提示 */}
        {trip.viewer_is_member && trip.trip_id ? (
          <div className="flex flex-wrap items-center gap-2 rounded-[16px] border border-brand p-3 text-sm">
            <Eye className="size-4 text-brand" />
            <span className="min-w-0 flex-1 font-bold text-ink-soft">這是不幫忙排行程的P人模式</span>
            <Link href={`/trips/${trip.trip_id}`} className="tide-btn !py-1.5 !text-sm">
              切換到編排模式
            </Link>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 rounded-[16px] border border-line bg-surface-3 p-3 text-sm text-ink-soft">
            <Eye className="size-4 shrink-0" />
            <span className="min-w-0 flex-1 font-bold">這是不幫忙排行程的P人模式</span>
          </div>
        )}

        <div className="space-y-1">
          <h1 className="flex items-center gap-2 text-3xl font-bold tracking-tight text-ink">
            <MapPin className="size-6 text-brand" />
            {trip.destination}
          </h1>
          <p className="flex items-center gap-1.5 text-sm text-ink-faint">
            <CalendarRange className="size-4" />
            {trip.start_date && trip.end_date ? `${trip.start_date} → ${trip.end_date}` : "尚未設定日期"}
          </p>
        </div>

        <DestinationHero destination={trip.destination} punchlines={punchlines} />

        {(hasFlight || stays.length > 0) && (
          <section className="tide-card space-y-4 p-4 sm:p-5">
            {hasFlight && (
              <div className="space-y-3">
                <h2 className="flex items-center gap-1.5 font-bold text-ink">
                  <Plane className="size-4" /> 航班
                </h2>
                <FlightRoute title="去程" legs={trip.flight.outbound} />
                <FlightRoute title="回程" legs={trip.flight.inbound} />
              </div>
            )}
            {stays.length > 0 && (
              <div className="space-y-2">
                <h2 className="flex items-center gap-1.5 font-bold text-ink">
                  <BedDouble className="size-4" /> 住宿
                </h2>
                <ul className="space-y-1.5 text-sm">
                  {stays.map((s, i) => (
                    <li key={i} className="flex flex-wrap items-baseline gap-x-2">
                      <span className="font-bold text-ink">{s.name || "住宿"}</span>
                      <span className="text-ink-faint">
                        {s.checkIn ? s.checkIn.slice(5).replace("-", "/") : "?"} –{" "}
                        {s.checkOut ? s.checkOut.slice(5).replace("-", "/") : "?"}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </section>
        )}

        <section className="space-y-3">
          <h2 className="text-xl font-bold text-ink">逐日行程 · ITINERARY</h2>
          {/* 跟編排模式同一個看板：可切換單日 / 多日、橫向看完整天數，只是不能拖曳或編輯 */}
          <ItineraryBoard tripId="" items={items} tripDays={days} readOnly />
        </section>

        <section className="space-y-3">
          <h2 className="text-xl font-bold text-ink">地圖 · MAP</h2>
          <TripMap items={items} accommodations={stays} tripDays={days} />
        </section>
      </main>
    </div>
  );
}
