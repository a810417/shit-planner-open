-- ============================================================================
-- SHIT! Itinerary v3 — 局部重排 + 彈性錨點編排 + 跨國多區域（Phase A 地基）
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
--
-- 內容：
--   1. trip_regions   — 行程的時間軸分段（Segment，跨國跨城行程用）
--   2. trip_day_plans — 單日錨點覆寫（稀疏表，只有被覆寫的天才有列）
--   3. trip_transports — Region 之間（含行程頭尾）的銜接交通
--   4. itinerary_items 補一個可選的追溯欄位
--   5. RLS（比照既有 itinerary_items 的「trip 成員可讀寫」模式）
--
-- 相容性：這個 migration 只新增可選（nullable / 沒有列也能運作）的結構，
--         不改動 trips / itinerary_items 既有欄位，跑完後既有行程行為不變。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. trip_regions
-- ----------------------------------------------------------------------------
create extension if not exists btree_gist;

create table if not exists public.trip_regions (
  id            uuid primary key default gen_random_uuid(),
  trip_id       uuid not null references public.trips (id) on delete cascade,
  seq           integer not null,
  label         text not null check (char_length(trim(label)) > 0),
  city          text not null,                        -- 餵給候選查詢的目的地字串（等同 trips.destination 的角色）
  country_code  text,
  timezone      text not null default 'Asia/Taipei',
  anchor_lat    double precision,
  anchor_lng    double precision,
  start_date    date not null,
  end_date      date not null,
  currency_hint text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (trip_id, seq),
  check (end_date >= start_date)
);
comment on table public.trip_regions is 'Itinerary v3：行程的區域／基地分段，跨國跨城行程用；單目的地行程可完全不建列（相容舊行為）';

alter table public.trip_regions
  drop constraint if exists trip_regions_no_overlap;
alter table public.trip_regions
  add constraint trip_regions_no_overlap
  exclude using gist (
    trip_id with =,
    daterange(start_date, end_date, '[]') with &&
  );

create index if not exists idx_trip_regions_trip_id on public.trip_regions (trip_id, seq);

drop trigger if exists on_trip_regions_updated on public.trip_regions;
create trigger on_trip_regions_updated
  before update on public.trip_regions
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 2. trip_day_plans
-- ----------------------------------------------------------------------------
create table if not exists public.trip_day_plans (
  trip_id      uuid not null references public.trips (id) on delete cascade,
  date         date not null,
  region_id    uuid references public.trip_regions (id) on delete set null,
  anchor_label text,
  anchor_lat   double precision,
  anchor_lng   double precision,
  updated_at   timestamptz not null default now(),
  primary key (trip_id, date)
);
comment on table public.trip_day_plans is 'Itinerary v3：單日錨點覆寫；沒有列的天 = 用該天所屬 Region（或 trip 預設）的目的地，不特別收斂搜尋中心';

drop trigger if exists on_trip_day_plans_updated on public.trip_day_plans;
create trigger on_trip_day_plans_updated
  before update on public.trip_day_plans
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 3. trip_transports
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'transport_mode') then
    create type public.transport_mode as enum ('flight', 'rail', 'bus', 'ferry', 'car', 'other');
  end if;
end
$$;

create table if not exists public.trip_transports (
  id              uuid primary key default gen_random_uuid(),
  trip_id         uuid not null references public.trips (id) on delete cascade,
  from_region_id  uuid references public.trip_regions (id) on delete cascade, -- null = 行程起點（從家出發）
  to_region_id    uuid references public.trip_regions (id) on delete cascade, -- null = 行程終點（返家）
  mode            public.transport_mode not null default 'flight',
  legs            jsonb not null default '[]'::jsonb,   -- TransportLeg[]，見 src/lib/types.ts
  transfer_date   date not null,
  created_at      timestamptz not null default now(),
  check (from_region_id is distinct from to_region_id or from_region_id is null)
);
comment on table public.trip_transports is 'Itinerary v3：Region 之間（或行程頭尾）的銜接交通，取代/泛化 trips.flight_info 在多區域行程下的角色';

create index if not exists idx_trip_transports_trip_id on public.trip_transports (trip_id, transfer_date);

-- ----------------------------------------------------------------------------
-- 4. itinerary_items 補一個可選的追溯欄位
-- ----------------------------------------------------------------------------
alter table public.itinerary_items
  add column if not exists trip_transport_id uuid references public.trip_transports (id) on delete set null;
comment on column public.itinerary_items.trip_transport_id is '若這筆是自動生成的跨區交通項目，指回 trip_transports；純手動新增的交通項目維持 null';

-- ----------------------------------------------------------------------------
-- 5. RLS：三張新表都比照 itinerary_items 的模式（trip 成員可讀寫）
-- ----------------------------------------------------------------------------
alter table public.trip_regions    enable row level security;
alter table public.trip_day_plans  enable row level security;
alter table public.trip_transports enable row level security;

drop policy if exists "trip_regions_all_members" on public.trip_regions;
create policy "trip_regions_all_members"
  on public.trip_regions for all
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()))
  with check (public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "trip_day_plans_all_members" on public.trip_day_plans;
create policy "trip_day_plans_all_members"
  on public.trip_day_plans for all
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()))
  with check (public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "trip_transports_all_members" on public.trip_transports;
create policy "trip_transports_all_members"
  on public.trip_transports for all
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()))
  with check (public.is_trip_member(trip_id, auth.uid()));

grant select, insert, update, delete on public.trip_regions, public.trip_day_plans, public.trip_transports to authenticated;

-- ============================================================================
-- 完成。可用以下查詢驗證：
--   select tablename from pg_tables where schemaname = 'public' and tablename like 'trip_%';
--   select conname from pg_constraint where conname = 'trip_regions_no_overlap';
-- ============================================================================
