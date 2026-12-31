-- ============================================================================
-- SHIT! 美容分類：按摩 / SPA / 美容 / 美甲 / 美髮
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
--
-- 內容：
--   1. itinerary_category（行程項目分類）加 'beauty'
--   2. place_category（口袋名單分類）加 'beauty'
-- 相容性：純新增 enum 值，既有資料與既有分類完全不受影響。
-- 注意：Postgres 規定新加的 enum 值不能在「同一個交易」裡立刻被使用，
--       所以這支檔案只加值，不要跟其他會寫入 'beauty' 的 SQL 合在一起跑。
-- ============================================================================

alter type public.itinerary_category add value if not exists 'beauty';
alter type public.place_category add value if not exists 'beauty';
