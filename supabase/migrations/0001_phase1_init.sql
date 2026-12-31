-- ============================================================================
-- SHIT! 旅遊行程共同規劃器 — Phase 1 資料庫初始化
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
--
-- 內容：
--   1. Enum 型別
--   2. 資料表（profiles / groups / group_members / trips / itinerary_items / expenses）
--   3. 索引
--   4. RLS 輔助函式（is_group_member / is_group_admin / is_trip_member）
--   5. Trigger（auth.users → profiles 自動同步、建立群組時自動把建立者設為 admin、updated_at）
--   6. Row Level Security 政策
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 0. 前置：擴充套件（Supabase 預設已裝 pgcrypto，這裡保險起見）
-- ----------------------------------------------------------------------------
create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. Enum 型別
-- ----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_type where typname = 'member_role') then
    create type public.member_role as enum ('admin', 'member');
  end if;

  if not exists (select 1 from pg_type where typname = 'itinerary_category') then
    create type public.itinerary_category as enum (
      'dining',        -- 正餐
      'cafe',          -- 咖啡廳
      'dessert',       -- 甜點店
      'spot',          -- 景點
      'accommodation', -- 住宿
      'transport'      -- 交通（含航班接駁）
    );
  end if;
end
$$;

-- ----------------------------------------------------------------------------
-- 2. 資料表
-- ----------------------------------------------------------------------------

-- 2.1 profiles：對應 auth.users，存公開可讀的使用者基本資料
create table if not exists public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  email       text,
  full_name   text,
  avatar_url  text,
  updated_at  timestamptz not null default now()
);
comment on table public.profiles is '使用者公開資料，靠 trigger 與 auth.users 同步';

-- 2.2 groups：旅遊群組
create table if not exists public.groups (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(trim(name)) > 0),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);
comment on table public.groups is '旅遊群組（一個群組可有多個 trips）';

-- 2.3 group_members：群組成員與角色
create table if not exists public.group_members (
  id         uuid primary key default gen_random_uuid(),
  group_id   uuid not null references public.groups (id) on delete cascade,
  user_id    uuid not null references public.profiles (id) on delete cascade,
  role       public.member_role not null default 'member',
  joined_at  timestamptz not null default now(),
  unique (group_id, user_id)
);
comment on table public.group_members is '群組成員；role = admin 可邀請 / 踢除成員';

-- 2.4 trips：行程
create table if not exists public.trips (
  id                  uuid primary key default gen_random_uuid(),
  group_id            uuid not null references public.groups (id) on delete cascade,
  destination         text not null,
  start_date          date,
  end_date            date,
  flight_info         jsonb not null default '{}'::jsonb,        -- { outbound: {...}, inbound: {...} }
  accommodation_info  jsonb not null default '{}'::jsonb,        -- [{ name, address, checkIn, checkOut, lat, lng }]
  created_at          timestamptz not null default now(),
  check (end_date is null or start_date is null or end_date >= start_date)
);
comment on table public.trips is '行程主檔；flight_info / accommodation_info 為半結構化 JSONB';

-- 2.5 itinerary_items：逐項行程
create table if not exists public.itinerary_items (
  id                uuid primary key default gen_random_uuid(),
  trip_id           uuid not null references public.trips (id) on delete cascade,
  date              date,
  start_time        time,
  end_time          time,
  duration_minutes  integer check (duration_minutes is null or duration_minutes > 0),
  title             text not null,
  category          public.itinerary_category not null,
  estimated_cost    numeric(12, 2) check (estimated_cost is null or estimated_cost >= 0), -- 區間金額一律存折衷平均值
  social_link       text,                                       -- 熱門打卡貼文預覽連結
  latitude          double precision,
  longitude         double precision,
  sort_order        integer not null default 0,                 -- 同一天內遞增，用於拖曳排序
  created_at        timestamptz not null default now()
);
comment on table public.itinerary_items is '單筆行程項目；estimated_cost 為區間取平均後的折衷值';

-- 2.6 expenses：支出與分帳
create table if not exists public.expenses (
  id             uuid primary key default gen_random_uuid(),
  trip_id        uuid not null references public.trips (id) on delete cascade,
  paid_by        uuid references public.profiles (id) on delete set null,
  amount         numeric(12, 2) not null check (amount >= 0),
  description    text,
  split_members  uuid[] not null default '{}',                  -- 參與分攤的 profiles.id 陣列
  created_at     timestamptz not null default now()
);
comment on table public.expenses is '旅程支出；split_members 為分攤者 UUID 陣列，用於結算「誰付誰多少」';

