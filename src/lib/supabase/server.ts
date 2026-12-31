import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";

/**
 * 伺服器端（Server Component / Server Action / Route Handler）用的 Supabase client。
 * Next.js 16 的 `cookies()` 是 async，必須 await。
 */
export async function createClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options),
            );
          } catch {
            // 從 Server Component 呼叫時無法寫 cookie；交給 src/proxy.ts 的 updateSession 負責刷新 session。
          }
        },
      },
    },
  );
}
