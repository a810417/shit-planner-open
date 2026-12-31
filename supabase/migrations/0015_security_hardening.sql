-- ============================================================================
-- SHIT! 資安加固（開源前）
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
--
--   1. profiles：原本「任何登入者可讀所有人的 Email」→ 改成只看得到自己與同群組的人
--   2. find_invitee()：群組管理員用完整 Email 找一個人來邀請（不能列出名單）
--   3. trips.chain_id：資料庫層也擋「把自己的行程掛進別人的串接」
-- ============================================================================

-- 1. profiles 只給自己與同群組的人看 -----------------------------------------
create or replace function public.shares_group_with(p_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1
    from public.group_members me
    join public.group_members other on other.group_id = me.group_id
    where me.user_id = auth.uid()
      and other.user_id = p_user_id
  );
$$;
revoke all on function public.shares_group_with(uuid) from public, anon;
grant execute on function public.shares_group_with(uuid) to authenticated;

drop policy if exists "profiles_select_authenticated" on public.profiles;
drop policy if exists "profiles_select_self_or_group" on public.profiles;
create policy "profiles_select_self_or_group"
  on public.profiles for select
  to authenticated
  using (id = auth.uid() or public.shares_group_with(id));

-- 2. 邀請用的查詢 -------------------------------------------------------------
create or replace function public.find_invitee(p_group_id uuid, p_email text)
returns table (id uuid, email text)
language plpgsql
security definer
stable
set search_path = ''
as $$
begin
  if auth.uid() is null or not public.is_group_admin(p_group_id, auth.uid()) then
    raise exception '只有群組管理員能邀請成員' using errcode = '42501';
  end if;
  return query
    select p.id, p.email::text
    from public.profiles p
    where lower(p.email) = lower(trim(p_email))
    limit 1;
end;
$$;
revoke all on function public.find_invitee(uuid, text) from public, anon;
grant execute on function public.find_invitee(uuid, text) to authenticated;

-- 3. 只能掛進自己建立或已經參與的串接 -----------------------------------------
create or replace function public.guard_trip_chain()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.chain_id is null or auth.uid() is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and new.chain_id is not distinct from old.chain_id then
    return new;
  end if;
  if not exists (
       select 1 from public.trip_chains c
       where c.id = new.chain_id and c.created_by = auth.uid()
     )
     and not public.is_chain_participant(new.chain_id, auth.uid()) then
    raise exception '你不是這個串接的成員' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_trip_chain() from public, anon, authenticated;

drop trigger if exists on_trips_guard_chain on public.trips;
create trigger on_trips_guard_chain
  before insert or update of chain_id on public.trips
  for each row execute function public.guard_trip_chain();