-- ----------------------------------------------------------------------------
-- 3. 索引（FK 欄位 + 常用查詢）
-- ----------------------------------------------------------------------------
create index if not exists idx_group_members_group_id      on public.group_members (group_id);
create index if not exists idx_group_members_user_id       on public.group_members (user_id);
create index if not exists idx_trips_group_id              on public.trips (group_id);
create index if not exists idx_itinerary_items_trip_id     on public.itinerary_items (trip_id);
create index if not exists idx_itinerary_items_trip_date   on public.itinerary_items (trip_id, date, sort_order);
create index if not exists idx_expenses_trip_id            on public.expenses (trip_id);
create index if not exists idx_expenses_paid_by            on public.expenses (paid_by);

-- ----------------------------------------------------------------------------
-- 4. RLS 輔助函式
--    以 SECURITY DEFINER 執行 → 由函式擁有者（postgres）身分查表，繞過 RLS，
--    避免「policy 內查 group_members，group_members 的 policy 又呼叫此函式」的無限遞迴。
-- ----------------------------------------------------------------------------

create or replace function public.is_group_member(check_group_id uuid, check_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = check_group_id
      and gm.user_id  = check_user_id
  );
$$;
comment on function public.is_group_member(uuid, uuid) is '檢查 user 是否為該群組成員（RLS 用）';

create or replace function public.is_group_admin(check_group_id uuid, check_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members gm
    where gm.group_id = check_group_id
      and gm.user_id  = check_user_id
      and gm.role     = 'admin'
  );
$$;
comment on function public.is_group_admin(uuid, uuid) is '檢查 user 是否為該群組管理員（RLS 用）';

create or replace function public.is_trip_member(check_trip_id uuid, check_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.trips t
    join public.group_members gm on gm.group_id = t.group_id
    where t.id       = check_trip_id
      and gm.user_id = check_user_id
  );
$$;
comment on function public.is_trip_member(uuid, uuid) is '檢查 user 是否為該行程所屬群組的成員（RLS 用）';

-- ----------------------------------------------------------------------------
-- 5. Trigger
-- ----------------------------------------------------------------------------

-- 5.1 auth.users 新增 → 自動建立 profiles
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email, full_name, avatar_url)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name'),
    new.raw_user_meta_data ->> 'avatar_url'
  )
  on conflict (id) do update
    set email      = excluded.email,
        full_name  = coalesce(public.profiles.full_name, excluded.full_name),
        avatar_url = coalesce(public.profiles.avatar_url, excluded.avatar_url),
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 5.2 auth.users 更新 email / metadata → 同步回 profiles
create or replace function public.handle_user_update()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set email      = new.email,
      full_name  = coalesce(
        new.raw_user_meta_data ->> 'full_name',
        new.raw_user_meta_data ->> 'name',
        public.profiles.full_name
      ),
      avatar_url = coalesce(
        new.raw_user_meta_data ->> 'avatar_url',
        public.profiles.avatar_url
      ),
      updated_at = now()
  where public.profiles.id = new.id;
  return new;
end;
$$;

drop trigger if exists on_auth_user_updated on auth.users;
create trigger on_auth_user_updated
  after update of email, raw_user_meta_data on auth.users
  for each row execute function public.handle_user_update();

-- 5.3 建立 group → 自動把 created_by 設為該群組 admin
create or replace function public.handle_new_group()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.created_by is not null then
    insert into public.group_members (group_id, user_id, role)
    values (new.id, new.created_by, 'admin')
    on conflict (group_id, user_id) do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists on_group_created on public.groups;
create trigger on_group_created
  after insert on public.groups
  for each row execute function public.handle_new_group();

-- 5.4 profiles.updated_at 自動更新
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists on_profiles_updated on public.profiles;
create trigger on_profiles_updated
  before update on public.profiles
  for each row execute function public.touch_updated_at();

-- ----------------------------------------------------------------------------
-- 6. Row Level Security
-- ----------------------------------------------------------------------------
alter table public.profiles        enable row level security;
alter table public.groups          enable row level security;
alter table public.group_members   enable row level security;
alter table public.trips           enable row level security;
alter table public.itinerary_items enable row level security;
alter table public.expenses        enable row level security;

-- 6.1 profiles ---------------------------------------------------------------
-- 已登入者可讀所有 profiles（顯示群組成員名稱 / 頭像）；只能改自己的。
drop policy if exists "profiles_select_authenticated" on public.profiles;
create policy "profiles_select_authenticated"
  on public.profiles for select
  to authenticated
  using (true);

drop policy if exists "profiles_insert_self" on public.profiles;
create policy "profiles_insert_self"
  on public.profiles for insert
  to authenticated
  with check (auth.uid() = id);

drop policy if exists "profiles_update_self" on public.profiles;
create policy "profiles_update_self"
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

-- 6.2 groups --------------------------------------------------------------------
drop policy if exists "groups_select_members" on public.groups;
create policy "groups_select_members"
  on public.groups for select
  to authenticated
  using (
    created_by = auth.uid()
    or public.is_group_member(id, auth.uid())
  );

