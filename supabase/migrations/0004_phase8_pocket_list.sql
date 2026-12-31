-- ============================================================================
-- Phase 8：口袋名單自動排程 — 資料層
-- 直接貼進 Supabase SQL Editor 執行（可重複執行，具冪等性）。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. Enum：口袋名單分類
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'place_category') then
    create type public.place_category as enum (
      'restaurant',   -- 正餐餐廳
      'brunch',       -- 早午餐
      'cafe',         -- 咖啡廳
      'dessert',      -- 甜點店
      'bakery',       -- 麵包 / 烘焙
      'bar',          -- 酒吧 / 居酒屋
      'street_food',  -- 小吃 / 攤販 / 夜市
      'attraction',   -- 景點
      'shopping',     -- 購物
      'other'
    );
  end if;
end
$$;

-- ----------------------------------------------------------------------------
-- 2. 資料表
-- ----------------------------------------------------------------------------

-- 2.1 saved_places：使用者的口袋名單（個人層級，跨行程共用）
create table if not exists public.saved_places (
  id                 uuid primary key default gen_random_uuid(),
  user_id            uuid not null references auth.users (id) on delete cascade,
  name               text not null check (char_length(trim(name)) > 0),
  place_category     public.place_category not null default 'other',
  meal_slots         text[] not null default '{}',           -- breakfast/lunch/dinner/afternoon_tea/coffee_break/anytime
  tags               text[] not null default '{}',
  latitude           double precision,
  longitude          double precision,
  address            text,
  region_key         text,                                   -- 例：jp/tokyo；排程用來快速篩「屬於這趟目的地」
  opening_hours      jsonb,                                   -- { tz, weekly, closed_wdays, exceptions }（見規格 §02）
  avg_duration_min   int check (avg_duration_min is null or avg_duration_min between 10 and 480),
  price_level        smallint check (price_level is null or price_level between 1 and 4),
  avg_cost           int check (avg_cost is null or avg_cost >= 0),
  priority           smallint not null default 0 check (priority between 0 and 3),
  visited            boolean not null default false,
  visited_at         date,
  user_rating        smallint check (user_rating is null or user_rating between 1 and 5),
  notes              text,
  source_url         text,
  external_place_id  text,                                   -- 從 Google Maps 連結取出的 place_id（不呼叫付費 API）
  photo_url          text,
  geo_pending        boolean not null default false,         -- 尚未取得座標，排程時略過
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now()
);
comment on table public.saved_places is '口袋名單：使用者收藏的餐廳 / 咖啡 / 景點等，供一鍵排程優先調用';

create index if not exists idx_saved_places_owner
  on public.saved_places (user_id, region_key, place_category, visited);
create index if not exists idx_saved_places_tags     on public.saved_places using gin (tags);
create index if not exists idx_saved_places_slots    on public.saved_places using gin (meal_slots);

drop trigger if exists on_saved_places_updated on public.saved_places;
create trigger on_saved_places_updated
  before update on public.saved_places
  for each row execute function public.touch_updated_at();

-- 2.2 trip_place_prefs：每趟行程對口袋名單的覆寫
create table if not exists public.trip_place_prefs (
  trip_id     uuid not null references public.trips (id) on delete cascade,
  place_id    uuid not null references public.saved_places (id) on delete cascade,
  action      text not null check (action in ('pin', 'exclude', 'bump')),
  set_by      uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (trip_id, place_id)
);
comment on table public.trip_place_prefs is '單趟行程對口袋名單店家的強制排入 / 排除 / 加權';

create index if not exists idx_trip_place_prefs_trip on public.trip_place_prefs (trip_id);

-- 2.3 itinerary_items：補來源標記
alter table public.itinerary_items
  add column if not exists source text not null default 'auto'
    check (source in ('auto', 'pocket', 'manual', 'flight'));
alter table public.itinerary_items
  add column if not exists source_place_id uuid references public.saved_places (id) on delete set null;

-- ----------------------------------------------------------------------------
-- 3. RLS
-- ----------------------------------------------------------------------------
alter table public.saved_places     enable row level security;
alter table public.trip_place_prefs enable row level security;

-- saved_places：只有擁有者本人能讀寫（跨使用者聯集走 §4 的 SECURITY DEFINER 函式）
drop policy if exists "saved_places_all_owner" on public.saved_places;
create policy "saved_places_all_owner"
  on public.saved_places for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

-- trip_place_prefs：該行程所屬群組的成員都能讀寫
drop policy if exists "trip_place_prefs_select_members" on public.trip_place_prefs;
create policy "trip_place_prefs_select_members"
  on public.trip_place_prefs for select
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "trip_place_prefs_write_members" on public.trip_place_prefs;
create policy "trip_place_prefs_write_members"
  on public.trip_place_prefs for all
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()))
  with check (public.is_trip_member(trip_id, auth.uid()));

-- ----------------------------------------------------------------------------
-- 4. 排程用：群組成員口袋名單聯集（SECURITY DEFINER，繞過 saved_places 的 owner-only RLS）
--    只回排程需要的欄位；notes / user_rating / visited_at 不外流。
-- ----------------------------------------------------------------------------
create or replace function public.trip_candidate_places(check_trip_id uuid)
returns table (
  id                uuid,
  user_id           uuid,
  owner_name        text,
  name              text,
  place_category    public.place_category,
  meal_slots        text[],
  tags              text[],
  latitude          double precision,
  longitude         double precision,
  region_key        text,
  opening_hours     jsonb,
  avg_duration_min  int,
  price_level       smallint,
  avg_cost          int,
  priority          smallint,
  visited           boolean,
  external_place_id text,
  photo_url         text,
  created_at        timestamptz
)
language plpgsql
security definer
stable
set search_path = ''
as $$
begin
  if not public.is_trip_member(check_trip_id, auth.uid()) then
    raise exception 'not a member of this trip';
  end if;

  return query
  select
    sp.id, sp.user_id,
    coalesce(pr.full_name, pr.email, '成員') as owner_name,
    sp.name, sp.place_category, sp.meal_slots, sp.tags,
    sp.latitude, sp.longitude, sp.region_key, sp.opening_hours,
    sp.avg_duration_min, sp.price_level, sp.avg_cost, sp.priority,
    sp.visited, sp.external_place_id, sp.photo_url, sp.created_at
  from public.saved_places sp
  join public.trips t                on t.id = check_trip_id
  join public.group_members gm       on gm.group_id = t.group_id and gm.user_id = sp.user_id
  left join public.profiles pr       on pr.id = sp.user_id
  where sp.geo_pending = false;
end;
$$;
comment on function public.trip_candidate_places(uuid)
  is '回傳該行程所屬群組全體成員的口袋名單（排程聯集用；已排除私人欄位）';
