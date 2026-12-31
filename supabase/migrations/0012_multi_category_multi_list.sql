-- ============================================================================
-- SHIT! 口袋名單：一間店可以有多個分類、同時放在多份清單
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
-- ⚠️ 要先跑過 0011（place_category 要先有 'beauty'）。
--
-- 內容：
--   1. saved_places.also_categories —「也算」的分類（例：咖啡廳也算甜點）；主分類仍是 place_category
--   2. saved_place_lists — 店家 ↔ 清單 多對多；saved_places.list_id 保留當「主清單」（相容舊程式）
--      既有資料自動搬進來（每間店的主清單 = 它現在的 list_id），不會遺失
--   3. trip_candidate_places 多回傳 also_categories / list_ids / list_titles，
--      selected_list_ids 篩選改成「店家在任一指定清單裡」就算
-- 相容性：只新增欄位 / 表；既有欄位與資料不動。
-- ============================================================================

-- 1. 也算的分類 ---------------------------------------------------------------
alter table public.saved_places
  add column if not exists also_categories public.place_category[] not null default '{}';
comment on column public.saved_places.also_categories
  is '主分類以外「也算」的分類（排程時兩種時段都能挑，但同一趟只會出現一次）';


-- 2. 店家 ↔ 清單 多對多 --------------------------------------------------------
create table if not exists public.saved_place_lists (
  place_id  uuid not null references public.saved_places (id) on delete cascade,
  list_id   uuid not null references public.saved_lists (id) on delete cascade,
  user_id   uuid not null references public.profiles (id) on delete cascade,
  added_at  timestamptz not null default now(),
  primary key (place_id, list_id)
);
comment on table public.saved_place_lists
  is '口袋名單店家與自訂清單的多對多關聯；saved_places.list_id 仍是主清單';
create index if not exists idx_saved_place_lists_list on public.saved_place_lists (list_id);
create index if not exists idx_saved_place_lists_user on public.saved_place_lists (user_id);

alter table public.saved_place_lists enable row level security;

-- 只能管理自己的關聯，而且店家與清單都必須是自己的（不能把別人的店掛到自己清單，反之亦然）
drop policy if exists "saved_place_lists_all_owner" on public.saved_place_lists;
create policy "saved_place_lists_all_owner"
  on public.saved_place_lists
  for all
  to authenticated
  using (user_id = auth.uid())
  with check (
    user_id = auth.uid()
    and exists (
      select 1 from public.saved_places sp
      where sp.id = place_id and sp.user_id = auth.uid()
    )
    and exists (
      select 1 from public.saved_lists sl
      where sl.id = list_id and sl.user_id = auth.uid()
    )
  );

-- 既有資料搬進來：每間店的主清單
insert into public.saved_place_lists (place_id, list_id, user_id)
select sp.id, sp.list_id, sp.user_id
from public.saved_places sp
where sp.list_id is not null
on conflict (place_id, list_id) do nothing;


-- 3. 排程聯集函式 ------------------------------------------------------------
--    回傳型別改變 → 先 DROP 舊簽章再 CREATE。仍在函式內自檢 is_trip_member；
--    notes / user_rating / visited_at 一律不外流。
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
  list_id           uuid,
  list_title        text,
  place_kind        text,
  raw_types         text[],
  -- ── 0012 新增 ──────────────────────────────
  also_categories   public.place_category[],
  list_ids          uuid[],
  list_titles       text[]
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
    sp.place_kind, sp.raw_types,
    sp.also_categories,
    coalesce(m.list_ids, array[]::uuid[]) as list_ids,
    coalesce(m.list_titles, array[]::text[]) as list_titles
  from public.saved_places sp
  join public.trips t          on t.id = check_trip_id
  join public.group_members gm on gm.group_id = t.group_id and gm.user_id = sp.user_id
  left join public.saved_lists sl on sl.id = sp.list_id
  left join public.profiles pr    on pr.id = sp.user_id
  left join lateral (
    select array_agg(spl.list_id) as list_ids, array_agg(l2.title) as list_titles
    from public.saved_place_lists spl
    join public.saved_lists l2 on l2.id = spl.list_id
    where spl.place_id = sp.id
  ) m on true
  where sp.geo_pending = false
    and (
      selected_list_ids is null
      or array_length(selected_list_ids, 1) is null
      or sp.list_id = any (selected_list_ids)
      or exists (
        select 1 from public.saved_place_lists spl
        where spl.place_id = sp.id and spl.list_id = any (selected_list_ids)
      )
    );
end;
$$;
comment on function public.trip_candidate_places(uuid, uuid[])
  is '回傳該行程所屬群組全體成員的口袋名單（排程聯集用；selected_list_ids = 店家在任一指定清單內；已排除私人欄位）';