drop policy if exists "groups_insert_creator" on public.groups;
create policy "groups_insert_creator"
  on public.groups for insert
  to authenticated
  with check (created_by = auth.uid());

drop policy if exists "groups_update_admin" on public.groups;
create policy "groups_update_admin"
  on public.groups for update
  to authenticated
  using (public.is_group_admin(id, auth.uid()))
  with check (public.is_group_admin(id, auth.uid()));

drop policy if exists "groups_delete_admin" on public.groups;
create policy "groups_delete_admin"
  on public.groups for delete
  to authenticated
  using (public.is_group_admin(id, auth.uid()));

-- 6.3 group_members -----------------------------------------------------------
-- 讀：同群組成員彼此可見。
drop policy if exists "group_members_select_members" on public.group_members;
create policy "group_members_select_members"
  on public.group_members for select
  to authenticated
  using (public.is_group_member(group_id, auth.uid()));

-- 寫入：僅該群組 admin 可新增成員（建立者由 trigger 自動加入，不受此限）。
drop policy if exists "group_members_insert_admin" on public.group_members;
create policy "group_members_insert_admin"
  on public.group_members for insert
  to authenticated
  with check (public.is_group_admin(group_id, auth.uid()));

-- 更新（改角色）：僅 admin。
drop policy if exists "group_members_update_admin" on public.group_members;
create policy "group_members_update_admin"
  on public.group_members for update
  to authenticated
  using (public.is_group_admin(group_id, auth.uid()))
  with check (public.is_group_admin(group_id, auth.uid()));

-- 刪除：admin 可踢人；一般成員可移除自己（退出群組）。
drop policy if exists "group_members_delete_admin_or_self" on public.group_members;
create policy "group_members_delete_admin_or_self"
  on public.group_members for delete
  to authenticated
  using (
    user_id = auth.uid()
    or public.is_group_admin(group_id, auth.uid())
  );

-- 6.4 trips -----------------------------------------------------------------
drop policy if exists "trips_select_members" on public.trips;
create policy "trips_select_members"
  on public.trips for select
  to authenticated
  using (public.is_group_member(group_id, auth.uid()));

drop policy if exists "trips_insert_members" on public.trips;
create policy "trips_insert_members"
  on public.trips for insert
  to authenticated
  with check (public.is_group_member(group_id, auth.uid()));

drop policy if exists "trips_update_members" on public.trips;
create policy "trips_update_members"
  on public.trips for update
  to authenticated
  using (public.is_group_member(group_id, auth.uid()))
  with check (public.is_group_member(group_id, auth.uid()));

drop policy if exists "trips_delete_members" on public.trips;
create policy "trips_delete_members"
  on public.trips for delete
  to authenticated
  using (public.is_group_member(group_id, auth.uid()));

-- 6.5 itinerary_items -----------------------------------------------------------
drop policy if exists "itinerary_items_select_members" on public.itinerary_items;
create policy "itinerary_items_select_members"
  on public.itinerary_items for select
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "itinerary_items_insert_members" on public.itinerary_items;
create policy "itinerary_items_insert_members"
  on public.itinerary_items for insert
  to authenticated
  with check (public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "itinerary_items_update_members" on public.itinerary_items;
create policy "itinerary_items_update_members"
  on public.itinerary_items for update
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()))
  with check (public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "itinerary_items_delete_members" on public.itinerary_items;
create policy "itinerary_items_delete_members"
  on public.itinerary_items for delete
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()));

-- 6.6 expenses ------------------------------------------------------------------
drop policy if exists "expenses_select_members" on public.expenses;
create policy "expenses_select_members"
  on public.expenses for select
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "expenses_insert_members" on public.expenses;
create policy "expenses_insert_members"
  on public.expenses for insert
  to authenticated
  with check (public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "expenses_update_members" on public.expenses;
create policy "expenses_update_members"
  on public.expenses for update
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()))
  with check (public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "expenses_delete_members" on public.expenses;
create policy "expenses_delete_members"
  on public.expenses for delete
  to authenticated
  using (public.is_trip_member(trip_id, auth.uid()));

-- ----------------------------------------------------------------------------
-- 7. 權限 grant（RLS 之上還是需要 table 層級 grant）
-- ----------------------------------------------------------------------------
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
grant execute on function public.is_group_member(uuid, uuid) to authenticated;
grant execute on function public.is_group_admin(uuid, uuid)  to authenticated;
grant execute on function public.is_trip_member(uuid, uuid)  to authenticated;

-- ============================================================================
-- 完成。可用以下查詢驗證：
--   select tablename, rowsecurity from pg_tables where schemaname = 'public';
--   select proname from pg_proc where pronamespace = 'public'::regnamespace;
-- ============================================================================
