-- ============================================================================
-- SHIT! 每個人自己的日期與航班
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
--
--   1. trip_member_schedules：每個人哪天到哪天、幾點抵達 / 離開（同行程的人看得到，只能改自己的）
--   2. trip_member_flights：每個人的航班（只有本人看得到、改得到）
--   3. trips 的起訖日 = 行程日期與所有人日期的聯集，由資料庫自動維護
--   4. 舊的共用航班：群組只有一個人的自動歸他，其他由本人認領 claim_trip_flight()
--   5. 分享連結不再提供航班
-- ============================================================================

-- 1. 每個人的日期 -------------------------------------------------------------
create table if not exists public.trip_member_schedules (
  trip_id     uuid not null references public.trips (id) on delete cascade,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  start_date  date not null,
  end_date    date not null,
  arrive_at   timestamp,  -- 抵達當地的時間（當地時間，選填）
  leave_at    timestamp,  -- 離開當地的時間（當地時間，選填）
  updated_at  timestamptz not null default now(),
  primary key (trip_id, user_id),
  constraint member_schedule_order check (end_date >= start_date),
  constraint member_schedule_arrive check (arrive_at is null or arrive_at::date between start_date and end_date),
  constraint member_schedule_leave check (leave_at is null or leave_at::date between start_date and end_date),
  constraint member_schedule_times check (arrive_at is null or leave_at is null or leave_at > arrive_at)
);
create index if not exists idx_member_schedules_user on public.trip_member_schedules (user_id);
alter table public.trip_member_schedules enable row level security;

