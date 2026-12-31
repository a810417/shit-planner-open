-- ============================================================================
-- SHIT! — 修正 trips.accommodation_info 的預設值
-- 原本 0001 建表時預設是 '{}'::jsonb（物件），但程式把這欄位當「住宿陣列」用，
-- 造成行程頁 `accommodations.filter is not a function` 崩潰。
-- 這支把預設改成 '[]'，並把既有非陣列的資料補成 '[]'。可重複執行。
-- ============================================================================

alter table public.trips
  alter column accommodation_info set default '[]'::jsonb;

update public.trips
  set accommodation_info = '[]'::jsonb
  where jsonb_typeof(accommodation_info) is distinct from 'array';
