-- ============================================================================
-- Phase 8 P5：行程幣別
-- 前置：0001。可重複執行，具冪等性。
-- ============================================================================

-- 行程金額的幣別（itinerary_items.estimated_cost / expenses.amount 都以這個為準）。
-- 預設 TWD，相容既有資料。
alter table public.trips
  add column if not exists currency text not null default 'TWD'
    check (char_length(currency) = 3);

comment on column public.trips.currency is 'ISO 4217 幣別代碼（例：TWD / JPY / USD），行程內金額的計價單位';
