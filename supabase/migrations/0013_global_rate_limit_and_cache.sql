-- ============================================================================
-- SHIT! 全站排隊（外部 API 節流）+ 全站共用快取
-- 直接貼進 Supabase → SQL Editor 執行即可（可重複執行，具冪等性）。
--
-- 為什麼放資料庫：上線後會同時有多台 serverless 伺服器，各自的記憶體不互通，
-- 「全站每秒 1 次」的計數器必須放在大家都看得到的地方。
--
-- 內容：
--   1. internal_secrets — 伺服器密鑰（只有 security definer 函式讀得到；前端 / 使用者讀不到）
--   2. api_rate_slots   — 每個外部服務「下一個可用時段」
--   3. api_cache        — 全站共用快取（公開資料：地理編碼、OSM 店家、Wikivoyage 推薦、路線時間）
--   4. svc_* 函式        — 伺服器帶密鑰才能呼叫；密鑰不對一律拒絕
--      （避免任何登入使用者直接呼叫：塞假資料污染快取，或把時段預約到明天癱瘓全站）
--
-- ⚠️ 密鑰本身不在這支檔案裡：另外跑 supabase/local/set_server_secret.local.sql（只存在本機、不進 git），
--    值與 .env.local 的 SUPABASE_SERVER_SECRET 相同。
-- ============================================================================

-- 1. 伺服器密鑰 ---------------------------------------------------------------
create table if not exists public.internal_secrets (
  name  text primary key,
  value text not null
);
alter table public.internal_secrets enable row level security;
-- 不建任何 policy + 收回權限 = anon / authenticated 完全讀寫不到，只有 security definer 函式能讀
revoke all on public.internal_secrets from anon, authenticated;

create or replace function public._svc_ok(p_secret text)
returns boolean
language sql
security definer
stable
set search_path = ''
as $$
  select exists (
    select 1 from public.internal_secrets
    where name = 'server' and length(value) >= 32 and value = p_secret
  );
$$;
revoke all on function public._svc_ok(text) from public, anon, authenticated;


-- 2. 外部服務時段 -------------------------------------------------------------
create table if not exists public.api_rate_slots (
  key        text primary key check (char_length(key) <= 120),
  next_slot  timestamptz not null default now()
);
alter table public.api_rate_slots enable row level security;
revoke all on public.api_rate_slots from anon, authenticated;

/**
 * 預約下一個時段：回傳「還要等幾毫秒才能送出」（0 = 馬上）。
 * 每次呼叫都把時段往後推 p_interval_ms，多台伺服器同時呼叫會被 row lock 排成一列。
 * 排隊已經超過 p_max_wait_ms 就不預約，回傳 -1（呼叫端改走備援，不讓網站卡住）。
 */
create or replace function public.svc_reserve_slot(
  p_secret      text,
  p_key         text,
  p_interval_ms int,
  p_max_wait_ms int default 20000
)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_slot timestamptz;
  v_wait int;
begin
  if not public._svc_ok(p_secret) then
    raise exception 'forbidden';
  end if;
  if p_interval_ms < 0 or p_interval_ms > 600000 then
    raise exception 'bad interval';
  end if;

  insert into public.api_rate_slots (key, next_slot)
  values (p_key, now())
  on conflict (key) do nothing;

  select greatest(next_slot, now()) into v_slot
  from public.api_rate_slots
  where key = p_key
  for update;

  v_wait := greatest(0, floor(extract(epoch from (v_slot - now())) * 1000))::int;
  if v_wait > p_max_wait_ms then
    return -1;
  end if;

  update public.api_rate_slots
  set next_slot = v_slot + make_interval(secs => p_interval_ms / 1000.0)
  where key = p_key;
  return v_wait;
end;
$$;

/**
 * 「現在可以嗎？」：時段已到就預約並回傳 true，否則回傳 false（不排隊）。
 * 用在每人限速（例：同一個人 8 秒內只能自動編排一次）。
 */
create or replace function public.svc_try_slot(
  p_secret      text,
  p_key         text,
  p_interval_ms int
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_next timestamptz;
begin
  if not public._svc_ok(p_secret) then
    raise exception 'forbidden';
  end if;

  insert into public.api_rate_slots (key, next_slot)
  values (p_key, now())
  on conflict (key) do nothing;

  select next_slot into v_next
  from public.api_rate_slots
  where key = p_key
  for update;

  if v_next > now() then
    return false;
  end if;

  update public.api_rate_slots
  set next_slot = now() + make_interval(secs => p_interval_ms / 1000.0)
  where key = p_key;
  return true;
end;
$$;


-- 3. 全站快取 -----------------------------------------------------------------
create table if not exists public.api_cache (
  key         text primary key check (char_length(key) <= 400),
  value       jsonb not null,
  expires_at  timestamptz not null,
  created_at  timestamptz not null default now()
);
create index if not exists idx_api_cache_expires on public.api_cache (expires_at);
alter table public.api_cache enable row level security;
revoke all on public.api_cache from anon, authenticated;

create or replace function public.svc_cache_get(p_secret text, p_key text)
returns jsonb
language plpgsql
security definer
stable
set search_path = ''
as $$
declare
  v jsonb;
begin
  if not public._svc_ok(p_secret) then
    raise exception 'forbidden';
  end if;
  select value into v from public.api_cache
  where key = p_key and expires_at > now();
  return v;
end;
$$;

create or replace function public.svc_cache_put(
  p_secret      text,
  p_key         text,
  p_value       jsonb,
  p_ttl_seconds int
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public._svc_ok(p_secret) then
    raise exception 'forbidden';
  end if;
  -- 單筆上限 1 MB、最長 90 天，避免塞爆免費方案的 500 MB 資料庫
  if pg_column_size(p_value) > 1048576 then
    return;
  end if;
  insert into public.api_cache (key, value, expires_at)
  values (p_key, p_value, now() + make_interval(secs => least(greatest(p_ttl_seconds, 60), 7776000)))
  on conflict (key) do update
    set value = excluded.value, expires_at = excluded.expires_at, created_at = now();
  -- 順手清掉過期資料（每次最多 200 筆，不拖慢寫入）
  delete from public.api_cache
  where key in (
    select key from public.api_cache where expires_at < now() limit 200
  );
end;
$$;

-- 伺服器用 anon key 呼叫（沒有使用者 session 也能用）；真正的門禁是密鑰
grant execute on function public.svc_reserve_slot(text, text, int, int) to anon, authenticated;
grant execute on function public.svc_try_slot(text, text, int) to anon, authenticated;
grant execute on function public.svc_cache_get(text, text) to anon, authenticated;
grant execute on function public.svc_cache_put(text, text, jsonb, int) to anon, authenticated;
