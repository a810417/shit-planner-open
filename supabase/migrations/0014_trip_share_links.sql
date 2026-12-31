-- ============================================================================
-- SHIT! 行程分享連結（純預覽模式）
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
--
-- 內容：
--   1. trips.share_token — 分享用的隨機長碼（null = 沒開分享）；成員可開 / 關 / 重新產生（沿用既有 trips 更新權限）
--   2. get_shared_trip(token) — 拿到連結的人（不用登入）用它讀「預覽需要的欄位」：
--      · 航班：只有起訖 / 轉機機場與時間，**不含航班號碼、航空公司**
--      · 住宿：只有名稱與入住 / 退房日期，座標四捨五入到小數 2 位（約 1 公里，只當地圖上的大概位置），**不含地址**
--      · 行程項目：日期、時間、標題、分類、座標、打卡連結；**不含費用、備註**
--      · 不含：群組、成員、費用分帳、口袋名單、主題標籤等任何其他資料
--   資料表的 RLS 完全不放寬，一般使用者仍然只能讀寫自己群組的行程。
-- ============================================================================

-- 1. 分享長碼 -----------------------------------------------------------------
alter table public.trips add column if not exists share_token text;

create unique index if not exists uniq_trips_share_token
  on public.trips (share_token)
  where share_token is not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'trips_share_token_format'
  ) then
    alter table public.trips
      add constraint trips_share_token_format
      check (share_token is null or share_token ~ '^[A-Za-z0-9_-]{24,64}$');
  end if;
end
$$;

comment on column public.trips.share_token
  is '行程分享連結的隨機長碼（null = 沒開分享）；重新產生後舊連結立刻失效';


-- 2. 讀取分享的行程 -----------------------------------------------------------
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
  v_out     jsonb;
  v_in      jsonb;
  v_stays   jsonb;
begin
  if p_token is null or p_token !~ '^[A-Za-z0-9_-]{24,64}$' then
    return null;
  end if;

  select id, destination, start_date, end_date, flight_info, accommodation_info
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

  -- 航班：只留機場與時間
  select coalesce(jsonb_agg(jsonb_build_object(
           'from', l->>'departAirport', 'to', l->>'arriveAirport',
           'departAt', l->>'departAt', 'arriveAt', l->>'arriveAt'
         )), '[]'::jsonb)
    into v_out
  from jsonb_array_elements(
    case when jsonb_typeof(t.flight_info->'outbound') = 'array'
         then t.flight_info->'outbound' else '[]'::jsonb end
  ) l;

  select coalesce(jsonb_agg(jsonb_build_object(
           'from', l->>'departAirport', 'to', l->>'arriveAirport',
           'departAt', l->>'departAt', 'arriveAt', l->>'arriveAt'
         )), '[]'::jsonb)
    into v_in
  from jsonb_array_elements(
    case when jsonb_typeof(t.flight_info->'inbound') = 'array'
         then t.flight_info->'inbound' else '[]'::jsonb end
  ) l;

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
    'flight', jsonb_build_object('outbound', v_out, 'inbound', v_in),
    'stays', v_stays,
    'items', v_items,
    'viewer_is_member', v_member,
    -- 只有成員才拿得到行程 id（用來顯示「切換到編排模式」）
    'trip_id', case when v_member then t.id else null end
  );
end;
$$;

grant execute on function public.get_shared_trip(text) to anon, authenticated;
