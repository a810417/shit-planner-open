-- ============================================================================
-- SHIT! 旅遊行程共同規劃器 — Phase 5：後台管理（Admin Dashboard）
-- 直接貼進 Supabase → SQL Editor 執行（可重複執行，具冪等性）。
--
-- 設計原則：現有 RLS 完全不動。後台的跨使用者讀取一律走 SECURITY DEFINER
-- 函式，函式內先檢查呼叫者是不是 site admin，不是就直接 raise。
-- 不需要 service_role key。
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. site_admins 白名單
-- ----------------------------------------------------------------------------
create table if not exists public.site_admins (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  created_at  timestamptz not null default now()
);
comment on table public.site_admins is '站台管理員白名單；新增管理員請直接在 SQL Editor 執行 insert';

alter table public.site_admins enable row level security;

-- 使用者只能查自己在不在名單裡（給前端判斷用）；寫入一律走 SQL Editor。
drop policy if exists "site_admins_select_self" on public.site_admins;
create policy "site_admins_select_self"
  on public.site_admins for select
  to authenticated
  using (user_id = auth.uid());

-- ----------------------------------------------------------------------------
-- 2. 輔助函式
-- ----------------------------------------------------------------------------
create or replace function public.is_site_admin(check_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.site_admins where user_id = check_user_id
  );
$$;
comment on function public.is_site_admin(uuid) is '檢查 user 是否為站台管理員';
grant execute on function public.is_site_admin(uuid) to authenticated;

-- 內部用：沒權限就丟錯
create or replace function public.assert_site_admin()
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_site_admin(auth.uid()) then
    raise exception '需要站台管理員權限' using errcode = '42501';
  end if;
end;
$$;
grant execute on function public.assert_site_admin() to authenticated;

-- ----------------------------------------------------------------------------
-- 3. 全站統計
-- ----------------------------------------------------------------------------
create or replace function public.admin_overview()
returns json
language plpgsql
security definer
set search_path = ''
as $$
declare
  result json;
begin
  perform public.assert_site_admin();

  select json_build_object(
    'userCount',          (select count(*) from auth.users),
    'groupCount',         (select count(*) from public.groups),
    'tripCount',          (select count(*) from public.trips),
    'itineraryItemCount', (select count(*) from public.itinerary_items),
    'expenseCount',       (select count(*) from public.expenses),
    'expenseTotal',       (select coalesce(sum(amount), 0) from public.expenses),
    'newUsers7d',         (select count(*) from auth.users where created_at >= now() - interval '7 days'),
    'newGroups7d',        (select count(*) from public.groups where created_at >= now() - interval '7 days'),
    'newTrips7d',         (select count(*) from public.trips where created_at >= now() - interval '7 days'),
    'newItems7d',         (select count(*) from public.itinerary_items where created_at >= now() - interval '7 days'),
    'newExpenses7d',      (select count(*) from public.expenses where created_at >= now() - interval '7 days'),
    'activeUsers7d', (
      select count(distinct uid) from (
        select created_by as uid
          from public.groups
          where created_at >= now() - interval '7 days' and created_by is not null
        union
        select paid_by as uid
          from public.expenses
          where created_at >= now() - interval '7 days' and paid_by is not null
      ) s
    )
  ) into result;

  return result;
end;
$$;
grant execute on function public.admin_overview() to authenticated;

-- ----------------------------------------------------------------------------
-- 4. 清單：使用者 / 群組 / 行程
-- ----------------------------------------------------------------------------
create or replace function public.admin_list_users()
returns table (
  id                 uuid,
  email              text,
  full_name          text,
  created_at         timestamptz,
  group_count        bigint,
  paid_expense_count bigint
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_site_admin();
  return query
    select
      u.id,
      u.email::text,
      p.full_name,
      u.created_at,
      (select count(*) from public.group_members gm where gm.user_id = u.id),
      (select count(*) from public.expenses e where e.paid_by = u.id)
    from auth.users u
    left join public.profiles p on p.id = u.id
    order by u.created_at desc;
end;
$$;
grant execute on function public.admin_list_users() to authenticated;

create or replace function public.admin_list_groups()
returns table (
  id            uuid,
  name          text,
  created_at    timestamptz,
  member_count  bigint,
  trip_count    bigint,
  creator_email text
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_site_admin();
  return query
    select
      g.id,
      g.name,
      g.created_at,
      (select count(*) from public.group_members gm where gm.group_id = g.id),
      (select count(*) from public.trips t where t.group_id = g.id),
      (select u.email::text from auth.users u where u.id = g.created_by)
    from public.groups g
    order by g.created_at desc;
end;
$$;
grant execute on function public.admin_list_groups() to authenticated;

create or replace function public.admin_list_trips()
returns table (
  id            uuid,
  destination   text,
  start_date    date,
  end_date      date,
  group_name    text,
  item_count    bigint,
  expense_count bigint,
  expense_total numeric
)
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.assert_site_admin();
  return query
    select
      t.id,
      t.destination,
      t.start_date,
      t.end_date,
      (select g.name from public.groups g where g.id = t.group_id),
      (select count(*) from public.itinerary_items ii where ii.trip_id = t.id),
      (select count(*) from public.expenses e where e.trip_id = t.id),
      (select coalesce(sum(e.amount), 0) from public.expenses e where e.trip_id = t.id)
    from public.trips t
    order by t.created_at desc;
end;
$$;
grant execute on function public.admin_list_trips() to authenticated;

-- ============================================================================
-- 5. 把自己設為站台管理員（把下面的 email 換成你自己的，再執行一次）
-- ============================================================================
-- insert into public.site_admins (user_id)
-- select id from auth.users
-- where email = 'your-email@example.com'
-- on conflict (user_id) do nothing;
-- ============================================================================
-- 6. 驗證站台管理員設置
-- ============================================================================
-- select sa.user_id, u.email, sa.created_at
-- from public.site_admins sa
-- join auth.users u on u.id = sa.user_id;

-- ============================================================================
-- 7. 驗證函式設置
-- ============================================================================
-- select proname from pg_proc
-- where pronamespace = 'public'::regnamespace
--   and proname in ('is_site_admin','admin_overview','admin_list_users','admin_list_groups','admin_list_trips');
