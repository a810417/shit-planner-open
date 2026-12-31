-- ============================================================================
-- SHIT! 夜生活行程：行程項目新增「夜生活」分類（酒吧 / 夜店 / live bar / 深夜咖啡）
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
--
-- 內容：itinerary_category enum 加一個值 'nightlife'。
-- 相容性：純新增 enum 值，既有資料與既有分類完全不受影響。
-- 注意：Postgres 規定新加的 enum 值不能在「同一個交易」裡立刻被使用，
--       所以這支檔案只做這一件事，不要跟其他會寫入 'nightlife' 的 SQL 合在一起跑。
-- ============================================================================

alter type public.itinerary_category add value if not exists 'nightlife';