drop policy if exists "member_schedules_select" on public.trip_member_schedules;
create policy "member_schedules_select" on public.trip_member_schedules
  for select to authenticated
  using (public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "member_schedules_insert_self" on public.trip_member_schedules;
create policy "member_schedules_insert_self" on public.trip_member_schedules
  for insert to authenticated
  with check (user_id = auth.uid() and public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "member_schedules_update_self" on public.trip_member_schedules;
create policy "member_schedules_update_self" on public.trip_member_schedules
  for update to authenticated
  using (user_id = auth.uid() and public.is_trip_member(trip_id, auth.uid()))
  with check (user_id = auth.uid() and public.is_trip_member(trip_id, auth.uid()));

drop policy if exists "member_schedules_delete_self" on public.trip_member_schedules;
create policy "member_schedules_delete_self" on public.trip_member_schedules
  for delete to authenticated
  using (user_id = auth.uid());

-- 2. 每個人的航班（只有本人） ---------------------------------------------------
create table if not exists public.trip_member_flights (
  trip_id      uuid not null references public.trips (id) on delete cascade,
  user_id      uuid not null references public.profiles (id) on delete cascade,
  flight_info  jsonb not null default '{}'::jsonb,
  updated_at   timestamptz not null default now(),
  primary key (trip_id, user_id),
  constraint member_flight_size check (pg_column_size(flight_info) < 16000)
);
create index if not exists idx_member_flights_user on public.trip_member_flights (user_id);
alter table public.trip_member_flights enable row level security;

drop policy if exists "member_flights_own" on public.trip_member_flights;
create policy "member_flights_own" on public.trip_member_flights
  for all to authenticated
  using (user_id = auth.uid() and public.is_trip_member(trip_id, auth.uid()))
  with check (user_id = auth.uid() and public.is_trip_member(trip_id, auth.uid()));

grant select, insert, update, delete on public.trip_member_schedules, public.trip_member_flights to authenticated;
revoke all on public.trip_member_schedules, public.trip_member_flights from anon;

-- 3. 整趟起訖日 = 行程日期 ∪ 所有人的日期 ----------------------------------------
-- plan_start / plan_end 記住「行程資料」裡手動設定的日期；start_date / end_date 是算出來的結果，
-- 其他功能照舊讀 start_date / end_date 就好。
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'trips' and column_name = 'plan_start'
  ) then
    alter table public.trips add column plan_start date, add column plan_end date;
    update public.trips set plan_start = start_date, plan_end = end_date;
  end if;
end
$$;
comment on column public.trips.plan_start is '手動設定的開始日；start_date = 它與所有人日期的聯集';

create or replace function public.sync_trip_range()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_min date;
  v_max date;
begin
  if tg_op = 'INSERT' then
    new.plan_start := new.start_date;
    new.plan_end   := new.end_date;
    return new;
  end if;
  -- 有人直接改了行程日期 → 記成手動設定的日期
  if new.start_date is distinct from old.start_date then new.plan_start := new.start_date; end if;
  if new.end_date   is distinct from old.end_date   then new.plan_end   := new.end_date;   end if;

  select min(start_date), max(end_date) into v_min, v_max
  from public.trip_member_schedules where trip_id = new.id;

  if v_min is null and new.plan_start is null and new.plan_end is null
     and new.start_date is not distinct from old.start_date
     and new.end_date is not distinct from old.end_date then
    -- 沒有任何依據時維持原本的日期
    new.plan_start := old.start_date;
    new.plan_end   := old.end_date;
  end if;
  new.start_date := least(new.plan_start, v_min);
  new.end_date   := greatest(new.plan_end, v_max);
  return new;
end;
$$;
revoke all on function public.sync_trip_range() from public, anon, authenticated;

drop trigger if exists on_trips_sync_range on public.trips;
create trigger on_trips_sync_range
  before insert or update on public.trips
  for each row execute function public.sync_trip_range();

create or replace function public.handle_member_schedule_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_trip uuid := case when tg_op = 'DELETE' then old.trip_id else new.trip_id end;
  v_days integer;
begin
  -- 先鎖住行程，兩個人同時存檔時依序計算
  perform 1 from public.trips where id = v_trip for update;
  update public.trips set plan_start = plan_start where id = v_trip;
  if tg_op <> 'DELETE' then
    select end_date - start_date + 1 into v_days from public.trips where id = v_trip;
    -- 有人打錯年份時擋下來，不要把所有人的行程撐開
    if v_days > 90 then
      raise exception 'trip_range_too_long' using errcode = '23514';
    end if;
  end if;
  return null;
end;
$$;
revoke all on function public.handle_member_schedule_change() from public, anon, authenticated;

drop trigger if exists on_member_schedule_change on public.trip_member_schedules;
create trigger on_member_schedule_change
  after insert or update or delete on public.trip_member_schedules
  for each row execute function public.handle_member_schedule_change();

-- 離開 / 被移出群組 → 清掉他在這個群組的日期與航班
create or replace function public.handle_member_left()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  delete from public.trip_member_schedules s
  using public.trips t
  where t.id = s.trip_id and t.group_id = old.group_id and s.user_id = old.user_id;
  delete from public.trip_member_flights f
  using public.trips t
  where t.id = f.trip_id and t.group_id = old.group_id and f.user_id = old.user_id;
  return null;
end;
$$;
revoke all on function public.handle_member_left() from public, anon, authenticated;

drop trigger if exists on_group_member_left on public.group_members;
create trigger on_group_member_left
  after delete on public.group_members
  for each row execute function public.handle_member_left();

-- 4. 舊的共用航班搬到個人 -------------------------------------------------------
-- 內部用：把 trips.flight_info 移給 p_user，並順便填上他的日期（他已經填過就不動）
create or replace function public.move_trip_flight(p_trip uuid, p_user uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  t      record;
  v_out  jsonb;
  v_in   jsonb;
  v_arr  timestamp;
  v_dep  timestamp;
  v_from date;
  v_to   date;
  c_dt   constant text := '^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}';
begin
  select id, start_date, end_date, flight_info into t
  from public.trips where id = p_trip for update;
  if not found or jsonb_typeof(t.flight_info) <> 'object' then return false; end if;

  -- 舊格式的單段航班是物件，統一成陣列
  v_out := case jsonb_typeof(t.flight_info->'outbound')
             when 'array' then t.flight_info->'outbound'
             when 'object' then jsonb_build_array(t.flight_info->'outbound') else '[]'::jsonb end;
  v_in  := case jsonb_typeof(t.flight_info->'inbound')
             when 'array' then t.flight_info->'inbound'
             when 'object' then jsonb_build_array(t.flight_info->'inbound') else '[]'::jsonb end;
  if jsonb_array_length(v_out) = 0 and jsonb_array_length(v_in) = 0 then return false; end if;
  if exists (select 1 from public.trip_member_flights where trip_id = p_trip and user_id = p_user) then
    return false;
  end if;

  insert into public.trip_member_flights (trip_id, user_id, flight_info)
  values (p_trip, p_user, t.flight_info || jsonb_build_object('outbound', v_out, 'inbound', v_in));
  update public.trips set flight_info = '{}'::jsonb where id = p_trip;

  begin
    if (v_out->-1->>'arriveAt') ~ c_dt then v_arr := (v_out->-1->>'arriveAt')::timestamp; end if;
    if (v_in->0->>'departAt') ~ c_dt then v_dep := (v_in->0->>'departAt')::timestamp; end if;
    v_from := v_arr::date;
    if t.flight_info->>'planFrom' = 'origin' and (v_out->0->>'departAt') ~ c_dt then
      v_from := (v_out->0->>'departAt')::timestamp::date;
    end if;
    v_from := coalesce(v_from, t.start_date);
    v_to   := coalesce(v_dep::date, t.end_date);
    if v_from is not null and v_to is not null and v_to >= v_from then
      insert into public.trip_member_schedules (trip_id, user_id, start_date, end_date, arrive_at, leave_at)
      values (p_trip, p_user, v_from, v_to,
              case when v_arr::date between v_from and v_to then v_arr end,
              case when v_dep::date between v_from and v_to then v_dep end)
      on conflict (trip_id, user_id) do nothing;
    end if;
  exception when others then
    -- 舊資料的日期不合理：航班照樣搬，日期留給本人自己填
    null;
  end;
  return true;
end;
$$;
revoke all on function public.move_trip_flight(uuid, uuid) from public, anon, authenticated;

-- 「這是我的航班」：由本人認領
create or replace function public.claim_trip_flight(p_trip uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_trip_member(p_trip, auth.uid()) then
    raise exception '你不是這個行程的成員' using errcode = '42501';
  end if;
  return public.move_trip_flight(p_trip, auth.uid());
end;
$$;
revoke all on function public.claim_trip_flight(uuid) from public, anon;
grant execute on function public.claim_trip_flight(uuid) to authenticated;

-- 群組只有一個人的行程，直接歸他
do $$
declare r record;
begin
  for r in
    select t.id, min(gm.user_id::text)::uuid as user_id
    from public.trips t
    join public.group_members gm on gm.group_id = t.group_id
    group by t.id
    having count(*) = 1
  loop
    perform public.move_trip_flight(r.id, r.user_id);
  end loop;
end
$$;

-- 5. 分享連結：航班一律空白（保留欄位，格式不變） -----------------------------------
create or replace function public.get_shared_trip(p_token text)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  t         record;
  v_member  boolean;
  v_items   jsonb;
  v_stays   jsonb;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{24,64}$' then
    return null;
  end if;

  select id, destination, start_date, end_date, accommodation_info
    into t
  from public.trips
  where share_token = p_token;
  if not found then
    return null;
  end if;

  v_member := auth.uid() is not null and public.is_trip_member(t.id, auth.uid());

  -- 行程項目（只取有日期的）
  select coalesce(jsonb_agg(jsonb_build_object(
           'date', i.date,
           'start_time', i.start_time,
           'end_time', i.end_time,
           'duration_minutes', i.duration_minutes,
           'title', i.title,
           'category', i.category,
           'latitude', i.latitude,
           'longitude', i.longitude,
           'social_link', i.social_link
         ) order by i.date, i.sort_order), '[]'::jsonb)
    into v_items
  from public.itinerary_items i
  where i.trip_id = t.id and i.date is not null;

  -- 住宿：只留名稱、日期、大概位置
  select coalesce(jsonb_agg(jsonb_build_object(
           'name', s->>'name',
           'checkIn', s->>'checkIn',
           'checkOut', s->>'checkOut',
           'lat', case when (s->>'lat') ~ '^-?[0-9.]+$' then round((s->>'lat')::numeric, 2) end,
           'lng', case when (s->>'lng') ~ '^-?[0-9.]+$' then round((s->>'lng')::numeric, 2) end
         )), '[]'::jsonb)
    into v_stays
  from jsonb_array_elements(
    case when jsonb_typeof(t.accommodation_info) = 'array'
         then t.accommodation_info else '[]'::jsonb end
  ) s;

  return jsonb_build_object(
    'destination', t.destination,
    'start_date', t.start_date,
    'end_date', t.end_date,
    'flight', jsonb_build_object('outbound', '[]'::jsonb, 'inbound', '[]'::jsonb),
    'stays', v_stays,
    'items', v_items,
    'viewer_is_member', v_member,
    -- 只有成員才拿得到行程 id（用來顯示「切換到編排模式」）
    'trip_id', case when v_member then t.id else null end
  );
end;
$$;

grant execute on function public.get_shared_trip(text) to anon, authenticated;
