import { createBrowserClient } from "@supabase/ssr";

/**
 * 瀏覽器端（Client Component）用的 Supabase client。
 * 每次呼叫都會回傳一個以 cookie 為 session 來源的實例。
 */
export function createClient() {
  return createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
  );
}
