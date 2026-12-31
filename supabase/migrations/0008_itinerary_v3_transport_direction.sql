-- ============================================================================
-- SHIT! Itinerary v3 — Phase D 補丁：trip_transports 加「方向」+「跨行程串接」
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
--
-- 背景：
-- 0007 建的 trip_transports 只用 from_region_id / to_region_id 兩個欄位表達銜接，
-- 對「同一趟行程內的區域銜接」夠用，但沒辦法無歧義地表達「這趟行程在這裡結束，
-- 接到下一段行程」vs「這趟行程從這裡開始，接自上一段行程」——因為兩種情況都可能
-- from_region_id / to_region_id 兩個都是 null（沒有細分區域的單純行程）。
-- 加一個明確的 direction 欄位，不用猜。
-- ============================================================================

do $$
begin
  if not exists (select 1 from pg_type where typname = 'transport_direction') then
    create type public.transport_direction as enum ('internal', 'departing', 'arriving');
  end if;
end
$$;

alter table public.trip_transports
  add column if not exists direction public.transport_direction not null default 'internal';
alter table public.trip_transports
  add column if not exists peer_trip_id uuid references public.trips (id) on delete set null;

comment on column public.trip_transports.direction is
  'internal = 同一趟行程內的區域銜接（from_region_id / to_region_id 都會有值）；'
  'departing = 這趟行程的時間軸在這裡結束，銜接去 peer_trip_id（下一段行程）；'
  'arriving = 這趟行程的時間軸從這裡開始，銜接自 peer_trip_id（上一段行程）。';
comment on column public.trip_transports.peer_trip_id is
  '跨行程串接：direction 為 departing / arriving 時，指向鏈上的下一 / 上一段行程。'
  '純供 UI 顯示「上一段 / 下一段行程」連結用，不影響權限判斷——權限一律只看這筆 row 自己的 trip_id，'
  '就算 peer_trip_id 指到使用者無權限看的行程，也只是那邊查不到資料、UI 顯示不出來，不會外洩任何內容。';

alter table public.trip_transports
  drop constraint if exists trip_transports_direction_shape;
alter table public.trip_transports
  add constraint trip_transports_direction_shape check (
    (direction = 'internal' and peer_trip_id is null and from_region_id is not null and to_region_id is not null)
    or (direction = 'departing' and to_region_id is null)
    or (direction = 'arriving' and from_region_id is null)
  );

-- ============================================================================
-- 完成。可用以下查詢驗證：
--   select column_name from information_schema.columns
--   where table_schema = 'public' and table_name = 'trip_transports' and column_name in ('direction','peer_trip_id');
-- ============================================================================
