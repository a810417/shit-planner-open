-- ============================================================================
-- Phase 8：口袋名單「自訂清單 + 全類型 + 匯入」擴充 — 資料層
-- 前置：0004_phase8_pocket_list.sql 必須先執行過。
-- 直接貼進 Supabase SQL Editor 執行（可重複執行，具冪等性）。
--
-- 設計原則：以 0004 既有架構為基礎做「增量」擴充，不重建 enum、不重畫結構。
--   · place_category 只「新增」hotel，其餘 9 個細分類保留；App 層再用粗分類 bucket 對應。
--   · 一地一清單：saved_places.list_id 單一外鍵（非多對多），null = 未分類。
--   · 類型自動判斷改用免費的 OSM class/type（不呼叫 Google Places API）。
-- ============================================================================


-- ----------------------------------------------------------------------------
-- 1. enum 擴充：新增 hotel（獨立一句，擺最前面）
--    PostgreSQL 不能刪除 / 重排 enum 值，故只做 ADD VALUE。
--    Supabase 為 PG15+，可在交易內執行；本檔後續 DDL 未把 'hotel' 當字面量使用，安全。
-- ----------------------------------------------------------------------------
alter type public.place_category add value if not exists 'hotel';


-- ----------------------------------------------------------------------------
-- 2. 新表：saved_lists（使用者自訂清單，仿 Google Maps「我的清單」）
-- ----------------------------------------------------------------------------
create table if not exists public.saved_lists (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references auth.users (id) on delete cascade,
  title        text not null check (char_length(trim(title)) between 1 and 60),
  description  text,
  color        text check (color is null or color ~ '^#[0-9A-Fa-f]{6}$'),  -- UI 標籤色，選填
  icon         text,                                                       -- lucide icon 名，選填
  is_default   boolean not null default false,                             -- 「未分類」系統清單，每人恰好一個
  sort_order   int not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);
comment on table public.saved_lists is '使用者自訂的口袋名單清單（一地一清單；is_default 為「未分類」系統清單）';

-- 每人只能有一個 default 清單
create unique index if not exists uniq_saved_lists_default_per_user
  on public.saved_lists (user_id) where is_default;
-- 同一人清單名不重複（不分大小寫）
create unique index if not exists uniq_saved_lists_title_per_user
  on public.saved_lists (user_id, lower(title));
create index if not exists idx_saved_lists_owner
  on public.saved_lists (user_id, sort_order);

drop trigger if exists on_saved_lists_updated on public.saved_lists;
create trigger on_saved_lists_updated
  before update on public.saved_lists
  for each row execute function public.touch_updated_at();


-- ----------------------------------------------------------------------------
-- 3. saved_places：欄位擴充
-- ----------------------------------------------------------------------------
alter table public.saved_places
  add column if not exists list_id uuid
    references public.saved_lists (id) on delete set null;          -- null = 未分類
alter table public.saved_places
  add column if not exists raw_types text[] not null default '{}';  -- OSM class/type 解析結果，例：{'amenity=restaurant'}
alter table public.saved_places
  add column if not exists place_kind text not null default 'poi'
    check (place_kind in ('poi', 'custom_pin'));                    -- custom_pin = 純自訂座標點（可無地址 / 無 external_place_id）
alter table public.saved_places
  add column if not exists import_batch_id uuid;                    -- 批次匯入來源追蹤，選填
alter table public.saved_places
  add column if not exists dedupe_key text;                         -- external_place_id 優先，否則 slug(name)+四捨五入座標；跨匯入去重

comment on column public.saved_places.list_id     is '所屬自訂清單；null = 未分類（App 層視為該使用者的 default 清單）';
comment on column public.saved_places.raw_types   is '免費來源（Nominatim class/type、OSM tag）解析到的原始分類標記';
comment on column public.saved_places.place_kind  is 'poi = 一般地點；custom_pin = 使用者手動放的座標點';
comment on column public.saved_places.dedupe_key  is '批次匯入去重鍵';

create index if not exists idx_saved_places_list
  on public.saved_places (user_id, list_id);
create index if not exists idx_saved_places_dedupe
  on public.saved_places (user_id, dedupe_key);


-- ----------------------------------------------------------------------------
-- 4. RLS：saved_lists（owner-only，比照 saved_places）
-- ----------------------------------------------------------------------------
alter table public.saved_lists enable row level security;

drop policy if exists "saved_lists_all_owner" on public.saved_lists;
create policy "saved_lists_all_owner"
  on public.saved_lists for all
  to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());


-- ----------------------------------------------------------------------------
-- 5. 改寫排程聯集函式：trip_candidate_places
--    · 新增回傳欄位 list_id / list_title / place_kind / raw_types
--    · 新增參數 selected_list_ids（null 或空 = 全部清單；否則只取指定清單）
--    回傳型別改變 → 必須先 DROP 舊簽章再 CREATE。
--    仍在函式內自檢 is_trip_member；notes / user_rating / visited_at 一律不外流。
-- ----------------------------------------------------------------------------
drop function if exists public.trip_candidate_places(uuid);
drop function if exists public.trip_candidate_places(uuid, uuid[]);

create or replace function public.trip_candidate_places(
  check_trip_id     uuid,
  selected_list_ids uuid[] default null
)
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
  created_at        timestamptz,
  -- ── 0005 新增 ──────────────────────────────
  list_id           uuid,
  list_title        text,
  place_kind        text,
  raw_types         text[]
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
    sp.visited, sp.external_place_id, sp.photo_url, sp.created_at,
    sp.list_id,
    coalesce(sl.title, '未分類') as list_title,
    sp.place_kind, sp.raw_types
  from public.saved_places sp
  join public.trips t          on t.id = check_trip_id
  join public.group_members gm on gm.group_id = t.group_id and gm.user_id = sp.user_id
  left join public.saved_lists sl on sl.id = sp.list_id
  left join public.profiles pr    on pr.id = sp.user_id
  where sp.geo_pending = false
    and (
      selected_list_ids is null
      or array_length(selected_list_ids, 1) is null
      or sp.list_id = any (selected_list_ids)
    );
end;
$$;
comment on function public.trip_candidate_places(uuid, uuid[])
  is '回傳該行程所屬群組全體成員的口袋名單（排程聯集用；可用 selected_list_ids 限定清單；已排除私人欄位）';
