-- ============================================================================
-- SHIT! Itinerary v3 — Phase F：多行程串接（Trip Chain，跨群組）
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
--
-- 內容：
--   1. trip_chains — 串接的「容器」，純粹是排序 + 命名，不含日期/地點
--   2. trips.chain_id / chain_seq — 沒串接的行程完全不受影響（都是 null）
--   3. is_chain_participant() — RLS 用；跨群組也能查，因為判斷的是
--      「這個使用者是不是這個 chain 裡任何一趟行程的成員」，不是看 chain 本身的擁有者
--
-- 相容性：純新增，不改 trips 既有欄位；沒有 chain_id 的行程行為完全不變。
-- ============================================================================

create table if not exists public.trip_chains (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(trim(name)) > 0),
  created_by  uuid references public.profiles (id) on delete set null,
  created_at  timestamptz not null default now()
);
comment on table public.trip_chains is 'Itinerary v3 Phase F：多個 trips 的先後串接容器；不快取任何跨行程彙總資訊（標題/天數等），永遠即時 join trips 現算，確保權限過濾每次都生效。';

alter table public.trips add column if not exists chain_id  uuid references public.trip_chains (id) on delete set null;
alter table public.trips add column if not exists chain_seq integer;
create index if not exists idx_trips_chain_id on public.trips (chain_id, chain_seq);

create or replace function public.is_chain_participant(check_chain_id uuid, check_user_id uuid)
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
    where t.chain_id = check_chain_id
      and gm.user_id = check_user_id
  );
$$;
comment on function public.is_chain_participant(uuid, uuid) is '檢查 user 是否為這個 chain 裡「任何一趟」行程所屬群組的成員（RLS 用，天生支援跨群組）';

alter table public.trip_chains enable row level security;

drop policy if exists "trip_chains_select_participants" on public.trip_chains;
create policy "trip_chains_select_participants"
  on public.trip_chains for select
  to authenticated
  using (
    created_by = auth.uid()
    or public.is_chain_participant(id, auth.uid())
  );

drop policy if exists "trip_chains_insert_self" on public.trip_chains;
create policy "trip_chains_insert_self"
  on public.trip_chains for insert
  to authenticated
  with check (created_by = auth.uid());

drop policy if exists "trip_chains_update_participants" on public.trip_chains;
create policy "trip_chains_update_participants"
  on public.trip_chains for update
  to authenticated
  using (created_by = auth.uid() or public.is_chain_participant(id, auth.uid()))
  with check (created_by = auth.uid() or public.is_chain_participant(id, auth.uid()));

drop policy if exists "trip_chains_delete_participants" on public.trip_chains;
create policy "trip_chains_delete_participants"
  on public.trip_chains for delete
  to authenticated
  using (created_by = auth.uid() or public.is_chain_participant(id, auth.uid()));

grant select, insert, update, delete on public.trip_chains to authenticated;
grant execute on function public.is_chain_participant(uuid, uuid) to authenticated;

-- ============================================================================
-- 完成。可用以下查詢驗證：
--   select column_name from information_schema.columns where table_name='trips' and column_name in ('chain_id','chain_seq');
--   select proname from pg_proc where proname = 'is_chain_participant';
-- ============================================================================
